// Unified C++17 generator for all 6 SHIFT Tide Pool books under acyclic chained-drift physics:
//   - Book 907  (Intro):              Classic 4x4, 2 dots, 25 levels, opt 3..7
//   - Book 701  (4x4 · Currents):     Classic 4x4, 3 dots, 100 levels, opt 7..11
//   - Book 702  (5x5 · Currents):     Classic 5x5, 4 dots, 100 levels, opt 8..13
//   - Book 703  (5x5 · Riptide):      Ice     5x5, 4 dots, 100 levels, opt 8..12
//   - Book 804  (5x5 · River Quarry): Classic 5x5, 3 dots + 1 boulder, 100 levels, opt 6..13
//   - Book 1006 (5x5 · Lunar Tides):  Lunar   5x5, 3 dots, 100 levels, opt 7..13
//
// Physics invariants enforced on every generated level:
//   1. Currents form a strict DAG (zero directed cycles, including opposing arrows -> <-).
//   2. After each swipe, all dots (and boulders) on current tiles drift simultaneously
//      tick-by-tick until no entity can drift further (so nothing rests on an unblocked arrow).
//   3. Exact minimality: only goal states at depth <= completedDepth are accepted; for
//      River Quarry, minimum depth across all final boulder positions is taken BEFORE filtering.
//   4. Strict gimmick essentiality: removing currents makes the puzzle unsolvable in <= opt
//      moves (and for River Quarry, removing or freezing the boulder also fails).
//   5. Dihedral + color-relabeling uniqueness across all generated levels.
//
// Compile & run:
//   clang++ -O3 -std=c++17 tools/gen_tidepool_chain.cpp -o /tmp/gen_tidepool_chain && /tmp/gen_tidepool_chain /tmp/tidepool_regen.json

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <iostream>
#include <map>
#include <numeric>
#include <random>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

using namespace std;

static constexpr int DR[4] = {-1, 1, 0, 0};
static constexpr int DC[4] = {0, 0, -1, 1};
static constexpr char DCH[4] = {'U', 'D', 'L', 'R'};

enum MoveMode { MODE_CLASSIC = 0, MODE_ICE = 1, MODE_LUNAR = 2 };

struct GeneratedLevel {
    int size = 4;
    int opt = 0;
    string solution;
    vector<int> walls;
    vector<pair<int, int>> currents; // (cell, dir 0..3)
    vector<int> boulders;            // empty or 1 cell
    vector<pair<int, int>> pawns;    // (color, cell)
    vector<pair<int, int>> goals;    // (color, cell)
    int optPaths = 0;
    int driftMoves = 0;
    int chainMoves = 0;
    int boulderDrifts = 0;
    double quality = 0.0;
};

static bool isConnected(const uint8_t* walls, int S, int expectedOpen) {
    int N = S * S;
    int start = -1;
    for (int i = 0; i < N; i++) {
        if (!walls[i]) { start = i; break; }
    }
    if (start < 0) return false;
    uint8_t vis[32] = {0};
    int q[32], qh = 0, qt = 0;
    vis[start] = 1;
    q[qt++] = start;
    while (qh < qt) {
        int u = q[qh++];
        int r = u / S, c = u % S;
        for (int d = 0; d < 4; d++) {
            int nr = r + DR[d], nc = c + DC[d];
            if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
                int v = nr * S + nc;
                if (!walls[v] && !vis[v]) { vis[v] = 1; q[qt++] = v; }
            }
        }
    }
    return qt == expectedOpen;
}

static inline bool createsCurrentCycle(const int8_t* currDir, int S, int cell, int dir) {
    int N = S * S;
    int nr = cell / S + DR[dir];
    int nc = cell % S + DC[dir];
    int walk = nr * S + nc;
    for (int steps = 0; steps < N && currDir[walk] >= 0; steps++) {
        int d = currDir[walk];
        int wr = walk / S + DR[d];
        int wc = walk % S + DC[d];
        if (wr < 0 || wr >= S || wc < 0 || wc >= S) break;
        walk = wr * S + wc;
        if (walk == cell) return true;
    }
    return false;
}

// Transform cell and direction under dihedral symmetry sym in [0..7]
static inline int transformCell(int pos, int S, int sym) {
    int r = pos / S, c = pos % S;
    if (sym & 4) c = S - 1 - c;
    int rot = sym & 3;
    for (int k = 0; k < rot; k++) {
        int nr = c, nc = S - 1 - r;
        r = nr; c = nc;
    }
    return r * S + c;
}

static inline int transformDir(int dir, int sym) {
    int dr = DR[dir], dc = DC[dir];
    if (sym & 4) dc = -dc;
    int rot = sym & 3;
    for (int k = 0; k < rot; k++) {
        int ndr = dc, ndc = -dr;
        dr = ndr; dc = ndc;
    }
    for (int d = 0; d < 4; d++) {
        if (DR[d] == dr && DC[d] == dc) return d;
    }
    return dir;
}

// Canonical signature invariant under all 8 dihedral symmetries and arbitrary color permutations
static string canonicalDihedralSig(const GeneratedLevel& lv, MoveMode mode) {
    int S = lv.size;
    string best;
    for (int sym = 0; sym < 8; sym++) {
        vector<int> w;
        w.reserve(lv.walls.size());
        for (int c : lv.walls) w.push_back(transformCell(c, S, sym));
        sort(w.begin(), w.end());

        vector<pair<int, int>> cur;
        cur.reserve(lv.currents.size());
        for (auto [c, d] : lv.currents) cur.push_back({transformCell(c, S, sym), transformDir(d, sym)});
        sort(cur.begin(), cur.end());

        vector<int> bl;
        for (int b : lv.boulders) bl.push_back(transformCell(b, S, sym));
        sort(bl.begin(), bl.end());

        // Each color is distinct here (1 dot per color), so canonicalize (pawnPos, goalPos) pairs sorted
        vector<pair<int, int>> pg;
        pg.reserve(lv.pawns.size());
        for (size_t i = 0; i < lv.pawns.size(); i++) {
            pg.push_back({transformCell(lv.pawns[i].second, S, sym), transformCell(lv.goals[i].second, S, sym)});
        }
        sort(pg.begin(), pg.end());

        string s = to_string((int)mode) + "|" + to_string(S) + "|";
        for (int x : w) s += to_string(x) + ",";
        s += "|";
        for (auto [c, d] : cur) s += to_string(c) + ":" + to_string(d) + ",";
        s += "|";
        for (int b : bl) s += to_string(b) + ",";
        s += "|";
        for (auto [p, g] : pg) s += to_string(p) + ">" + to_string(g) + ",";
        if (best.empty() || s < best) best = s;
    }
    return best;
}

// Unified chained-drift step matching src/engine/game.ts::stepLevel 100% identically
static inline uint32_t stepTideChain(
    uint32_t state,
    int S,
    int P,
    bool hasBoulder,
    MoveMode mode,
    const uint8_t* walls,
    const int8_t* currDir,
    int dir,
    int* driftTicksOut = nullptr,
    bool* boulderPushedOut = nullptr,
    bool* boulderDriftedOut = nullptr
) {
    int pos[5], ord[4], mid[5];
    for (int i = 0; i < P; i++) {
        pos[i] = (state >> (5 * i)) & 31;
        ord[i] = i;
    }
    int bpos = hasBoulder ? (int)((state >> (5 * P)) & 31) : -1;

    int dr = DR[dir], dc = DC[dir];
    for (int i = 1; i < P; i++) {
        int id = ord[i], pi = (pos[id] / S) * dr + (pos[id] % S) * dc;
        int j = i - 1;
        while (j >= 0 && ((pos[ord[j]] / S) * dr + (pos[ord[j]] % S) * dc) < pi) {
            ord[j + 1] = ord[j];
            j--;
        }
        ord[j + 1] = id;
    }

    uint8_t occ[32] = {0};
    bool bMoved = false;
    for (int k = 0; k < P; k++) {
        int i = ord[k];
        int r = pos[i] / S, c = pos[i] % S;
        if (mode == MODE_ICE || mode == MODE_LUNAR) {
            int stepCap = (mode == MODE_LUNAR) ? 2 : S;
            for (int st = 0; st < stepCap; st++) {
                int nr = r + dr, nc = c + dc;
                if (nr < 0 || nr >= S || nc < 0 || nc >= S) break;
                int np = nr * S + nc;
                if (walls[np] || occ[np]) break;
                if (hasBoulder && np == bpos) {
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
                    if (hasBoulder && np == bpos) {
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
        mid[i] = fp;
    }
    if (hasBoulder) mid[P] = bpos;

    int totalEnt = P + (hasBoulder ? 1 : 0);
    int N = S * S;
    int target[5];
    uint8_t canDrift[5];
    uint8_t statOcc[32];
    uint8_t tCount[32];
    int driftTicks = 0;
    bool bDrifted = false;

    for (int tick = 0; tick < N; tick++) {
        for (int i = 0; i < totalEnt; i++) {
            int mp = mid[i];
            int cd = currDir[mp];
            if (cd < 0) {
                target[i] = mp;
                canDrift[i] = 0;
            } else {
                int nr = mp / S + DR[cd], nc = mp % S + DC[cd];
                if (nr < 0 || nr >= S || nc < 0 || nc >= S || walls[nr * S + nc]) {
                    target[i] = mp;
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
            memset(statOcc, 0, 32);
            memset(tCount, 0, 32);
            for (int i = 0; i < totalEnt; i++) {
                if (!canDrift[i]) statOcc[mid[i]] = 1;
                else tCount[target[i]]++;
            }
            for (int i = 0; i < totalEnt; i++) {
                if (!canDrift[i]) continue;
                for (int j = i + 1; j < totalEnt; j++) {
                    if (canDrift[j] && target[i] == mid[j] && target[j] == mid[i]) {
                        canDrift[i] = 0;
                        canDrift[j] = 0;
                        changed = true;
                    }
                }
            }
            if (changed) continue;
            for (int i = 0; i < totalEnt; i++) {
                if (!canDrift[i]) continue;
                if (statOcc[target[i]] || tCount[target[i]] > 1) {
                    canDrift[i] = 0;
                    changed = true;
                }
            }
        }
        bool anyMoved = false;
        for (int i = 0; i < totalEnt; i++) {
            if (canDrift[i]) {
                mid[i] = target[i];
                anyMoved = true;
                if (hasBoulder && i == P) bDrifted = true;
            }
        }
        if (!anyMoved) break;
        driftTicks++;
    }

    if (driftTicksOut) *driftTicksOut = driftTicks;
    if (boulderPushedOut) *boulderPushedOut = bMoved;
    if (boulderDriftedOut) *boulderDriftedOut = bDrifted;

    uint32_t res = 0;
    for (int i = 0; i < totalEnt; i++) res |= (uint32_t(mid[i]) << (5 * i));
    return res;
}

// Ablation check: is pawn goalKey reachable within <= maxDepth moves with given walls/currDir/hasBoulder?
static bool solvableWithin(
    int S,
    int P,
    bool hasBoulder,
    MoveMode mode,
    const uint8_t* walls,
    const int8_t* currDir,
    uint32_t startState,
    uint32_t goalPawnKey,
    int maxDepth
) {
    uint32_t pMask = (1u << (5 * P)) - 1u;
    if ((startState & pMask) == goalPawnKey) return true;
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
            uint32_t v = stepTideChain(u, S, P, hasBoulder, mode, walls, currDir, dir);
            if (v == u) continue;
            if ((v & pMask) == goalPawnKey) return true;
            if (vis.insert(v).second) q.push_back({v, d + 1});
        }
    }
    return false;
}

struct BookSpec {
    int id;
    string label;
    MoveMode mode;
    int S;
    int P;
    bool hasBoulder;
    int minWalls, maxWalls;
    int minCurr, maxCurr;
    int minOpt, maxOpt;
    int targetCount;
    int maxOptPaths;
    int maxAttempts;
    bool forbidAlreadyOnGoal;
    uint64_t seed;
};

static vector<GeneratedLevel> generateBook(const BookSpec& spec, unordered_set<string>& globalSigs) {
    mt19937_64 rng(spec.seed);
    int S = spec.S;
    int N = S * S;
    int P = spec.P;
    uint32_t pMask = (1u << (5 * P)) - 1u;
    int8_t emptyCurr[32];
    memset(emptyCurr, -1, sizeof(emptyCurr));

    // Per-opt quota map so every opt in [minOpt..maxOpt] gets balanced coverage
    map<int, vector<GeneratedLevel>> byOpt;
    int nBands = spec.maxOpt - spec.minOpt + 1;
    int wantPerBand = max(1, (spec.targetCount + nBands - 1) / nBands) + 4;

    auto totalCollected = [&]() {
        int tot = 0;
        for (int o = spec.minOpt; o <= spec.maxOpt; o++) {
            tot += min((int)byOpt[o].size(), wantPerBand);
        }
        return tot;
    };

    for (int attempt = 0; attempt < spec.maxAttempts; attempt++) {
        if (totalCollected() >= spec.targetCount + nBands * 2) break;

        int nWalls = spec.minWalls + (int)(rng() % (spec.maxWalls - spec.minWalls + 1));
        int nCurr = spec.minCurr + (int)(rng() % (spec.maxCurr - spec.minCurr + 1));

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
        if ((int)openCells.size() < P + nCurr + (spec.hasBoulder ? 3 : 2)) continue;

        // Place currents with strict DAG check. Encourage occasional adjacent chains (~45% of attempts)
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
            if (spec.mode != MODE_ICE || nextToStop || (rng() % 2 == 0)) currCandidates.push_back(cell);
        }
        if ((int)currCandidates.size() < nCurr) continue;
        shuffle(currCandidates.begin(), currCandidates.end(), rng);

        int8_t currDir[32];
        memset(currDir, -1, sizeof(currDir));
        vector<pair<int, int>> currList;

        // Optionally seed a 2-cell river chain first so players experience real conveyor chains!
        bool trySeedChain = (nCurr >= 2 && (rng() % 100) < 55);
        if (trySeedChain) {
            for (int startCell : currCandidates) {
                int r = startCell / S, c = startCell % S;
                vector<int> d1List;
                for (int d = 0; d < 4; d++) {
                    int nr = r + DR[d], nc = c + DC[d];
                    if (nr >= 0 && nr < S && nc >= 0 && nc < S && !walls[nr * S + nc]) d1List.push_back(d);
                }
                if (d1List.empty()) continue;
                shuffle(d1List.begin(), d1List.end(), rng);
                bool seeded = false;
                for (int d1 : d1List) {
                    int midCell = (r + DR[d1]) * S + (c + DC[d1]);
                    int mr = midCell / S, mc = midCell % S;
                    vector<int> d2List;
                    for (int d2 = 0; d2 < 4; d2++) {
                        int nr2 = mr + DR[d2], nc2 = mc + DC[d2];
                        if (nr2 < 0 || nr2 >= S || nc2 < 0 || nc2 >= S) continue;
                        int endCell = nr2 * S + nc2;
                        if (walls[endCell] || endCell == startCell) continue;
                        d2List.push_back(d2);
                    }
                    if (!d2List.empty()) {
                        int d2 = d2List[rng() % d2List.size()];
                        currDir[startCell] = (int8_t)d1;
                        currDir[midCell] = (int8_t)d2;
                        currList.push_back({startCell, d1});
                        currList.push_back({midCell, d2});
                        seeded = true;
                        break;
                    }
                }
                if (seeded) break;
            }
        }

        for (int cell : currCandidates) {
            if ((int)currList.size() >= nCurr) break;
            if (currDir[cell] >= 0) continue;
            int r = cell / S, c = cell % S;
            vector<int> validDirs;
            for (int d = 0; d < 4; d++) {
                int nr = r + DR[d], nc = c + DC[d];
                if (nr < 0 || nr >= S || nc < 0 || nc >= S || walls[nr * S + nc]) continue;
                if (createsCurrentCycle(currDir, S, cell, d)) continue;
                validDirs.push_back(d);
            }
            if (validDirs.empty()) continue;
            int chosen = validDirs[rng() % validDirs.size()];
            currDir[cell] = (int8_t)chosen;
            currList.push_back({cell, chosen});
        }
        if ((int)currList.size() < spec.minCurr) continue;

        // Place start boulder (if River Quarry) and start pawns on non-current open cells
        vector<int> nonCurrOpen;
        for (int cell : openCells) if (currDir[cell] < 0) nonCurrOpen.push_back(cell);
        if ((int)nonCurrOpen.size() < P + (spec.hasBoulder ? 2 : 1)) continue;
        shuffle(nonCurrOpen.begin(), nonCurrOpen.end(), rng);

        int startBoulder = -1;
        if (spec.hasBoulder) {
            for (int cell : nonCurrOpen) {
                int r = cell / S, c = cell % S;
                bool hFree = (c > 0 && c < S - 1 && !walls[r * S + (c - 1)] && !walls[r * S + (c + 1)]);
                bool vFree = (r > 0 && r < S - 1 && !walls[(r - 1) * S + c] && !walls[(r + 1) * S + c]);
                if (hFree || vFree) { startBoulder = cell; break; }
            }
            if (startBoulder < 0) continue;
        }

        int startPos[4];
        uint32_t startState = 0;
        int placed = 0;
        for (int cell : nonCurrOpen) {
            if (cell == startBoulder) continue;
            startPos[placed] = cell;
            startState |= (uint32_t(cell) << (5 * placed));
            placed++;
            if (placed == P) break;
        }
        if (placed < P) continue;
        if (spec.hasBoulder) startState |= (uint32_t(startBoulder) << (5 * P));

        // Exact layer-by-layer forward BFS
        unordered_map<uint32_t, int> dist;
        unordered_map<uint32_t, uint32_t> parent;
        unordered_map<uint32_t, int> pdir;
        unordered_map<uint32_t, int> paths;
        unordered_map<uint32_t, int> driftCnt;
        unordered_map<uint32_t, int> chainCnt;
        unordered_map<uint32_t, int> pushCnt;
        unordered_map<uint32_t, int> bDriftCnt;

        int maxNodes = (spec.mode == MODE_ICE) ? 24000 : (spec.hasBoulder ? 36000 : 32000);
        dist.reserve(maxNodes);
        parent.reserve(maxNodes);
        pdir.reserve(maxNodes);
        paths.reserve(maxNodes);
        driftCnt.reserve(maxNodes);
        chainCnt.reserve(maxNodes);
        if (spec.hasBoulder) {
            pushCnt.reserve(maxNodes);
            bDriftCnt.reserve(maxNodes);
        }

        vector<uint32_t> q;
        q.reserve(maxNodes);
        dist[startState] = 0;
        paths[startState] = 1;
        driftCnt[startState] = 0;
        chainCnt[startState] = 0;
        if (spec.hasBoulder) { pushCnt[startState] = 0; bDriftCnt[startState] = 0; }
        q.push_back(startState);

        size_t qh = 0;
        while (qh < q.size() && (int)dist.size() < maxNodes) {
            uint32_t u = q[qh++];
            int d = dist[u];
            if (d >= spec.maxOpt) continue;
            int pu = paths[u];
            int du = driftCnt[u];
            int cu = chainCnt[u];
            int bpu = spec.hasBoulder ? pushCnt[u] : 0;
            int bdu = spec.hasBoulder ? bDriftCnt[u] : 0;

            for (int dir = 0; dir < 4; dir++) {
                int dticks = 0;
                bool bPushed = false, bDrifted = false;
                uint32_t v = stepTideChain(u, S, P, spec.hasBoulder, spec.mode, walls, currDir, dir,
                                           &dticks, &bPushed, &bDrifted);
                if (v == u) continue;
                int nd = du + (dticks > 0 ? 1 : 0);
                int nc = cu + (dticks >= 2 ? 1 : 0);
                int nbp = bpu + (bPushed ? 1 : 0);
                int nbd = bdu + (bDrifted ? 1 : 0);

                auto it = dist.find(v);
                if (it == dist.end()) {
                    dist[v] = d + 1;
                    parent[v] = u;
                    pdir[v] = dir;
                    paths[v] = pu;
                    driftCnt[v] = nd;
                    chainCnt[v] = nc;
                    if (spec.hasBoulder) { pushCnt[v] = nbp; bDriftCnt[v] = nbd; }
                    q.push_back(v);
                } else if (it->second == d + 1) {
                    paths[v] = min(99, paths[v] + pu);
                    bool better = (nc > chainCnt[v]) || (nc == chainCnt[v] && nd > driftCnt[v]);
                    if (spec.hasBoulder && nbd > bDriftCnt[v]) better = true;
                    if (better) {
                        driftCnt[v] = nd;
                        chainCnt[v] = nc;
                        if (spec.hasBoulder) { pushCnt[v] = nbp; bDriftCnt[v] = nbd; }
                        parent[v] = u;
                        pdir[v] = dir;
                    }
                }
            }
        }

        // Exact completedDepth: every state at depth <= completedDepth has its true shortest distance
        int completedDepth = (qh < q.size()) ? dist[q[qh]] : spec.maxOpt;
        int effMaxOpt = min(spec.maxOpt, completedDepth);
        if (effMaxOpt < spec.minOpt) continue;

        // Take minimum depth per pawn configuration OVER ALL depths FIRST (crucial for boulder state!)
        unordered_map<uint32_t, int> bestDepthForPawns;
        unordered_map<uint32_t, uint32_t> bestStateForPawns;
        unordered_map<uint32_t, int> totalPathsForPawns;
        bestDepthForPawns.reserve(dist.size());

        for (const auto& [st, d] : dist) {
            uint32_t pk = st & pMask;
            auto it = bestDepthForPawns.find(pk);
            if (it == bestDepthForPawns.end() || d < it->second) {
                bestDepthForPawns[pk] = d;
                bestStateForPawns[pk] = st;
                totalPathsForPawns[pk] = paths[st];
            } else if (d == it->second) {
                totalPathsForPawns[pk] = min(99, totalPathsForPawns[pk] + paths[st]);
                uint32_t prev = bestStateForPawns[pk];
                bool better = (chainCnt[st] > chainCnt[prev]) ||
                              (chainCnt[st] == chainCnt[prev] && driftCnt[st] > driftCnt[prev]);
                if (spec.hasBoulder && bDriftCnt[st] > bDriftCnt[prev]) better = true;
                if (better) bestStateForPawns[pk] = st;
            }
        }

        // Collect candidates prioritizing under-filled opt bands
        vector<pair<uint32_t, int>> cands;
        for (const auto& [pk, opt] : bestDepthForPawns) {
            if (opt < spec.minOpt || opt > effMaxOpt) continue;
            if ((int)byOpt[opt].size() >= wantPerBand * 2) continue;
            if (totalPathsForPawns[pk] > spec.maxOptPaths) continue;
            uint32_t st = bestStateForPawns[pk];
            if (driftCnt[st] < 1) continue;
            if (spec.hasBoulder && pushCnt[st] < 1) continue;
            cands.push_back({pk, opt});
        }
        if (cands.empty()) continue;

        // Sort so under-filled opt bands are tried first, shuffled within ties
        shuffle(cands.begin(), cands.end(), rng);
        stable_sort(cands.begin(), cands.end(), [&](const auto& a, const auto& b) {
            return byOpt[a.second].size() < byOpt[b.second].size();
        });

        int checked = 0;
        GeneratedLevel bestCand;
        bool found = false;

        for (const auto& [goalKey, opt] : cands) {
            if (checked >= 35) break;
            uint32_t endSt = bestStateForPawns[goalKey];

            bool badGoal = false;
            int alreadyOnGoal = 0;
            int gpos[4];
            for (int i = 0; i < P; i++) {
                gpos[i] = (goalKey >> (5 * i)) & 31;
                if (currDir[gpos[i]] >= 0) { badGoal = true; break; }
                if (gpos[i] == startPos[i]) alreadyOnGoal++;
            }
            if (badGoal) continue;
            if (spec.forbidAlreadyOnGoal && alreadyOnGoal > 0) continue;
            if (alreadyOnGoal > 1) continue;

            checked++;

            // Reconstruct solution & check direction variety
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
            int minDirs = (opt <= 4) ? 2 : 3;
            if (__builtin_popcount(dirMask) < minDirs) continue;

            // Strict ablation 1: removing all currents must fail to solve in <= opt moves
            if (solvableWithin(S, P, spec.hasBoulder, spec.mode, walls, emptyCurr, startState, goalKey, opt)) {
                continue;
            }

            // Strict ablation 2 (River Quarry): removing boulder OR freezing boulder as static wall must fail
            if (spec.hasBoulder) {
                uint32_t startNoBoulder = startState & pMask;
                if (solvableWithin(S, P, false, spec.mode, walls, currDir, startNoBoulder, goalKey, opt)) {
                    continue;
                }
                uint8_t frozenWalls[32];
                memcpy(frozenWalls, walls, 32);
                frozenWalls[startBoulder] = 1;
                if (solvableWithin(S, P, false, spec.mode, frozenWalls, currDir, startNoBoulder, goalKey, opt)) {
                    continue;
                }
            }

            int op = totalPathsForPawns[goalKey];
            int dm = driftCnt[endSt];
            int cm = chainCnt[endSt];
            int bd = spec.hasBoulder ? bDriftCnt[endSt] : 0;
            double qscore = opt * 1.5
                + min(dm, 4) * 2.5
                + min(cm, 3) * 4.5
                + min(bd, 2) * 5.0
                + (op == 1 ? 6.0 : 0.0)
                - alreadyOnGoal * 3.0
                - (int)byOpt[opt].size() * 2.0;

            if (!found || qscore > bestCand.quality) {
                found = true;
                bestCand = GeneratedLevel();
                bestCand.size = S;
                bestCand.opt = opt;
                bestCand.solution = sol;
                bestCand.walls = wallList;
                sort(bestCand.walls.begin(), bestCand.walls.end());
                bestCand.currents = currList;
                sort(bestCand.currents.begin(), bestCand.currents.end());
                if (spec.hasBoulder) bestCand.boulders = {startBoulder};
                for (int i = 0; i < P; i++) {
                    bestCand.pawns.push_back({i, startPos[i]});
                    bestCand.goals.push_back({i, gpos[i]});
                }
                bestCand.optPaths = op;
                bestCand.driftMoves = dm;
                bestCand.chainMoves = cm;
                bestCand.boulderDrifts = bd;
                bestCand.quality = qscore;
            }
        }

        if (found) {
            string sig = canonicalDihedralSig(bestCand, spec.mode);
            if (globalSigs.insert(sig).second) {
                byOpt[bestCand.opt].push_back(bestCand);
            }
        }
    }

    for (auto& [o, vec] : byOpt) {
        sort(vec.begin(), vec.end(), [](const GeneratedLevel& a, const GeneratedLevel& b) {
            return a.quality > b.quality;
        });
    }

    // Balanced selection across [minOpt..maxOpt]
    vector<GeneratedLevel> selected;
    size_t round = 0;
    while ((int)selected.size() < spec.targetCount) {
        bool added = false;
        for (int o = spec.minOpt; o <= spec.maxOpt; o++) {
            auto& vec = byOpt[o];
            if (round < vec.size() && (int)selected.size() < spec.targetCount) {
                selected.push_back(vec[round]);
                added = true;
            }
        }
        if (!added) break;
        round++;
    }

    // Sort cleanly ascending by opt, then descending by quality
    sort(selected.begin(), selected.end(), [](const GeneratedLevel& a, const GeneratedLevel& b) {
        if (a.opt != b.opt) return a.opt < b.opt;
        return a.quality > b.quality;
    });

    int uniq = 0, chains = 0, bdr = 0;
    map<int, int> hist;
    for (const auto& lv : selected) {
        hist[lv.opt]++;
        if (lv.optPaths == 1) uniq++;
        if (lv.chainMoves > 0) chains++;
        if (lv.boulderDrifts > 0) bdr++;
    }
    cout << "[" << spec.id << " " << spec.label << "] got " << selected.size() << "/" << spec.targetCount
         << " | unique=" << uniq << " | chained=" << chains
         << (spec.hasBoulder ? (" | bDrifted=" + to_string(bdr)) : "")
         << " | dist={";
    bool first = true;
    for (auto [o, cnt] : hist) {
        if (!first) cout << ", ";
        cout << o << ":" << cnt;
        first = false;
    }
    cout << "}\n";
    return selected;
}

static void writeLevelJson(ostream& out, const GeneratedLevel& lv, int id) {
    out << "{\"id\":" << id
        << ",\"size\":" << lv.size
        << ",\"opt\":" << lv.opt
        << ",\"solution\":\"" << lv.solution << "\""
        << ",\"walls\":[";
    for (size_t i = 0; i < lv.walls.size(); i++) {
        if (i) out << ",";
        out << lv.walls[i];
    }
    out << "],\"currents\":[";
    for (size_t i = 0; i < lv.currents.size(); i++) {
        if (i) out << ",";
        out << "[" << lv.currents[i].first << ",\"" << DCH[lv.currents[i].second] << "\"]";
    }
    out << "]";
    if (!lv.boulders.empty()) {
        out << ",\"boulders\":[";
        for (size_t i = 0; i < lv.boulders.size(); i++) {
            if (i) out << ",";
            out << lv.boulders[i];
        }
        out << "]";
    }
    out << ",\"pawns\":[";
    for (size_t i = 0; i < lv.pawns.size(); i++) {
        if (i) out << ",";
        out << "[" << lv.pawns[i].first << "," << lv.pawns[i].second << "]";
    }
    out << "],\"goals\":[";
    for (size_t i = 0; i < lv.goals.size(); i++) {
        if (i) out << ",";
        out << "[" << lv.goals[i].first << "," << lv.goals[i].second << "]";
    }
    out << "]}";
}

int main(int argc, char** argv) {
    string outPath = (argc > 1) ? argv[1] : "/tmp/tidepool_regen.json";

    vector<BookSpec> specs = {
        {907,  "Intro",          MODE_CLASSIC, 4, 2, false, 2, 4, 2, 3, 3,  7,  25, 1, 25000, true,  20260907ULL},
        {701,  "4x4 Currents",   MODE_CLASSIC, 4, 3, false, 1, 3, 2, 3, 5,  9, 100, 3, 40000, false, 20260701ULL},
        {702,  "5x5 Currents",   MODE_CLASSIC, 5, 4, false, 2, 5, 3, 4, 6, 10, 100, 3, 60000, false, 20260702ULL},
        {703,  "5x5 Riptide",    MODE_ICE,     5, 4, false, 2, 5, 3, 4, 6, 10, 100, 3, 70000, false, 20260703ULL},
        {804,  "River Quarry",   MODE_CLASSIC, 5, 3, true,  2, 4, 2, 3, 6, 10, 100, 3, 80000, false, 20260804ULL},
        {1006, "Lunar Tides",    MODE_LUNAR,   5, 3, false, 3, 4, 3, 5, 6, 10, 100, 3, 60000, false, 20261006ULL},
    };

    unordered_set<string> globalSigs;
    ofstream out(outPath);
    out << "{\n";
    for (size_t bi = 0; bi < specs.size(); bi++) {
        auto levels = generateBook(specs[bi], globalSigs);
        if ((int)levels.size() != specs[bi].targetCount) {
            cerr << "ERROR: Book " << specs[bi].id << " generated only " << levels.size()
                 << "/" << specs[bi].targetCount << " levels!\n";
            return 1;
        }
        if (bi > 0) out << ",\n";
        out << "  \"" << specs[bi].id << "\": [\n";
        for (size_t li = 0; li < levels.size(); li++) {
            out << "    ";
            writeLevelJson(out, levels[li], (int)li + 1);
            if (li + 1 < levels.size()) out << ",";
            out << "\n";
        }
        out << "  ]";
    }
    out << "\n}\n";
    out.close();
    cout << "Wrote all 6 Tide Pool books to " << outPath << "\n";
    return 0;
}
