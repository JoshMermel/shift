#include <algorithm>
#include <array>
#include <chrono>
#include <cstdint>
#include <fstream>
#include <iomanip>
#include <iostream>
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

// ============================================================================
// PART 1: 5x5 CRUMBLING ICE (Ice + Temple hybrid — slide-to-wall + one-use bricks)
// ============================================================================

struct IceCrackedLevel {
    int size = 5;
    vector<int> walls;
    vector<int> cracked;
    vector<pair<int, int>> pawns;
    vector<pair<int, int>> goals;
    int opt = 0;
    int brokenCount = 0;
    int optPaths = 0;
    string solution;
    double quality = 0.0;
};

static inline uint32_t stepIceCracked(
    uint32_t state,
    int S,
    int P,
    const uint8_t* permWalls,
    const int8_t* crackedIdxAtCell,
    int dir
) {
    int pos[4], ord[4];
    for (int i = 0; i < P; i++) { pos[i] = (state >> (5 * i)) & 31; ord[i] = i; }
    uint32_t cmask = state >> (5 * P);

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
    uint32_t brokenBits = 0;

    for (int idx = 0; idx < P; idx++) {
        int i = ord[idx];
        int r = pos[i] / S, c = pos[i] % S;
        while (true) {
            int nr = r + dr, nc = c + dc;
            if (nr < 0 || nr >= S || nc < 0 || nc >= S) break;
            int np = nr * S + nc;
            int ci = crackedIdxAtCell[np];
            if (ci >= 0 && ((cmask >> ci) & 1u)) {
                brokenBits |= (1u << ci);
                break;
            }
            if (permWalls[np] || occ[np]) break;
            r = nr; c = nc;
        }
        int fp = r * S + c;
        occ[fp] = 1;
        nxt[i] = fp;
    }

    uint32_t nextCmask = cmask & ~brokenBits;
    uint32_t res = 0;
    for (int i = 0; i < P; i++) res |= (uint32_t(nxt[i]) << (5 * i));
    res |= (nextCmask << (5 * P));
    return res;
}

static bool solvableIceFixedWithin(
    const uint8_t* fixedWalls,
    int S,
    int P,
    uint32_t startPawnsKey,
    uint32_t goalPawnsKey,
    int limitOpt
) {
    if (startPawnsKey == goalPawnsKey) return true;
    int8_t noCracked[25];
    for (int i = 0; i < 25; i++) noCracked[i] = -1;

    unordered_map<uint32_t, uint8_t> dist;
    dist.reserve(4096);
    vector<uint32_t> q;
    q.reserve(4096);
    dist[startPawnsKey] = 0;
    q.push_back(startPawnsKey);
    size_t qh = 0;
    while (qh < q.size() && dist.size() < 25000) {
        uint32_t u = q[qh++];
        uint8_t d = dist[u];
        if (d >= limitOpt) continue;
        for (int dir = 0; dir < 4; dir++) {
            uint32_t v = stepIceCracked(u, S, P, fixedWalls, noCracked, dir);
            if (v == goalPawnsKey) return true;
            if (v != u && !dist.count(v)) {
                dist[v] = d + 1;
                q.push_back(v);
            }
        }
    }
    return false;
}

static vector<IceCrackedLevel> generateCrumblingIceBook(uint32_t seed) {
    constexpr int S = 5, N = 25, P = 4;
    constexpr int MIN_OPT = 5, MAX_OPT = 13;
    uint32_t pawnMask = (1u << (5 * P)) - 1u;
    mt19937 rng(seed);

    vector<IceCrackedLevel> pool;
    unordered_set<string> seenSigs;
    int boardsTried = 0;
    auto t0 = chrono::steady_clock::now();

    while (static_cast<int>(pool.size()) < 260 && boardsTried < 12000) {
        boardsTried++;
        uint8_t permWalls[25] = {0};
        int nWalls = 2 + (rng() % 3); // 2..4 perm walls
        int placedW = 0;
        for (int tries = 0; tries < 80 && placedW < nWalls; tries++) {
            int c = rng() % N;
            if (!permWalls[c]) { permWalls[c] = 1; placedW++; }
        }
        if (!isConnected(permWalls, S, N - placedW)) continue;

        int K = 2 + (rng() % 2); // 2..3 crumbling bricks
        vector<int> openCells;
        for (int i = 0; i < N; i++) if (!permWalls[i]) openCells.push_back(i);
        if (static_cast<int>(openCells.size()) < P + K + 2) continue;
        shuffle(openCells.begin(), openCells.end(), rng);
        vector<int> cracked(openCells.begin(), openCells.begin() + K);
        sort(cracked.begin(), cracked.end());
        int8_t crackedIdx[25];
        for (int i = 0; i < 25; i++) crackedIdx[i] = -1;
        for (int i = 0; i < K; i++) crackedIdx[cracked[i]] = static_cast<int8_t>(i);

        vector<int> freeStart;
        for (int i = 0; i < N; i++) if (!permWalls[i] && crackedIdx[i] < 0) freeStart.push_back(i);
        shuffle(freeStart.begin(), freeStart.end(), rng);
        uint32_t startPawns = 0;
        int sp[4];
        for (int i = 0; i < P; i++) {
            sp[i] = freeStart[i];
            startPawns |= (uint32_t(sp[i]) << (5 * i));
        }
        uint32_t fullCmask = (1u << K) - 1u;
        uint32_t startState = startPawns | (fullCmask << (5 * P));

        unordered_map<uint32_t, uint8_t> dist, optPaths, firstMask;
        unordered_map<uint32_t, uint32_t> parentState;
        unordered_map<uint32_t, int8_t> parentDir;
        dist.reserve(8192); parentState.reserve(8192); parentDir.reserve(8192);
        optPaths.reserve(8192); firstMask.reserve(8192);

        unordered_map<uint32_t, uint8_t> goalBestD, goalPaths, goalFirstMask;
        unordered_map<uint32_t, uint32_t> goalRepState;
        goalBestD.reserve(4096);

        dist[startState] = 0; optPaths[startState] = 1; firstMask[startState] = 0;
        goalBestD[startPawns] = 0;

        vector<uint32_t> frontier = {startState};
        int completedDepth = 0;
        bool capped = false;

        for (int d = 0; d < MAX_OPT && !frontier.empty(); d++) {
            vector<uint32_t> nextF;
            nextF.reserve(frontier.size() * 2);
            for (uint32_t u : frontier) {
                uint8_t uPaths = optPaths[u];
                uint8_t uFirst = firstMask[u];
                for (int dir = 0; dir < 4; dir++) {
                    uint32_t v = stepIceCracked(u, S, P, permWalls, crackedIdx, dir);
                    if (v == u) continue;
                    uint8_t fbit = (d == 0) ? uint8_t(1 << dir) : uFirst;
                    auto it = dist.find(v);
                    if (it == dist.end()) {
                        if (dist.size() >= 24000) { capped = true; break; }
                        dist[v] = uint8_t(d + 1);
                        parentState[v] = u;
                        parentDir[v] = int8_t(dir);
                        optPaths[v] = uPaths;
                        firstMask[v] = fbit;
                        nextF.push_back(v);
                    } else if (it->second == d + 1) {
                        optPaths[v] = uint8_t(min(15, int(optPaths[v]) + int(uPaths)));
                        firstMask[v] |= fbit;
                    }
                }
                if (capped) break;
            }
            if (capped) break;
            completedDepth = d + 1;
            for (uint32_t v : nextF) {
                uint32_t gk = v & pawnMask;
                auto git = goalBestD.find(gk);
                if (git == goalBestD.end()) {
                    goalBestD[gk] = uint8_t(completedDepth);
                    goalPaths[gk] = optPaths[v];
                    goalFirstMask[gk] = firstMask[v];
                    goalRepState[gk] = v;
                } else if (git->second == completedDepth) {
                    goalPaths[gk] = uint8_t(min(15, int(goalPaths[gk]) + int(optPaths[v])));
                    goalFirstMask[gk] |= firstMask[v];
                }
            }
            frontier = std::move(nextF);
        }

        if (completedDepth < MIN_OPT) continue;

        vector<uint32_t> cands;
        for (const auto& [gk, d] : goalBestD) {
            if (d < MIN_OPT || d > completedDepth) continue;
            if (goalPaths[gk] > 2) continue;
            if (__builtin_popcount(goalFirstMask[gk]) != 1) continue;
            uint32_t rep = goalRepState[gk];
            if ((rep >> (5 * P)) == fullCmask) continue; // must break >= 1 brick
            int onStart = 0;
            bool goalOnCracked = false;
            for (int i = 0; i < P; i++) {
                int g = (gk >> (5 * i)) & 31;
                if (g == sp[i]) onStart++;
                if (crackedIdx[g] >= 0) goalOnCracked = true;
            }
            if (onStart > 1 || goalOnCracked) continue;
            cands.push_back(gk);
        }

        if (cands.empty()) continue;
        shuffle(cands.begin(), cands.end(), rng);

        uint8_t allPermWalls[25];
        for (int i = 0; i < N; i++) allPermWalls[i] = permWalls[i] || (crackedIdx[i] >= 0);

        int bestIdx = -1;
        double bestScore = -1e9;
        IceCrackedLevel bestLv;

        int limit = min<int>(8, cands.size());
        for (int ci = 0; ci < limit; ci++) {
            uint32_t gk = cands[ci];
            int d = goalBestD[gk];
            uint32_t rep = goalRepState[gk];
            uint32_t endCmask = rep >> (5 * P);
            int brokenCnt = __builtin_popcount(fullCmask ^ endCmask);
            int intactCnt = __builtin_popcount(endCmask);

            // Ablation 1: cannot solve in <= d if bricks were permanent walls
            if (solvableIceFixedWithin(allPermWalls, S, P, startPawns, gk, d)) continue;
            // Ablation 2: cannot solve in <= d if bricks were removed completely
            if (solvableIceFixedWithin(permWalls, S, P, startPawns, gk, d)) continue;

            // Anti-greedy check
            {
                unordered_set<uint32_t> gseen = {startState};
                uint32_t gcur = startState;
                bool greedySolved = false;
                int gpos[4];
                for (int i = 0; i < P; i++) gpos[i] = (gk >> (5 * i)) & 31;
                for (int st = 0; st < d + 1; st++) {
                    int bestM = 1e9; uint32_t bestN = 0; bool found = false;
                    for (int dir = 0; dir < 4; dir++) {
                        uint32_t nxt = stepIceCracked(gcur, S, P, permWalls, crackedIdx, dir);
                        if ((nxt & pawnMask) == gk) { greedySolved = true; break; }
                        if (gseen.count(nxt)) continue;
                        int m = 0;
                        for (int i = 0; i < P; i++) {
                            int p = (nxt >> (5 * i)) & 31;
                            m += abs(p / S - gpos[i] / S) + abs(p % S - gpos[i] % S);
                        }
                        if (m < bestM) { bestM = m; bestN = nxt; found = true; }
                    }
                    if (greedySolved || !found) break;
                    gseen.insert(bestN); gcur = bestN;
                }
                if (greedySolved) continue;
            }

            string sol;
            sol.reserve(d);
            uint32_t cur = rep;
            while (cur != startState) {
                sol.push_back(DCH[parentDir[cur]]);
                cur = parentState[cur];
            }
            reverse(sol.begin(), sol.end());

            double sc = (goalPaths[gk] == 1 ? 30.0 : 14.0) + brokenCnt * 8.0 + (intactCnt == 1 ? 4.0 : 0.0) + d * 1.5;
            if (sc > bestScore) {
                bestScore = sc; bestIdx = ci;
                bestLv = IceCrackedLevel{};
                bestLv.size = S;
                for (int i = 0; i < N; i++) if (permWalls[i]) bestLv.walls.push_back(i);
                bestLv.cracked = cracked;
                for (int i = 0; i < P; i++) {
                    bestLv.pawns.push_back({i, sp[i]});
                    bestLv.goals.push_back({i, int((gk >> (5 * i)) & 31)});
                }
                bestLv.opt = d;
                bestLv.brokenCount = brokenCnt;
                bestLv.optPaths = goalPaths[gk];
                bestLv.solution = sol;
                bestLv.quality = sc;
            }
        }

        if (bestIdx >= 0) {
            string sig;
            for (int w : bestLv.walls) sig += to_string(w) + ",";
            sig += "|";
            for (int c : bestLv.cracked) sig += to_string(c) + ",";
            sig += "|";
            for (auto [c, p] : bestLv.pawns) sig += to_string(p) + ",";
            sig += "|";
            for (auto [c, g] : bestLv.goals) sig += to_string(g) + ",";
            if (!seenSigs.count(sig)) {
                seenSigs.insert(sig);
                pool.push_back(std::move(bestLv));
            }
        }
    }

    sort(pool.begin(), pool.end(), [](const IceCrackedLevel& a, const IceCrackedLevel& b) {
        if (a.opt != b.opt) return a.opt < b.opt;
        return a.quality > b.quality;
    });

    vector<IceCrackedLevel> selected;
    if (static_cast<int>(pool.size()) <= 100) {
        selected = pool;
    } else {
        vector<bool> used(pool.size(), false);
        for (int i = 0; i < 100; i++) {
            size_t idx = (size_t(i) * pool.size()) / 100;
            while (idx < pool.size() && used[idx]) idx++;
            if (idx < pool.size()) { used[idx] = true; selected.push_back(pool[idx]); }
        }
        for (int start = 5; start + 10 <= static_cast<int>(selected.size()); start += 10) {
            sort(selected.begin() + start, selected.begin() + start + 10,
                 [](const IceCrackedLevel& a, const IceCrackedLevel& b) { return a.opt < b.opt; });
        }
    }

    auto ms = chrono::duration_cast<chrono::milliseconds>(chrono::steady_clock::now() - t0).count();
    int minD = 99, maxD = 0, uniq = 0, rh = 0;
    for (const auto& lv : selected) {
        minD = min(minD, lv.opt); maxD = max(maxD, lv.opt);
        if (lv.optPaths == 1) uniq++;
        if (lv.brokenCount < static_cast<int>(lv.cracked.size())) rh++;
    }
    cout << "[Ice+Temple] 5x5 Crumbling Ice: " << selected.size()
         << " levels (pool " << pool.size() << " from " << boardsTried << " boards in " << ms << "ms) | "
         << "opt " << minD << ".." << maxD << " | unique=" << uniq << "/" << selected.size()
         << " | withRedHerring=" << rh << "/" << selected.size() << "\n";
    return selected;
}

// ============================================================================
// PART 2: ROVING NEUTRAL DOT BOOKS (5x5 3c+1○ Desert & 6x6 2c+1○ Space+Desert)
// ============================================================================

struct NeutralLevel {
    int size = 5;
    vector<int> walls;
    vector<pair<int, int>> pawns;
    vector<pair<int, int>> goals;
    int opt = 0;
    int optPaths = 0;
    string solution;
    double quality = 0.0;
};

struct NeutralSpec {
    int id;
    string biome;
    vector<string> alsoIn;
    string slug;
    string name;
    string subtitle;
    int size;
    int nColored; // 2 or 3 (all distinct colors) + 1 neutral (-1)
    int minWalls;
    int maxWalls;
    int minOpt;
    int maxOpt;
    uint32_t seed;
};

static inline uint32_t stepClassicN(uint32_t state, int S, int P, const uint8_t* walls, int dir) {
    int pos[4], ord[4];
    for (int i = 0; i < P; i++) { pos[i] = (state >> (6 * i)) & 63; ord[i] = i; }
    int dr = DR[dir], dc = DC[dir];
    for (int i = 1; i < P; i++) {
        int id = ord[i], pi = (pos[id] / S) * dr + (pos[id] % S) * dc;
        int j = i - 1;
        while (j >= 0 && ((pos[ord[j]] / S) * dr + (pos[ord[j]] % S) * dc) < pi) {
            ord[j + 1] = ord[j]; j--;
        }
        ord[j + 1] = id;
    }
    uint8_t occ[64] = {0};
    int nxt[4];
    for (int idx = 0; idx < P; idx++) {
        int i = ord[idx];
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
    uint32_t res = 0;
    for (int i = 0; i < P; i++) res |= (uint32_t(nxt[i]) << (6 * i));
    return res;
}

static vector<NeutralLevel> generateNeutralBook(const NeutralSpec& spec) {
    int S = spec.size, N = S * S, C = spec.nColored, P = C + 1;
    uint32_t cmask = (1u << (6 * C)) - 1u;
    mt19937 rng(spec.seed);

    vector<NeutralLevel> pool;
    unordered_set<string> seenSigs;
    int boardsTried = 0;
    auto t0 = chrono::steady_clock::now();

    while (static_cast<int>(pool.size()) < 260 && boardsTried < 15000) {
        boardsTried++;
        uint8_t walls[64] = {0};
        int nWalls = spec.minWalls + (rng() % (spec.maxWalls - spec.minWalls + 1));
        int placedW = 0;
        for (int tries = 0; tries < 100 && placedW < nWalls; tries++) {
            int c = rng() % N;
            if (!walls[c]) { walls[c] = 1; placedW++; }
        }
        if (!isConnected(walls, S, N - placedW)) continue;

        vector<int> openCells;
        for (int i = 0; i < N; i++) if (!walls[i]) openCells.push_back(i);
        if (static_cast<int>(openCells.size()) < P + 3) continue;
        shuffle(openCells.begin(), openCells.end(), rng);

        uint32_t startState = 0;
        int sp[4];
        for (int i = 0; i < P; i++) {
            sp[i] = openCells[i];
            startState |= (uint32_t(sp[i]) << (6 * i));
        }
        uint32_t startColored = startState & cmask;
        int neutralStart = sp[C];

        // Forward BFS with neutral dot (bounded by maxOpt and 26000 states)
        unordered_map<uint32_t, uint8_t> dist, optPaths, firstMask;
        unordered_map<uint32_t, uint32_t> parentState;
        unordered_map<uint32_t, int8_t> parentDir;
        dist.reserve(16384); parentState.reserve(16384); parentDir.reserve(16384);
        optPaths.reserve(16384); firstMask.reserve(16384);

        unordered_map<uint32_t, uint8_t> goalBestD, goalPaths, goalFirstMask;
        unordered_map<uint32_t, uint32_t> goalRepState;
        goalBestD.reserve(8192);

        dist[startState] = 0; optPaths[startState] = 1; firstMask[startState] = 0;
        goalBestD[startColored] = 0;

        vector<uint32_t> frontier = {startState};
        int completedDepth = 0;
        bool capped = false;
        const size_t maxStates = (C == 2) ? 26000 : 28000;

        for (int d = 0; d < spec.maxOpt && !frontier.empty(); d++) {
            vector<uint32_t> nextF;
            nextF.reserve(frontier.size() * 2);
            for (uint32_t u : frontier) {
                uint8_t uPaths = optPaths[u];
                uint8_t uFirst = firstMask[u];
                for (int dir = 0; dir < 4; dir++) {
                    uint32_t v = stepClassicN(u, S, P, walls, dir);
                    if (v == u) continue;
                    uint8_t fbit = (d == 0) ? uint8_t(1 << dir) : uFirst;
                    auto it = dist.find(v);
                    if (it == dist.end()) {
                        if (dist.size() >= maxStates) { capped = true; break; }
                        dist[v] = uint8_t(d + 1);
                        parentState[v] = u;
                        parentDir[v] = int8_t(dir);
                        optPaths[v] = uPaths;
                        firstMask[v] = fbit;
                        nextF.push_back(v);
                    } else if (it->second == d + 1) {
                        optPaths[v] = uint8_t(min(15, int(optPaths[v]) + int(uPaths)));
                        firstMask[v] |= fbit;
                    }
                }
                if (capped) break;
            }
            if (capped) break;
            completedDepth = d + 1;
            for (uint32_t v : nextF) {
                uint32_t gk = v & cmask;
                auto git = goalBestD.find(gk);
                if (git == goalBestD.end()) {
                    goalBestD[gk] = uint8_t(completedDepth);
                    goalPaths[gk] = optPaths[v];
                    goalFirstMask[gk] = firstMask[v];
                    goalRepState[gk] = v;
                } else if (git->second == completedDepth) {
                    goalPaths[gk] = uint8_t(min(15, int(goalPaths[gk]) + int(optPaths[v])));
                    goalFirstMask[gk] |= firstMask[v];
                }
            }
            frontier = std::move(nextF);
        }

        if (completedDepth < spec.minOpt) continue;

        // Build BOTH ablation distance maps in one shot for this board!
        // 1. Neutral removed
        unordered_map<uint32_t, uint8_t> distNoN;
        distNoN.reserve(8192);
        {
            vector<uint32_t> q = {startColored};
            distNoN[startColored] = 0;
            for (size_t qh = 0; qh < q.size() && distNoN.size() < 28000; qh++) {
                uint32_t u = q[qh];
                uint8_t du = distNoN[u];
                if (du >= completedDepth) continue;
                for (int dir = 0; dir < 4; dir++) {
                    uint32_t v = stepClassicN(u, S, C, walls, dir);
                    if (v != u && !distNoN.count(v)) { distNoN[v] = du + 1; q.push_back(v); }
                }
            }
        }
        // 2. Neutral frozen as static wall
        uint8_t frozenWalls[64];
        memcpy(frozenWalls, walls, 64);
        frozenWalls[neutralStart] = 1;
        unordered_map<uint32_t, uint8_t> distFrozen;
        distFrozen.reserve(8192);
        {
            vector<uint32_t> q = {startColored};
            distFrozen[startColored] = 0;
            for (size_t qh = 0; qh < q.size() && distFrozen.size() < 28000; qh++) {
                uint32_t u = q[qh];
                uint8_t du = distFrozen[u];
                if (du >= completedDepth) continue;
                for (int dir = 0; dir < 4; dir++) {
                    uint32_t v = stepClassicN(u, S, C, frozenWalls, dir);
                    if (v != u && !distFrozen.count(v)) { distFrozen[v] = du + 1; q.push_back(v); }
                }
            }
        }

        vector<uint32_t> cands;
        for (const auto& [gk, d] : goalBestD) {
            if (d < spec.minOpt || d > completedDepth) continue;
            if (goalPaths[gk] > 2) continue;
            if (__builtin_popcount(goalFirstMask[gk]) != 1) continue;
            // Double ablation: MUST fail BOTH removal AND static-wall freeze!
            auto it1 = distNoN.find(gk);
            if (it1 != distNoN.end() && it1->second <= d) continue;
            auto it2 = distFrozen.find(gk);
            if (it2 != distFrozen.end() && it2->second <= d) continue;

            int onStart = 0;
            for (int i = 0; i < C; i++) if (int((gk >> (6 * i)) & 63) == sp[i]) onStart++;
            if (onStart > (C == 2 ? 0 : 1)) continue;
            cands.push_back(gk);
        }

        if (cands.empty()) continue;
        shuffle(cands.begin(), cands.end(), rng);

        int bestIdx = -1;
        double bestScore = -1e9;
        NeutralLevel bestLv;

        int limit = min<int>(6, cands.size());
        for (int ci = 0; ci < limit; ci++) {
            uint32_t gk = cands[ci];
            int d = goalBestD[gk];
            uint32_t rep = goalRepState[gk];

            // Anti-greedy check
            {
                unordered_set<uint32_t> gseen = {startState};
                uint32_t gcur = startState;
                bool greedySolved = false;
                int gpos[3];
                for (int i = 0; i < C; i++) gpos[i] = (gk >> (6 * i)) & 63;
                for (int st = 0; st < d + 1; st++) {
                    int bestM = 1e9; uint32_t bestN = 0; bool found = false;
                    for (int dir = 0; dir < 4; dir++) {
                        uint32_t nxt = stepClassicN(gcur, S, P, walls, dir);
                        if ((nxt & cmask) == gk) { greedySolved = true; break; }
                        if (gseen.count(nxt)) continue;
                        int m = 0;
                        for (int i = 0; i < C; i++) {
                            int p = (nxt >> (6 * i)) & 63;
                            m += abs(p / S - gpos[i] / S) + abs(p % S - gpos[i] % S);
                        }
                        if (m < bestM) { bestM = m; bestN = nxt; found = true; }
                    }
                    if (greedySolved || !found) break;
                    gseen.insert(bestN); gcur = bestN;
                }
                if (greedySolved) continue;
            }

            string sol;
            sol.reserve(d);
            uint32_t cur = rep;
            while (cur != startState) {
                sol.push_back(DCH[parentDir[cur]]);
                cur = parentState[cur];
            }
            reverse(sol.begin(), sol.end());

            double sc = (goalPaths[gk] == 1 ? 30.0 : 14.0) + d * 2.0;
            if (sc > bestScore) {
                bestScore = sc; bestIdx = ci;
                bestLv = NeutralLevel{};
                bestLv.size = S;
                for (int i = 0; i < N; i++) if (walls[i]) bestLv.walls.push_back(i);
                for (int i = 0; i < C; i++) {
                    bestLv.pawns.push_back({i, sp[i]});
                    bestLv.goals.push_back({i, int((gk >> (6 * i)) & 63)});
                }
                bestLv.pawns.push_back({-1, neutralStart});
                bestLv.opt = d;
                bestLv.optPaths = goalPaths[gk];
                bestLv.solution = sol;
                bestLv.quality = sc;
            }
        }

        if (bestIdx >= 0) {
            string sig;
            for (int w : bestLv.walls) sig += to_string(w) + ",";
            sig += "|";
            for (auto [c, p] : bestLv.pawns) sig += to_string(p) + ",";
            sig += "|";
            for (auto [c, g] : bestLv.goals) sig += to_string(g) + ",";
            if (!seenSigs.count(sig)) {
                seenSigs.insert(sig);
                pool.push_back(std::move(bestLv));
            }
        }
    }

    sort(pool.begin(), pool.end(), [](const NeutralLevel& a, const NeutralLevel& b) {
        if (a.opt != b.opt) return a.opt < b.opt;
        return a.quality > b.quality;
    });

    vector<NeutralLevel> selected;
    if (static_cast<int>(pool.size()) <= 100) {
        selected = pool;
    } else {
        vector<bool> used(pool.size(), false);
        for (int i = 0; i < 100; i++) {
            size_t idx = (size_t(i) * pool.size()) / 100;
            while (idx < pool.size() && used[idx]) idx++;
            if (idx < pool.size()) { used[idx] = true; selected.push_back(pool[idx]); }
        }
        for (int start = 5; start + 10 <= static_cast<int>(selected.size()); start += 10) {
            sort(selected.begin() + start, selected.begin() + start + 10,
                 [](const NeutralLevel& a, const NeutralLevel& b) { return a.opt < b.opt; });
        }
    }

    auto ms = chrono::duration_cast<chrono::milliseconds>(chrono::steady_clock::now() - t0).count();
    int minD = 99, maxD = 0, uniq = 0;
    for (const auto& lv : selected) {
        minD = min(minD, lv.opt); maxD = max(maxD, lv.opt);
        if (lv.optPaths == 1) uniq++;
    }
    cout << "[" << spec.biome << "] " << spec.name << ": " << selected.size()
         << " levels (pool " << pool.size() << " from " << boardsTried << " boards in " << ms << "ms) | "
         << "opt " << minD << ".." << maxD << " | unique=" << uniq << "/" << selected.size() << "\n";
    return selected;
}

static void writeIceCrackedBook(ostream& out, const vector<IceCrackedLevel>& levels) {
    out << "{\"id\":303,\"mode\":\"ice\",\"biome\":\"ice\",\"alsoIn\":[\"temple\"],\"slug\":\"ice-5x5-crumbling-ice\","
        << "\"name\":\"5×5 · Crumbling Ice\",\"subtitle\":\"4 colors · slide & shatter\",\"size\":5,\"colors\":4,\"levels\":[\n";
    for (size_t i = 0; i < levels.size(); i++) {
        const auto& lv = levels[i];
        out << "  {\"id\":" << (i + 1) << ",\"size\":" << lv.size << ",\"opt\":" << lv.opt
            << ",\"solution\":\"" << lv.solution << "\",\"walls\":[";
        for (size_t j = 0; j < lv.walls.size(); j++) { if (j) out << ","; out << lv.walls[j]; }
        out << "],\"cracked\":[";
        for (size_t j = 0; j < lv.cracked.size(); j++) { if (j) out << ","; out << lv.cracked[j]; }
        out << "],\"pawns\":[";
        for (size_t j = 0; j < lv.pawns.size(); j++) { if (j) out << ","; out << "[" << lv.pawns[j].first << "," << lv.pawns[j].second << "]"; }
        out << "],\"goals\":[";
        for (size_t j = 0; j < lv.goals.size(); j++) { if (j) out << ","; out << "[" << lv.goals[j].first << "," << lv.goals[j].second << "]"; }
        out << "]}";
        if (i + 1 < levels.size()) out << ",";
        out << "\n";
    }
    out << "]}";
}

static void writeNeutralBook(ostream& out, const NeutralSpec& spec, const vector<NeutralLevel>& levels) {
    out << "{\"id\":" << spec.id << ",\"mode\":\"classic\",\"biome\":\"" << spec.biome << "\"";
    if (!spec.alsoIn.empty()) {
        out << ",\"alsoIn\":[";
        for (size_t i = 0; i < spec.alsoIn.size(); i++) {
            if (i) out << ",";
            out << "\"" << spec.alsoIn[i] << "\"";
        }
        out << "]";
    }
    out << ",\"slug\":\"" << spec.slug << "\",\"name\":\"" << spec.name << "\",\"subtitle\":\"" << spec.subtitle
        << "\",\"size\":" << spec.size << ",\"colors\":" << spec.nColored << ",\"levels\":[\n";
    for (size_t i = 0; i < levels.size(); i++) {
        const auto& lv = levels[i];
        out << "  {\"id\":" << (i + 1) << ",\"size\":" << lv.size << ",\"opt\":" << lv.opt
            << ",\"solution\":\"" << lv.solution << "\",\"walls\":[";
        for (size_t j = 0; j < lv.walls.size(); j++) { if (j) out << ","; out << lv.walls[j]; }
        out << "],\"pawns\":[";
        for (size_t j = 0; j < lv.pawns.size(); j++) { if (j) out << ","; out << "[" << lv.pawns[j].first << "," << lv.pawns[j].second << "]"; }
        out << "],\"goals\":[";
        for (size_t j = 0; j < lv.goals.size(); j++) { if (j) out << ","; out << "[" << lv.goals[j].first << "," << lv.goals[j].second << "]"; }
        out << "]}";
        if (i + 1 < levels.size()) out << ",";
        out << "\n";
    }
    out << "]}";
}

int main() {
    auto crumblingIce = generateCrumblingIceBook(303001u);
    NeutralSpec desert5{
        401, "desert", {}, "desert-5x5-neutral", "5×5 · Neutral Dot", "3 colored + 1 neutral ○",
        5, 3, 4, 7, 6, 14, 401001u
    };
    NeutralSpec spaceMoon{
        501, "space", {"desert"}, "space-6x6-binary-moon", "6×6 · Binary + Moon", "2 colors + 1 neutral ○",
        6, 2, 5, 10, 7, 15, 501001u
    };
    auto desert5Levels = generateNeutralBook(desert5);
    auto spaceMoonLevels = generateNeutralBook(spaceMoon);

    ofstream out("/tmp/expansion_books.json");
    out << "{\n  \"crumbling_ice\": ";
    writeIceCrackedBook(out, crumblingIce);
    out << ",\n  \"desert5\": ";
    writeNeutralBook(out, desert5, desert5Levels);
    out << ",\n  \"space_moon\": ";
    writeNeutralBook(out, spaceMoon, spaceMoonLevels);
    out << "\n}\n";
    return 0;
}
