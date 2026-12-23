#include <algorithm>
#include <array>
#include <chrono>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <map>
#include <numeric>
#include <random>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

using namespace std;

static constexpr int DR[4] = {-1, 1, 0, 0};
static constexpr int DC[4] = {0, 0, -1, 1};
static constexpr char DCH[4] = {'U', 'D', 'L', 'R'};

static inline bool isConnected(const uint8_t* walls, int S, int openCount) {
    int N = S * S;
    int first = -1;
    for (int i = 0; i < N; i++) {
        if (!walls[i]) { first = i; break; }
    }
    if (first < 0) return false;
    uint8_t seen[64] = {0};
    int q[64], qh = 0, qt = 0;
    seen[first] = 1;
    q[qt++] = first;
    while (qh < qt) {
        int u = q[qh++];
        int r = u / S, c = u % S;
        for (int d = 0; d < 4; d++) {
            int nr = r + DR[d], nc = c + DC[d];
            if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
                int v = nr * S + nc;
                if (!walls[v] && !seen[v]) { seen[v] = 1; q[qt++] = v; }
            }
        }
    }
    return qt == openCount;
}

static inline bool solvableClassicPlainWithin(
    const uint8_t* walls,
    int S,
    int P,
    int nColored,
    uint32_t startKey,
    uint32_t goalColoredKey,
    int maxDepth
) {
    uint32_t colMask = (1u << (5 * nColored)) - 1u;
    if ((startKey & colMask) == goalColoredKey) return true;
    unordered_set<uint32_t> vis;
    vis.reserve(4096);
    vis.insert(startKey);
    vector<pair<uint32_t, int>> q;
    q.reserve(4096);
    q.push_back({startKey, 0});
    size_t qh = 0;
    int pos[4], ord[4], nxt[4];
    uint8_t occ[32];

    while (qh < q.size()) {
        auto [u, d] = q[qh++];
        if (d >= maxDepth) continue;
        for (int i = 0; i < P; i++) pos[i] = (u >> (5 * i)) & 31;
        for (int dir = 0; dir < 4; dir++) {
            int dr = DR[dir], dc = DC[dir];
            for (int i = 0; i < P; i++) ord[i] = i;
            for (int i = 1; i < P; i++) {
                int id = ord[i], pi = (pos[id] / S) * dr + (pos[id] % S) * dc;
                int j = i - 1;
                while (j >= 0 && ((pos[ord[j]] / S) * dr + (pos[ord[j]] % S) * dc) < pi) {
                    ord[j + 1] = ord[j]; j--;
                }
                ord[j + 1] = id;
            }
            memset(occ, 0, 32);
            for (int k = 0; k < P; k++) {
                int i = ord[k];
                int r = pos[i] / S, c = pos[i] % S;
                int nr = r + dr, nc = c + dc;
                if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
                    int np = nr * S + nc;
                    if (!walls[np] && !occ[np]) { r = nr; c = nc; }
                }
                int fp = r * S + c;
                occ[fp] = 1;
                nxt[i] = fp;
            }
            uint32_t v = 0;
            for (int i = 0; i < P; i++) v |= (uint32_t(nxt[i]) << (5 * i));
            if ((v & colMask) == goalColoredKey) return true;
            if (v != u && vis.insert(v).second) {
                if (vis.size() > 60000) return true;
                q.push_back({v, d + 1});
            }
        }
    }
    return false;
}

// ============================================================================
// HYBRID 1: OVERGROWN RUINS (Forest + Temple — 1 Vine Pair + Crumbling Bricks)
// 5x5, 4 colors (pawns 0 & 1 linked with offset (offR, offC), pawns 2 & 3 free)
// State: 3 unit anchors (15 bits: anchor0, pawn2, pawn3) + cmask (<=3 bits at offset 15) = 18 bits!
// ============================================================================

struct OvergrownLevel {
    int size = 5;
    vector<int> walls;
    vector<int> cracked;
    vector<pair<int, int>> pawns;
    vector<pair<int, int>> goals;
    vector<pair<int, int>> links;
    int opt = 0;
    int brokenCount = 0;
    int optPaths = 0;
    string solution;
    double quality = 0.0;
};

static inline uint32_t stepLinkedCracked(
    uint32_t state,
    int S,
    int offR,
    int offC,
    const uint8_t* permWalls,
    const int8_t* crackedIdxAt,
    int dir
) {
    int a0 = state & 31;
    int p2 = (state >> 5) & 31;
    int p3 = (state >> 10) & 31;
    uint32_t cmask = state >> 15;

    int ar0 = a0 / S, ac0 = a0 % S;
    int p1 = (ar0 + offR) * S + (ac0 + offC);
    int pos[4] = {a0, p1, p2, p3};
    int unitMembers[3][2] = {{0, 1}, {2, -1}, {3, -1}};
    int unitLen[3] = {2, 1, 1};

    int dr = DR[dir], dc = DC[dir];
    int stepOff = dr * S + dc;
    uint8_t canMove[3] = {1, 1, 1};
    uint32_t brokenBits = 0;

    for (int u = 0; u < 3; u++) {
        for (int k = 0; k < unitLen[u]; k++) {
            int p = pos[unitMembers[u][k]];
            int nr = p / S + dr, nc = p % S + dc;
            if (nr < 0 || nr >= S || nc < 0 || nc >= S) {
                canMove[u] = 0;
                break;
            }
            int np = nr * S + nc;
            int ci = crackedIdxAt[np];
            if (ci >= 0 && ((cmask >> ci) & 1u)) {
                brokenBits |= (1u << ci);
                canMove[u] = 0;
            } else if (permWalls[np]) {
                canMove[u] = 0;
            }
        }
    }

    bool changed = true;
    while (changed) {
        changed = false;
        uint8_t statOcc[32] = {0};
        for (int u = 0; u < 3; u++) {
            if (!canMove[u]) {
                for (int k = 0; k < unitLen[u]; k++) statOcc[pos[unitMembers[u][k]]] = 1;
            }
        }
        for (int u = 0; u < 3; u++) {
            if (!canMove[u]) continue;
            for (int k = 0; k < unitLen[u]; k++) {
                if (statOcc[pos[unitMembers[u][k]] + stepOff]) {
                    canMove[u] = 0;
                    changed = true;
                    break;
                }
            }
        }
    }

    int na0 = canMove[0] ? a0 + stepOff : a0;
    int np2 = canMove[1] ? p2 + stepOff : p2;
    int np3 = canMove[2] ? p3 + stepOff : p3;
    uint32_t nextCmask = cmask & ~brokenBits;
    return uint32_t(na0) | (uint32_t(np2) << 5) | (uint32_t(np3) << 10) | (nextCmask << 15);
}

static inline bool solvableLinkedFixedWithin(
    const uint8_t* fixedWalls,
    int S,
    int offR,
    int offC,
    uint32_t startAnchors,
    uint32_t goalAnchors,
    int maxDepth
) {
    if (startAnchors == goalAnchors) return true;
    int8_t noCracked[32];
    memset(noCracked, -1, sizeof(noCracked));
    unordered_set<uint32_t> vis;
    vis.reserve(4096);
    vis.insert(startAnchors);
    vector<pair<uint32_t, int>> q;
    q.reserve(4096);
    q.push_back({startAnchors, 0});
    size_t qh = 0;
    while (qh < q.size()) {
        auto [u, d] = q[qh++];
        if (d >= maxDepth) continue;
        for (int dir = 0; dir < 4; dir++) {
            uint32_t v = stepLinkedCracked(u, S, offR, offC, fixedWalls, noCracked, dir) & 0x7FFFu;
            if (v == goalAnchors) return true;
            if (v != u && vis.insert(v).second) {
                if (vis.size() > 60000) return true;
                q.push_back({v, d + 1});
            }
        }
    }
    return false;
}

static inline bool solvableUnlinkedCrackedWithin(
    const uint8_t* permWalls,
    const int8_t* crackedIdxAt,
    int S,
    uint32_t startState,
    uint32_t goalPawnsKey,
    int maxDepth
) {
    uint32_t pMask = (1u << 20) - 1u;
    if ((startState & pMask) == goalPawnsKey) return true;
    unordered_set<uint32_t> vis;
    vis.reserve(8192);
    vis.insert(startState);
    vector<pair<uint32_t, int>> q;
    q.reserve(8192);
    q.push_back({startState, 0});
    size_t qh = 0;
    int pos[4], ord[4], nxt[4];
    uint8_t occ[32];

    while (qh < q.size()) {
        auto [u, d] = q[qh++];
        if (d >= maxDepth) continue;
        for (int i = 0; i < 4; i++) pos[i] = (u >> (5 * i)) & 31;
        uint32_t cmask = u >> 20;
        for (int dir = 0; dir < 4; dir++) {
            int dr = DR[dir], dc = DC[dir];
            for (int i = 0; i < 4; i++) ord[i] = i;
            for (int i = 1; i < 4; i++) {
                int id = ord[i], pi = (pos[id] / S) * dr + (pos[id] % S) * dc;
                int j = i - 1;
                while (j >= 0 && ((pos[ord[j]] / S) * dr + (pos[ord[j]] % S) * dc) < pi) {
                    ord[j + 1] = ord[j]; j--;
                }
                ord[j + 1] = id;
            }
            memset(occ, 0, 32);
            uint32_t broken = 0;
            for (int k = 0; k < 4; k++) {
                int i = ord[k];
                int r = pos[i] / S, c = pos[i] % S;
                int nr = r + dr, nc = c + dc;
                if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
                    int np = nr * S + nc;
                    int ci = crackedIdxAt[np];
                    if (ci >= 0 && ((cmask >> ci) & 1u)) broken |= (1u << ci);
                    else if (!permWalls[np] && !occ[np]) { r = nr; c = nc; }
                }
                int fp = r * S + c;
                occ[fp] = 1;
                nxt[i] = fp;
            }
            uint32_t v = ((cmask & ~broken) << 20);
            for (int i = 0; i < 4; i++) v |= (uint32_t(nxt[i]) << (5 * i));
            if ((v & pMask) == goalPawnsKey) return true;
            if (v != u && vis.insert(v).second) {
                if (vis.size() > 50000) return true;
                q.push_back({v, d + 1});
            }
        }
    }
    return false;
}

static vector<OvergrownLevel> generateOvergrownRuins(int targetCount, int maxAttempts, uint64_t seed) {
    mt19937_64 rng(seed);
    constexpr int S = 5, N = 25;
    vector<OvergrownLevel> pool;
    unordered_set<string> seenSigs;

    for (int attempt = 0; attempt < maxAttempts && (int)pool.size() < targetCount * 3; attempt++) {
        int nWalls = 2 + (int)(rng() % 3);   // 2..4 perm walls
        int nCracked = 2 + (int)(rng() % 2); // 2..3 crumbling bricks

        vector<int> cells(N);
        iota(cells.begin(), cells.end(), 0);
        shuffle(cells.begin(), cells.end(), rng);

        uint8_t permWalls[32] = {0};
        vector<int> wallList;
        for (int i = 0; i < nWalls; i++) { permWalls[cells[i]] = 1; wallList.push_back(cells[i]); }
        if (!isConnected(permWalls, S, N - nWalls)) continue;

        vector<int> openCells;
        for (int i = 0; i < N; i++) if (!permWalls[i]) openCells.push_back(i);
        if ((int)openCells.size() < nCracked + 6) continue;
        shuffle(openCells.begin(), openCells.end(), rng);

        int8_t crackedIdxAt[32];
        memset(crackedIdxAt, -1, sizeof(crackedIdxAt));
        vector<int> crackedList;
        for (int i = 0; i < nCracked; i++) {
            crackedIdxAt[openCells[i]] = (int8_t)i;
            crackedList.push_back(openCells[i]);
        }

        // Find adjacent open non-cracked pair for vine link
        vector<pair<int, int>> adjPairs;
        for (int r = 0; r < S; r++) {
            for (int c = 0; c < S; c++) {
                int u = r * S + c;
                if (permWalls[u] || crackedIdxAt[u] >= 0) continue;
                if (c + 1 < S && !permWalls[u + 1] && crackedIdxAt[u + 1] < 0) adjPairs.push_back({u, u + 1});
                if (r + 1 < S && !permWalls[u + S] && crackedIdxAt[u + S] < 0) adjPairs.push_back({u, u + S});
            }
        }
        if (adjPairs.empty()) continue;
        auto [a0, p1] = adjPairs[rng() % adjPairs.size()];
        int offR = (p1 / S) - (a0 / S);
        int offC = (p1 % S) - (a0 % S);

        vector<int> freeStart;
        for (int c : openCells) {
            if (crackedIdxAt[c] < 0 && c != a0 && c != p1) freeStart.push_back(c);
        }
        if ((int)freeStart.size() < 4) continue;
        shuffle(freeStart.begin(), freeStart.end(), rng);
        int p2 = freeStart[0], p3 = freeStart[1];

        uint32_t fullCmask = (1u << nCracked) - 1u;
        uint32_t startAnchors = uint32_t(a0) | (uint32_t(p2) << 5) | (uint32_t(p3) << 10);
        uint32_t startState = startAnchors | (fullCmask << 15);

        unordered_map<uint32_t, int> dist, pdir, paths;
        unordered_map<uint32_t, uint32_t> parent;
        dist.reserve(16384); parent.reserve(16384); pdir.reserve(16384); paths.reserve(16384);
        vector<uint32_t> q;
        q.reserve(16384);
        dist[startState] = 0;
        paths[startState] = 1;
        q.push_back(startState);

        size_t qh = 0;
        while (qh < q.size() && (int)dist.size() < 30000) {
            uint32_t u = q[qh++];
            int d = dist[u];
            if (d >= 13) continue;
            int pu = paths[u];
            for (int dir = 0; dir < 4; dir++) {
                uint32_t v = stepLinkedCracked(u, S, offR, offC, permWalls, crackedIdxAt, dir);
                if (v == u) continue;
                auto it = dist.find(v);
                if (it == dist.end()) {
                    dist[v] = d + 1;
                    parent[v] = u;
                    pdir[v] = dir;
                    paths[v] = pu;
                    q.push_back(v);
                } else if (it->second == d + 1) {
                    paths[v] = min(99, paths[v] + pu);
                }
            }
        }

        unordered_map<uint32_t, int> minDistForAnch;
        unordered_map<uint32_t, uint32_t> bestStateForAnch;
        unordered_map<uint32_t, int> totalPathsForAnch;
        for (const auto& [st, d] : dist) {
            if (d < 6 || d > 13) continue;
            uint32_t ak = st & 0x7FFFu;
            auto it = minDistForAnch.find(ak);
            if (it == minDistForAnch.end() || d < it->second) {
                minDistForAnch[ak] = d;
                bestStateForAnch[ak] = st;
                totalPathsForAnch[ak] = paths[st];
            } else if (d == it->second) {
                totalPathsForAnch[ak] = min(99, totalPathsForAnch[ak] + paths[st]);
                int curB = nCracked - __builtin_popcount(st >> 15);
                int prevB = nCracked - __builtin_popcount(bestStateForAnch[ak] >> 15);
                if (curB > prevB) bestStateForAnch[ak] = st;
            }
        }

        uint8_t allSolid[32];
        memcpy(allSolid, permWalls, 32);
        for (int c : crackedList) allSolid[c] = 1;

        OvergrownLevel bestCand;
        bool found = false;
        vector<pair<uint32_t, int>> cands(minDistForAnch.begin(), minDistForAnch.end());
        shuffle(cands.begin(), cands.end(), rng);
        int checked = 0;

        for (const auto& [goalAnch, opt] : cands) {
            if (checked >= 35) break;
            uint32_t endSt = bestStateForAnch[goalAnch];
            int brokenCount = nCracked - __builtin_popcount(endSt >> 15);
            if (brokenCount < 1) continue;

            int ga0 = goalAnch & 31;
            int gp1 = (ga0 / S + offR) * S + (ga0 % S + offC);
            int gp2 = (goalAnch >> 5) & 31;
            int gp3 = (goalAnch >> 10) & 31;
            int gpos[4] = {ga0, gp1, gp2, gp3};
            int spos[4] = {a0, p1, p2, p3};

            bool goalOnCracked = false;
            int alreadyOnGoal = 0;
            for (int i = 0; i < 4; i++) {
                if (crackedIdxAt[gpos[i]] >= 0) { goalOnCracked = true; break; }
                if (gpos[i] == spos[i]) alreadyOnGoal++;
            }
            if (goalOnCracked || alreadyOnGoal > 1) continue;
            checked++;

            // Ablation 1: removing crumbling bricks (open floor) must NOT solve in <= opt
            if (solvableLinkedFixedWithin(permWalls, S, offR, offC, startAnchors, goalAnch, opt)) continue;
            // Ablation 2: permanent bricks (never break) must NOT solve in <= opt
            if (solvableLinkedFixedWithin(allSolid, S, offR, offC, startAnchors, goalAnch, opt)) continue;
            // Ablation 3: unlinking the vine pair must NOT solve in <= opt!
            uint32_t startUnlinked = uint32_t(a0) | (uint32_t(p1) << 5) | (uint32_t(p2) << 10) | (uint32_t(p3) << 15) | (fullCmask << 20);
            uint32_t goalUnlinked = uint32_t(ga0) | (uint32_t(gp1) << 5) | (uint32_t(gp2) << 10) | (uint32_t(gp3) << 15);
            if (solvableUnlinkedCrackedWithin(permWalls, crackedIdxAt, S, startUnlinked, goalUnlinked, opt)) continue;

            string sol;
            uint32_t cur = endSt;
            while (cur != startState) {
                sol.push_back(DCH[pdir[cur]]);
                cur = parent[cur];
            }
            reverse(sol.begin(), sol.end());

            int dirMask = 0;
            for (char ch : sol) dirMask |= (ch == 'U' ? 1 : ch == 'D' ? 2 : ch == 'L' ? 4 : 8);
            if (__builtin_popcount(dirMask) < 3) continue;

            int op = totalPathsForAnch[goalAnch];
            double qscore = opt * 2.2 + brokenCount * 3.0 + (op == 1 ? 6.0 : (op == 2 ? 2.0 : 0.0)) - alreadyOnGoal * 3.0;
            if (!found || qscore > bestCand.quality) {
                found = true;
                bestCand.walls = wallList;
                sort(bestCand.walls.begin(), bestCand.walls.end());
                bestCand.cracked = crackedList;
                sort(bestCand.cracked.begin(), bestCand.cracked.end());
                bestCand.pawns = {{0, a0}, {1, p1}, {2, p2}, {3, p3}};
                bestCand.goals = {{0, ga0}, {1, gp1}, {2, gp2}, {3, gp3}};
                bestCand.links = {{0, 1}};
                bestCand.opt = opt;
                bestCand.brokenCount = brokenCount;
                bestCand.optPaths = op;
                bestCand.solution = sol;
                bestCand.quality = qscore;
            }
        }

        if (found) {
            string sig = to_string(bestCand.opt) + "|" + to_string(a0) + ":" + to_string(p1) + "|";
            for (int w : bestCand.walls) sig += to_string(w) + ",";
            sig += "|";
            for (int c : bestCand.cracked) sig += to_string(c) + ",";
            if (seenSigs.insert(sig).second) pool.push_back(bestCand);
        }
    }

    map<int, vector<OvergrownLevel>> byOpt;
    for (auto& lv : pool) byOpt[lv.opt].push_back(lv);
    for (auto& [k, vec] : byOpt) {
        sort(vec.begin(), vec.end(), [](const OvergrownLevel& a, const OvergrownLevel& b) { return a.quality > b.quality; });
    }
    vector<OvergrownLevel> selected;
    size_t round = 0;
    while ((int)selected.size() < targetCount) {
        bool added = false;
        for (auto& [k, vec] : byOpt) {
            if (round < vec.size() && (int)selected.size() < targetCount) { selected.push_back(vec[round]); added = true; }
        }
        if (!added) break;
        round++;
    }
    sort(selected.begin(), selected.end(), [](const OvergrownLevel& a, const OvergrownLevel& b) {
        return a.opt != b.opt ? a.opt < b.opt : a.quality > b.quality;
    });
    int uniq = 0;
    for (const auto& lv : selected) if (lv.optPaths == 1) uniq++;
    cout << "[Overgrown Ruins] Forest+Temple: got " << selected.size() << "/" << targetCount
         << " (opt " << (selected.empty() ? 0 : selected.front().opt) << ".."
         << (selected.empty() ? 0 : selected.back().opt) << ", unique=" << uniq << ")\n";
    return selected;
}

// ============================================================================
// HYBRID 2: RIVER QUARRY (Mines + Tide Pool — Boulder + Water Currents!)
// 5x5, 3 colors + 1 boulder (20 bits). Phase 1: push boulder; Phase 2: currents drift dots AND boulder!
// ============================================================================

struct RiverQuarryLevel {
    int size = 5;
    vector<int> walls;
    vector<int> boulders;
    vector<pair<int, int>> currents;
    vector<pair<int, int>> pawns;
    vector<pair<int, int>> goals;
    int opt = 0;
    int boulderDrifts = 0;
    int optPaths = 0;
    string solution;
    double quality = 0.0;
};

static inline uint32_t stepRiverQuarry(
    uint32_t state,
    int S,
    const uint8_t* walls,
    const int8_t* currDirAt,
    int dir,
    bool* didPushOut = nullptr,
    bool* didDriftOut = nullptr,
    bool* boulderDriftedOut = nullptr
) {
    constexpr int P = 3;
    int pos[3], ord[3], mid[4]; // mid[0..2] = pawns, mid[3] = boulder
    for (int i = 0; i < P; i++) { pos[i] = (state >> (5 * i)) & 31; ord[i] = i; }
    int bpos = (state >> 15) & 31;
    bool bMoved = false;

    int dr = DR[dir], dc = DC[dir];
    for (int i = 1; i < P; i++) {
        int id = ord[i], pi = (pos[id] / S) * dr + (pos[id] % S) * dc;
        int j = i - 1;
        while (j >= 0 && ((pos[ord[j]] / S) * dr + (pos[ord[j]] % S) * dc) < pi) {
            ord[j + 1] = ord[j]; j--;
        }
        ord[j + 1] = id;
    }

    uint8_t occ[32] = {0};
    for (int k = 0; k < P; k++) {
        int i = ord[k];
        int r = pos[i] / S, c = pos[i] % S;
        int nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
            int np = nr * S + nc;
            if (!walls[np] && !occ[np]) {
                if (np == bpos) {
                    int br = nr + dr, bc = nc + dc;
                    if (!bMoved && br >= 0 && br < S && bc >= 0 && bc < S) {
                        int bnp = br * S + bc;
                        if (!walls[bnp] && !occ[bnp]) {
                            bpos = bnp;
                            bMoved = true;
                            r = nr; c = nc;
                        }
                    }
                } else {
                    r = nr; c = nc;
                }
            }
        }
        int fp = r * S + c;
        occ[fp] = 1;
        mid[i] = fp;
    }
    mid[3] = bpos;

    // Phase 2: Simultaneous 1-cell water current drift for all 3 dots AND the boulder (4 entities)
    int target[4];
    uint8_t canDrift[4] = {0, 0, 0, 0};
    for (int i = 0; i < 4; i++) {
        int cd = currDirAt[mid[i]];
        if (cd < 0) {
            target[i] = mid[i];
        } else {
            int nr = mid[i] / S + DR[cd], nc = mid[i] % S + DC[cd];
            if (nr < 0 || nr >= S || nc < 0 || nc >= S || walls[nr * S + nc]) {
                target[i] = mid[i];
            } else {
                target[i] = nr * S + nc;
                canDrift[i] = 1;
            }
        }
    }

    bool changed = true;
    while (changed) {
        changed = false;
        uint8_t statOcc[32] = {0};
        uint8_t tCount[32] = {0};
        for (int i = 0; i < 4; i++) {
            if (!canDrift[i]) statOcc[mid[i]] = 1;
            else tCount[target[i]]++;
        }
        for (int i = 0; i < 4; i++) {
            if (!canDrift[i]) continue;
            for (int j = i + 1; j < 4; j++) {
                if (canDrift[j] && target[i] == mid[j] && target[j] == mid[i]) {
                    canDrift[i] = 0; canDrift[j] = 0; changed = true;
                }
            }
        }
        if (changed) continue;
        for (int i = 0; i < 4; i++) {
            if (canDrift[i] && (statOcc[target[i]] || tCount[target[i]] > 1)) {
                canDrift[i] = 0; changed = true;
            }
        }
    }

    bool anyDrift = false;
    uint32_t res = 0;
    for (int i = 0; i < 4; i++) {
        int fp = canDrift[i] ? target[i] : mid[i];
        if (canDrift[i]) anyDrift = true;
        res |= (uint32_t(fp) << (5 * i));
    }
    if (didPushOut) *didPushOut = bMoved;
    if (didDriftOut) *didDriftOut = anyDrift;
    if (boulderDriftedOut) *boulderDriftedOut = (canDrift[3] != 0);
    return res;
}

static inline bool solvableMinesOnlyWithin(
    const uint8_t* walls,
    int S,
    uint32_t startState,
    uint32_t goalPawnsKey,
    int maxDepth
) {
    uint32_t pMask = (1u << 15) - 1u;
    if ((startState & pMask) == goalPawnsKey) return true;
    int8_t noCurr[32];
    memset(noCurr, -1, sizeof(noCurr));
    unordered_set<uint32_t> vis;
    vis.reserve(4096);
    vis.insert(startState);
    vector<pair<uint32_t, int>> q;
    q.reserve(4096);
    q.push_back({startState, 0});
    size_t qh = 0;
    while (qh < q.size()) {
        auto [u, d] = q[qh++];
        if (d >= maxDepth) continue;
        for (int dir = 0; dir < 4; dir++) {
            uint32_t v = stepRiverQuarry(u, S, walls, noCurr, dir);
            if ((v & pMask) == goalPawnsKey) return true;
            if (v != u && vis.insert(v).second) {
                if (vis.size() > 60000) return true;
                q.push_back({v, d + 1});
            }
        }
    }
    return false;
}

static inline bool solvableTideOnlyWithin(
    const uint8_t* walls,
    const int8_t* currDirAt,
    int S,
    uint32_t startPawnsKey,
    uint32_t goalPawnsKey,
    int maxDepth
) {
    // Put dummy boulder off-board at cell 31 (never hit) — clean reuse!
    uint32_t startState = startPawnsKey | (31u << 15);
    uint32_t pMask = (1u << 15) - 1u;
    if (startPawnsKey == goalPawnsKey) return true;
    unordered_set<uint32_t> vis;
    vis.reserve(4096);
    vis.insert(startPawnsKey);
    vector<pair<uint32_t, int>> q;
    q.reserve(4096);
    q.push_back({startState, 0});
    size_t qh = 0;
    while (qh < q.size()) {
        auto [u, d] = q[qh++];
        if (d >= maxDepth) continue;
        for (int dir = 0; dir < 4; dir++) {
            uint32_t v = stepRiverQuarry(u, S, walls, currDirAt, dir);
            uint32_t vp = v & pMask;
            if (vp == goalPawnsKey) return true;
            if (vp != (u & pMask) && vis.insert(vp).second) {
                if (vis.size() > 60000) return true;
                q.push_back({vp | (31u << 15), d + 1});
            }
        }
    }
    return false;
}

static vector<RiverQuarryLevel> generateRiverQuarry(int targetCount, int maxAttempts, uint64_t seed) {
    mt19937_64 rng(seed);
    constexpr int S = 5, N = 25;
    uint32_t pMask = (1u << 15) - 1u;
    vector<RiverQuarryLevel> pool;
    unordered_set<string> seenSigs;

    for (int attempt = 0; attempt < maxAttempts && (int)pool.size() < targetCount * 3; attempt++) {
        int nWalls = 2 + (int)(rng() % 3); // 2..4
        int nCurr = 2 + (int)(rng() % 2);  // 2..3

        vector<int> cells(N);
        iota(cells.begin(), cells.end(), 0);
        shuffle(cells.begin(), cells.end(), rng);

        uint8_t walls[32] = {0};
        vector<int> wallList;
        for (int i = 0; i < nWalls; i++) { walls[cells[i]] = 1; wallList.push_back(cells[i]); }
        if (!isConnected(walls, S, N - nWalls)) continue;

        vector<int> openCells;
        for (int i = 0; i < N; i++) if (!walls[i]) openCells.push_back(i);
        if ((int)openCells.size() < nCurr + 6) continue;
        shuffle(openCells.begin(), openCells.end(), rng);

        int8_t currDir[32];
        memset(currDir, -1, sizeof(currDir));
        vector<pair<int, int>> currList;
        for (int cell : openCells) {
            if ((int)currList.size() >= nCurr) break;
            int r = cell / S, c = cell % S;
            vector<int> vdirs;
            for (int d = 0; d < 4; d++) {
                int nr = r + DR[d], nc = c + DC[d];
                if (nr >= 0 && nr < S && nc >= 0 && nc < S && !walls[nr * S + nc]) vdirs.push_back(d);
            }
            if (vdirs.empty()) continue;
            int cd = vdirs[rng() % vdirs.size()];
            currDir[cell] = (int8_t)cd;
            currList.push_back({cell, cd});
        }
        if ((int)currList.size() < 2) continue;

        vector<int> nonCurrOpen;
        for (int c : openCells) if (currDir[c] < 0) nonCurrOpen.push_back(c);
        if ((int)nonCurrOpen.size() < 6) continue;
        shuffle(nonCurrOpen.begin(), nonCurrOpen.end(), rng);

        int startPos[3] = {nonCurrOpen[0], nonCurrOpen[1], nonCurrOpen[2]};
        int startBoulder = nonCurrOpen[3];
        int br = startBoulder / S, bc = startBoulder % S;
        bool hFree = (bc > 0 && !walls[br * S + (bc - 1)]) && (bc + 1 < S && !walls[br * S + (bc + 1)]);
        bool vFree = (br > 0 && !walls[(br - 1) * S + bc]) && (br + 1 < S && !walls[(br + 1) * S + bc]);
        if (!hFree && !vFree) continue;

        uint32_t startPawnsKey = uint32_t(startPos[0]) | (uint32_t(startPos[1]) << 5) | (uint32_t(startPos[2]) << 10);
        uint32_t startState = startPawnsKey | (uint32_t(startBoulder) << 15);

        unordered_map<uint32_t, int> dist, pdir, paths, pushCnt, driftCnt, bDriftCnt;
        unordered_map<uint32_t, uint32_t> parent;
        dist.reserve(16384); parent.reserve(16384); pdir.reserve(16384);
        paths.reserve(16384); pushCnt.reserve(16384); driftCnt.reserve(16384); bDriftCnt.reserve(16384);

        vector<uint32_t> q;
        q.reserve(16384);
        dist[startState] = 0; paths[startState] = 1;
        pushCnt[startState] = 0; driftCnt[startState] = 0; bDriftCnt[startState] = 0;
        q.push_back(startState);

        size_t qh = 0;
        while (qh < q.size() && (int)dist.size() < 30000) {
            uint32_t u = q[qh++];
            int d = dist[u];
            if (d >= 13) continue;
            int pu = paths[u], psh = pushCnt[u], drf = driftCnt[u], bdr = bDriftCnt[u];
            for (int dir = 0; dir < 4; dir++) {
                bool pushed = false, drifted = false, bDrifted = false;
                uint32_t v = stepRiverQuarry(u, S, walls, currDir, dir, &pushed, &drifted, &bDrifted);
                if (v == u) continue;
                int np = psh + (pushed ? 1 : 0);
                int nd = drf + (drifted ? 1 : 0);
                int nb = bdr + (bDrifted ? 1 : 0);
                auto it = dist.find(v);
                if (it == dist.end()) {
                    dist[v] = d + 1; parent[v] = u; pdir[v] = dir; paths[v] = pu;
                    pushCnt[v] = np; driftCnt[v] = nd; bDriftCnt[v] = nb;
                    q.push_back(v);
                } else if (it->second == d + 1) {
                    paths[v] = min(99, paths[v] + pu);
                    if (nb > bDriftCnt[v] || (nb == bDriftCnt[v] && np + nd > pushCnt[v] + driftCnt[v])) {
                        pushCnt[v] = np; driftCnt[v] = nd; bDriftCnt[v] = nb;
                        parent[v] = u; pdir[v] = dir;
                    }
                }
            }
        }

        unordered_map<uint32_t, int> minDistForPawns;
        unordered_map<uint32_t, uint32_t> bestStateForPawns;
        unordered_map<uint32_t, int> totalPathsForPawns;
        for (const auto& [st, d] : dist) {
            if (d < 6 || d > 13) continue;
            uint32_t pk = st & pMask;
            auto it = minDistForPawns.find(pk);
            if (it == minDistForPawns.end() || d < it->second) {
                minDistForPawns[pk] = d;
                bestStateForPawns[pk] = st;
                totalPathsForPawns[pk] = paths[st];
            } else if (d == it->second) {
                totalPathsForPawns[pk] = min(99, totalPathsForPawns[pk] + paths[st]);
                if (bDriftCnt[st] > bDriftCnt[bestStateForPawns[pk]]) bestStateForPawns[pk] = st;
            }
        }

        uint8_t frozenWalls[32];
        memcpy(frozenWalls, walls, 32);
        frozenWalls[startBoulder] = 1;

        RiverQuarryLevel bestCand;
        bool found = false;
        vector<pair<uint32_t, int>> cands(minDistForPawns.begin(), minDistForPawns.end());
        shuffle(cands.begin(), cands.end(), rng);
        int checked = 0;

        for (const auto& [goalKey, opt] : cands) {
            if (checked >= 35) break;
            uint32_t endSt = bestStateForPawns[goalKey];
            if (pushCnt[endSt] < 1 || driftCnt[endSt] < 1) continue;

            bool goalBad = false;
            int alreadyOnGoal = 0;
            bool goalOnStartB = false;
            int gpos[3];
            for (int i = 0; i < 3; i++) {
                gpos[i] = (goalKey >> (5 * i)) & 31;
                if (currDir[gpos[i]] >= 0) { goalBad = true; break; }
                if (gpos[i] == startPos[i]) alreadyOnGoal++;
                if (gpos[i] == startBoulder) goalOnStartB = true;
            }
            if (goalBad || alreadyOnGoal > 1) continue;
            checked++;

            // Triple ablation:
            // 1. Removing currents (Mines only) must NOT solve in <= opt
            if (solvableMinesOnlyWithin(walls, S, startState, goalKey, opt)) continue;
            // 2. Removing boulder (Tide Pool only) must NOT solve in <= opt
            if (solvableTideOnlyWithin(walls, currDir, S, startPawnsKey, goalKey, opt)) continue;
            // 3. Freezing boulder as wall (Tide Pool with static boulder) must NOT solve in <= opt
            if (!goalOnStartB && solvableTideOnlyWithin(frozenWalls, currDir, S, startPawnsKey, goalKey, opt)) continue;

            string sol;
            uint32_t cur = endSt;
            while (cur != startState) {
                sol.push_back(DCH[pdir[cur]]);
                cur = parent[cur];
            }
            reverse(sol.begin(), sol.end());

            int dirMask = 0;
            for (char ch : sol) dirMask |= (ch == 'U' ? 1 : ch == 'D' ? 2 : ch == 'L' ? 4 : 8);
            if (__builtin_popcount(dirMask) < 3) continue;

            int op = totalPathsForPawns[goalKey];
            int bd = bDriftCnt[endSt];
            double qscore = opt * 2.1 + bd * 6.0 + min(pushCnt[endSt], 3) * 2.0 + (op == 1 ? 6.0 : (op == 2 ? 2.0 : 0.0)) - alreadyOnGoal * 3.0;
            if (!found || qscore > bestCand.quality) {
                found = true;
                bestCand.walls = wallList;
                sort(bestCand.walls.begin(), bestCand.walls.end());
                bestCand.boulders = {startBoulder};
                bestCand.currents = currList;
                sort(bestCand.currents.begin(), bestCand.currents.end());
                bestCand.pawns = {{0, startPos[0]}, {1, startPos[1]}, {2, startPos[2]}};
                bestCand.goals = {{0, gpos[0]}, {1, gpos[1]}, {2, gpos[2]}};
                bestCand.opt = opt;
                bestCand.boulderDrifts = bd;
                bestCand.optPaths = op;
                bestCand.solution = sol;
                bestCand.quality = qscore;
            }
        }

        if (found) {
            string sig = to_string(bestCand.opt) + "|" + to_string(startBoulder) + "|";
            for (int w : bestCand.walls) sig += to_string(w) + ",";
            sig += "|";
            for (auto [c, d] : bestCand.currents) sig += to_string(c) + ":" + to_string(d) + ",";
            if (seenSigs.insert(sig).second) pool.push_back(bestCand);
        }
    }

    map<int, vector<RiverQuarryLevel>> byOpt;
    for (auto& lv : pool) byOpt[lv.opt].push_back(lv);
    for (auto& [k, vec] : byOpt) {
        sort(vec.begin(), vec.end(), [](const RiverQuarryLevel& a, const RiverQuarryLevel& b) { return a.quality > b.quality; });
    }
    vector<RiverQuarryLevel> selected;
    size_t round = 0;
    while ((int)selected.size() < targetCount) {
        bool added = false;
        for (auto& [k, vec] : byOpt) {
            if (round < vec.size() && (int)selected.size() < targetCount) { selected.push_back(vec[round]); added = true; }
        }
        if (!added) break;
        round++;
    }
    sort(selected.begin(), selected.end(), [](const RiverQuarryLevel& a, const RiverQuarryLevel& b) {
        return a.opt != b.opt ? a.opt < b.opt : a.quality > b.quality;
    });
    int uniq = 0, bdrCnt = 0;
    for (const auto& lv : selected) { if (lv.optPaths == 1) uniq++; if (lv.boulderDrifts > 0) bdrCnt++; }
    cout << "[River Quarry] Mines+TidePool: got " << selected.size() << "/" << targetCount
         << " (opt " << (selected.empty() ? 0 : selected.front().opt) << ".."
         << (selected.empty() ? 0 : selected.back().opt) << ", unique=" << uniq << ", boulderDrifted=" << bdrCnt << ")\n";
    return selected;
}

// ============================================================================
// HYBRID 3: DUSTY RUINS (Desert + Temple — Neutral ○ Dot + Crumbling Bricks!)
// 5x5, 3 colored + 1 neutral ○ (20 bits) + cmask (<=3 bits at offset 20) = 23 bits!
// ============================================================================

struct DustyRuinsLevel {
    int size = 5;
    vector<int> walls;
    vector<int> cracked;
    vector<pair<int, int>> pawns;
    vector<pair<int, int>> goals;
    int opt = 0;
    int neutralBreaks = 0;
    int optPaths = 0;
    string solution;
    double quality = 0.0;
};

static inline uint32_t stepDustyRuins(
    uint32_t state,
    int S,
    const uint8_t* permWalls,
    const int8_t* crackedIdxAt,
    int dir,
    bool* neutralBrokeOut = nullptr
) {
    int pos[4], ord[4], nxt[4];
    for (int i = 0; i < 4; i++) { pos[i] = (state >> (5 * i)) & 31; ord[i] = i; }
    uint32_t cmask = state >> 20;

    int dr = DR[dir], dc = DC[dir];
    for (int i = 1; i < 4; i++) {
        int id = ord[i], pi = (pos[id] / S) * dr + (pos[id] % S) * dc;
        int j = i - 1;
        while (j >= 0 && ((pos[ord[j]] / S) * dr + (pos[ord[j]] % S) * dc) < pi) {
            ord[j + 1] = ord[j]; j--;
        }
        ord[j + 1] = id;
    }

    uint8_t occ[32] = {0};
    uint32_t broken = 0;
    bool nBroke = false;
    for (int k = 0; k < 4; k++) {
        int i = ord[k];
        int r = pos[i] / S, c = pos[i] % S;
        int nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
            int np = nr * S + nc;
            int ci = crackedIdxAt[np];
            if (ci >= 0 && ((cmask >> ci) & 1u)) {
                broken |= (1u << ci);
                if (i == 3) nBroke = true;
            } else if (!permWalls[np] && !occ[np]) {
                r = nr; c = nc;
            }
        }
        int fp = r * S + c;
        occ[fp] = 1;
        nxt[i] = fp;
    }
    if (neutralBrokeOut) *neutralBrokeOut = nBroke;
    uint32_t res = (cmask & ~broken) << 20;
    for (int i = 0; i < 4; i++) res |= (uint32_t(nxt[i]) << (5 * i));
    return res;
}

static inline bool solvableCracked3Within(
    const uint8_t* permWalls,
    const int8_t* crackedIdxAt,
    int S,
    uint32_t startState3,
    uint32_t goalKey3,
    int maxDepth
) {
    uint32_t pMask = (1u << 15) - 1u;
    if ((startState3 & pMask) == goalKey3) return true;
    unordered_set<uint32_t> vis;
    vis.reserve(4096);
    vis.insert(startState3);
    vector<pair<uint32_t, int>> q;
    q.reserve(4096);
    q.push_back({startState3, 0});
    size_t qh = 0;
    int pos[3], ord[3], nxt[3];
    uint8_t occ[32];

    while (qh < q.size()) {
        auto [u, d] = q[qh++];
        if (d >= maxDepth) continue;
        for (int i = 0; i < 3; i++) pos[i] = (u >> (5 * i)) & 31;
        uint32_t cmask = u >> 15;
        for (int dir = 0; dir < 4; dir++) {
            int dr = DR[dir], dc = DC[dir];
            for (int i = 0; i < 3; i++) ord[i] = i;
            for (int i = 1; i < 3; i++) {
                int id = ord[i], pi = (pos[id] / S) * dr + (pos[id] % S) * dc;
                int j = i - 1;
                while (j >= 0 && ((pos[ord[j]] / S) * dr + (pos[ord[j]] % S) * dc) < pi) {
                    ord[j + 1] = ord[j]; j--;
                }
                ord[j + 1] = id;
            }
            memset(occ, 0, 32);
            uint32_t broken = 0;
            for (int k = 0; k < 3; k++) {
                int i = ord[k];
                int r = pos[i] / S, c = pos[i] % S;
                int nr = r + dr, nc = c + dc;
                if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
                    int np = nr * S + nc;
                    int ci = crackedIdxAt[np];
                    if (ci >= 0 && ((cmask >> ci) & 1u)) broken |= (1u << ci);
                    else if (!permWalls[np] && !occ[np]) { r = nr; c = nc; }
                }
                int fp = r * S + c;
                occ[fp] = 1;
                nxt[i] = fp;
            }
            uint32_t v = (cmask & ~broken) << 15;
            for (int i = 0; i < 3; i++) v |= (uint32_t(nxt[i]) << (5 * i));
            if ((v & pMask) == goalKey3) return true;
            if (v != u && vis.insert(v).second) {
                if (vis.size() > 60000) return true;
                q.push_back({v, d + 1});
            }
        }
    }
    return false;
}

static vector<DustyRuinsLevel> generateDustyRuins(int targetCount, int maxAttempts, uint64_t seed) {
    mt19937_64 rng(seed);
    constexpr int S = 5, N = 25;
    uint32_t colMask = (1u << 15) - 1u;
    vector<DustyRuinsLevel> pool;
    unordered_set<string> seenSigs;

    for (int attempt = 0; attempt < maxAttempts && (int)pool.size() < targetCount * 3; attempt++) {
        int nWalls = 2 + (int)(rng() % 3);   // 2..4
        int nCracked = 2 + (int)(rng() % 2); // 2..3

        vector<int> cells(N);
        iota(cells.begin(), cells.end(), 0);
        shuffle(cells.begin(), cells.end(), rng);

        uint8_t permWalls[32] = {0};
        vector<int> wallList;
        for (int i = 0; i < nWalls; i++) { permWalls[cells[i]] = 1; wallList.push_back(cells[i]); }
        if (!isConnected(permWalls, S, N - nWalls)) continue;

        vector<int> openCells;
        for (int i = 0; i < N; i++) if (!permWalls[i]) openCells.push_back(i);
        if ((int)openCells.size() < nCracked + 6) continue;
        shuffle(openCells.begin(), openCells.end(), rng);

        int8_t crackedIdxAt[32];
        memset(crackedIdxAt, -1, sizeof(crackedIdxAt));
        vector<int> crackedList;
        for (int i = 0; i < nCracked; i++) {
            crackedIdxAt[openCells[i]] = (int8_t)i;
            crackedList.push_back(openCells[i]);
        }

        int startPos[4];
        for (int i = 0; i < 4; i++) startPos[i] = openCells[nCracked + i];
        uint32_t fullCmask = (1u << nCracked) - 1u;
        uint32_t startPawns4 = uint32_t(startPos[0]) | (uint32_t(startPos[1]) << 5) | (uint32_t(startPos[2]) << 10) | (uint32_t(startPos[3]) << 15);
        uint32_t startState = startPawns4 | (fullCmask << 20);

        unordered_map<uint32_t, int> dist, pdir, paths, nBreakCnt;
        unordered_map<uint32_t, uint32_t> parent;
        dist.reserve(16384); parent.reserve(16384); pdir.reserve(16384); paths.reserve(16384); nBreakCnt.reserve(16384);
        vector<uint32_t> q;
        q.reserve(16384);
        dist[startState] = 0; paths[startState] = 1; nBreakCnt[startState] = 0;
        q.push_back(startState);

        size_t qh = 0;
        while (qh < q.size() && (int)dist.size() < 30000) {
            uint32_t u = q[qh++];
            int d = dist[u];
            if (d >= 13) continue;
            int pu = paths[u], nb = nBreakCnt[u];
            for (int dir = 0; dir < 4; dir++) {
                bool nBroke = false;
                uint32_t v = stepDustyRuins(u, S, permWalls, crackedIdxAt, dir, &nBroke);
                if (v == u) continue;
                int nnb = nb + (nBroke ? 1 : 0);
                auto it = dist.find(v);
                if (it == dist.end()) {
                    dist[v] = d + 1; parent[v] = u; pdir[v] = dir; paths[v] = pu; nBreakCnt[v] = nnb;
                    q.push_back(v);
                } else if (it->second == d + 1) {
                    paths[v] = min(99, paths[v] + pu);
                    if (nnb > nBreakCnt[v]) { nBreakCnt[v] = nnb; parent[v] = u; pdir[v] = dir; }
                }
            }
        }

        unordered_map<uint32_t, int> minDistForCol;
        unordered_map<uint32_t, uint32_t> bestStateForCol;
        unordered_map<uint32_t, int> totalPathsForCol;
        for (const auto& [st, d] : dist) {
            if (d < 6 || d > 13) continue;
            uint32_t ck = st & colMask;
            auto it = minDistForCol.find(ck);
            if (it == minDistForCol.end() || d < it->second) {
                minDistForCol[ck] = d;
                bestStateForCol[ck] = st;
                totalPathsForCol[ck] = paths[st];
            } else if (d == it->second) {
                totalPathsForCol[ck] = min(99, totalPathsForCol[ck] + paths[st]);
                if (nBreakCnt[st] > nBreakCnt[bestStateForCol[ck]]) bestStateForCol[ck] = st;
            }
        }

        uint8_t allSolid[32], frozenNeutral[32];
        memcpy(allSolid, permWalls, 32);
        for (int c : crackedList) allSolid[c] = 1;
        memcpy(frozenNeutral, permWalls, 32);
        frozenNeutral[startPos[3]] = 1;

        DustyRuinsLevel bestCand;
        bool found = false;
        vector<pair<uint32_t, int>> cands(minDistForCol.begin(), minDistForCol.end());
        shuffle(cands.begin(), cands.end(), rng);
        int checked = 0;

        uint32_t startState3 = (startPawns4 & colMask) | (fullCmask << 15);

        for (const auto& [goalColKey, opt] : cands) {
            if (checked >= 35) break;
            uint32_t endSt = bestStateForCol[goalColKey];
            int brokenCount = nCracked - __builtin_popcount(endSt >> 20);
            if (brokenCount < 1) continue;

            bool goalBad = false;
            int alreadyOnGoal = 0;
            bool goalOnStartN = false;
            int gpos[3];
            for (int i = 0; i < 3; i++) {
                gpos[i] = (goalColKey >> (5 * i)) & 31;
                if (crackedIdxAt[gpos[i]] >= 0) { goalBad = true; break; }
                if (gpos[i] == startPos[i]) alreadyOnGoal++;
                if (gpos[i] == startPos[3]) goalOnStartN = true;
            }
            if (goalBad || alreadyOnGoal > 1) continue;
            checked++;

            // Quadruple ablation:
            // 1. Removing neutral dot (Temple only) must NOT solve in <= opt
            if (solvableCracked3Within(permWalls, crackedIdxAt, S, startState3, goalColKey, opt)) continue;
            // 2. Freezing neutral dot as static wall must NOT solve in <= opt
            if (!goalOnStartN && solvableCracked3Within(frozenNeutral, crackedIdxAt, S, startState3, goalColKey, opt)) continue;
            // 3. Removing crumbling bricks (Desert only) must NOT solve in <= opt
            if (solvableClassicPlainWithin(permWalls, S, 4, 3, startPawns4, goalColKey, opt)) continue;
            // 4. Making crumbling bricks permanent walls must NOT solve in <= opt
            if (solvableClassicPlainWithin(allSolid, S, 4, 3, startPawns4, goalColKey, opt)) continue;

            string sol;
            uint32_t cur = endSt;
            while (cur != startState) {
                sol.push_back(DCH[pdir[cur]]);
                cur = parent[cur];
            }
            reverse(sol.begin(), sol.end());

            int dirMask = 0;
            for (char ch : sol) dirMask |= (ch == 'U' ? 1 : ch == 'D' ? 2 : ch == 'L' ? 4 : 8);
            if (__builtin_popcount(dirMask) < 3) continue;

            int op = totalPathsForCol[goalColKey];
            int nb = nBreakCnt[endSt];
            double qscore = opt * 2.1 + nb * 5.0 + brokenCount * 2.0 + (op == 1 ? 6.0 : (op == 2 ? 2.0 : 0.0)) - alreadyOnGoal * 3.0;
            if (!found || qscore > bestCand.quality) {
                found = true;
                bestCand.walls = wallList;
                sort(bestCand.walls.begin(), bestCand.walls.end());
                bestCand.cracked = crackedList;
                sort(bestCand.cracked.begin(), bestCand.cracked.end());
                bestCand.pawns = {{0, startPos[0]}, {1, startPos[1]}, {2, startPos[2]}, {-1, startPos[3]}};
                bestCand.goals = {{0, gpos[0]}, {1, gpos[1]}, {2, gpos[2]}};
                bestCand.opt = opt;
                bestCand.neutralBreaks = nb;
                bestCand.optPaths = op;
                bestCand.solution = sol;
                bestCand.quality = qscore;
            }
        }

        if (found) {
            string sig = to_string(bestCand.opt) + "|" + to_string(startPos[3]) + "|";
            for (int w : bestCand.walls) sig += to_string(w) + ",";
            sig += "|";
            for (int c : bestCand.cracked) sig += to_string(c) + ",";
            if (seenSigs.insert(sig).second) pool.push_back(bestCand);
        }
    }

    map<int, vector<DustyRuinsLevel>> byOpt;
    for (auto& lv : pool) byOpt[lv.opt].push_back(lv);
    for (auto& [k, vec] : byOpt) {
        sort(vec.begin(), vec.end(), [](const DustyRuinsLevel& a, const DustyRuinsLevel& b) { return a.quality > b.quality; });
    }
    vector<DustyRuinsLevel> selected;
    size_t round = 0;
    while ((int)selected.size() < targetCount) {
        bool added = false;
        for (auto& [k, vec] : byOpt) {
            if (round < vec.size() && (int)selected.size() < targetCount) { selected.push_back(vec[round]); added = true; }
        }
        if (!added) break;
        round++;
    }
    sort(selected.begin(), selected.end(), [](const DustyRuinsLevel& a, const DustyRuinsLevel& b) {
        return a.opt != b.opt ? a.opt < b.opt : a.quality > b.quality;
    });
    int uniq = 0, nbCnt = 0;
    for (const auto& lv : selected) { if (lv.optPaths == 1) uniq++; if (lv.neutralBreaks > 0) nbCnt++; }
    cout << "[Dusty Ruins] Desert+Temple: got " << selected.size() << "/" << targetCount
         << " (opt " << (selected.empty() ? 0 : selected.front().opt) << ".."
         << (selected.empty() ? 0 : selected.back().opt) << ", unique=" << uniq << ", neutralSmashed=" << nbCnt << ")\n";
    return selected;
}

int main() {
    auto t0 = chrono::steady_clock::now();

    auto overgrown = generateOvergrownRuins(100, 12000, 30404);
    auto river = generateRiverQuarry(100, 12000, 80404);
    auto dusty = generateDustyRuins(100, 12000, 40202);

    {
        ofstream f("/tmp/overgrown_ruins.json");
        f << "{\n  \"id\": 304,\n  \"name\": \"5×5 · Overgrown Ruins\",\n  \"subtitle\": \"4 colors · vines + crumbling bricks\",\n  \"mode\": \"classic\",\n  \"biome\": \"forest\",\n  \"alsoIn\": [\"temple\"],\n  \"levels\": [\n";
        for (size_t i = 0; i < overgrown.size(); i++) {
            const auto& lv = overgrown[i];
            f << "    {\"id\":" << (i + 1) << ",\"size\":5,\"opt\":" << lv.opt << ",\"solution\":\"" << lv.solution << "\",\"walls\":[";
            for (size_t j = 0; j < lv.walls.size(); j++) { if (j) f << ","; f << lv.walls[j]; }
            f << "],\"cracked\":[";
            for (size_t j = 0; j < lv.cracked.size(); j++) { if (j) f << ","; f << lv.cracked[j]; }
            f << "],\"links\":[[0,1]],\"pawns\":[";
            for (size_t j = 0; j < lv.pawns.size(); j++) { if (j) f << ","; f << "[" << lv.pawns[j].first << "," << lv.pawns[j].second << "]"; }
            f << "],\"goals\":[";
            for (size_t j = 0; j < lv.goals.size(); j++) { if (j) f << ","; f << "[" << lv.goals[j].first << "," << lv.goals[j].second << "]"; }
            f << "]}" << (i + 1 < overgrown.size() ? "," : "") << "\n";
        }
        f << "  ]\n}\n";
    }
    {
        ofstream f("/tmp/river_quarry.json");
        f << "{\n  \"id\": 804,\n  \"name\": \"5×5 · River Quarry\",\n  \"subtitle\": \"3 colors · boulders + currents\",\n  \"mode\": \"classic\",\n  \"biome\": \"mines\",\n  \"alsoIn\": [\"tidepool\"],\n  \"levels\": [\n";
        for (size_t i = 0; i < river.size(); i++) {
            const auto& lv = river[i];
            f << "    {\"id\":" << (i + 1) << ",\"size\":5,\"opt\":" << lv.opt << ",\"solution\":\"" << lv.solution << "\",\"walls\":[";
            for (size_t j = 0; j < lv.walls.size(); j++) { if (j) f << ","; f << lv.walls[j]; }
            f << "],\"boulders\":[";
            for (size_t j = 0; j < lv.boulders.size(); j++) { if (j) f << ","; f << lv.boulders[j]; }
            f << "],\"currents\":[";
            for (size_t j = 0; j < lv.currents.size(); j++) { if (j) f << ","; f << "[" << lv.currents[j].first << ",\"" << DCH[lv.currents[j].second] << "\"]"; }
            f << "],\"pawns\":[";
            for (size_t j = 0; j < lv.pawns.size(); j++) { if (j) f << ","; f << "[" << lv.pawns[j].first << "," << lv.pawns[j].second << "]"; }
            f << "],\"goals\":[";
            for (size_t j = 0; j < lv.goals.size(); j++) { if (j) f << ","; f << "[" << lv.goals[j].first << "," << lv.goals[j].second << "]"; }
            f << "]}" << (i + 1 < river.size() ? "," : "") << "\n";
        }
        f << "  ]\n}\n";
    }
    {
        ofstream f("/tmp/dusty_ruins.json");
        f << "{\n  \"id\": 402,\n  \"name\": \"5×5 · Dusty Ruins\",\n  \"subtitle\": \"3 colors + ○ · crumbling bricks\",\n  \"mode\": \"classic\",\n  \"biome\": \"desert\",\n  \"alsoIn\": [\"temple\"],\n  \"levels\": [\n";
        for (size_t i = 0; i < dusty.size(); i++) {
            const auto& lv = dusty[i];
            f << "    {\"id\":" << (i + 1) << ",\"size\":5,\"opt\":" << lv.opt << ",\"solution\":\"" << lv.solution << "\",\"walls\":[";
            for (size_t j = 0; j < lv.walls.size(); j++) { if (j) f << ","; f << lv.walls[j]; }
            f << "],\"cracked\":[";
            for (size_t j = 0; j < lv.cracked.size(); j++) { if (j) f << ","; f << lv.cracked[j]; }
            f << "],\"pawns\":[";
            for (size_t j = 0; j < lv.pawns.size(); j++) { if (j) f << ","; f << "[" << lv.pawns[j].first << "," << lv.pawns[j].second << "]"; }
            f << "],\"goals\":[";
            for (size_t j = 0; j < lv.goals.size(); j++) { if (j) f << ","; f << "[" << lv.goals[j].first << "," << lv.goals[j].second << "]"; }
            f << "]}" << (i + 1 < dusty.size() ? "," : "") << "\n";
        }
        f << "  ]\n}\n";
    }

    auto ms = chrono::duration_cast<chrono::milliseconds>(chrono::steady_clock::now() - t0).count();
    cout << "Done in " << fixed << setprecision(2) << (ms / 1000.0) << "s\n";
    return 0;
}
