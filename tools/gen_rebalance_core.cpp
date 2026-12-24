// Unified C++17 campaign rebalancer for Core Plain (Caves/Ice), Desert (Neutral), and Swamp (Pads):
//   - Caves (books.json):  2 (3x3 3c 4..10), 3 (4x4 1c 5..10), 5 (4x4 4c 6..11),
//                          6 (5x5 1c 6..11), 8 (5x5 5c 7..12), 10 (7x7 2c 7..12)
//   - Ice (ice_books.json): 105 (4x4 4c 5..10), 106 (5x5 1c 5..10), 103 (5x5 4c 6..11),
//                           104 (6x6 4c 7..12), 108 (7x7 2c 7..12)
//   - Desert (desert_books.json & ice_books.json):
//                          9 (4x4 classic 5..9), 401 (5x5 classic 6..10),
//                          501 (6x6 classic 7..11), 107 (5x5 ice 6..10)
//                          All enforce STRICT double-ablation (removal + static-wall freeze both fail <= opt).
//   - Swamp (swamp_books.json & ice_books.json):
//                          601 (4x4 classic 5..9), 602 (5x5 classic 6..10), 603 (5x5 ice 6..10)
//                          All enforce zero start dots on pads, min-depth-before-filter, and strict pad ablation.
//
// Compile & run:
//   clang++ -O3 -std=c++17 tools/gen_rebalance_core.cpp -o /tmp/gen_rebalance_core && /tmp/gen_rebalance_core /tmp/rebal_core.json

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstring>
#include <fstream>
#include <iostream>
#include <map>
#include <numeric>
#include <random>
#include <set>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

using namespace std;

static constexpr int DR[4] = {-1, 1, 0, 0};
static constexpr int DC[4] = {0, 0, -1, 1};
static constexpr char DCH[4] = {'U', 'D', 'L', 'R'};

enum CoreKind { CK_PLAIN = 0, CK_DESERT = 1, CK_SWAMP = 2 };

struct CoreLevel {
    int size = 4;
    int opt = 0;
    string solution;
    vector<int> walls;
    vector<int> pads;
    vector<pair<int, int>> pawns; // (color, cell); -1 = neutral
    vector<pair<int, int>> goals; // (color, cell)
    int optPaths = 0;
    double quality = 0.0;
};

static bool isConnected(const uint8_t* walls, int S, int expectedOpen) {
    int N = S * S;
    int start = -1;
    for (int i = 0; i < N; i++) {
        if (!walls[i]) { start = i; break; }
    }
    if (start < 0) return false;
    uint8_t vis[64] = {0};
    int q[64], qh = 0, qt = 0;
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

static string canonicalDihedralSig(const CoreLevel& lv, bool isIce) {
    int S = lv.size;
    string best;
    for (int sym = 0; sym < 8; sym++) {
        vector<int> w, pd, neut;
        for (int x : lv.walls) w.push_back(transformCell(x, S, sym));
        for (int x : lv.pads) pd.push_back(transformCell(x, S, sym));
        sort(w.begin(), w.end());
        sort(pd.begin(), pd.end());

        map<int, pair<vector<int>, vector<int>>> byColor;
        for (auto [c, p] : lv.pawns) {
            int tp = transformCell(p, S, sym);
            if (c < 0) neut.push_back(tp);
            else byColor[c].first.push_back(tp);
        }
        for (auto [c, g] : lv.goals) {
            byColor[c].second.push_back(transformCell(g, S, sym));
        }
        sort(neut.begin(), neut.end());

        vector<string> csigs;
        for (auto& [c, pr] : byColor) {
            sort(pr.first.begin(), pr.first.end());
            sort(pr.second.begin(), pr.second.end());
            string s;
            for (int x : pr.first) s += to_string(x) + ".";
            s += ">";
            for (int x : pr.second) s += to_string(x) + ".";
            csigs.push_back(s);
        }
        sort(csigs.begin(), csigs.end());

        string out = string(isIce ? "I|" : "C|") + to_string(S) + "|";
        for (int x : w) out += to_string(x) + ",";
        out += "|";
        for (int x : pd) out += to_string(x) + ",";
        out += "|";
        for (int x : neut) out += to_string(x) + ",";
        out += "|";
        for (const auto& s : csigs) out += s + ";";
        if (best.empty() || out < best) best = out;
    }
    return best;
}

static inline uint64_t packState(const int* pos, int P, bool sameColor, int bits, uint64_t extra, int extraShift) {
    int tmp[6];
    for (int i = 0; i < P; i++) tmp[i] = pos[i];
    if (sameColor) sort(tmp, tmp + P);
    uint64_t key = 0;
    for (int i = 0; i < P; i++) key |= (uint64_t(tmp[i]) << (bits * i));
    if (extra) key |= (extra << extraShift);
    return key;
}

static inline uint64_t stepCore(
    uint64_t state,
    int S,
    int P,
    bool sameColor,
    int bits,
    bool isIce,
    bool hasPads,
    const uint8_t* walls,
    const int8_t* padIdxAt,
    int extraShift,
    int dir,
    int* sunkCountOut = nullptr
) {
    uint64_t mask = (1ULL << bits) - 1ULL;
    int pos[6], ord[6], nxt[6];
    for (int i = 0; i < P; i++) {
        pos[i] = (int)((state >> (bits * i)) & mask);
        ord[i] = i;
    }
    uint64_t pmask = hasPads ? (state >> extraShift) : 0ULL;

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

    uint8_t occ[64] = {0};
    uint64_t touched = 0ULL;
    for (int k = 0; k < P; k++) {
        int i = ord[k];
        int r = pos[i] / S, c = pos[i] % S;
        if (hasPads) {
            int pi = padIdxAt[pos[i]];
            if (pi >= 0 && ((pmask >> pi) & 1ULL)) touched |= (1ULL << pi);
        }
        if (isIce) {
            while (true) {
                int nr = r + dr, nc = c + dc;
                if (nr < 0 || nr >= S || nc < 0 || nc >= S) break;
                int np = nr * S + nc;
                if (walls[np] || occ[np]) break;
                if (hasPads) {
                    int pi = padIdxAt[np];
                    if (pi >= 0 && !((pmask >> pi) & 1ULL)) break; // sunk water!
                    if (pi >= 0) touched |= (1ULL << pi);
                }
                r = nr; c = nc;
            }
        } else {
            int nr = r + dr, nc = c + dc;
            if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
                int np = nr * S + nc;
                bool sunkWater = false;
                if (hasPads) {
                    int pi = padIdxAt[np];
                    if (pi >= 0 && !((pmask >> pi) & 1ULL)) sunkWater = true;
                }
                if (!walls[np] && !occ[np] && !sunkWater) {
                    r = nr; c = nc;
                    if (hasPads) {
                        int pi = padIdxAt[np];
                        if (pi >= 0) touched |= (1ULL << pi);
                    }
                }
            }
        }
        int fp = r * S + c;
        occ[fp] = 1;
        nxt[i] = fp;
    }

    uint64_t nextPmask = pmask;
    int sunkNow = 0;
    if (hasPads && touched) {
        // Any pad still occupied does NOT sink yet
        for (int i = 0; i < P; i++) {
            int pi = padIdxAt[nxt[i]];
            if (pi >= 0) touched &= ~(1ULL << pi);
        }
        uint64_t newlySunk = pmask & touched;
        sunkNow = __builtin_popcountll(newlySunk);
        nextPmask = pmask & ~touched;
    }
    if (sunkCountOut) *sunkCountOut = sunkNow;

    return packState(nxt, P, sameColor, bits, nextPmask, extraShift);
}

static bool solvablePlainWithin(
    int S, int P, bool sameColor, int bits, bool isIce,
    const uint8_t* walls, uint64_t startKey, uint64_t goalKey, int maxDepth
) {
    if (startKey == goalKey) return true;
    int8_t noPads[64];
    memset(noPads, -1, sizeof(noPads));
    unordered_set<uint64_t> vis;
    vis.reserve(4096);
    vis.insert(startKey);
    vector<pair<uint64_t, int>> q;
    q.reserve(4096);
    q.push_back({startKey, 0});
    size_t qh = 0;
    while (qh < q.size()) {
        auto [u, d] = q[qh++];
        if (d >= maxDepth) continue;
        for (int dir = 0; dir < 4; dir++) {
            uint64_t v = stepCore(u, S, P, sameColor, bits, isIce, false, walls, noPads, 0, dir);
            if (v == u) continue;
            if (v == goalKey) return true;
            if (vis.insert(v).second) q.push_back({v, d + 1});
        }
    }
    return false;
}

static bool isCranky(const string& sol, bool isIce) {
    for (size_t i = 1; i < sol.size(); i++) {
        if (isIce && sol[i] == sol[i - 1]) return true;
    }
    // Reject 4+ consecutive identical moves in classic (boring corridor march)
    int run = 1;
    for (size_t i = 1; i < sol.size(); i++) {
        if (sol[i] == sol[i - 1]) { if (++run >= 4) return true; }
        else run = 1;
    }
    return false;
}

struct CoreSpec {
    int id;
    string label;
    CoreKind kind;
    bool isIce;
    int S;
    int C; // colored dots
    int colors; // 1 or C
    int Nneut; // 0 or 1
    int minWalls, maxWalls;
    int minPads, maxPads;
    int minOpt, maxOpt;
    int targetCount;
    int maxAttempts;
    uint64_t seed;
};

static vector<CoreLevel> generateCoreBook(const CoreSpec& spec, unordered_set<string>& globalSigs) {
    mt19937_64 rng(spec.seed);
    int S = spec.S;
    int N = S * S;
    int P = spec.C + spec.Nneut;
    bool sameColor = (spec.colors == 1);
    int bits = (S <= 5) ? 5 : 6;
    int extraShift = bits * P;
    uint64_t coloredMask = (1ULL << (bits * spec.C)) - 1ULL;
    bool hasPads = (spec.kind == CK_SWAMP);

    map<int, vector<CoreLevel>> byOpt;
    int nBands = spec.maxOpt - spec.minOpt + 1;
    int wantPerBand = (spec.targetCount + nBands - 1) / nBands + 3;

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
        int nPads = hasPads ? (spec.minPads + (int)(rng() % (spec.maxPads - spec.minPads + 1))) : 0;

        vector<int> cells(N);
        iota(cells.begin(), cells.end(), 0);
        shuffle(cells.begin(), cells.end(), rng);

        uint8_t walls[64] = {0};
        vector<int> wallList;
        for (int i = 0; i < nWalls; i++) {
            walls[cells[i]] = 1;
            wallList.push_back(cells[i]);
        }
        if (!isConnected(walls, S, N - nWalls)) continue;

        vector<int> openCells;
        for (int i = 0; i < N; i++) if (!walls[i]) openCells.push_back(i);
        if ((int)openCells.size() < P + nPads + 2) continue;
        shuffle(openCells.begin(), openCells.end(), rng);

        int8_t padIdxAt[64];
        memset(padIdxAt, -1, sizeof(padIdxAt));
        vector<int> padList;
        int idx = 0;
        if (hasPads) {
            for (int i = 0; i < nPads; i++) {
                int c = openCells[idx++];
                padIdxAt[c] = (int8_t)i;
                padList.push_back(c);
            }
        }

        // Start pawns never on pads
        int startPos[6];
        for (int i = 0; i < P; i++) startPos[i] = openCells[idx++];

        uint64_t startExtra = hasPads ? ((1ULL << nPads) - 1ULL) : 0ULL;
        uint64_t startState = packState(startPos, P, sameColor, bits, startExtra, extraShift);
        // Unpack sorted start positions for sameColor consistency
        uint64_t mask = (1ULL << bits) - 1ULL;
        for (int i = 0; i < P; i++) startPos[i] = (int)((startState >> (bits * i)) & mask);

        unordered_map<uint64_t, int> dist, paths, pdir, sunkTot;
        unordered_map<uint64_t, uint64_t> parent;
        int maxNodes = hasPads ? 28000 : (spec.kind == CK_DESERT ? 28000 : 32000);
        dist.reserve(maxNodes);
        paths.reserve(maxNodes);
        pdir.reserve(maxNodes);
        parent.reserve(maxNodes);
        if (hasPads) sunkTot.reserve(maxNodes);

        vector<uint64_t> q;
        q.reserve(maxNodes);
        dist[startState] = 0;
        paths[startState] = 1;
        if (hasPads) sunkTot[startState] = 0;
        q.push_back(startState);

        size_t qh = 0;
        while (qh < q.size() && (int)dist.size() < maxNodes) {
            uint64_t u = q[qh++];
            int d = dist[u];
            if (d >= spec.maxOpt) continue;
            int pu = paths[u];
            int su = hasPads ? sunkTot[u] : 0;

            for (int dir = 0; dir < 4; dir++) {
                int sunkNow = 0;
                uint64_t v = stepCore(u, S, P, sameColor, bits, spec.isIce, hasPads, walls, padIdxAt, extraShift, dir, &sunkNow);
                if (v == u) continue;
                int ns = su + sunkNow;
                auto it = dist.find(v);
                if (it == dist.end()) {
                    dist[v] = d + 1;
                    parent[v] = u;
                    pdir[v] = dir;
                    paths[v] = pu;
                    if (hasPads) sunkTot[v] = ns;
                    q.push_back(v);
                } else if (it->second == d + 1) {
                    paths[v] = min(99, paths[v] + pu);
                    if (hasPads && ns > sunkTot[v]) {
                        sunkTot[v] = ns;
                        parent[v] = u;
                        pdir[v] = dir;
                    }
                }
            }
        }

        int completedDepth = (qh < q.size()) ? dist[q[qh]] : spec.maxOpt;
        int effMaxOpt = min(spec.maxOpt, completedDepth);
        if (effMaxOpt < spec.minOpt) continue;

        // Minimum depth per colored goal configuration across ALL extra states (neutral pos / pad mask) FIRST!
        unordered_map<uint64_t, int> bestD, totW;
        unordered_map<uint64_t, uint64_t> bestSt;
        bestD.reserve(dist.size());

        for (const auto& [st, d] : dist) {
            uint64_t gk = st & coloredMask;
            auto it = bestD.find(gk);
            if (it == bestD.end() || d < it->second) {
                bestD[gk] = d;
                bestSt[gk] = st;
                totW[gk] = paths[st];
            } else if (d == it->second) {
                totW[gk] = min(99, totW[gk] + paths[st]);
                if (hasPads && sunkTot[st] > sunkTot[bestSt[gk]]) bestSt[gk] = st;
            }
        }

        vector<pair<uint64_t, int>> cands;
        for (const auto& [gk, opt] : bestD) {
            if (opt < spec.minOpt || opt > effMaxOpt) continue;
            if ((int)byOpt[opt].size() >= wantPerBand * 2) continue;
            int maxW = (opt <= 7) ? 2 : 3;
            if (totW[gk] > maxW) continue;
            if (hasPads && sunkTot[bestSt[gk]] < 1) continue;
            cands.push_back({gk, opt});
        }
        if (cands.empty()) continue;

        shuffle(cands.begin(), cands.end(), rng);
        stable_sort(cands.begin(), cands.end(), [&](const auto& a, const auto& b) {
            return byOpt[a.second].size() < byOpt[b.second].size();
        });

        int checked = 0;
        CoreLevel bestCand;
        bool found = false;

        for (const auto& [gk, opt] : cands) {
            if (checked >= 35) break;
            uint64_t endSt = bestSt[gk];
            int gpos[6];
            bool badGoal = false;
            int alreadyOnGoal = 0;
            for (int i = 0; i < spec.C; i++) {
                gpos[i] = (int)((gk >> (bits * i)) & mask);
                if (hasPads && padIdxAt[gpos[i]] >= 0) { badGoal = true; break; }
            }
            if (badGoal) continue;

            if (sameColor) {
                unordered_set<int> ss(startPos, startPos + spec.C);
                for (int i = 0; i < spec.C; i++) if (ss.count(gpos[i])) alreadyOnGoal++;
                if (alreadyOnGoal > 1) continue;
            } else {
                for (int i = 0; i < spec.C; i++) if (gpos[i] == startPos[i]) alreadyOnGoal++;
                if (alreadyOnGoal > (spec.C >= 4 ? 1 : 0)) continue;
            }

            checked++;

            string sol;
            uint64_t cur = endSt;
            while (cur != startState) {
                sol.push_back(DCH[pdir[cur]]);
                cur = parent[cur];
            }
            reverse(sol.begin(), sol.end());
            if (isCranky(sol, spec.isIce)) continue;

            int dirMask = 0;
            for (char ch : sol) dirMask |= (ch == 'U' ? 1 : ch == 'D' ? 2 : ch == 'L' ? 4 : 8);
            int minDirs = (opt <= 4) ? 2 : 3;
            if (__builtin_popcount(dirMask) < minDirs) continue;

            // Strict gimmick ablations
            if (spec.kind == CK_DESERT) {
                uint64_t startColored = startState & coloredMask;
                // 1. Removing neutral dot must NOT solve in <= opt
                if (solvablePlainWithin(S, spec.C, false, bits, spec.isIce, walls, startColored, gk, opt)) continue;
                // 2. Freezing neutral dot as static wall must NOT solve in <= opt
                uint8_t frozen[64];
                memcpy(frozen, walls, 64);
                frozen[startPos[spec.C]] = 1;
                if (solvablePlainWithin(S, spec.C, false, bits, spec.isIce, frozen, startColored, gk, opt)) continue;
            } else if (spec.kind == CK_SWAMP) {
                // 1. Turning pads into open floor must NOT solve in <= opt
                uint64_t startNoMask = startState & coloredMask;
                if (solvablePlainWithin(S, spec.C, false, bits, spec.isIce, walls, startNoMask, gk, opt)) continue;
                // 2. Turning pads into permanent walls must NOT solve in <= opt
                uint8_t wallPads[64];
                memcpy(wallPads, walls, 64);
                for (int p : padList) wallPads[p] = 1;
                if (solvablePlainWithin(S, spec.C, false, bits, spec.isIce, wallPads, startNoMask, gk, opt)) continue;
            } else {
                // Plain: check non-triviality (not purely a single-dot Manhattan walk)
                if (!spec.isIce && !sameColor) {
                    int maxMan = 0;
                    for (int i = 0; i < spec.C; i++) {
                        int d = abs(startPos[i] / S - gpos[i] / S) + abs(startPos[i] % S - gpos[i] % S);
                        maxMan = max(maxMan, d);
                    }
                    if (opt <= maxMan) continue;
                }
            }

            int op = totW[gk];
            int sc = hasPads ? sunkTot[endSt] : 0;
            double qscore = (op == 1 ? 6.0 : (op == 2 ? 3.5 : 1.0))
                + min(sc, 3) * 2.5
                + __builtin_popcount(dirMask) * 1.5
                - alreadyOnGoal * 3.0
                - (int)byOpt[opt].size() * 2.0;

            if (!found || qscore > bestCand.quality) {
                found = true;
                bestCand = CoreLevel();
                bestCand.size = S;
                bestCand.opt = opt;
                bestCand.solution = sol;
                bestCand.walls = wallList;
                sort(bestCand.walls.begin(), bestCand.walls.end());
                bestCand.pads = padList;
                sort(bestCand.pads.begin(), bestCand.pads.end());
                for (int i = 0; i < spec.C; i++) {
                    int col = sameColor ? 0 : i;
                    bestCand.pawns.push_back({col, startPos[i]});
                    bestCand.goals.push_back({col, gpos[i]});
                }
                for (int i = 0; i < spec.Nneut; i++) {
                    bestCand.pawns.push_back({-1, startPos[spec.C + i]});
                }
                bestCand.optPaths = op;
                bestCand.quality = qscore;
            }
        }

        if (found) {
            string sig = canonicalDihedralSig(bestCand, spec.isIce);
            if (globalSigs.insert(sig).second) {
                byOpt[bestCand.opt].push_back(bestCand);
            }
        }
    }

    for (auto& [o, vec] : byOpt) {
        sort(vec.begin(), vec.end(), [](const CoreLevel& a, const CoreLevel& b) { return a.quality > b.quality; });
    }

    vector<CoreLevel> selected;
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

    sort(selected.begin(), selected.end(), [](const CoreLevel& a, const CoreLevel& b) {
        return a.opt != b.opt ? a.opt < b.opt : a.quality > b.quality;
    });

    map<int, int> hist;
    int uniq = 0;
    for (const auto& lv : selected) { hist[lv.opt]++; if (lv.optPaths == 1) uniq++; }
    cout << "[" << spec.id << " " << spec.label << "] got " << selected.size() << "/" << spec.targetCount
         << " | unique=" << uniq << " | dist={";
    bool first = true;
    for (auto [o, cnt] : hist) { if (!first) cout << ", "; cout << o << ":" << cnt; first = false; }
    cout << "}\n";
    return selected;
}

static void writeLevelJson(ostream& out, const CoreLevel& lv, int id) {
    out << "{\"id\":" << id
        << ",\"size\":" << lv.size
        << ",\"opt\":" << lv.opt
        << ",\"solution\":\"" << lv.solution << "\""
        << ",\"walls\":[";
    for (size_t i = 0; i < lv.walls.size(); i++) out << (i ? "," : "") << lv.walls[i];
    out << "]";
    if (!lv.pads.empty()) {
        out << ",\"pads\":[";
        for (size_t i = 0; i < lv.pads.size(); i++) out << (i ? "," : "") << lv.pads[i];
        out << "]";
    }
    out << ",\"pawns\":[";
    for (size_t i = 0; i < lv.pawns.size(); i++) {
        out << (i ? "," : "") << "[" << lv.pawns[i].first << "," << lv.pawns[i].second << "]";
    }
    out << "],\"goals\":[";
    for (size_t i = 0; i < lv.goals.size(); i++) {
        out << (i ? "," : "") << "[" << lv.goals[i].first << "," << lv.goals[i].second << "]";
    }
    out << "]}";
}

int main(int argc, char** argv) {
    string outPath = (argc > 1) ? argv[1] : "/tmp/rebal_core.json";
    vector<CoreSpec> specs = {
        // Caves (6 books; 901 & 1 kept untouched)
        {2,   "Caves 3x3 3c",     CK_PLAIN,  false, 3, 3, 3, 0,  2,  3, 0, 0, 4, 10, 100, 40000, 300002ULL},
        {3,   "Caves 4x4 1c",     CK_PLAIN,  false, 4, 4, 1, 0,  2,  5, 0, 0, 5, 10, 100, 50000, 300003ULL},
        {5,   "Caves 4x4 4c",     CK_PLAIN,  false, 4, 4, 4, 0,  3,  5, 0, 0, 6, 11, 100, 50000, 300005ULL},
        {6,   "Caves 5x5 1c",     CK_PLAIN,  false, 5, 5, 1, 0,  3,  6, 0, 0, 6, 11, 100, 60000, 300006ULL},
        {8,   "Caves 5x5 5c",     CK_PLAIN,  false, 5, 5, 5, 0,  3,  6, 0, 0, 7, 12, 100, 60000, 300008ULL},
        {10,  "Caves 7x7 2d",     CK_PLAIN,  false, 7, 2, 2, 0, 10, 14, 0, 0, 7, 12, 100, 60000, 300010ULL},
        // Ice plain (5 books; 902 & 101 kept untouched)
        {105, "Ice 4x4 4c",       CK_PLAIN,  true,  4, 4, 4, 0,  2,  4, 0, 0, 5, 10, 100, 50000, 300105ULL},
        {106, "Ice 5x5 1c",       CK_PLAIN,  true,  5, 4, 1, 0,  3,  6, 0, 0, 5, 10, 100, 50000, 300106ULL},
        {103, "Ice 5x5 4c",       CK_PLAIN,  true,  5, 4, 4, 0,  3,  6, 0, 0, 6, 11, 100, 60000, 300103ULL},
        {104, "Ice 6x6 4c",       CK_PLAIN,  true,  6, 4, 4, 0,  4,  8, 0, 0, 7, 12, 100, 70000, 300104ULL},
        {108, "Ice 7x7 2d",       CK_PLAIN,  true,  7, 2, 2, 0,  8, 12, 0, 0, 7, 12, 100, 60000, 300108ULL},
        // Desert (4 books; strict double ablation)
        {9,   "Desert 4x4",       CK_DESERT, false, 4, 3, 3, 1,  2,  4, 0, 0, 5,  9, 100, 80000, 300009ULL},
        {401, "Desert 5x5",       CK_DESERT, false, 5, 3, 3, 1,  4,  7, 0, 0, 6, 10, 100, 90000, 300401ULL},
        {501, "Desert 6x6 2+1",   CK_DESERT, false, 6, 2, 2, 1,  5, 10, 0, 0, 7, 11, 100, 90000, 300501ULL},
        {107, "Ice Neutral 5x5",  CK_DESERT, true,  5, 3, 3, 1,  3,  5, 0, 0, 6, 10, 100, 90000, 300107ULL},
        // Swamp (3 books; zero start pads + strict pad ablation)
        {601, "Swamp 4x4",        CK_SWAMP,  false, 4, 3, 3, 0,  1,  3, 2, 3, 5,  9, 100, 70000, 300601ULL},
        {602, "Swamp 5x5",        CK_SWAMP,  false, 5, 4, 4, 0,  2,  5, 2, 4, 6, 10, 100, 80000, 300602ULL},
        {603, "Frozen Marsh 5x5", CK_SWAMP,  true,  5, 4, 4, 0,  2,  5, 2, 3, 6, 10, 100, 90000, 300603ULL},
    };

    unordered_set<string> globalSigs;
    ofstream out(outPath);
    out << "{\n";
    for (size_t bi = 0; bi < specs.size(); bi++) {
        auto levels = generateCoreBook(specs[bi], globalSigs);
        if ((int)levels.size() != specs[bi].targetCount) {
            cerr << "ERROR: Book " << specs[bi].id << " generated only " << levels.size() << "/" << specs[bi].targetCount << "\n";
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
    cout << "Wrote all 18 core/desert/swamp books to " << outPath << "\n";
    return 0;
}
