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
#include <queue>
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

static inline bool solvablePlainWithin(
    const uint8_t* walls,
    int S,
    int P,
    bool isIce,
    uint32_t startKey,
    uint32_t goalKey,
    int maxDepth
) {
    if (startKey == goalKey) return true;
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
                if (isIce) {
                    while (true) {
                        int nr = r + dr, nc = c + dc;
                        if (nr < 0 || nr >= S || nc < 0 || nc >= S) break;
                        int np = nr * S + nc;
                        if (walls[np] || occ[np]) break;
                        r = nr; c = nc;
                    }
                } else {
                    int nr = r + dr, nc = c + dc;
                    if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
                        int np = nr * S + nc;
                        if (!walls[np] && !occ[np]) { r = nr; c = nc; }
                    }
                }
                int fp = r * S + c;
                occ[fp] = 1;
                nxt[i] = fp;
            }
            uint32_t v = 0;
            for (int i = 0; i < P; i++) v |= (uint32_t(nxt[i]) << (5 * i));
            if (v == goalKey) return true;
            if (v != u && vis.insert(v).second) {
                if (vis.size() > 60000) return true;
                q.push_back({v, d + 1});
            }
        }
    }
    return false;
}

// ============================================================================
// PART 1: MINES — PUSHABLE BOULDERS (Classic 4x4, Classic 5x5, Ice 5x5)
// State: P pawns (5 bits each) + 1 boulder (5 bits at offset 5*P).
// ============================================================================

struct MinesLevel {
    int size = 4;
    bool isIce = false;
    vector<int> walls;
    vector<int> boulders;
    vector<pair<int, int>> pawns;
    vector<pair<int, int>> goals;
    int opt = 0;
    int pushes = 0;
    int optPaths = 0;
    string solution;
    double quality = 0.0;
};

static inline uint32_t stepMines(
    uint32_t state,
    int S,
    int P,
    bool isIce,
    const uint8_t* walls,
    int dir,
    bool* didPushOut = nullptr
) {
    int pos[4], ord[4], nxt[4];
    for (int i = 0; i < P; i++) { pos[i] = (state >> (5 * i)) & 31; ord[i] = i; }
    int bpos = (state >> (5 * P)) & 31;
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
        if (isIce) {
            while (true) {
                int nr = r + dr, nc = c + dc;
                if (nr < 0 || nr >= S || nc < 0 || nc >= S) break;
                int np = nr * S + nc;
                if (walls[np] || occ[np]) break;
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
                    break;
                }
                r = nr; c = nc;
            }
        } else {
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
        }
        int fp = r * S + c;
        occ[fp] = 1;
        nxt[i] = fp;
    }

    if (didPushOut) *didPushOut = bMoved;
    uint32_t res = 0;
    for (int i = 0; i < P; i++) res |= (uint32_t(nxt[i]) << (5 * i));
    res |= (uint32_t(bpos) << (5 * P));
    return res;
}

static vector<MinesLevel> generateMinesBook(
    const string& label,
    int S,
    int P,
    bool isIce,
    int minWalls,
    int maxWalls,
    int minOpt,
    int maxOpt,
    int targetCount,
    int maxAttempts,
    uint64_t seed
) {
    mt19937_64 rng(seed);
    int N = S * S;
    uint32_t pawnMask = (1u << (5 * P)) - 1u;

    vector<MinesLevel> pool;
    unordered_set<string> seenSigs;

    for (int attempt = 0; attempt < maxAttempts && (int)pool.size() < targetCount * 3; attempt++) {
        int nWalls = minWalls + (int)(rng() % (maxWalls - minWalls + 1));
        vector<int> cells(N);
        iota(cells.begin(), cells.end(), 0);
        shuffle(cells.begin(), cells.end(), rng);

        uint8_t walls[32] = {0};
        vector<int> wallList;
        for (int i = 0; i < nWalls; i++) {
            walls[cells[i]] = 1;
            wallList.push_back(cells[i]);
        }
        if (!isConnected(walls, S, N - nWalls)) continue;

        vector<int> openCells;
        for (int i = 0; i < N; i++) if (!walls[i]) openCells.push_back(i);
        if ((int)openCells.size() < P + 4) continue;
        shuffle(openCells.begin(), openCells.end(), rng);

        int startPos[4];
        for (int i = 0; i < P; i++) startPos[i] = openCells[i];
        int startBoulder = openCells[P];
        // Avoid spawning the boulder trapped in a corner with 2 adjacent walls/edges
        int br = startBoulder / S, bc = startBoulder % S;
        bool hFree = (bc > 0 && !walls[br * S + (bc - 1)]) && (bc + 1 < S && !walls[br * S + (bc + 1)]);
        bool vFree = (br > 0 && !walls[(br - 1) * S + bc]) && (br + 1 < S && !walls[(br + 1) * S + bc]);
        if (!hFree && !vFree) continue;

        uint32_t startPawnsKey = 0;
        for (int i = 0; i < P; i++) startPawnsKey |= (uint32_t(startPos[i]) << (5 * i));
        uint32_t startState = startPawnsKey | (uint32_t(startBoulder) << (5 * P));

        unordered_map<uint32_t, int> dist;
        unordered_map<uint32_t, uint32_t> parent;
        unordered_map<uint32_t, int> pdir;
        unordered_map<uint32_t, int> paths;
        unordered_map<uint32_t, int> pushCnt;
        dist.reserve(16384);
        parent.reserve(16384);
        pdir.reserve(16384);
        paths.reserve(16384);
        pushCnt.reserve(16384);

        vector<uint32_t> q;
        q.reserve(16384);
        dist[startState] = 0;
        paths[startState] = 1;
        pushCnt[startState] = 0;
        q.push_back(startState);

        size_t qh = 0;
        int maxNodes = isIce ? 26000 : 32000;
        while (qh < q.size() && (int)dist.size() < maxNodes) {
            uint32_t u = q[qh++];
            int d = dist[u];
            if (d >= maxOpt) continue;
            int pu = paths[u];
            int psh = pushCnt[u];
            for (int dir = 0; dir < 4; dir++) {
                bool pushed = false;
                uint32_t v = stepMines(u, S, P, isIce, walls, dir, &pushed);
                if (v == u) continue;
                int np = psh + (pushed ? 1 : 0);
                auto it = dist.find(v);
                if (it == dist.end()) {
                    dist[v] = d + 1;
                    parent[v] = u;
                    pdir[v] = dir;
                    paths[v] = pu;
                    pushCnt[v] = np;
                    q.push_back(v);
                } else if (it->second == d + 1) {
                    paths[v] = min(99, paths[v] + pu);
                    if (np > pushCnt[v]) {
                        pushCnt[v] = np;
                        parent[v] = u;
                        pdir[v] = dir;
                    }
                }
            }
        }

        int completedDepth = (qh < q.size()) ? dist[q[qh]] : maxOpt;

        // Group by pawn configuration across ALL depths (minimum distance regardless of final boulder cell)
        unordered_map<uint32_t, int> minDistForPawns;
        unordered_map<uint32_t, uint32_t> bestStateForPawns;
        unordered_map<uint32_t, int> totalPathsForPawns;
        for (const auto& [st, d] : dist) {
            if (d > completedDepth) continue;
            uint32_t pk = st & pawnMask;
            auto it = minDistForPawns.find(pk);
            if (it == minDistForPawns.end() || d < it->second) {
                minDistForPawns[pk] = d;
                bestStateForPawns[pk] = st;
                totalPathsForPawns[pk] = paths[st];
            } else if (d == it->second) {
                totalPathsForPawns[pk] = min(99, totalPathsForPawns[pk] + paths[st]);
                if (pushCnt[st] > pushCnt[bestStateForPawns[pk]]) bestStateForPawns[pk] = st;
            }
        }

        MinesLevel bestCand;
        bool found = false;
        vector<pair<uint32_t, int>> cands;
        int effMaxOpt = min(maxOpt, completedDepth);
        for (const auto& [pk, d] : minDistForPawns) {
            if (d >= minOpt && d <= effMaxOpt) cands.emplace_back(pk, d);
        }
        shuffle(cands.begin(), cands.end(), rng);
        int checked = 0;

        uint8_t frozenWalls[32];
        memcpy(frozenWalls, walls, 32);
        frozenWalls[startBoulder] = 1;

        for (const auto& [goalKey, opt] : cands) {
            if (checked >= 40) break;
            uint32_t endSt = bestStateForPawns[goalKey];
            int psh = pushCnt[endSt];
            if (psh < 1) continue;

            int alreadyOnGoal = 0;
            bool goalOnStartBoulder = false;
            int gpos[4];
            for (int i = 0; i < P; i++) {
                gpos[i] = (goalKey >> (5 * i)) & 31;
                if (gpos[i] == startPos[i]) alreadyOnGoal++;
                if (gpos[i] == startBoulder) goalOnStartBoulder = true;
            }
            if (alreadyOnGoal > 1) continue;
            checked++;

            // Ablation 1: removing the boulder must NOT solve in <= opt!
            if (solvablePlainWithin(walls, S, P, isIce, startPawnsKey, goalKey, opt)) continue;
            // Ablation 2: freezing the boulder as a permanent wall must NOT solve in <= opt!
            if (!goalOnStartBoulder && solvablePlainWithin(frozenWalls, S, P, isIce, startPawnsKey, goalKey, opt)) continue;

            string sol;
            uint32_t cur = endSt;
            while (cur != startState) {
                sol.push_back(DCH[pdir[cur]]);
                cur = parent[cur];
            }
            reverse(sol.begin(), sol.end());

            int dirMask = 0;
            for (char ch : sol) {
                if (ch == 'U') dirMask |= 1;
                else if (ch == 'D') dirMask |= 2;
                else if (ch == 'L') dirMask |= 4;
                else if (ch == 'R') dirMask |= 8;
            }
            if (__builtin_popcount(dirMask) < 3) continue;

            int op = totalPathsForPawns[goalKey];
            double qscore = opt * 2.2 + min(psh, 4) * 3.0 + (op == 1 ? 6.0 : (op == 2 ? 2.0 : 0.0)) - alreadyOnGoal * 3.0;
            if (!found || qscore > bestCand.quality) {
                found = true;
                bestCand.size = S;
                bestCand.isIce = isIce;
                bestCand.walls = wallList;
                sort(bestCand.walls.begin(), bestCand.walls.end());
                bestCand.boulders = {startBoulder};
                bestCand.pawns.clear();
                bestCand.goals.clear();
                for (int i = 0; i < P; i++) {
                    bestCand.pawns.push_back({i, startPos[i]});
                    bestCand.goals.push_back({i, gpos[i]});
                }
                bestCand.opt = opt;
                bestCand.pushes = psh;
                bestCand.optPaths = op;
                bestCand.solution = sol;
                bestCand.quality = qscore;
            }
        }

        if (found) {
            string sig = to_string(bestCand.opt) + "|";
            for (int w : bestCand.walls) sig += to_string(w) + ",";
            sig += "|" + to_string(bestCand.boulders[0]) + "|";
            for (auto [c, p] : bestCand.pawns) sig += to_string(p) + ",";
            if (seenSigs.insert(sig).second) pool.push_back(bestCand);
        }
    }

    map<int, vector<MinesLevel>> byOpt;
    for (auto& lv : pool) byOpt[lv.opt].push_back(lv);
    for (auto& [k, vec] : byOpt) {
        sort(vec.begin(), vec.end(), [](const MinesLevel& a, const MinesLevel& b) {
            return a.quality > b.quality;
        });
    }
    vector<MinesLevel> selected;
    selected.reserve(targetCount);
    size_t round = 0;
    while ((int)selected.size() < targetCount) {
        bool added = false;
        for (auto& [k, vec] : byOpt) {
            if (round < vec.size() && (int)selected.size() < targetCount) {
                selected.push_back(vec[round]);
                added = true;
            }
        }
        if (!added) break;
        round++;
    }
    sort(selected.begin(), selected.end(), [](const MinesLevel& a, const MinesLevel& b) {
        if (a.opt != b.opt) return a.opt < b.opt;
        return a.quality > b.quality;
    });

    int uniq = 0;
    for (const auto& lv : selected) if (lv.optPaths == 1) uniq++;
    cout << "[Mines] " << label << ": got " << selected.size() << "/" << targetCount
         << " (opt " << (selected.empty() ? 0 : selected.front().opt) << ".."
         << (selected.empty() ? 0 : selected.back().opt) << ", unique=" << uniq << ")\n";
    return selected;
}

// ============================================================================
// PART 2: FACTORY — TOGGLE SWITCHES & GATES (Classic 4x4, Classic 5x5, Ice 5x5)
// State: P pawns (5 bits each) + 1 bit gateOpen at offset 5*P (starts 0=closed).
// Rule: If any dot moves onto a switch tile (started elsewhere, ended on switch)
//       and NO dot occupies any gate cell at end of move, gateOpen toggles!
// ============================================================================

struct FactoryLevel {
    int size = 4;
    bool isIce = false;
    vector<int> walls;
    vector<int> switches;
    vector<int> gates;
    vector<pair<int, int>> pawns;
    vector<pair<int, int>> goals;
    int opt = 0;
    int toggles = 0;
    int optPaths = 0;
    string solution;
    double quality = 0.0;
};

static inline uint32_t stepFactory(
    uint32_t state,
    int S,
    int P,
    bool isIce,
    const uint8_t* walls,
    const uint8_t* isSwitch,
    const uint8_t* isGate,
    int dir,
    bool* didToggleOut = nullptr
) {
    int pos[4], ord[4], nxt[4];
    for (int i = 0; i < P; i++) { pos[i] = (state >> (5 * i)) & 31; ord[i] = i; }
    uint32_t gateOpen = (state >> (5 * P)) & 1u;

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
    bool hitSwitch = false;
    bool dotInGate = false;

    for (int k = 0; k < P; k++) {
        int i = ord[k];
        int r = pos[i] / S, c = pos[i] % S;
        if (isIce) {
            while (true) {
                int nr = r + dr, nc = c + dc;
                if (nr < 0 || nr >= S || nc < 0 || nc >= S) break;
                int np = nr * S + nc;
                if (walls[np] || (!gateOpen && isGate[np]) || occ[np]) break;
                r = nr; c = nc;
            }
        } else {
            int nr = r + dr, nc = c + dc;
            if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
                int np = nr * S + nc;
                if (!walls[np] && (gateOpen || !isGate[np]) && !occ[np]) {
                    r = nr; c = nc;
                }
            }
        }
        int fp = r * S + c;
        occ[fp] = 1;
        nxt[i] = fp;
        if (fp != pos[i] && isSwitch[fp]) hitSwitch = true;
        if (isGate[fp]) dotInGate = true;
    }

    bool toggled = false;
    uint32_t nextGateOpen = gateOpen;
    if (hitSwitch && !dotInGate) {
        nextGateOpen = gateOpen ^ 1u;
        toggled = true;
    }
    if (didToggleOut) *didToggleOut = toggled;

    uint32_t res = 0;
    for (int i = 0; i < P; i++) res |= (uint32_t(nxt[i]) << (5 * i));
    res |= (nextGateOpen << (5 * P));
    return res;
}

static vector<FactoryLevel> generateFactoryBook(
    const string& label,
    int S,
    int P,
    bool isIce,
    int minWalls,
    int maxWalls,
    int minSwitches,
    int maxSwitches,
    int minGates,
    int maxGates,
    int minOpt,
    int maxOpt,
    int targetCount,
    int maxAttempts,
    uint64_t seed
) {
    mt19937_64 rng(seed);
    int N = S * S;
    uint32_t pawnMask = (1u << (5 * P)) - 1u;

    vector<FactoryLevel> pool;
    unordered_set<string> seenSigs;

    for (int attempt = 0; attempt < maxAttempts && (int)pool.size() < targetCount * 3; attempt++) {
        int nWalls = minWalls + (int)(rng() % (maxWalls - minWalls + 1));
        int nSwitches = minSwitches + (int)(rng() % (maxSwitches - minSwitches + 1));
        int nGates = minGates + (int)(rng() % (maxGates - minGates + 1));

        vector<int> cells(N);
        iota(cells.begin(), cells.end(), 0);
        shuffle(cells.begin(), cells.end(), rng);

        uint8_t walls[32] = {0};
        vector<int> wallList;
        for (int i = 0; i < nWalls; i++) {
            walls[cells[i]] = 1;
            wallList.push_back(cells[i]);
        }
        if (!isConnected(walls, S, N - nWalls)) continue;

        vector<int> openCells;
        for (int i = 0; i < N; i++) if (!walls[i]) openCells.push_back(i);
        if ((int)openCells.size() < P + nSwitches + nGates + 3) continue;
        shuffle(openCells.begin(), openCells.end(), rng);

        uint8_t isSwitch[32] = {0};
        uint8_t isGate[32] = {0};
        vector<int> swList, gateList;
        int idx = 0;
        for (int i = 0; i < nSwitches; i++) {
            int c = openCells[idx++];
            isSwitch[c] = 1;
            swList.push_back(c);
        }
        for (int i = 0; i < nGates; i++) {
            int c = openCells[idx++];
            isGate[c] = 1;
            gateList.push_back(c);
        }

        // Start pawns must not start inside a closed gate (or on a switch)
        int startPos[4];
        uint32_t startPawnsKey = 0;
        for (int i = 0; i < P; i++) {
            startPos[i] = openCells[idx++];
            startPawnsKey |= (uint32_t(startPos[i]) << (5 * i));
        }
        uint32_t startState = startPawnsKey; // gateOpen = 0 (closed)

        unordered_map<uint32_t, int> dist;
        unordered_map<uint32_t, uint32_t> parent;
        unordered_map<uint32_t, int> pdir;
        unordered_map<uint32_t, int> paths;
        unordered_map<uint32_t, int> togCnt;
        dist.reserve(16384);
        parent.reserve(16384);
        pdir.reserve(16384);
        paths.reserve(16384);
        togCnt.reserve(16384);

        vector<uint32_t> q;
        q.reserve(16384);
        dist[startState] = 0;
        paths[startState] = 1;
        togCnt[startState] = 0;
        q.push_back(startState);

        size_t qh = 0;
        int maxNodes = isIce ? 26000 : 32000;
        while (qh < q.size() && (int)dist.size() < maxNodes) {
            uint32_t u = q[qh++];
            int d = dist[u];
            if (d >= maxOpt) continue;
            int pu = paths[u];
            int tc = togCnt[u];
            for (int dir = 0; dir < 4; dir++) {
                bool toggled = false;
                uint32_t v = stepFactory(u, S, P, isIce, walls, isSwitch, isGate, dir, &toggled);
                if (v == u) continue;
                int nt = tc + (toggled ? 1 : 0);
                auto it = dist.find(v);
                if (it == dist.end()) {
                    dist[v] = d + 1;
                    parent[v] = u;
                    pdir[v] = dir;
                    paths[v] = pu;
                    togCnt[v] = nt;
                    q.push_back(v);
                } else if (it->second == d + 1) {
                    paths[v] = min(99, paths[v] + pu);
                    if (nt > togCnt[v]) {
                        togCnt[v] = nt;
                        parent[v] = u;
                        pdir[v] = dir;
                    }
                }
            }
        }

        int completedDepth = (qh < q.size()) ? dist[q[qh]] : maxOpt;

        unordered_map<uint32_t, int> minDistForPawns;
        unordered_map<uint32_t, uint32_t> bestStateForPawns;
        unordered_map<uint32_t, int> totalPathsForPawns;
        for (const auto& [st, d] : dist) {
            if (d > completedDepth) continue;
            uint32_t pk = st & pawnMask;
            auto it = minDistForPawns.find(pk);
            if (it == minDistForPawns.end() || d < it->second) {
                minDistForPawns[pk] = d;
                bestStateForPawns[pk] = st;
                totalPathsForPawns[pk] = paths[st];
            } else if (d == it->second) {
                totalPathsForPawns[pk] = min(99, totalPathsForPawns[pk] + paths[st]);
                if (togCnt[st] > togCnt[bestStateForPawns[pk]]) bestStateForPawns[pk] = st;
            }
        }

        FactoryLevel bestCand;
        bool found = false;
        vector<pair<uint32_t, int>> cands;
        int effMaxOpt = min(maxOpt, completedDepth);
        for (const auto& [pk, d] : minDistForPawns) {
            if (d >= minOpt && d <= effMaxOpt) cands.emplace_back(pk, d);
        }
        shuffle(cands.begin(), cands.end(), rng);
        int checked = 0;

        uint8_t closedWalls[32];
        memcpy(closedWalls, walls, 32);
        for (int g : gateList) closedWalls[g] = 1;

        for (const auto& [goalKey, opt] : cands) {
            if (checked >= 40) break;
            uint32_t endSt = bestStateForPawns[goalKey];
            int tc = togCnt[endSt];
            if (tc < 1) continue;

            // Keep goals off switch and gate cells for ultra-clean visual clarity
            bool goalConflict = false;
            int alreadyOnGoal = 0;
            int gpos[4];
            for (int i = 0; i < P; i++) {
                gpos[i] = (goalKey >> (5 * i)) & 31;
                if (isSwitch[gpos[i]] || isGate[gpos[i]]) { goalConflict = true; break; }
                if (gpos[i] == startPos[i]) alreadyOnGoal++;
            }
            if (goalConflict || alreadyOnGoal > 1) continue;
            checked++;

            // Ablation 1: Gates ALWAYS OPEN (plain floor) must NOT solve in <= opt!
            if (solvablePlainWithin(walls, S, P, isIce, startPawnsKey, goalKey, opt)) continue;
            // Ablation 2: Gates ALWAYS CLOSED (permanent walls) must NOT solve in <= opt!
            if (solvablePlainWithin(closedWalls, S, P, isIce, startPawnsKey, goalKey, opt)) continue;

            string sol;
            uint32_t cur = endSt;
            while (cur != startState) {
                sol.push_back(DCH[pdir[cur]]);
                cur = parent[cur];
            }
            reverse(sol.begin(), sol.end());

            int dirMask = 0;
            for (char ch : sol) {
                if (ch == 'U') dirMask |= 1;
                else if (ch == 'D') dirMask |= 2;
                else if (ch == 'L') dirMask |= 4;
                else if (ch == 'R') dirMask |= 8;
            }
            if (__builtin_popcount(dirMask) < 3) continue;

            int op = totalPathsForPawns[goalKey];
            double qscore = opt * 2.2 + min(tc, 4) * 3.0 + (op == 1 ? 6.0 : (op == 2 ? 2.0 : 0.0)) - alreadyOnGoal * 3.0;
            if (!found || qscore > bestCand.quality) {
                found = true;
                bestCand.size = S;
                bestCand.isIce = isIce;
                bestCand.walls = wallList;
                sort(bestCand.walls.begin(), bestCand.walls.end());
                bestCand.switches = swList;
                sort(bestCand.switches.begin(), bestCand.switches.end());
                bestCand.gates = gateList;
                sort(bestCand.gates.begin(), bestCand.gates.end());
                bestCand.pawns.clear();
                bestCand.goals.clear();
                for (int i = 0; i < P; i++) {
                    bestCand.pawns.push_back({i, startPos[i]});
                    bestCand.goals.push_back({i, gpos[i]});
                }
                bestCand.opt = opt;
                bestCand.toggles = tc;
                bestCand.optPaths = op;
                bestCand.solution = sol;
                bestCand.quality = qscore;
            }
        }

        if (found) {
            string sig = to_string(bestCand.opt) + "|";
            for (int w : bestCand.walls) sig += to_string(w) + ",";
            sig += "|";
            for (int s : bestCand.switches) sig += to_string(s) + ",";
            sig += "|";
            for (int g : bestCand.gates) sig += to_string(g) + ",";
            sig += "|";
            for (auto [c, p] : bestCand.pawns) sig += to_string(p) + ",";
            if (seenSigs.insert(sig).second) pool.push_back(bestCand);
        }
    }

    map<int, vector<FactoryLevel>> byOpt;
    for (auto& lv : pool) byOpt[lv.opt].push_back(lv);
    for (auto& [k, vec] : byOpt) {
        sort(vec.begin(), vec.end(), [](const FactoryLevel& a, const FactoryLevel& b) {
            return a.quality > b.quality;
        });
    }
    vector<FactoryLevel> selected;
    selected.reserve(targetCount);
    size_t round = 0;
    while ((int)selected.size() < targetCount) {
        bool added = false;
        for (auto& [k, vec] : byOpt) {
            if (round < vec.size() && (int)selected.size() < targetCount) {
                selected.push_back(vec[round]);
                added = true;
            }
        }
        if (!added) break;
        round++;
    }
    sort(selected.begin(), selected.end(), [](const FactoryLevel& a, const FactoryLevel& b) {
        if (a.opt != b.opt) return a.opt < b.opt;
        return a.quality > b.quality;
    });

    int uniq = 0;
    for (const auto& lv : selected) if (lv.optPaths == 1) uniq++;
    cout << "[Factory] " << label << ": got " << selected.size() << "/" << targetCount
         << " (opt " << (selected.empty() ? 0 : selected.front().opt) << ".."
         << (selected.empty() ? 0 : selected.back().opt) << ", unique=" << uniq << ")\n";
    return selected;
}

static void writeMinesBookJson(
    ostream& out,
    int id,
    const string& name,
    const string& subtitle,
    const string& mode,
    const string& biome,
    const vector<string>& alsoIn,
    const vector<MinesLevel>& levels
) {
    out << "    {\n";
    out << "      \"id\": " << id << ",\n";
    out << "      \"name\": \"" << name << "\",\n";
    out << "      \"subtitle\": \"" << subtitle << "\",\n";
    out << "      \"mode\": \"" << mode << "\",\n";
    out << "      \"biome\": \"" << biome << "\",\n";
    if (!alsoIn.empty()) {
        out << "      \"alsoIn\": [";
        for (size_t i = 0; i < alsoIn.size(); i++) {
            if (i) out << ", ";
            out << "\"" << alsoIn[i] << "\"";
        }
        out << "],\n";
    }
    out << "      \"levels\": [\n";
    for (size_t i = 0; i < levels.size(); i++) {
        const auto& lv = levels[i];
        out << "        {\"id\":" << (i + 1)
            << ",\"size\":" << lv.size
            << ",\"opt\":" << lv.opt
            << ",\"solution\":\"" << lv.solution << "\""
            << ",\"walls\":[";
        for (size_t j = 0; j < lv.walls.size(); j++) { if (j) out << ","; out << lv.walls[j]; }
        out << "],\"boulders\":[";
        for (size_t j = 0; j < lv.boulders.size(); j++) { if (j) out << ","; out << lv.boulders[j]; }
        out << "],\"pawns\":[";
        for (size_t j = 0; j < lv.pawns.size(); j++) {
            if (j) out << ",";
            out << "[" << lv.pawns[j].first << "," << lv.pawns[j].second << "]";
        }
        out << "],\"goals\":[";
        for (size_t j = 0; j < lv.goals.size(); j++) {
            if (j) out << ",";
            out << "[" << lv.goals[j].first << "," << lv.goals[j].second << "]";
        }
        out << "]}" << (i + 1 < levels.size() ? "," : "") << "\n";
    }
    out << "      ]\n";
    out << "    }";
}

static void writeFactoryBookJson(
    ostream& out,
    int id,
    const string& name,
    const string& subtitle,
    const string& mode,
    const string& biome,
    const vector<string>& alsoIn,
    const vector<FactoryLevel>& levels
) {
    out << "    {\n";
    out << "      \"id\": " << id << ",\n";
    out << "      \"name\": \"" << name << "\",\n";
    out << "      \"subtitle\": \"" << subtitle << "\",\n";
    out << "      \"mode\": \"" << mode << "\",\n";
    out << "      \"biome\": \"" << biome << "\",\n";
    if (!alsoIn.empty()) {
        out << "      \"alsoIn\": [";
        for (size_t i = 0; i < alsoIn.size(); i++) {
            if (i) out << ", ";
            out << "\"" << alsoIn[i] << "\"";
        }
        out << "],\n";
    }
    out << "      \"levels\": [\n";
    for (size_t i = 0; i < levels.size(); i++) {
        const auto& lv = levels[i];
        out << "        {\"id\":" << (i + 1)
            << ",\"size\":" << lv.size
            << ",\"opt\":" << lv.opt
            << ",\"solution\":\"" << lv.solution << "\""
            << ",\"walls\":[";
        for (size_t j = 0; j < lv.walls.size(); j++) { if (j) out << ","; out << lv.walls[j]; }
        out << "],\"switches\":[";
        for (size_t j = 0; j < lv.switches.size(); j++) { if (j) out << ","; out << lv.switches[j]; }
        out << "],\"gates\":[";
        for (size_t j = 0; j < lv.gates.size(); j++) { if (j) out << ","; out << lv.gates[j]; }
        out << "],\"pawns\":[";
        for (size_t j = 0; j < lv.pawns.size(); j++) {
            if (j) out << ",";
            out << "[" << lv.pawns[j].first << "," << lv.pawns[j].second << "]";
        }
        out << "],\"goals\":[";
        for (size_t j = 0; j < lv.goals.size(); j++) {
            if (j) out << ",";
            out << "[" << lv.goals[j].first << "," << lv.goals[j].second << "]";
        }
        out << "]}" << (i + 1 < levels.size() ? "," : "") << "\n";
    }
    out << "      ]\n";
    out << "    }";
}

int main() {
    auto t0 = chrono::steady_clock::now();

    auto mines4 = generateMinesBook("4x4 Boulders", 4, 3, false, 1, 3, 5, 11, 100, 6000, 80101);
    auto mines5 = generateMinesBook("5x5 Boulders", 5, 3, false, 2, 5, 6, 13, 100, 8000, 80202);
    auto minesIce = generateMinesBook("5x5 Ice Quarry", 5, 3, true, 2, 5, 5, 12, 100, 9000, 80303);

    auto fac4 = generateFactoryBook("4x4 Switches", 4, 3, false, 1, 2, 1, 1, 1, 2, 5, 11, 100, 8000, 90101);
    auto fac5 = generateFactoryBook("5x5 Switches", 5, 4, false, 2, 4, 1, 2, 2, 2, 6, 13, 100, 10000, 90202);
    auto facIce = generateFactoryBook("5x5 Cryo Lab", 5, 4, true, 2, 4, 1, 2, 2, 2, 5, 12, 100, 12000, 90303);

    {
        ofstream f("/Users/joshmermelstein/projects/shift/src/data/mines_books.json");
        f << "{\n  \"books\": [\n";
        writeMinesBookJson(f, 801, "4×4 · Boulders", "3 colors · pushable stone", "classic", "mines", {}, mines4);
        f << ",\n";
        writeMinesBookJson(f, 802, "5×5 · Boulders", "3 colors · pushable stone", "classic", "mines", {}, mines5);
        f << "\n  ]\n}\n";
    }
    {
        ofstream f("/Users/joshmermelstein/projects/shift/src/data/factory_books.json");
        f << "{\n  \"books\": [\n";
        writeFactoryBookJson(f, 901, "4×4 · Switches", "3 colors · toggle gates", "classic", "factory", {}, fac4);
        f << ",\n";
        writeFactoryBookJson(f, 902, "5×5 · Switches", "4 colors · toggle gates", "classic", "factory", {}, fac5);
        f << "\n  ]\n}\n";
    }
    {
        ofstream f("/tmp/ice_mines_factory_crossovers.json");
        f << "{\n  \"books\": [\n";
        writeMinesBookJson(f, 803, "5×5 · Ice Quarry", "3 colors · slide & shove", "ice", "ice", {"mines"}, minesIce);
        f << ",\n";
        writeFactoryBookJson(f, 903, "5×5 · Cryo Lab", "4 colors · slide & toggle", "ice", "ice", {"factory"}, facIce);
        f << "\n  ]\n}\n";
    }

    auto ms = chrono::duration_cast<chrono::milliseconds>(chrono::steady_clock::now() - t0).count();
    cout << "Done in " << fixed << setprecision(2) << (ms / 1000.0) << "s\n";
    return 0;
}
