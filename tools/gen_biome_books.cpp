#include <algorithm>
#include <array>
#include <chrono>
#include <cstdint>
#include <fstream>
#include <iomanip>
#include <iostream>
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
                if (!walls[v] && !seen[v]) {
                    seen[v] = 1;
                    q[qt++] = v;
                }
            }
        }
    }
    return qt == openCount;
}

// ============================================================================
// PART 1: FOREST VINES GENERATOR (4x4 1-Vine & 5x5 Double-Vines)
// ============================================================================

struct VineLevel {
    int size = 4;
    vector<int> walls;
    vector<pair<int, int>> pawns; // [color, pos]
    vector<pair<int, int>> goals; // [color, pos]
    vector<pair<int, int>> links; // [pawnIdxA, pawnIdxB]
    int opt = 0;
    int snags = 0;
    int optPaths = 0;
    string solution;
    double quality = 0.0;
};

struct VineSpec {
    int id;
    string slug;
    string name;
    string subtitle;
    int size;
    int nPairs; // 1 or 2
    int nFree;  // 1 or 2
    int minOpt;
    int maxOpt;
    int minWalls;
    int maxWalls;
    uint32_t seed;
};

// Fixed-point rigid-body step for up to 3 units (each size 1 or 2) on SxS grid.
static inline int stepVineUnits(
    int key,
    int S,
    const uint8_t* walls,
    int nUnits,
    const int* unitSizes,
    const int* linkOffs,
    int dir,
    int* outSnag = nullptr
) {
    int anchors[3];
    for (int u = 0; u < nUnits; u++) anchors[u] = (key >> (5 * u)) & 31;

    int pos[6];
    int unitStart[3];
    int pCnt = 0;
    for (int u = 0; u < nUnits; u++) {
        unitStart[u] = pCnt;
        pos[pCnt++] = anchors[u];
        if (unitSizes[u] == 2) pos[pCnt++] = anchors[u] + linkOffs[u];
    }

    int dr = DR[dir], dc = DC[dir];
    int stepOff = dr * S + dc;
    uint8_t canMove[3] = {1, 1, 1};
    uint8_t halfOk[3][2] = {{1, 1}, {1, 1}, {1, 1}};

    for (int u = 0; u < nUnits; u++) {
        for (int k = 0; k < unitSizes[u]; k++) {
            int p = pos[unitStart[u] + k];
            int nr = p / S + dr, nc = p % S + dc;
            if (nr < 0 || nr >= S || nc < 0 || nc >= S || walls[nr * S + nc]) {
                canMove[u] = 0;
                halfOk[u][k] = 0;
            }
        }
    }

    bool changed = true;
    while (changed) {
        changed = false;
        uint8_t statOcc[32] = {0};
        for (int u = 0; u < nUnits; u++) {
            if (!canMove[u]) {
                for (int k = 0; k < unitSizes[u]; k++) statOcc[pos[unitStart[u] + k]] = 1;
            }
        }
        for (int u = 0; u < nUnits; u++) {
            if (!canMove[u]) continue;
            for (int k = 0; k < unitSizes[u]; k++) {
                if (statOcc[pos[unitStart[u] + k] + stepOff]) {
                    canMove[u] = 0;
                    halfOk[u][k] = 0;
                    changed = true;
                    break;
                }
            }
        }
    }

    int snag = 0;
    for (int u = 0; u < nUnits; u++) {
        if (unitSizes[u] == 2 && !canMove[u] && (halfOk[u][0] ^ halfOk[u][1])) snag++;
        if (canMove[u]) anchors[u] += stepOff;
    }
    if (outSnag) *outSnag = snag;

    int res = 0;
    for (int u = 0; u < nUnits; u++) res |= (anchors[u] << (5 * u));
    return res;
}

static bool solvableFasterUnlinkedVine(
    const uint8_t* walls,
    int S,
    const vector<int>& startPos,
    const vector<int>& goalPos,
    int limitOpt
) {
    int P = static_cast<int>(startPos.size());
    int N = S * S;
    int gdist[25][25];
    for (int s = 0; s < N; s++) {
        for (int t = 0; t < N; t++) gdist[s][t] = 99;
        if (walls[s]) continue;
        gdist[s][s] = 0;
        int q[32], qh = 0, qt = 0;
        q[qt++] = s;
        while (qh < qt) {
            int u = q[qh++];
            int r = u / S, c = u % S;
            for (int d = 0; d < 4; d++) {
                int nr = r + DR[d], nc = c + DC[d];
                if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
                    int v = nr * S + nc;
                    if (!walls[v] && gdist[s][v] == 99) {
                        gdist[s][v] = gdist[s][u] + 1;
                        q[qt++] = v;
                    }
                }
            }
        }
    }

    auto packP = [&](const int* p) -> uint32_t {
        uint32_t k = 0;
        for (int i = 0; i < P; i++) k |= (uint32_t(p[i]) << (5 * i));
        return k;
    };
    auto heur = [&](uint32_t k) -> int {
        int h = 0;
        for (int i = 0; i < P; i++) {
            int d = gdist[(k >> (5 * i)) & 31][goalPos[i]];
            if (d > h) h = d;
        }
        return h;
    };
    auto stepP = [&](uint32_t k, int dir) -> uint32_t {
        int pos[5], ord[5];
        for (int i = 0; i < P; i++) { pos[i] = (k >> (5 * i)) & 31; ord[i] = i; }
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
        int nxt[5];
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
        return packP(nxt);
    };

    uint32_t startKey = packP(startPos.data());
    uint32_t goalKey = packP(goalPos.data());
    if (startKey == goalKey) return true;
    int h0 = heur(startKey);
    if (h0 >= limitOpt) return false;

    vector<vector<uint32_t>> buckets(limitOpt);
    unordered_map<uint32_t, uint8_t> gMap;
    gMap.reserve(4096);
    gMap[startKey] = 0;
    buckets[h0].push_back(startKey);

    int expanded = 0;
    for (int f = h0; f < limitOpt; f++) {
        for (size_t bi = 0; bi < buckets[f].size(); bi++) {
            uint32_t u = buckets[f][bi];
            int g = gMap[u];
            if (g + heur(u) > f) continue;
            if (u == goalKey) return true;
            if (++expanded > 30000) return false;
            for (int d = 0; d < 4; d++) {
                uint32_t v = stepP(u, d);
                if (v == u) continue;
                int ng = g + 1;
                if (ng >= limitOpt) continue;
                auto it = gMap.find(v);
                if (it == gMap.end() || ng < it->second) {
                    int nf = ng + heur(v);
                    if (nf < limitOpt) {
                        if (v == goalKey) return true;
                        gMap[v] = static_cast<uint8_t>(ng);
                        buckets[nf].push_back(v);
                    }
                }
            }
        }
    }
    return false;
}

static vector<VineLevel> generateVineBook(const VineSpec& spec) {
    int S = spec.size, N = S * S;
    int nUnits = spec.nPairs + spec.nFree;
    int unitSizes[3] = {1, 1, 1};
    for (int i = 0; i < spec.nPairs; i++) unitSizes[i] = 2;

    mt19937 rng(spec.seed);
    constexpr int MAX_STATE = 1 << 15;
    static int16_t distArr[MAX_STATE];
    static int32_t parentArr[MAX_STATE];
    static int8_t parentDir[MAX_STATE];
    static uint8_t optPathsArr[MAX_STATE];
    static uint8_t firstMaskArr[MAX_STATE];
    static uint8_t revSeen[MAX_STATE];

    vector<VineLevel> pool;
    unordered_set<string> seenSigs;
    int boardsTried = 0;
    auto t0 = chrono::steady_clock::now();

    while (static_cast<int>(pool.size()) < 260 && boardsTried < 30000) {
        boardsTried++;
        int linkOffs[3] = {0, 0, 0};
        int linkDr[3] = {0, 0, 0}, linkDc[3] = {0, 0, 0};
        for (int i = 0; i < spec.nPairs; i++) {
            bool vert = ((boardsTried + i) % 2 == 1);
            if (spec.nPairs == 2 && i == 1 && (boardsTried % 3 == 0)) vert = !vert; // mix H+V and H+H / V+V
            linkDr[i] = vert ? 1 : 0;
            linkDc[i] = vert ? 0 : 1;
            linkOffs[i] = linkDr[i] * S + linkDc[i];
        }

        uint8_t walls[25] = {0};
        int nWalls = spec.minWalls + (rng() % (spec.maxWalls - spec.minWalls + 1));
        int placed = 0;
        for (int tries = 0; tries < 80 && placed < nWalls; tries++) {
            int c = rng() % N;
            if (!walls[c]) { walls[c] = 1; placed++; }
        }
        if (!isConnected(walls, S, N - placed)) continue;

        uint8_t occInit[25] = {0};
        int anchors[3] = {0, 0, 0};
        bool okPlace = true;
        for (int u = 0; u < nUnits; u++) {
            vector<int> valid;
            if (unitSizes[u] == 2) {
                for (int r = 0; r < S - linkDr[u]; r++) {
                    for (int c = 0; c < S - linkDc[u]; c++) {
                        int a = r * S + c, b = a + linkOffs[u];
                        if (!walls[a] && !walls[b] && !occInit[a] && !occInit[b]) valid.push_back(a);
                    }
                }
            } else {
                for (int i = 0; i < N; i++) {
                    if (!walls[i] && !occInit[i]) valid.push_back(i);
                }
            }
            if (valid.empty()) { okPlace = false; break; }
            int pick = valid[rng() % valid.size()];
            anchors[u] = pick;
            occInit[pick] = 1;
            if (unitSizes[u] == 2) occInit[pick + linkOffs[u]] = 1;
        }
        if (!okPlace) continue;

        int startKey = 0;
        for (int u = 0; u < nUnits; u++) startKey |= (anchors[u] << (5 * u));

        vector<int> visited;
        visited.reserve(2048);
        distArr[startKey] = 0;
        parentArr[startKey] = -1;
        parentDir[startKey] = -1;
        optPathsArr[startKey] = 1;
        firstMaskArr[startKey] = 0;
        visited.push_back(startKey);

        size_t qh = 0;
        while (qh < visited.size()) {
            int u = visited[qh++];
            int du = distArr[u];
            if (du >= spec.maxOpt + 1) continue;
            for (int d = 0; d < 4; d++) {
                int v = stepVineUnits(u, S, walls, nUnits, unitSizes, linkOffs, d);
                if (v == u) continue;
                int fbit = (du == 0) ? (1 << d) : firstMaskArr[u];
                if (distArr[v] == 0 && v != startKey) {
                    distArr[v] = static_cast<int16_t>(du + 1);
                    parentArr[v] = u;
                    parentDir[v] = static_cast<int8_t>(d);
                    optPathsArr[v] = optPathsArr[u];
                    firstMaskArr[v] = static_cast<uint8_t>(fbit);
                    visited.push_back(v);
                } else if (distArr[v] == du + 1) {
                    optPathsArr[v] = static_cast<uint8_t>(min(15, int(optPathsArr[v]) + int(optPathsArr[u])));
                    firstMaskArr[v] |= static_cast<uint8_t>(fbit);
                }
            }
        }

        vector<int> cands;
        for (int v : visited) {
            int d = distArr[v];
            if (d < spec.minOpt || d > spec.maxOpt) continue;
            if (optPathsArr[v] > 2) continue;
            if (__builtin_popcount(firstMaskArr[v]) != 1) continue;
            int onGoal = 0;
            for (int u = 0; u < nUnits; u++) {
                if (((v >> (5 * u)) & 31) == anchors[u]) onGoal += unitSizes[u];
            }
            if (onGoal > 1) continue;
            cands.push_back(v);
        }

        int bestGoal = -1;
        double bestScore = -1e9;
        int bestSnags = 0;
        string bestSol;

        if (!cands.empty()) {
            shuffle(cands.begin(), cands.end(), rng);
            int limit = min<int>(6, cands.size());
            for (int ci = 0; ci < limit; ci++) {
                int gKey = cands[ci];
                int d = distArr[gKey];

                string sol;
                sol.reserve(d);
                int cur = gKey;
                while (cur != startKey) {
                    sol.push_back(DCH[parentDir[cur]]);
                    cur = parentArr[cur];
                }
                reverse(sol.begin(), sol.end());

                int snags = 0;
                int sim = startKey;
                for (char ch : sol) {
                    int dir = (ch == 'U' ? 0 : ch == 'D' ? 1 : ch == 'L' ? 2 : 3);
                    int sn = 0;
                    sim = stepVineUnits(sim, S, walls, nUnits, unitSizes, linkOffs, dir, &sn);
                    snags += sn;
                }
                if (snags < 2) continue;

                // Greedy rollout rejection for d >= 6
                vector<int> sp, gp;
                for (int u = 0; u < nUnits; u++) {
                    int sa = anchors[u], ga = (gKey >> (5 * u)) & 31;
                    sp.push_back(sa); gp.push_back(ga);
                    if (unitSizes[u] == 2) {
                        sp.push_back(sa + linkOffs[u]);
                        gp.push_back(ga + linkOffs[u]);
                    }
                }
                if (d >= 6) {
                    unordered_set<int> gseen = {startKey};
                    int gcur = startKey;
                    bool greedySolved = false;
                    for (int st = 0; st < d + 1; st++) {
                        int bestM = 1e9, bestN = -1;
                        for (int dir = 0; dir < 4; dir++) {
                            int nxt = stepVineUnits(gcur, S, walls, nUnits, unitSizes, linkOffs, dir);
                            if (nxt == gKey) { greedySolved = true; break; }
                            if (gseen.count(nxt)) continue;
                            int m = 0, pi = 0;
                            for (int u = 0; u < nUnits; u++) {
                                int a = (nxt >> (5 * u)) & 31;
                                m += abs(a / S - gp[pi] / S) + abs(a % S - gp[pi] % S);
                                pi++;
                                if (unitSizes[u] == 2) {
                                    int b = a + linkOffs[u];
                                    m += abs(b / S - gp[pi] / S) + abs(b % S - gp[pi] % S);
                                    pi++;
                                }
                            }
                            if (m < bestM) { bestM = m; bestN = nxt; }
                        }
                        if (greedySolved || bestN < 0) break;
                        gseen.insert(bestN);
                        gcur = bestN;
                    }
                    if (greedySolved) continue;
                }

                // Ablation: strictly faster without vine links
                if (!solvableFasterUnlinkedVine(walls, S, sp, gp, d)) continue;

                // Zero dead-ends check
                unordered_map<int, vector<int>> rev;
                rev.reserve(visited.size() * 2);
                for (int u : visited) {
                    for (int dir = 0; dir < 4; dir++) {
                        int v = stepVineUnits(u, S, walls, nUnits, unitSizes, linkOffs, dir);
                        if (v != u) rev[v].push_back(u);
                    }
                }
                vector<int> rq = {gKey};
                revSeen[gKey] = 1;
                for (size_t rqh = 0; rqh < rq.size(); rqh++) {
                    auto it = rev.find(rq[rqh]);
                    if (it == rev.end()) continue;
                    for (int prev : it->second) {
                        if (!revSeen[prev]) { revSeen[prev] = 1; rq.push_back(prev); }
                    }
                }
                bool hasDead = false;
                for (int u : visited) if (!revSeen[u]) { hasDead = true; break; }
                for (int u : rq) revSeen[u] = 0;
                if (hasDead) continue;

                double sc = (optPathsArr[gKey] == 1 ? 30.0 : 14.0) + snags * 5.0 + d * 1.5;
                if (sc > bestScore) {
                    bestScore = sc; bestGoal = gKey; bestSnags = snags; bestSol = sol;
                }
            }
        }

        if (bestGoal >= 0) {
            VineLevel lv;
            lv.size = S;
            for (int i = 0; i < N; i++) if (walls[i]) lv.walls.push_back(i);
            int ci = 0;
            for (int u = 0; u < nUnits; u++) {
                int sa = anchors[u], ga = (bestGoal >> (5 * u)) & 31;
                int p0 = ci;
                lv.pawns.push_back({ci, sa});
                lv.goals.push_back({ci, ga});
                ci++;
                if (unitSizes[u] == 2) {
                    int p1 = ci;
                    lv.pawns.push_back({ci, sa + linkOffs[u]});
                    lv.goals.push_back({ci, ga + linkOffs[u]});
                    lv.links.push_back({p0, p1});
                    ci++;
                }
            }
            lv.opt = distArr[bestGoal];
            lv.snags = bestSnags;
            lv.optPaths = optPathsArr[bestGoal];
            lv.solution = bestSol;
            lv.quality = bestScore;

            string sig;
            for (int w : lv.walls) sig += to_string(w) + ",";
            sig += "|";
            for (auto [c, p] : lv.pawns) sig += to_string(p) + ",";
            sig += "|";
            for (auto [c, g] : lv.goals) sig += to_string(g) + ",";
            if (!seenSigs.count(sig)) {
                seenSigs.insert(sig);
                pool.push_back(std::move(lv));
            }
        }

        for (int v : visited) distArr[v] = 0;
    }

    sort(pool.begin(), pool.end(), [](const VineLevel& a, const VineLevel& b) {
        if (a.opt != b.opt) return a.opt < b.opt;
        return a.quality > b.quality;
    });

    vector<VineLevel> selected;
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
                 [](const VineLevel& a, const VineLevel& b) { return a.opt < b.opt; });
        }
    }

    auto ms = chrono::duration_cast<chrono::milliseconds>(chrono::steady_clock::now() - t0).count();
    int minD = 99, maxD = 0, uniq = 0;
    for (const auto& lv : selected) {
        minD = min(minD, lv.opt); maxD = max(maxD, lv.opt);
        if (lv.optPaths == 1) uniq++;
    }
    cout << "[Forest] " << spec.name << ": " << selected.size()
         << " levels (pool " << pool.size() << " from " << boardsTried << " boards in " << ms << "ms) | "
         << "opt " << minD << ".." << maxD << " | unique=" << uniq << "/" << selected.size() << "\n";
    return selected;
}

// ============================================================================
// PART 2: VOLCANO CRACKED OBSIDIAN GENERATOR (4x4 3c & 5x5 4c)
// ============================================================================

struct VolcanoLevel {
    int size = 4;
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

struct VolcanoSpec {
    int id;
    string slug;
    string name;
    string subtitle;
    int size;
    int nPawns; // all distinct colors
    int minCracked;
    int maxCracked;
    int minWalls;
    int maxWalls;
    int minOpt;
    int maxOpt;
    uint32_t seed;
};

// State packs nPawns (5 bits each) + crackedMask (K bits starting at 5*nPawns).
static inline uint32_t stepCracked(
    uint32_t state,
    int S,
    int P,
    int K,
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
        int nr = r + dr, nc = c + dc;
        bool moved = false;
        if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
            int np = nr * S + nc;
            int ci = crackedIdxAtCell[np];
            bool isIntactCracked = (ci >= 0) && ((cmask >> ci) & 1u);
            if (isIntactCracked) {
                brokenBits |= (1u << ci);
            } else if (!permWalls[np] && !occ[np]) {
                r = nr; c = nc;
                moved = true;
            }
        }
        int fp = moved ? (r * S + c) : pos[i];
        occ[fp] = 1;
        nxt[i] = fp;
    }

    uint32_t nextCmask = cmask & ~brokenBits;
    uint32_t res = 0;
    for (int i = 0; i < P; i++) res |= (uint32_t(nxt[i]) << (5 * i));
    res |= (nextCmask << (5 * P));
    (void)K;
    return res;
}

// Fast exact A* solver with fixed walls (no cracking) to test ablation:
// returns true if solvable in <= limitOpt moves with fixedWalls!
static bool solvableFixedWithin(
    const uint8_t* fixedWalls,
    int S,
    int P,
    uint32_t startPawnsKey,
    uint32_t goalPawnsKey,
    int limitOpt
) {
    if (startPawnsKey == goalPawnsKey) return true;
    int N = S * S;
    int gdist[25][25];
    for (int s = 0; s < N; s++) {
        for (int t = 0; t < N; t++) gdist[s][t] = 99;
        if (fixedWalls[s]) continue;
        gdist[s][s] = 0;
        int q[32], qh = 0, qt = 0;
        q[qt++] = s;
        while (qh < qt) {
            int u = q[qh++];
            int r = u / S, c = u % S;
            for (int d = 0; d < 4; d++) {
                int nr = r + DR[d], nc = c + DC[d];
                if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
                    int v = nr * S + nc;
                    if (!fixedWalls[v] && gdist[s][v] == 99) {
                        gdist[s][v] = gdist[s][u] + 1;
                        q[qt++] = v;
                    }
                }
            }
        }
    }

    int gpos[4];
    for (int i = 0; i < P; i++) gpos[i] = (goalPawnsKey >> (5 * i)) & 31;
    auto heur = [&](uint32_t k) -> int {
        int h = 0;
        for (int i = 0; i < P; i++) {
            int d = gdist[(k >> (5 * i)) & 31][gpos[i]];
            if (d > h) h = d;
        }
        return h;
    };

    int8_t noCracked[25];
    for (int i = 0; i < 25; i++) noCracked[i] = -1;

    int h0 = heur(startPawnsKey);
    if (h0 > limitOpt) return false;
    vector<vector<uint32_t>> buckets(limitOpt + 1);
    unordered_map<uint32_t, uint8_t> gMap;
    gMap.reserve(4096);
    gMap[startPawnsKey] = 0;
    buckets[h0].push_back(startPawnsKey);

    int expanded = 0;
    for (int f = h0; f <= limitOpt; f++) {
        for (size_t bi = 0; bi < buckets[f].size(); bi++) {
            uint32_t u = buckets[f][bi];
            int g = gMap[u];
            if (g + heur(u) > f) continue;
            if (u == goalPawnsKey) return true;
            if (++expanded > 25000) return false;
            for (int d = 0; d < 4; d++) {
                uint32_t v = stepCracked(u, S, P, 0, fixedWalls, noCracked, d);
                if (v == u) continue;
                int ng = g + 1;
                if (ng > limitOpt) continue;
                auto it = gMap.find(v);
                if (it == gMap.end() || ng < it->second) {
                    int nf = ng + heur(v);
                    if (nf <= limitOpt) {
                        if (v == goalPawnsKey) return true;
                        gMap[v] = static_cast<uint8_t>(ng);
                        buckets[nf].push_back(v);
                    }
                }
            }
        }
    }
    return false;
}

static vector<VolcanoLevel> generateVolcanoBook(const VolcanoSpec& spec) {
    int S = spec.size, N = S * S, P = spec.nPawns;
    uint32_t pawnMask = (1u << (5 * P)) - 1u;
    mt19937 rng(spec.seed);

    vector<VolcanoLevel> pool;
    unordered_set<string> seenSigs;
    int boardsTried = 0;
    auto t0 = chrono::steady_clock::now();

    while (static_cast<int>(pool.size()) < 260 && boardsTried < 18000) {
        boardsTried++;
        uint8_t permWalls[25] = {0};
        int nWalls = spec.minWalls + (rng() % (spec.maxWalls - spec.minWalls + 1));
        int placedW = 0;
        for (int tries = 0; tries < 80 && placedW < nWalls; tries++) {
            int c = rng() % N;
            if (!permWalls[c]) { permWalls[c] = 1; placedW++; }
        }
        if (!isConnected(permWalls, S, N - placedW)) continue;

        int K = spec.minCracked + (rng() % (spec.maxCracked - spec.minCracked + 1));
        vector<int> cracked;
        int8_t crackedIdx[25];
        for (int i = 0; i < 25; i++) crackedIdx[i] = -1;

        vector<int> openCells;
        for (int i = 0; i < N; i++) if (!permWalls[i]) openCells.push_back(i);
        if (static_cast<int>(openCells.size()) < P + K + 2) continue;
        shuffle(openCells.begin(), openCells.end(), rng);
        for (int i = 0; i < K; i++) {
            cracked.push_back(openCells[i]);
            crackedIdx[openCells[i]] = static_cast<int8_t>(i);
        }
        sort(cracked.begin(), cracked.end());
        for (int i = 0; i < 25; i++) crackedIdx[i] = -1;
        for (int i = 0; i < K; i++) crackedIdx[cracked[i]] = static_cast<int8_t>(i);

        // Place P starting pawns on remaining open cells (not perm wall, not cracked)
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

        // Exact layer-by-layer forward BFS bounded by maxStates = 22000 & depth = spec.maxOpt
        unordered_map<uint32_t, uint8_t> dist;
        unordered_map<uint32_t, uint32_t> parentState;
        unordered_map<uint32_t, int8_t> parentDir;
        unordered_map<uint32_t, uint8_t> optPaths;
        unordered_map<uint32_t, uint8_t> firstMask;
        dist.reserve(16384);
        parentState.reserve(16384);
        parentDir.reserve(16384);
        optPaths.reserve(16384);
        firstMask.reserve(16384);

        unordered_map<uint32_t, uint8_t> goalBestD;
        unordered_map<uint32_t, uint8_t> goalPaths;
        unordered_map<uint32_t, uint8_t> goalFirstMask;
        unordered_map<uint32_t, uint32_t> goalRepState;
        goalBestD.reserve(8192);

        dist[startState] = 0;
        optPaths[startState] = 1;
        firstMask[startState] = 0;
        goalBestD[startPawns] = 0;

        vector<uint32_t> frontier = {startState};
        int completedDepth = 0;
        bool capped = false;
        const size_t maxStates = (P <= 3) ? 20000 : 28000;

        for (int d = 0; d < spec.maxOpt && !frontier.empty(); d++) {
            vector<uint32_t> nextF;
            nextF.reserve(frontier.size() * 2);
            for (uint32_t u : frontier) {
                uint8_t uPaths = optPaths[u];
                uint8_t uFirst = firstMask[u];
                for (int dir = 0; dir < 4; dir++) {
                    uint32_t v = stepCracked(u, S, P, K, permWalls, crackedIdx, dir);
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

        if (completedDepth < spec.minOpt) continue;

        vector<uint32_t> cands;
        for (const auto& [gk, d] : goalBestD) {
            if (d < spec.minOpt || d > completedDepth) continue;
            if (goalPaths[gk] > 2) continue;
            if (__builtin_popcount(goalFirstMask[gk]) != 1) continue;
            uint32_t rep = goalRepState[gk];
            uint32_t endCmask = rep >> (5 * P);
            // Must break at least 1 cracked block along the optimal solve!
            if (endCmask == fullCmask) continue;
            // Goal cells should not start already sitting under a cracked block or more than 1 starting pawn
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

        // Precompute "all cracked blocks permanent" wall grid for ablation
        uint8_t allPermWalls[25];
        for (int i = 0; i < N; i++) allPermWalls[i] = permWalls[i] || (crackedIdx[i] >= 0);

        int bestIdx = -1;
        double bestScore = -1e9;
        VolcanoLevel bestLv;

        int limit = min<int>(8, cands.size());
        for (int ci = 0; ci < limit; ci++) {
            uint32_t gk = cands[ci];
            int d = goalBestD[gk];
            uint32_t rep = goalRepState[gk];
            uint32_t endCmask = rep >> (5 * P);
            int brokenCnt = __builtin_popcount(fullCmask ^ endCmask);
            int intactCnt = __builtin_popcount(endCmask);

            // Ablation 1 (Essential shatter): If cracked blocks were indestructible permanent walls,
            // it MUST NOT be solvable in <= d moves! (Proves shattering is genuinely required!)
            if (solvableFixedWithin(allPermWalls, S, P, startPawns, gk, d)) continue;

            // Ablation 2 (Not purely a nuisance wall): If ALL cracked blocks were removed,
            // it MUST NOT be solvable in <= d moves! (Proves at least one cracked block acted as a brake/tool!)
            // NOTE: We intentionally do NOT require *every* single cracked block to be broken —
            // allowing 0..1 intact "red herring" cracked block avoids Chekhov's gun!
            if (solvableFixedWithin(permWalls, S, P, startPawns, gk, d)) continue;

            // Greedy rollout check (reject greedy-solvable puzzles)
            {
                unordered_set<uint32_t> gseen = {startState};
                uint32_t gcur = startState;
                bool greedySolved = false;
                int gpos[4];
                for (int i = 0; i < P; i++) gpos[i] = (gk >> (5 * i)) & 31;
                for (int st = 0; st < d + 1; st++) {
                    int bestM = 1e9;
                    uint32_t bestN = 0;
                    bool found = false;
                    for (int dir = 0; dir < 4; dir++) {
                        uint32_t nxt = stepCracked(gcur, S, P, K, permWalls, crackedIdx, dir);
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
                    gseen.insert(bestN);
                    gcur = bestN;
                }
                if (greedySolved) continue;
            }

            // Reconstruct solution
            string sol;
            sol.reserve(d);
            uint32_t cur = rep;
            while (cur != startState) {
                sol.push_back(DCH[parentDir[cur]]);
                cur = parentState[cur];
            }
            reverse(sol.begin(), sol.end());

            // Score: crisp unique path + mix of pure (0 intact) and red-herring (1 intact) cracked blocks
            double sc = (goalPaths[gk] == 1 ? 30.0 : 14.0) + brokenCnt * 8.0 + (intactCnt == 1 ? 4.0 : 0.0) + d * 1.5;
            if (sc > bestScore) {
                bestScore = sc;
                bestIdx = ci;
                bestLv = VolcanoLevel{};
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

    sort(pool.begin(), pool.end(), [](const VolcanoLevel& a, const VolcanoLevel& b) {
        if (a.opt != b.opt) return a.opt < b.opt;
        return a.quality > b.quality;
    });

    vector<VolcanoLevel> selected;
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
                 [](const VolcanoLevel& a, const VolcanoLevel& b) { return a.opt < b.opt; });
        }
    }

    auto ms = chrono::duration_cast<chrono::milliseconds>(chrono::steady_clock::now() - t0).count();
    int minD = 99, maxD = 0, uniq = 0, redHerring = 0;
    for (const auto& lv : selected) {
        minD = min(minD, lv.opt); maxD = max(maxD, lv.opt);
        if (lv.optPaths == 1) uniq++;
        if (lv.brokenCount < static_cast<int>(lv.cracked.size())) redHerring++;
    }
    cout << "[Volcano] " << spec.name << ": " << selected.size()
         << " levels (pool " << pool.size() << " from " << boardsTried << " boards in " << ms << "ms) | "
         << "opt " << minD << ".." << maxD << " | unique=" << uniq << "/" << selected.size()
         << " | withRedHerringCracked=" << redHerring << "/" << selected.size() << "\n";
    return selected;
}

static void writeVineBook(ostream& out, const VineSpec& spec, const vector<VineLevel>& levels) {
    out << "{\"id\":" << spec.id << ",\"mode\":\"classic\",\"biome\":\"forest\",\"slug\":\"" << spec.slug
        << "\",\"name\":\"" << spec.name << "\",\"subtitle\":\"" << spec.subtitle
        << "\",\"size\":" << spec.size << ",\"colors\":" << (spec.nPairs * 2 + spec.nFree) << ",\"levels\":[\n";
    for (size_t i = 0; i < levels.size(); i++) {
        const auto& lv = levels[i];
        out << "  {\"id\":" << (i + 1) << ",\"size\":" << lv.size << ",\"opt\":" << lv.opt
            << ",\"solution\":\"" << lv.solution << "\",\"walls\":[";
        for (size_t j = 0; j < lv.walls.size(); j++) { if (j) out << ","; out << lv.walls[j]; }
        out << "],\"pawns\":[";
        for (size_t j = 0; j < lv.pawns.size(); j++) { if (j) out << ","; out << "[" << lv.pawns[j].first << "," << lv.pawns[j].second << "]"; }
        out << "],\"goals\":[";
        for (size_t j = 0; j < lv.goals.size(); j++) { if (j) out << ","; out << "[" << lv.goals[j].first << "," << lv.goals[j].second << "]"; }
        out << "],\"links\":[";
        for (size_t j = 0; j < lv.links.size(); j++) { if (j) out << ","; out << "[" << lv.links[j].first << "," << lv.links[j].second << "]"; }
        out << "]}";
        if (i + 1 < levels.size()) out << ",";
        out << "\n";
    }
    out << "]}";
}

static void writeVolcanoBook(ostream& out, const VolcanoSpec& spec, const vector<VolcanoLevel>& levels) {
    out << "{\"id\":" << spec.id << ",\"mode\":\"classic\",\"biome\":\"volcano\",\"slug\":\"" << spec.slug
        << "\",\"name\":\"" << spec.name << "\",\"subtitle\":\"" << spec.subtitle
        << "\",\"size\":" << spec.size << ",\"colors\":" << spec.nPawns << ",\"levels\":[\n";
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

int main() {
    VineSpec f4{201, "forest-4x4-vines", "4×4 · Vines", "3 colors · 1 vine pair", 4, 1, 1, 5, 13, 2, 4, 77001u};
    VineSpec f5d{202, "forest-5x5-double-vines", "5×5 · Double Vines", "5 colors · 2 vine pairs", 5, 2, 1, 6, 15, 3, 6, 77002u};
    VolcanoSpec v4{301, "volcano-4x4-obsidian", "4×4 · Cracked Obsidian", "3 colors · one-use brakes", 4, 3, 1, 2, 1, 3, 5, 13, 88001u};
    VolcanoSpec v5{302, "volcano-5x5-obsidian", "5×5 · Cracked Obsidian", "4 colors · one-use brakes", 5, 4, 2, 3, 3, 5, 6, 14, 88002u};

    auto f4Levels = generateVineBook(f4);
    auto f5dLevels = generateVineBook(f5d);
    auto v4Levels = generateVolcanoBook(v4);
    auto v5Levels = generateVolcanoBook(v5);

    ofstream out("/tmp/biome_books.json");
    out << "{\n  \"forest_extra\": [\n";
    writeVineBook(out, f4, f4Levels);
    out << ",\n";
    writeVineBook(out, f5d, f5dLevels);
    out << "\n  ],\n  \"volcano\": [\n";
    writeVolcanoBook(out, v4, v4Levels);
    out << ",\n";
    writeVolcanoBook(out, v5, v5Levels);
    out << "\n  ]\n}\n";
    return 0;
}
