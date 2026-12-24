#include <algorithm>
#include <array>
#include <chrono>
#include <cstdint>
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
                if (vis.size() > 60000) return true; // conservative bailout -> reject candidate
                q.push_back({v, d + 1});
            }
        }
    }
    return false;
}

// ============================================================================
// PART 1: SWAMP — SINKING LILY PADS (Classic 4x4, Classic 5x5, Ice 5x5)
// ============================================================================

struct SwampLevel {
    int size = 4;
    bool isIce = false;
    vector<int> walls;
    vector<int> pads;
    vector<pair<int, int>> pawns;
    vector<pair<int, int>> goals;
    int opt = 0;
    int sunkCount = 0;
    int optPaths = 0;
    string solution;
    double quality = 0.0;
};

static inline uint32_t stepSwamp(
    uint32_t state,
    int S,
    int P,
    bool isIce,
    const uint8_t* permWalls,
    const int8_t* padIdxAtCell,
    const int* padCells,
    int K,
    int dir
) {
    int pos[4], ord[4];
    for (int i = 0; i < P; i++) { pos[i] = (state >> (5 * i)) & 31; ord[i] = i; }
    uint32_t pmask = state >> (5 * P);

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
    int nxt[4];
    uint32_t touchedBits = 0;

    for (int idx = 0; idx < P; idx++) {
        int i = ord[idx];
        int r = pos[i] / S, c = pos[i] % S;
        if (isIce) {
            while (true) {
                int nr = r + dr, nc = c + dc;
                if (nr < 0 || nr >= S || nc < 0 || nc >= S) break;
                int np = nr * S + nc;
                int pi = padIdxAtCell[np];
                bool sunk = (pi >= 0 && !((pmask >> pi) & 1u));
                if (permWalls[np] || sunk || occ[np]) break;
                int cur = r * S + c;
                int cpi = padIdxAtCell[cur];
                if (cpi >= 0 && ((pmask >> cpi) & 1u)) {
                    touchedBits |= (1u << cpi);
                }
                r = nr; c = nc;
            }
        } else {
            int nr = r + dr, nc = c + dc;
            if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
                int np = nr * S + nc;
                int pi = padIdxAtCell[np];
                bool sunk = (pi >= 0 && !((pmask >> pi) & 1u));
                if (!permWalls[np] && !sunk && !occ[np]) {
                    int cur = r * S + c;
                    int cpi = padIdxAtCell[cur];
                    if (cpi >= 0 && ((pmask >> cpi) & 1u)) {
                        touchedBits |= (1u << cpi);
                    }
                    r = nr; c = nc;
                }
            }
        }
        int fp = r * S + c;
        occ[fp] = 1;
        nxt[i] = fp;
    }

    // Any pad occupied at end of move stays afloat until vacated
    for (int j = 0; j < K; j++) {
        if (occ[padCells[j]]) touchedBits &= ~(1u << j);
    }

    uint32_t nextPmask = pmask & ~touchedBits;
    uint32_t res = 0;
    for (int i = 0; i < P; i++) res |= (uint32_t(nxt[i]) << (5 * i));
    res |= (nextPmask << (5 * P));
    return res;
}

static vector<SwampLevel> generateSwampBook(
    const string& label,
    int S,
    int P,
    bool isIce,
    int minWalls,
    int maxWalls,
    int minPads,
    int maxPads,
    int minOpt,
    int maxOpt,
    int targetCount,
    int maxAttempts,
    uint64_t seed
) {
    mt19937_64 rng(seed);
    int N = S * S;
    uint32_t pawnMask = (1u << (5 * P)) - 1u;

    vector<SwampLevel> pool;
    unordered_set<string> seenSigs;

    for (int attempt = 0; attempt < maxAttempts && (int)pool.size() < targetCount * 3; attempt++) {
        int nWalls = minWalls + (int)(rng() % (maxWalls - minWalls + 1));
        int nPads = minPads + (int)(rng() % (maxPads - minPads + 1));

        vector<int> cells(N);
        iota(cells.begin(), cells.end(), 0);
        shuffle(cells.begin(), cells.end(), rng);

        uint8_t permWalls[32] = {0};
        vector<int> wallList;
        for (int i = 0; i < nWalls; i++) {
            permWalls[cells[i]] = 1;
            wallList.push_back(cells[i]);
        }
        if (!isConnected(permWalls, S, N - nWalls)) continue;

        vector<int> openCells;
        for (int i = 0; i < N; i++) if (!permWalls[i]) openCells.push_back(i);
        if ((int)openCells.size() < P + nPads + 3) continue;
        shuffle(openCells.begin(), openCells.end(), rng);

        int8_t padIdxAtCell[32];
        memset(padIdxAtCell, -1, sizeof(padIdxAtCell));
        int padCells[4] = {0, 0, 0, 0};
        vector<int> padList;
        for (int i = 0; i < nPads; i++) {
            padCells[i] = openCells[i];
            padIdxAtCell[openCells[i]] = (int8_t)i;
            padList.push_back(openCells[i]);
        }

        // Start pawns ONLY on plain non-pad floor cells so every lily pad is clearly uncovered at start
        vector<int> startPool;
        for (int cell : openCells) {
            if (padIdxAtCell[cell] < 0) startPool.push_back(cell);
        }
        if ((int)startPool.size() < P + 2) continue;
        shuffle(startPool.begin(), startPool.end(), rng);
        int startPos[4];
        for (int i = 0; i < P; i++) startPos[i] = startPool[i];

        uint32_t fullMask = (1u << nPads) - 1u;
        uint32_t startPawnsKey = 0;
        for (int i = 0; i < P; i++) startPawnsKey |= (uint32_t(startPos[i]) << (5 * i));
        uint32_t startState = startPawnsKey | (fullMask << (5 * P));

        // Forward BFS over (pawns, intactPads)
        unordered_map<uint32_t, int> dist;
        unordered_map<uint32_t, uint32_t> parent;
        unordered_map<uint32_t, int> pdir;
        unordered_map<uint32_t, int> paths;
        dist.reserve(16384);
        parent.reserve(16384);
        pdir.reserve(16384);
        paths.reserve(16384);

        vector<uint32_t> q;
        q.reserve(16384);
        dist[startState] = 0;
        paths[startState] = 1;
        q.push_back(startState);

        size_t qh = 0;
        int maxNodes = isIce ? 26000 : 32000;
        while (qh < q.size() && (int)dist.size() < maxNodes) {
            uint32_t u = q[qh++];
            int d = dist[u];
            if (d >= maxOpt) continue;
            int pu = paths[u];
            for (int dir = 0; dir < 4; dir++) {
                uint32_t v = stepSwamp(u, S, P, isIce, permWalls, padIdxAtCell, padCells, nPads, dir);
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

        int completedDepth = (qh < q.size()) ? dist[q[qh]] : maxOpt;

        // First-hit distance per pawn configuration across ALL depths (regardless of remaining pad mask)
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
                // Prefer state with more sunk pads if tied
                uint32_t curSunk = nPads - __builtin_popcount(st >> (5 * P));
                uint32_t prevSunk = nPads - __builtin_popcount(bestStateForPawns[pk] >> (5 * P));
                if (curSunk > prevSunk) bestStateForPawns[pk] = st;
            }
        }

        // Pick best goal configuration that passes double-ablation
        SwampLevel bestCand;
        bool found = false;

        vector<pair<uint32_t, int>> cands;
        int effMaxOpt = min(maxOpt, completedDepth);
        for (const auto& [pk, d] : minDistForPawns) {
            if (d >= minOpt && d <= effMaxOpt) cands.emplace_back(pk, d);
        }
        shuffle(cands.begin(), cands.end(), rng);
        int checked = 0;

        for (const auto& [goalKey, opt] : cands) {
            if (checked >= 40) break;
            uint32_t endSt = bestStateForPawns[goalKey];
            uint32_t endMask = endSt >> (5 * P);
            int sunkCount = nPads - __builtin_popcount(endMask);
            if (sunkCount < 1) continue; // must sink at least 1 lily pad!

            // Ensure no goal lies on a lily pad and not too many pawns start on their goal
            bool goalOnPad = false;
            int alreadyOnGoal = 0;
            int gpos[4];
            for (int i = 0; i < P; i++) {
                gpos[i] = (goalKey >> (5 * i)) & 31;
                if (padIdxAtCell[gpos[i]] >= 0) { goalOnPad = true; break; }
                if (gpos[i] == startPos[i]) alreadyOnGoal++;
            }
            if (goalOnPad || alreadyOnGoal > 1) continue;

            checked++;

            // Ablation 1: if pads NEVER sink (plain open floor), must NOT solve in <= opt!
            if (solvablePlainWithin(permWalls, S, P, isIce, startPawnsKey, goalKey, opt)) continue;

            // Ablation 2: if pads are ALWAYS blocked (permanent walls), must NOT solve in <= opt!
            uint8_t allBlocked[32];
            memcpy(allBlocked, permWalls, 32);
            bool startOnPad = false;
            for (int i = 0; i < P; i++) if (padIdxAtCell[startPos[i]] >= 0) startOnPad = true;
            if (!startOnPad) {
                for (int j = 0; j < nPads; j++) allBlocked[padCells[j]] = 1;
                if (solvablePlainWithin(allBlocked, S, P, isIce, startPawnsKey, goalKey, opt)) continue;
            }

            // Reconstruct solution
            string sol;
            uint32_t cur = endSt;
            while (cur != startState) {
                sol.push_back(DCH[pdir[cur]]);
                cur = parent[cur];
            }
            reverse(sol.begin(), sol.end());

            // Check no immediate reversals and good direction variety
            int dirMask = 0;
            for (char ch : sol) {
                if (ch == 'U') dirMask |= 1;
                else if (ch == 'D') dirMask |= 2;
                else if (ch == 'L') dirMask |= 4;
                else if (ch == 'R') dirMask |= 8;
            }
            if (__builtin_popcount(dirMask) < 3) continue;

            int op = totalPathsForPawns[goalKey];
            double qscore = opt * 2.5 + sunkCount * 3.0 + (op == 1 ? 6.0 : (op == 2 ? 2.0 : 0.0)) - alreadyOnGoal * 3.0;

            if (!found || qscore > bestCand.quality) {
                found = true;
                bestCand.size = S;
                bestCand.isIce = isIce;
                bestCand.walls = wallList;
                sort(bestCand.walls.begin(), bestCand.walls.end());
                bestCand.pads = padList;
                sort(bestCand.pads.begin(), bestCand.pads.end());
                bestCand.pawns.clear();
                bestCand.goals.clear();
                for (int i = 0; i < P; i++) {
                    bestCand.pawns.push_back({i, startPos[i]});
                    bestCand.goals.push_back({i, gpos[i]});
                }
                bestCand.opt = opt;
                bestCand.sunkCount = sunkCount;
                bestCand.optPaths = op;
                bestCand.solution = sol;
                bestCand.quality = qscore;
            }
        }

        if (found) {
            string sig = to_string(bestCand.opt) + "|";
            for (int w : bestCand.walls) sig += to_string(w) + ",";
            sig += "|";
            for (int pd : bestCand.pads) sig += to_string(pd) + ",";
            sig += "|";
            for (auto [c, p] : bestCand.pawns) sig += to_string(p) + ",";
            if (seenSigs.insert(sig).second) {
                pool.push_back(bestCand);
            }
        }
    }

    // Stratified pick across opt buckets so Level 1 starts approachable and ramps smoothly to Level 100
    map<int, vector<SwampLevel>> byOpt;
    for (auto& lv : pool) byOpt[lv.opt].push_back(lv);
    for (auto& [k, vec] : byOpt) {
        sort(vec.begin(), vec.end(), [](const SwampLevel& a, const SwampLevel& b) {
            return a.quality > b.quality;
        });
    }
    vector<SwampLevel> selected;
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
    sort(selected.begin(), selected.end(), [](const SwampLevel& a, const SwampLevel& b) {
        if (a.opt != b.opt) return a.opt < b.opt;
        return a.quality > b.quality;
    });
    pool = std::move(selected);

    int uniq = 0;
    for (const auto& lv : pool) if (lv.optPaths == 1) uniq++;
    cout << "[Swamp] " << label << ": got " << pool.size() << "/" << targetCount
         << " (opt " << (pool.empty() ? 0 : pool.front().opt) << ".."
         << (pool.empty() ? 0 : pool.back().opt) << ", unique=" << uniq << ")\n";
    return pool;
}

// ============================================================================
// PART 2: TIDE POOL — WATER CURRENTS (Classic 4x4, Classic 5x5, Ice 5x5)
// ============================================================================

struct TideLevel {
    int size = 4;
    bool isIce = false;
    vector<int> walls;
    vector<pair<int, int>> currents; // (cell, dir 0..3)
    vector<pair<int, int>> pawns;
    vector<pair<int, int>> goals;
    int opt = 0;
    int driftMoves = 0;
    int optPaths = 0;
    string solution;
    double quality = 0.0;
};

static inline uint32_t stepTide(
    uint32_t state,
    int S,
    int P,
    bool isIce,
    const uint8_t* walls,
    const int8_t* currDirAtCell,
    int dir,
    bool* didDriftOut = nullptr
) {
    int pos[4], ord[4], mid[4];
    for (int i = 0; i < P; i++) { pos[i] = (state >> (5 * i)) & 31; ord[i] = i; }

    // Phase 1: Normal Classic or Ice swipe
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
        mid[i] = fp;
    }

    // Phase 2: Simultaneous 1-cell water current drift
    int target[4];
    uint8_t canDrift[4] = {0, 0, 0, 0};
    for (int i = 0; i < P; i++) {
        int cd = currDirAtCell[mid[i]];
        if (cd < 0) {
            target[i] = mid[i];
            canDrift[i] = 0;
        } else {
            int nr = mid[i] / S + DR[cd];
            int nc = mid[i] % S + DC[cd];
            if (nr < 0 || nr >= S || nc < 0 || nc >= S || walls[nr * S + nc]) {
                target[i] = mid[i];
                canDrift[i] = 0;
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
        for (int i = 0; i < P; i++) {
            if (!canDrift[i]) statOcc[mid[i]] = 1;
            else tCount[target[i]]++;
        }
        // Check head-on swaps (i -> mid[j] and j -> mid[i])
        for (int i = 0; i < P; i++) {
            if (!canDrift[i]) continue;
            for (int j = i + 1; j < P; j++) {
                if (canDrift[j] && target[i] == mid[j] && target[j] == mid[i]) {
                    canDrift[i] = 0;
                    canDrift[j] = 0;
                    changed = true;
                }
            }
        }
        if (changed) continue;
        for (int i = 0; i < P; i++) {
            if (!canDrift[i]) continue;
            if (statOcc[target[i]] || tCount[target[i]] > 1) {
                canDrift[i] = 0;
                changed = true;
            }
        }
    }

    bool anyDrifted = false;
    uint32_t res = 0;
    for (int i = 0; i < P; i++) {
        int fp = canDrift[i] ? target[i] : mid[i];
        if (canDrift[i]) anyDrifted = true;
        res |= (uint32_t(fp) << (5 * i));
    }
    if (didDriftOut) *didDriftOut = anyDrifted;
    return res;
}

static vector<TideLevel> generateTideBook(
    const string& label,
    int S,
    int P,
    bool isIce,
    int minWalls,
    int maxWalls,
    int minCurr,
    int maxCurr,
    int minOpt,
    int maxOpt,
    int targetCount,
    int maxAttempts,
    uint64_t seed
) {
    mt19937_64 rng(seed);
    int N = S * S;

    vector<TideLevel> pool;
    unordered_set<string> seenSigs;

    for (int attempt = 0; attempt < maxAttempts && (int)pool.size() < targetCount * 3; attempt++) {
        int nWalls = minWalls + (int)(rng() % (maxWalls - minWalls + 1));
        int nCurr = minCurr + (int)(rng() % (maxCurr - minCurr + 1));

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
        if ((int)openCells.size() < P + nCurr + 3) continue;

        // For Ice, prefer placing currents on cells adjacent to a wall or board edge (stopping points!)
        vector<int> currCandidates;
        for (int cell : openCells) {
            int r = cell / S, c = cell % S;
            bool hasExit = false;
            bool nextToStop = (r == 0 || r == S - 1 || c == 0 || c == S - 1);
            for (int d = 0; d < 4; d++) {
                int nr = r + DR[d], nc = c + DC[d];
                if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
                    if (!walls[nr * S + nc]) hasExit = true;
                    else nextToStop = true;
                }
            }
            if (!hasExit) continue;
            if (!isIce || nextToStop || (rng() % 3 == 0)) currCandidates.push_back(cell);
        }
        if ((int)currCandidates.size() < nCurr) continue;
        shuffle(currCandidates.begin(), currCandidates.end(), rng);

        int8_t currDir[32];
        memset(currDir, -1, sizeof(currDir));
        vector<pair<int, int>> currList;
        for (int i = 0; i < nCurr; i++) {
            int cell = currCandidates[i];
            int r = cell / S, c = cell % S;
            vector<int> validDirs;
            for (int d = 0; d < 4; d++) {
                int nr = r + DR[d], nc = c + DC[d];
                if (nr >= 0 && nr < S && nc >= 0 && nc < S && !walls[nr * S + nc]) {
                    validDirs.push_back(d);
                }
            }
            if (validDirs.empty()) continue;
            int chosenDir = validDirs[rng() % validDirs.size()];
            currDir[cell] = (int8_t)chosenDir;
            currList.push_back({cell, chosenDir});
        }
        if ((int)currList.size() < minCurr) continue;

        // Place start pawns on non-current open cells so board starts cleanly at rest
        vector<int> nonCurrOpen;
        for (int cell : openCells) if (currDir[cell] < 0) nonCurrOpen.push_back(cell);
        if ((int)nonCurrOpen.size() < P + 2) continue;
        shuffle(nonCurrOpen.begin(), nonCurrOpen.end(), rng);

        int startPos[4];
        uint32_t startKey = 0;
        for (int i = 0; i < P; i++) {
            startPos[i] = nonCurrOpen[i];
            startKey |= (uint32_t(startPos[i]) << (5 * i));
        }

        unordered_map<uint32_t, int> dist;
        unordered_map<uint32_t, uint32_t> parent;
        unordered_map<uint32_t, int> pdir;
        unordered_map<uint32_t, int> paths;
        unordered_map<uint32_t, int> drifts;
        dist.reserve(16384);
        parent.reserve(16384);
        pdir.reserve(16384);
        paths.reserve(16384);
        drifts.reserve(16384);

        vector<uint32_t> q;
        q.reserve(16384);
        dist[startKey] = 0;
        paths[startKey] = 1;
        drifts[startKey] = 0;
        q.push_back(startKey);

        size_t qh = 0;
        int maxNodes = isIce ? 20000 : 28000;
        while (qh < q.size() && (int)dist.size() < maxNodes) {
            uint32_t u = q[qh++];
            int d = dist[u];
            if (d >= maxOpt) continue;
            int pu = paths[u];
            int du = drifts[u];
            for (int dir = 0; dir < 4; dir++) {
                bool drifted = false;
                uint32_t v = stepTide(u, S, P, isIce, walls, currDir, dir, &drifted);
                if (v == u) continue;
                int nd = du + (drifted ? 1 : 0);
                auto it = dist.find(v);
                if (it == dist.end()) {
                    dist[v] = d + 1;
                    parent[v] = u;
                    pdir[v] = dir;
                    paths[v] = pu;
                    drifts[v] = nd;
                    q.push_back(v);
                } else if (it->second == d + 1) {
                    paths[v] = min(99, paths[v] + pu);
                    if (nd > drifts[v]) {
                        drifts[v] = nd;
                        parent[v] = u;
                        pdir[v] = dir;
                    }
                }
            }
        }

        int completedDepth = (qh < q.size()) ? dist[q[qh]] : maxOpt;
        int effMaxOpt = min(maxOpt, completedDepth);

        TideLevel bestCand;
        bool found = false;

        vector<pair<uint32_t, int>> cands;
        for (const auto& [st, d] : dist) {
            if (d >= minOpt && d <= effMaxOpt && drifts[st] >= 1) {
                cands.push_back({st, d});
            }
        }
        shuffle(cands.begin(), cands.end(), rng);
        int checked = 0;

        for (const auto& [goalKey, opt] : cands) {
            if (checked >= 40) break;
            // Goals must NOT lie on current tiles
            bool goalOnCurr = false;
            int alreadyOnGoal = 0;
            int gpos[4];
            for (int i = 0; i < P; i++) {
                gpos[i] = (goalKey >> (5 * i)) & 31;
                if (currDir[gpos[i]] >= 0) { goalOnCurr = true; break; }
                if (gpos[i] == startPos[i]) alreadyOnGoal++;
            }
            if (goalOnCurr || alreadyOnGoal > 1) continue;

            checked++;

            // Ablation: removing all currents must NOT solve in <= opt moves!
            if (solvablePlainWithin(walls, S, P, isIce, startKey, goalKey, opt)) continue;

            string sol;
            uint32_t cur = goalKey;
            while (cur != startKey) {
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

            int op = paths[goalKey];
            int dm = drifts[goalKey];
            double qscore = opt * 2.4 + min(dm, 4) * 2.5 + (op == 1 ? 6.0 : (op == 2 ? 2.0 : 0.0)) - alreadyOnGoal * 3.0;

            if (!found || qscore > bestCand.quality) {
                found = true;
                bestCand.size = S;
                bestCand.isIce = isIce;
                bestCand.walls = wallList;
                sort(bestCand.walls.begin(), bestCand.walls.end());
                bestCand.currents = currList;
                sort(bestCand.currents.begin(), bestCand.currents.end());
                bestCand.pawns.clear();
                bestCand.goals.clear();
                for (int i = 0; i < P; i++) {
                    bestCand.pawns.push_back({i, startPos[i]});
                    bestCand.goals.push_back({i, gpos[i]});
                }
                bestCand.opt = opt;
                bestCand.driftMoves = dm;
                bestCand.optPaths = op;
                bestCand.solution = sol;
                bestCand.quality = qscore;
            }
        }

        if (found) {
            string sig = to_string(bestCand.opt) + "|";
            for (int w : bestCand.walls) sig += to_string(w) + ",";
            sig += "|";
            for (auto [c, d] : bestCand.currents) sig += to_string(c) + ":" + to_string(d) + ",";
            sig += "|";
            for (auto [c, p] : bestCand.pawns) sig += to_string(p) + ",";
            if (seenSigs.insert(sig).second) {
                pool.push_back(bestCand);
            }
        }
    }

    map<int, vector<TideLevel>> byOpt;
    for (auto& lv : pool) byOpt[lv.opt].push_back(lv);
    for (auto& [k, vec] : byOpt) {
        sort(vec.begin(), vec.end(), [](const TideLevel& a, const TideLevel& b) {
            return a.quality > b.quality;
        });
    }
    vector<TideLevel> selected;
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
    sort(selected.begin(), selected.end(), [](const TideLevel& a, const TideLevel& b) {
        if (a.opt != b.opt) return a.opt < b.opt;
        return a.quality > b.quality;
    });
    pool = std::move(selected);

    int uniq = 0;
    for (const auto& lv : pool) if (lv.optPaths == 1) uniq++;
    cout << "[TidePool] " << label << ": got " << pool.size() << "/" << targetCount
         << " (opt " << (pool.empty() ? 0 : pool.front().opt) << ".."
         << (pool.empty() ? 0 : pool.back().opt) << ", unique=" << uniq << ")\n";
    return pool;
}

static void writeSwampBookJson(
    ostream& out,
    int id,
    const string& name,
    const string& subtitle,
    const string& mode,
    const string& biome,
    const vector<string>& alsoIn,
    const vector<SwampLevel>& levels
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
        out << "],\"pads\":[";
        for (size_t j = 0; j < lv.pads.size(); j++) { if (j) out << ","; out << lv.pads[j]; }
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

static void writeTideBookJson(
    ostream& out,
    int id,
    const string& name,
    const string& subtitle,
    const string& mode,
    const string& biome,
    const vector<string>& alsoIn,
    const vector<TideLevel>& levels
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
        out << "],\"currents\":[";
        for (size_t j = 0; j < lv.currents.size(); j++) {
            if (j) out << ",";
            out << "[" << lv.currents[j].first << ",\"" << DCH[lv.currents[j].second] << "\"]";
        }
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

int main(int argc, char** argv) {
    auto t0 = chrono::steady_clock::now();
    bool swampOnly = (argc > 1 && string(argv[1]) == "--swamp-only");

    auto swamp4 = generateSwampBook("4x4 Lily Pads", 4, 3, false, 1, 3, 2, 3, 5, 11, 100, 7000, 60101);
    auto swamp5 = generateSwampBook("5x5 Lily Pads", 5, 4, false, 2, 5, 2, 4, 6, 13, 100, 9000, 60202);
    auto swampIce = generateSwampBook("5x5 Frozen Marsh", 5, 4, true, 2, 5, 2, 3, 5, 12, 100, 10000, 60303);

    {
        ofstream f("/Users/joshmermelstein/projects/shift/src/data/swamp_books.json");
        f << "{\n  \"books\": [\n";
        writeSwampBookJson(f, 601, "4×4 · Lily Pads", "3 colors · sink to build brakes", "classic", "swamp", {}, swamp4);
        f << ",\n";
        writeSwampBookJson(f, 602, "5×5 · Lily Pads", "4 colors · sink to build brakes", "classic", "swamp", {}, swamp5);
        f << "\n  ]\n}\n";
    }
    if (swampOnly) {
        ofstream f("/tmp/ice_swamp_only.json");
        f << "{\n  \"books\": [\n";
        writeSwampBookJson(f, 603, "5×5 · Frozen Marsh", "4 colors · slide & sink", "ice", "ice", {"swamp"}, swampIce);
        f << "\n  ]\n}\n";
        auto ms = chrono::duration_cast<chrono::milliseconds>(chrono::steady_clock::now() - t0).count();
        cout << "Done (swamp-only) in " << fixed << setprecision(2) << (ms / 1000.0) << "s\n";
        return 0;
    }

    auto tide4 = generateTideBook("4x4 Currents", 4, 3, false, 1, 3, 2, 3, 5, 11, 100, 6000, 70101);
    auto tide5 = generateTideBook("5x5 Currents", 5, 4, false, 2, 5, 2, 4, 6, 13, 100, 7000, 70202);
    auto tideIce = generateTideBook("5x5 Riptide", 5, 4, true, 2, 5, 3, 4, 5, 12, 100, 8000, 70303);

    {
        ofstream f("/Users/joshmermelstein/projects/shift/src/data/tidepool_books.json");
        f << "{\n  \"books\": [\n";
        writeTideBookJson(f, 701, "4×4 · Currents", "3 colors · water drift", "classic", "tidepool", {}, tide4);
        f << ",\n";
        writeTideBookJson(f, 702, "5×5 · Currents", "4 colors · water drift", "classic", "tidepool", {}, tide5);
        f << "\n  ]\n}\n";
    }
    {
        ofstream f("/tmp/ice_swamp_tide_crossovers.json");
        f << "{\n  \"books\": [\n";
        writeSwampBookJson(f, 603, "5×5 · Frozen Marsh", "4 colors · slide & sink", "ice", "ice", {"swamp"}, swampIce);
        f << ",\n";
        writeTideBookJson(f, 703, "5×5 · Riptide", "4 colors · slide & drift", "ice", "ice", {"tidepool"}, tideIce);
        f << "\n  ]\n}\n";
    }

    auto ms = chrono::duration_cast<chrono::milliseconds>(chrono::steady_clock::now() - t0).count();
    cout << "Done in " << fixed << setprecision(2) << (ms / 1000.0) << "s\n";
    return 0;
}
