// Fast C++17 candidate-pool generator for polishing SHIFT Intro books (901, 902, 904, 905, 906, 908, 909, 910).
// Outputs ~250-350 verified exact-optimal, ablation-clean candidates per Intro book so TypeScript's
// `computeDifficulty()` can select the friendliest 25 with zero Turn-1 soft-locks and smooth ramps.
//
// Compile & run:
//   clang++ -O3 -std=c++17 tools/gen_intro_pool.cpp -o /tmp/gen_intro_pool && /tmp/gen_intro_pool /tmp/intro_pool.json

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

enum IntroKind {
    IK_CAVES = 0,
    IK_ICE = 1,
    IK_TEMPLE = 2,
    IK_DESERT = 3,
    IK_SWAMP = 4,
    IK_MINES = 5,
    IK_LUNAR = 6,
    IK_HIVE = 7
};

struct IntroLevel {
    int size = 4;
    int opt = 0;
    string solution;
    vector<int> walls;
    vector<int> cracked;
    vector<int> pads;
    vector<int> boulders;
    vector<pair<int, int>> pawns;
    vector<pair<int, int>> goals;
};

static bool isConnected(const uint8_t* walls, int S, int expectedOpen) {
    int N = S * S;
    int start = -1;
    for (int i = 0; i < N; i++) if (!walls[i]) { start = i; break; }
    if (start < 0) return false;
    uint8_t vis[32] = {0};
    int q[32], qh = 0, qt = 0;
    vis[start] = 1; q[qt++] = start;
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
    for (int k = 0; k < rot; k++) { int nr = c, nc = S - 1 - r; r = nr; c = nc; }
    return r * S + c;
}

static string canonicalSig(const IntroLevel& lv, const string& tag) {
    int S = lv.size;
    string best;
    for (int sym = 0; sym < 8; sym++) {
        vector<int> w, cr, pd, bl, neut;
        for (int x : lv.walls) w.push_back(transformCell(x, S, sym));
        for (int x : lv.cracked) cr.push_back(transformCell(x, S, sym));
        for (int x : lv.pads) pd.push_back(transformCell(x, S, sym));
        for (int x : lv.boulders) bl.push_back(transformCell(x, S, sym));
        sort(w.begin(), w.end()); sort(cr.begin(), cr.end());
        sort(pd.begin(), pd.end()); sort(bl.begin(), bl.end());
        map<int, pair<vector<int>, vector<int>>> byC;
        for (auto [c, p] : lv.pawns) {
            int tp = transformCell(p, S, sym);
            if (c < 0) neut.push_back(tp);
            else byC[c].first.push_back(tp);
        }
        for (auto [c, g] : lv.goals) byC[c].second.push_back(transformCell(g, S, sym));
        sort(neut.begin(), neut.end());
        vector<string> cs;
        for (auto& [c, pr] : byC) {
            sort(pr.first.begin(), pr.first.end());
            sort(pr.second.begin(), pr.second.end());
            string s;
            for (int x : pr.first) s += to_string(x) + ".";
            s += ">";
            for (int x : pr.second) s += to_string(x) + ".";
            cs.push_back(s);
        }
        sort(cs.begin(), cs.end());
        string out = tag + "|" + to_string(S) + "|";
        for (int x : w) out += to_string(x) + ","; out += "|";
        for (int x : cr) out += to_string(x) + ","; out += "|";
        for (int x : pd) out += to_string(x) + ","; out += "|";
        for (int x : bl) out += to_string(x) + ","; out += "|";
        for (int x : neut) out += to_string(x) + ","; out += "|";
        for (auto& s : cs) out += s + ";";
        if (best.empty() || out < best) best = out;
    }
    return best;
}

static inline uint32_t stepStd(
    uint32_t state, int S, int P, int mode, // 0=classic, 1=ice, 2=lunar
    bool hasCr, bool hasPads, bool hasBld,
    const uint8_t* walls, const int8_t* crIdx, const int8_t* padIdx, int dir,
    int* gimUsedOut = nullptr
) {
    int pos[4], ord[4], nxt[4];
    for (int i = 0; i < P; i++) { pos[i] = (state >> (5 * i)) & 31; ord[i] = i; }
    uint32_t extra = state >> (5 * P);
    uint32_t cmask = hasCr ? extra : 0u;
    uint32_t pmask = hasPads ? extra : 0u;
    int bpos = hasBld ? (int)(extra & 31u) : -1;

    int dr = DR[dir], dc = DC[dir];
    for (int i = 1; i < P; i++) {
        int id = ord[i], pi = (pos[id] / S) * dr + (pos[id] % S) * dc;
        int j = i - 1;
        while (j >= 0 && ((pos[ord[j]] / S) * dr + (pos[ord[j]] % S) * dc) < pi) { ord[j + 1] = ord[j]; j--; }
        ord[j + 1] = id;
    }

    uint8_t occ[32] = {0};
    uint32_t broken = 0u, touched = 0u;
    bool bMoved = false;

    for (int k = 0; k < P; k++) {
        int i = ord[k];
        int r = pos[i] / S, c = pos[i] % S;
        if (hasPads) {
            int pi = padIdx[pos[i]];
            if (pi >= 0 && ((pmask >> pi) & 1u)) touched |= (1u << pi);
        }
        int stepCap = (mode == 1) ? S : (mode == 2 ? 2 : 1);
        for (int st = 0; st < stepCap; st++) {
            int nr = r + dr, nc = c + dc;
            if (nr < 0 || nr >= S || nc < 0 || nc >= S) break;
            int np = nr * S + nc;
            if (hasCr) {
                int ci = crIdx[np];
                if (ci >= 0 && ((cmask >> ci) & 1u)) { broken |= (1u << ci); break; }
            }
            if (hasPads) {
                int pi = padIdx[np];
                if (pi >= 0 && !((pmask >> pi) & 1u)) break;
            }
            if (walls[np] || occ[np]) break;
            if (hasBld && np == bpos) {
                int br = nr + dr, bc = nc + dc;
                if (!bMoved && br >= 0 && br < S && bc >= 0 && bc < S) {
                    int bnp = br * S + bc;
                    if (!walls[bnp] && !occ[bnp]) { bpos = bnp; bMoved = true; r = nr; c = nc; }
                }
                break;
            }
            r = nr; c = nc;
            if (hasPads) {
                int pi = padIdx[np];
                if (pi >= 0) touched |= (1u << pi);
            }
        }
        int fp = r * S + c;
        occ[fp] = 1;
        nxt[i] = fp;
    }

    uint32_t nextExtra = 0u;
    int gimUsed = 0;
    if (hasCr) {
        gimUsed = __builtin_popcount(cmask & broken);
        nextExtra = cmask & ~broken;
    } else if (hasPads) {
        for (int i = 0; i < P; i++) {
            int pi = padIdx[nxt[i]];
            if (pi >= 0) touched &= ~(1u << pi);
        }
        gimUsed = __builtin_popcount(pmask & touched);
        nextExtra = pmask & ~touched;
    } else if (hasBld) {
        gimUsed = bMoved ? 1 : 0;
        nextExtra = (uint32_t)bpos;
    }
    if (gimUsedOut) *gimUsedOut = gimUsed;

    uint32_t res = 0u;
    for (int i = 0; i < P; i++) res |= (uint32_t(nxt[i]) << (5 * i));
    res |= (nextExtra << (5 * P));
    return res;
}

static bool solvablePlainWithin(int S, int P, int mode, const uint8_t* walls, uint32_t sKey, uint32_t gKey, int maxD) {
    if (sKey == gKey) return true;
    int8_t none[32]; memset(none, -1, sizeof(none));
    unordered_set<uint32_t> vis; vis.reserve(2048); vis.insert(sKey);
    vector<pair<uint32_t, int>> q; q.reserve(2048); q.push_back({sKey, 0});
    size_t qh = 0;
    while (qh < q.size()) {
        auto [u, d] = q[qh++];
        if (d >= maxD) continue;
        for (int dir = 0; dir < 4; dir++) {
            uint32_t v = stepStd(u, S, P, mode, false, false, false, walls, none, none, dir);
            if (v == u) continue;
            if (v == gKey) return true;
            if (vis.insert(v).second) q.push_back({v, d + 1});
        }
    }
    return false;
}

static vector<IntroLevel> genStdPool(
    IntroKind kind, int S, int C, int Nneut, int mode,
    int minW, int maxW, int minG, int maxG, int minOpt, int maxOpt,
    int perOptTarget, uint64_t seed, const string& tag
) {
    mt19937_64 rng(seed);
    int N = S * S, P = C + Nneut;
    bool hasCr = (kind == IK_TEMPLE), hasPads = (kind == IK_SWAMP), hasBld = (kind == IK_MINES);
    bool isDesert = (kind == IK_DESERT);
    uint32_t cMask = (1u << (5 * C)) - 1u;

    map<int, vector<IntroLevel>> byOpt;
    unordered_set<string> seen;
    auto done = [&]() {
        for (int o = minOpt; o <= maxOpt; o++) if ((int)byOpt[o].size() < perOptTarget) return false;
        return true;
    };

    for (int att = 0; att < 40000 && !done(); att++) {
        int nW = minW + (int)(rng() % (maxW - minW + 1));
        int nG = (hasCr || hasPads) ? (minG + (int)(rng() % (maxG - minG + 1))) : 0;

        vector<int> cells(N); iota(cells.begin(), cells.end(), 0);
        shuffle(cells.begin(), cells.end(), rng);
        uint8_t walls[32] = {0}; vector<int> wallList;
        for (int i = 0; i < nW; i++) { walls[cells[i]] = 1; wallList.push_back(cells[i]); }
        if (!isConnected(walls, S, N - nW)) continue;

        vector<int> open;
        for (int i = 0; i < N; i++) if (!walls[i]) open.push_back(i);
        if ((int)open.size() < P + nG + (hasBld ? 3 : 2)) continue;
        shuffle(open.begin(), open.end(), rng);

        int8_t crIdx[32], padIdx[32];
        memset(crIdx, -1, 32); memset(padIdx, -1, 32);
        vector<int> crList, padList;
        uint8_t blk[32] = {0};
        for (int i = 0; i < N; i++) if (walls[i]) blk[i] = 1;

        if (hasCr) {
            for (int c : open) {
                if ((int)crList.size() >= nG) break;
                crIdx[c] = (int8_t)crList.size(); crList.push_back(c); blk[c] = 1;
            }
        }
        if (hasPads) {
            for (int c : open) {
                if ((int)padList.size() >= nG) break;
                padIdx[c] = (int8_t)padList.size(); padList.push_back(c); blk[c] = 1;
            }
        }
        int startBld = -1;
        if (hasBld) {
            for (int c : open) {
                if (blk[c]) continue;
                int r = c / S, col = c % S;
                bool hF = (col > 0 && col < S - 1 && !walls[r * S + col - 1] && !walls[r * S + col + 1]);
                bool vF = (r > 0 && r < S - 1 && !walls[(r - 1) * S + col] && !walls[(r + 1) * S + col]);
                if (hF || vF) { startBld = c; blk[c] = 1; break; }
            }
            if (startBld < 0) continue;
        }
        vector<int> freeS;
        for (int c : open) if (!blk[c]) freeS.push_back(c);
        if ((int)freeS.size() < P) continue;
        int sPos[4];
        uint32_t sKey = 0u;
        for (int i = 0; i < P; i++) { sPos[i] = freeS[i]; sKey |= (uint32_t(sPos[i]) << (5 * i)); }
        if (hasCr) sKey |= (((1u << nG) - 1u) << (5 * P));
        else if (hasPads) sKey |= (((1u << nG) - 1u) << (5 * P));
        else if (hasBld) sKey |= (uint32_t(startBld) << (5 * P));

        unordered_map<uint32_t, int> dist, pdir, gimTot, ways;
        unordered_map<uint32_t, uint32_t> parent;
        vector<uint32_t> q; q.reserve(16000);
        dist[sKey] = 0; ways[sKey] = 1; gimTot[sKey] = 0; q.push_back(sKey);
        size_t qh = 0;
        while (qh < q.size() && (int)dist.size() < 16000) {
            uint32_t u = q[qh++];
            int d = dist[u];
            if (d >= maxOpt) continue;
            for (int dir = 0; dir < 4; dir++) {
                int gu = 0;
                uint32_t v = stepStd(u, S, P, mode, hasCr, hasPads, hasBld, walls, crIdx, padIdx, dir, &gu);
                if (v == u) continue;
                int ng = gimTot[u] + gu;
                auto it = dist.find(v);
                if (it == dist.end()) {
                    dist[v] = d + 1; parent[v] = u; pdir[v] = dir; ways[v] = ways[u]; gimTot[v] = ng;
                    q.push_back(v);
                } else if (it->second == d + 1) {
                    ways[v] = min(99, ways[v] + ways[u]);
                    if (ng > gimTot[v]) { gimTot[v] = ng; parent[v] = u; pdir[v] = dir; }
                }
            }
        }
        int compD = (qh < q.size()) ? dist[q[qh]] : maxOpt;
        int effMax = min(maxOpt, compD);

        unordered_map<uint32_t, int> bestD, totW;
        unordered_map<uint32_t, uint32_t> bestSt;
        for (auto& [st, d] : dist) {
            uint32_t gk = st & cMask;
            auto it = bestD.find(gk);
            if (it == bestD.end() || d < it->second) { bestD[gk] = d; bestSt[gk] = st; totW[gk] = ways[st]; }
            else if (d == it->second) {
                totW[gk] = min(99, totW[gk] + ways[st]);
                if (gimTot[st] > gimTot[bestSt[gk]]) bestSt[gk] = st;
            }
        }

        vector<pair<uint32_t, int>> cands;
        for (auto& [gk, d] : bestD) {
            if (d < minOpt || d > effMax) continue;
            if ((int)byOpt[d].size() >= perOptTarget) continue;
            if (totW[gk] > 3) continue;
            if ((hasCr || hasPads || hasBld) && gimTot[bestSt[gk]] < 1) continue;
            cands.push_back({gk, d});
        }
        shuffle(cands.begin(), cands.end(), rng);
        for (auto& [gk, opt] : cands) {
            int gPos[4];
            bool bad = false;
            for (int i = 0; i < C; i++) {
                gPos[i] = (gk >> (5 * i)) & 31;
                if (gPos[i] == sPos[i]) { bad = true; break; }
                if (hasCr && crIdx[gPos[i]] >= 0) { bad = true; break; }
                if (hasPads && padIdx[gPos[i]] >= 0) { bad = true; break; }
            }
            if (bad) continue;

            // Strict gimmick ablations
            uint32_t sCol = sKey & cMask;
            if (isDesert) {
                if (solvablePlainWithin(S, C, mode, walls, sCol, gk, opt)) continue;
                uint8_t fr[32]; memcpy(fr, walls, 32); fr[sPos[C]] = 1;
                if (solvablePlainWithin(S, C, mode, fr, sCol, gk, opt)) continue;
            } else if (hasCr) {
                if (solvablePlainWithin(S, C, mode, walls, sCol, gk, opt)) continue;
                uint8_t sw[32]; memcpy(sw, walls, 32); for (int c : crList) sw[c] = 1;
                if (solvablePlainWithin(S, C, mode, sw, sCol, gk, opt)) continue;
            } else if (hasPads) {
                if (solvablePlainWithin(S, C, mode, walls, sCol, gk, opt)) continue;
                uint8_t sw[32]; memcpy(sw, walls, 32); for (int p : padList) sw[p] = 1;
                if (solvablePlainWithin(S, C, mode, sw, sCol, gk, opt)) continue;
            } else if (hasBld) {
                if (solvablePlainWithin(S, C, mode, walls, sCol, gk, opt)) continue;
                uint8_t fr[32]; memcpy(fr, walls, 32); fr[startBld] = 1;
                if (solvablePlainWithin(S, C, mode, fr, sCol, gk, opt)) continue;
            }

            string sol;
            uint32_t cur = bestSt[gk];
            while (cur != sKey) { sol.push_back(DCH[pdir[cur]]); cur = parent[cur]; }
            reverse(sol.begin(), sol.end());
            if (mode == 1) {
                bool dup = false;
                for (size_t i = 1; i < sol.size(); i++) if (sol[i] == sol[i - 1]) dup = true;
                if (dup) continue;
            }

            IntroLevel lv;
            lv.size = S; lv.opt = opt; lv.solution = sol;
            lv.walls = wallList; sort(lv.walls.begin(), lv.walls.end());
            lv.cracked = crList; sort(lv.cracked.begin(), lv.cracked.end());
            lv.pads = padList; sort(lv.pads.begin(), lv.pads.end());
            if (hasBld) lv.boulders = {startBld};
            for (int i = 0; i < C; i++) { lv.pawns.push_back({i, sPos[i]}); lv.goals.push_back({i, gPos[i]}); }
            for (int i = 0; i < Nneut; i++) lv.pawns.push_back({-1, sPos[C + i]});

            string sig = canonicalSig(lv, tag);
            if (seen.insert(sig).second) {
                byOpt[opt].push_back(lv);
                break;
            }
        }
    }

    vector<IntroLevel> out;
    for (int o = minOpt; o <= maxOpt; o++) for (auto& lv : byOpt[o]) out.push_back(lv);
    cout << "[" << tag << "] pool size=" << out.size() << "\n";
    return out;
}

// Hive Intro (910): 4x4 classic, 2 colored dots, 2 walls, E in {1, 2} empty gaps, opt 2..6!
static vector<IntroLevel> genHiveIntroPool(int perOptTarget, uint64_t seed) {
    mt19937_64 rng(seed);
    const int S = 4, N = 16, C = 2;
    map<int, vector<IntroLevel>> byOpt;
    unordered_set<string> seen;

    auto done = [&]() {
        for (int o = 2; o <= 6; o++) if ((int)byOpt[o].size() < perOptTarget) return false;
        return true;
    };

    auto packH = [&](int c0, int c1, const int* e, int E) -> uint32_t {
        int ee[2] = {e[0], E > 1 ? e[1] : 0};
        if (E == 2 && ee[0] > ee[1]) swap(ee[0], ee[1]);
        uint32_t k = uint32_t(c0) | (uint32_t(c1) << 5) | (uint32_t(ee[0]) << 10);
        if (E == 2) k |= (uint32_t(ee[1]) << 15);
        return k;
    };

    for (int att = 0; att < 40000 && !done(); att++) {
        int E = (att % 3 == 0) ? 1 : 2;
        vector<int> cells(N); iota(cells.begin(), cells.end(), 0);
        shuffle(cells.begin(), cells.end(), rng);
        uint8_t walls[16] = {0}; vector<int> wallList = {cells[0], cells[1]};
        walls[cells[0]] = 1; walls[cells[1]] = 1;
        if (!isConnected(walls, S, N - 2)) continue;

        int sC0 = cells[2], sC1 = cells[3];
        int sE[2] = {cells[4], E == 2 ? cells[5] : 0};
        uint32_t sKey = packH(sC0, sC1, sE, E);

        auto stepH = [&](uint32_t u, int dir) -> uint32_t {
            int c0 = u & 31, c1 = (u >> 5) & 31;
            int e0 = (u >> 10) & 31, e1 = E == 2 ? ((u >> 15) & 31) : -1;
            int8_t tok[16];
            for (int i = 0; i < 16; i++) tok[i] = walls[i] ? -2 : 99;
            tok[c0] = 0; tok[c1] = 1;
            tok[e0] = -1; if (E == 2) tok[e1] = -1;

            int dr = DR[dir], dc = DC[dir];
            int rStart = (dr == 1) ? 3 : 0, rEnd = (dr == 1) ? -1 : 4, rStep = (dr == 1) ? -1 : 1;
            int cStart = (dc == 1) ? 3 : 0, cEnd = (dc == 1) ? -1 : 4, cStep = (dc == 1) ? -1 : 1;
            for (int r = rStart; r != rEnd; r += rStep) {
                for (int c = cStart; c != cEnd; c += cStep) {
                    int p = r * 4 + c;
                    if (tok[p] < 0) continue;
                    int nr = r + dr, nc = c + dc;
                    if (nr >= 0 && nr < 4 && nc >= 0 && nc < 4 && tok[nr * 4 + nc] == -1) {
                        tok[nr * 4 + nc] = tok[p];
                        tok[p] = -1;
                    }
                }
            }
            int nc0 = -1, nc1 = -1, ne[2], ek = 0;
            for (int i = 0; i < 16; i++) {
                if (tok[i] == 0) nc0 = i;
                else if (tok[i] == 1) nc1 = i;
                else if (tok[i] == -1) ne[ek++] = i;
            }
            return packH(nc0, nc1, ne, E);
        };

        unordered_map<uint32_t, int> dist, pdir, ways;
        unordered_map<uint32_t, uint32_t> parent;
        vector<uint32_t> q; q.reserve(12000);
        dist[sKey] = 0; ways[sKey] = 1; q.push_back(sKey);
        size_t qh = 0;
        while (qh < q.size() && (int)dist.size() < 12000) {
            uint32_t u = q[qh++];
            int d = dist[u];
            if (d >= 6) continue;
            for (int dir = 0; dir < 4; dir++) {
                uint32_t v = stepH(u, dir);
                if (v == u) continue;
                auto it = dist.find(v);
                if (it == dist.end()) {
                    dist[v] = d + 1; parent[v] = u; pdir[v] = dir; ways[v] = ways[u];
                    q.push_back(v);
                } else if (it->second == d + 1) {
                    ways[v] = min(99, ways[v] + ways[u]);
                }
            }
        }
        int compD = (qh < q.size()) ? dist[q[qh]] : 6;

        unordered_map<uint32_t, int> bestD, totW;
        unordered_map<uint32_t, uint32_t> bestSt;
        for (auto& [st, d] : dist) {
            uint32_t gk = st & 1023u;
            auto it = bestD.find(gk);
            if (it == bestD.end() || d < it->second) { bestD[gk] = d; bestSt[gk] = st; totW[gk] = ways[st]; }
            else if (d == it->second) totW[gk] = min(99, totW[gk] + ways[st]);
        }

        vector<pair<uint32_t, int>> cands;
        for (auto& [gk, d] : bestD) {
            if (d < 2 || d > compD) continue;
            if ((int)byOpt[d].size() >= perOptTarget) continue;
            if (totW[gk] > 3) continue;
            int g0 = gk & 31, g1 = (gk >> 5) & 31;
            // Require at least 1 colored dot to move (for opt>=3 require both to move!)
            if (g0 == sC0 && g1 == sC1) continue;
            if (d >= 3 && (g0 == sC0 || g1 == sC1)) continue;
            cands.push_back({gk, d});
        }
        shuffle(cands.begin(), cands.end(), rng);
        for (auto& [gk, opt] : cands) {
            string sol;
            uint32_t cur = bestSt[gk];
            while (cur != sKey) { sol.push_back(DCH[pdir[cur]]); cur = parent[cur]; }
            reverse(sol.begin(), sol.end());

            IntroLevel lv;
            lv.size = 4; lv.opt = opt; lv.solution = sol;
            lv.walls = wallList; sort(lv.walls.begin(), lv.walls.end());
            lv.pawns.push_back({0, sC0}); lv.pawns.push_back({1, sC1});
            lv.goals.push_back({0, int(gk & 31)}); lv.goals.push_back({1, int((gk >> 5) & 31)});
            set<int> emp = {sE[0]}; if (E == 2) emp.insert(sE[1]);
            for (int i = 0; i < 16; i++) {
                if (!walls[i] && i != sC0 && i != sC1 && !emp.count(i)) lv.pawns.push_back({-1, i});
            }

            string sig = canonicalSig(lv, "H");
            if (seen.insert(sig).second) {
                byOpt[opt].push_back(lv);
                break;
            }
        }
    }

    vector<IntroLevel> out;
    for (int o = 2; o <= 6; o++) for (auto& lv : byOpt[o]) out.push_back(lv);
    cout << "[910 Hive Intro] pool size=" << out.size() << "\n";
    return out;
}

static void writePoolJson(ostream& out, int id, const vector<IntroLevel>& lvs, bool comma) {
    out << "  \"" << id << "\": [\n";
    for (size_t i = 0; i < lvs.size(); i++) {
        const auto& lv = lvs[i];
        out << "    {\"id\":" << (i + 1) << ",\"size\":" << lv.size << ",\"opt\":" << lv.opt
            << ",\"solution\":\"" << lv.solution << "\",\"walls\":[";
        for (size_t k = 0; k < lv.walls.size(); k++) out << (k ? "," : "") << lv.walls[k];
        out << "]";
        if (!lv.cracked.empty()) {
            out << ",\"cracked\":[";
            for (size_t k = 0; k < lv.cracked.size(); k++) out << (k ? "," : "") << lv.cracked[k];
            out << "]";
        }
        if (!lv.pads.empty()) {
            out << ",\"pads\":[";
            for (size_t k = 0; k < lv.pads.size(); k++) out << (k ? "," : "") << lv.pads[k];
            out << "]";
        }
        if (!lv.boulders.empty()) {
            out << ",\"boulders\":[";
            for (size_t k = 0; k < lv.boulders.size(); k++) out << (k ? "," : "") << lv.boulders[k];
            out << "]";
        }
        out << ",\"pawns\":[";
        for (size_t k = 0; k < lv.pawns.size(); k++) out << (k ? "," : "") << "[" << lv.pawns[k].first << "," << lv.pawns[k].second << "]";
        out << "],\"goals\":[";
        for (size_t k = 0; k < lv.goals.size(); k++) out << (k ? "," : "") << "[" << lv.goals[k].first << "," << lv.goals[k].second << "]";
        out << "]}" << (i + 1 < lvs.size() ? "," : "") << "\n";
    }
    out << "  ]" << (comma ? "," : "") << "\n";
}

int main(int argc, char** argv) {
    string outPath = (argc > 1) ? argv[1] : "/tmp/intro_pool.json";
    auto p901 = genStdPool(IK_CAVES,  3, 2, 0, 0, 1, 2, 0, 0, 2, 6, 40, 910901ULL, "901");
    auto p902 = genStdPool(IK_ICE,    4, 2, 0, 1, 2, 4, 0, 0, 2, 6, 40, 910902ULL, "902");
    auto p904 = genStdPool(IK_TEMPLE, 4, 2, 0, 0, 1, 3, 1, 2, 3, 6, 50, 910904ULL, "904");
    auto p905 = genStdPool(IK_DESERT, 4, 2, 1, 0, 1, 3, 0, 0, 3, 6, 50, 910905ULL, "905");
    auto p906 = genStdPool(IK_SWAMP,  4, 2, 0, 0, 1, 3, 1, 2, 3, 6, 50, 910906ULL, "906");
    auto p908 = genStdPool(IK_MINES,  4, 2, 0, 0, 1, 3, 0, 0, 3, 6, 50, 910908ULL, "908");
    auto p909 = genStdPool(IK_LUNAR,  4, 2, 0, 2, 2, 3, 0, 0, 2, 6, 40, 910909ULL, "909");
    auto p910 = genHiveIntroPool(70, 910910ULL);

    ofstream out(outPath);
    out << "{\n";
    writePoolJson(out, 901, p901, true);
    writePoolJson(out, 902, p902, true);
    writePoolJson(out, 904, p904, true);
    writePoolJson(out, 905, p905, true);
    writePoolJson(out, 906, p906, true);
    writePoolJson(out, 908, p908, true);
    writePoolJson(out, 909, p909, true);
    writePoolJson(out, 910, p910, false);
    out << "}\n";
    return 0;
}
