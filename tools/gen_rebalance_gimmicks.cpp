// Unified C++17 campaign rebalancer for Forest (Vines), Temple (Bricks), Mines (Boulders), and Hybrids:
//   - Forest:  201 (4x4 5..9), 11 (5x5 6..10), 202 (5x5 2-links 6..11), 109 (5x5 ice 6..10)
//   - Hybrid:  304 (5x5 Overgrown Ruins: vines+bricks 6..10), 402 (5x5 Dusty Ruins: neutral+bricks 6..10)
//   - Temple:  301 (4x4 5..9), 302 (5x5 6..10), 303 (5x5 Crumbling Ice 6..10)
//   - Mines:   801 (4x4 5..9), 802 (5x5 6..10), 803 (5x5 Ice Quarry 6..10)
//
// All 12 books enforce:
//   - Exact minimality (d <= completedDepth; min across extra state bits BEFORE filtering)
//   - Strict gimmick ablations (including Desert double-ablation on 402, vine+brick ablation on 304)
//   - Balanced per-opt quotas + gentle multiplicity (<= 2 for opt <= 7, <= 3 for opt >= 8)
//   - Dihedral + color-relabeling uniqueness
//
// Compile & run:
//   clang++ -O3 -std=c++17 tools/gen_rebalance_gimmicks.cpp -o /tmp/gen_rebalance_gimmicks && /tmp/gen_rebalance_gimmicks /tmp/rebal_gimmicks.json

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

enum GimKind { GK_VINES = 0, GK_BRICKS = 1, GK_BOULDER = 2 };

struct GimLevel {
    int size = 4;
    int opt = 0;
    string solution;
    vector<int> walls;
    vector<int> cracked;
    vector<int> boulders;
    vector<pair<int, int>> links;
    vector<pair<int, int>> pawns;
    vector<pair<int, int>> goals;
    int optPaths = 0;
    double quality = 0.0;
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

static string canonicalDihedralSig(const GimLevel& lv, bool isIce) {
    int S = lv.size;
    string best;
    for (int sym = 0; sym < 8; sym++) {
        vector<int> w, cr, bl, neut;
        for (int x : lv.walls) w.push_back(transformCell(x, S, sym));
        for (int x : lv.cracked) cr.push_back(transformCell(x, S, sym));
        for (int x : lv.boulders) bl.push_back(transformCell(x, S, sym));
        sort(w.begin(), w.end());
        sort(cr.begin(), cr.end());
        sort(bl.begin(), bl.end());

        // Track linked membership so link topology is preserved in signature
        vector<int> linkRole(lv.pawns.size(), 0);
        for (size_t li = 0; li < lv.links.size(); li++) {
            linkRole[lv.links[li].first] = (int)li + 1;
            linkRole[lv.links[li].second] = (int)li + 1;
        }
        vector<string> psigs;
        for (size_t i = 0; i < lv.pawns.size(); i++) {
            int tp = transformCell(lv.pawns[i].second, S, sym);
            if (lv.pawns[i].first < 0) { neut.push_back(tp); continue; }
            int tg = transformCell(lv.goals[i].second, S, sym);
            psigs.push_back(to_string(linkRole[i]) + ":" + to_string(tp) + ">" + to_string(tg));
        }
        sort(neut.begin(), neut.end());
        sort(psigs.begin(), psigs.end());

        string out = string(isIce ? "I|" : "C|") + to_string(S) + "|";
        for (int x : w) out += to_string(x) + ",";
        out += "|";
        for (int x : cr) out += to_string(x) + ",";
        out += "|";
        for (int x : bl) out += to_string(x) + ",";
        out += "|";
        for (int x : neut) out += to_string(x) + ",";
        out += "|";
        for (const auto& s : psigs) out += s + ";";
        if (best.empty() || out < best) best = out;
    }
    return best;
}

static bool isCranky(const string& sol, bool isIce) {
    for (size_t i = 1; i < sol.size(); i++) if (isIce && sol[i] == sol[i - 1]) return true;
    int run = 1;
    for (size_t i = 1; i < sol.size(); i++) {
        if (sol[i] == sol[i - 1]) { if (++run >= 4) return true; } else run = 1;
    }
    return false;
}

// ============================================================================
// STEP 1: Unlinked physics (supports bricks, boulders, classic/ice)
// ============================================================================
static inline uint32_t stepUnlinked(
    uint32_t state, int S, int P, bool isIce, bool hasCracked, bool hasBoulder,
    const uint8_t* walls, const int8_t* crIdxAt, int dir,
    int* brokeOut = nullptr, bool* bPushedOut = nullptr
) {
    int pos[5], ord[5], nxt[5];
    for (int i = 0; i < P; i++) { pos[i] = (state >> (5 * i)) & 31; ord[i] = i; }
    uint32_t cmask = hasCracked ? (state >> (5 * P)) : 0u;
    int bpos = hasBoulder ? (int)((state >> (5 * P)) & 31) : -1;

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
    uint32_t broken = 0u;
    bool bMoved = false;

    for (int k = 0; k < P; k++) {
        int i = ord[k];
        int r = pos[i] / S, c = pos[i] % S;
        if (isIce) {
            while (true) {
                int nr = r + dr, nc = c + dc;
                if (nr < 0 || nr >= S || nc < 0 || nc >= S) break;
                int np = nr * S + nc;
                if (hasCracked) {
                    int ci = crIdxAt[np];
                    if (ci >= 0 && ((cmask >> ci) & 1u)) { broken |= (1u << ci); break; }
                }
                if (walls[np] || occ[np]) break;
                if (hasBoulder && np == bpos) {
                    int br = nr + dr, bc = nc + dc;
                    if (!bMoved && br >= 0 && br < S && bc >= 0 && bc < S) {
                        int bnp = br * S + bc;
                        if (!walls[bnp] && !occ[bnp]) { bpos = bnp; bMoved = true; r = nr; c = nc; }
                    }
                    break;
                }
                r = nr; c = nc;
            }
        } else {
            int nr = r + dr, nc = c + dc;
            if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
                int np = nr * S + nc;
                int ci = hasCracked ? crIdxAt[np] : -1;
                if (ci >= 0 && ((cmask >> ci) & 1u)) {
                    broken |= (1u << ci);
                } else if (!walls[np] && !occ[np]) {
                    if (hasBoulder && np == bpos) {
                        int br = nr + dr, bc = nc + dc;
                        if (!bMoved && br >= 0 && br < S && bc >= 0 && bc < S) {
                            int bnp = br * S + bc;
                            if (!walls[bnp] && !occ[bnp]) { bpos = bnp; bMoved = true; r = nr; c = nc; }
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

    if (brokeOut) *brokeOut = __builtin_popcount(cmask & broken);
    if (bPushedOut) *bPushedOut = bMoved;
    uint32_t res = 0u;
    for (int i = 0; i < P; i++) res |= (uint32_t(nxt[i]) << (5 * i));
    if (hasCracked) res |= ((cmask & ~broken) << (5 * P));
    else if (hasBoulder) res |= (uint32_t(bpos) << (5 * P));
    return res;
}

// ============================================================================
// STEP 2: Linked-unit physics (1 or 2 rigid 1x2 pairs + singletons, optional bricks, classic/ice)
// State encodes unit anchor cells (5 bits each) + optional cmask at offset 5*U
// ============================================================================
struct LinkLayout {
    int P = 3;
    int nLinks = 1; // 1 or 2
    int U = 2;      // P - nLinks
    int linkDr[2] = {0, 0};
    int linkDc[2] = {1, 1};
    // unit 0 -> pawns [0,1]; if nLinks==2, unit 1 -> pawns [2,3]; remaining units -> singletons
};

static inline uint32_t stepLinked(
    uint32_t state, int S, const LinkLayout& L, bool isIce, bool hasCracked,
    const uint8_t* walls, const int8_t* crIdxAt, int dir, int* brokeOut = nullptr
) {
    int anch[4];
    for (int u = 0; u < L.U; u++) anch[u] = (state >> (5 * u)) & 31;
    uint32_t cmask = hasCracked ? (state >> (5 * L.U)) : 0u;

    int pos[5];
    auto expand = [&]() {
        pos[0] = anch[0];
        pos[1] = (anch[0] / S + L.linkDr[0]) * S + (anch[0] % S + L.linkDc[0]);
        if (L.nLinks == 2) {
            pos[2] = anch[1];
            pos[3] = (anch[1] / S + L.linkDr[1]) * S + (anch[1] % S + L.linkDc[1]);
            for (int u = 2; u < L.U; u++) pos[u + 2] = anch[u];
        } else {
            for (int u = 1; u < L.U; u++) pos[u + 1] = anch[u];
        }
    };
    expand();

    int dr = DR[dir], dc = DC[dir];
    int stepOff = dr * S + dc;
    uint32_t totalBroken = 0u;
    int maxTicks = isIce ? (S - 1) : 1;

    for (int tick = 0; tick < maxTicks; tick++) {
        uint8_t canMove[4] = {1, 1, 1, 1};
        for (int u = 0; u < L.U; u++) {
            int mStart, mLen;
            if (u < L.nLinks) { mStart = u * 2; mLen = 2; }
            else { mStart = u + L.nLinks; mLen = 1; }
            for (int k = 0; k < mLen; k++) {
                int p = pos[mStart + k];
                int nr = p / S + dr, nc = p % S + dc;
                if (nr < 0 || nr >= S || nc < 0 || nc >= S) { canMove[u] = 0; break; }
                int np = nr * S + nc;
                int ci = hasCracked ? crIdxAt[np] : -1;
                if (ci >= 0 && ((cmask >> ci) & 1u)) {
                    totalBroken |= (1u << ci);
                    canMove[u] = 0;
                } else if (walls[np]) {
                    canMove[u] = 0;
                }
            }
        }

        bool changed = true;
        while (changed) {
            changed = false;
            uint8_t statOcc[32] = {0};
            for (int u = 0; u < L.U; u++) {
                if (canMove[u]) continue;
                int mStart = (u < L.nLinks) ? (u * 2) : (u + L.nLinks);
                int mLen = (u < L.nLinks) ? 2 : 1;
                for (int k = 0; k < mLen; k++) statOcc[pos[mStart + k]] = 1;
            }
            for (int u = 0; u < L.U; u++) {
                if (!canMove[u]) continue;
                int mStart = (u < L.nLinks) ? (u * 2) : (u + L.nLinks);
                int mLen = (u < L.nLinks) ? 2 : 1;
                for (int k = 0; k < mLen; k++) {
                    if (statOcc[pos[mStart + k] + stepOff]) {
                        canMove[u] = 0;
                        changed = true;
                        break;
                    }
                }
            }
        }

        bool anyMoved = false;
        for (int u = 0; u < L.U; u++) {
            if (!canMove[u]) continue;
            anyMoved = true;
            anch[u] += stepOff;
            int mStart = (u < L.nLinks) ? (u * 2) : (u + L.nLinks);
            int mLen = (u < L.nLinks) ? 2 : 1;
            for (int k = 0; k < mLen; k++) pos[mStart + k] += stepOff;
        }
        if (!anyMoved) break;
    }

    if (brokeOut) *brokeOut = __builtin_popcount(cmask & totalBroken);
    uint32_t res = 0u;
    for (int u = 0; u < L.U; u++) res |= (uint32_t(anch[u]) << (5 * u));
    if (hasCracked) res |= ((cmask & ~totalBroken) << (5 * L.U));
    return res;
}

static bool solvableUnlinkedWithin(
    int S, int P, int C, bool isIce, bool hasCracked,
    const uint8_t* walls, const int8_t* crIdxAt,
    uint32_t startState, uint32_t goalColoredKey, int maxDepth
) {
    uint32_t cMask = (1u << (5 * C)) - 1u;
    if ((startState & cMask) == goalColoredKey) return true;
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
            uint32_t v = stepUnlinked(u, S, P, isIce, hasCracked, false, walls, crIdxAt, dir);
            if (v == u) continue;
            if ((v & cMask) == goalColoredKey) return true;
            if (vis.insert(v).second) q.push_back({v, d + 1});
        }
    }
    return false;
}

static bool solvableLinkedWithin(
    int S, const LinkLayout& L, bool isIce, bool hasCracked,
    const uint8_t* walls, const int8_t* crIdxAt,
    uint32_t startState, uint32_t goalAnchKey, int maxDepth
) {
    uint32_t aMask = (1u << (5 * L.U)) - 1u;
    if ((startState & aMask) == goalAnchKey) return true;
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
            uint32_t v = stepLinked(u, S, L, isIce, hasCracked, walls, crIdxAt, dir);
            if (v == u) continue;
            if ((v & aMask) == goalAnchKey) return true;
            if (vis.insert(v).second) q.push_back({v, d + 1});
        }
    }
    return false;
}

struct GimSpec {
    int id;
    string label;
    GimKind kind;
    bool isIce;
    int S;
    int C;
    int Nneut;
    int nLinks;
    bool hasCracked;
    int minWalls, maxWalls;
    int minCr, maxCr;
    int minOpt, maxOpt;
    int targetCount;
    int maxAttempts;
    uint64_t seed;
};

static vector<GimLevel> generateGimBook(const GimSpec& spec, unordered_set<string>& globalSigs) {
    mt19937_64 rng(spec.seed);
    int S = spec.S;
    int N = S * S;
    int P = spec.C + spec.Nneut;
    bool useLinks = (spec.kind == GK_VINES);
    bool useCr = spec.hasCracked;
    bool useBld = (spec.kind == GK_BOULDER);

    int8_t noCr[32];
    memset(noCr, -1, sizeof(noCr));

    map<int, vector<GimLevel>> byOpt;
    int nBands = spec.maxOpt - spec.minOpt + 1;
    int wantPerBand = (spec.targetCount + nBands - 1) / nBands + 3;

    auto totalCollected = [&]() {
        int tot = 0;
        for (int o = spec.minOpt; o <= spec.maxOpt; o++) tot += min((int)byOpt[o].size(), wantPerBand);
        return tot;
    };

    for (int attempt = 0; attempt < spec.maxAttempts; attempt++) {
        if (totalCollected() >= spec.targetCount + nBands * 2) break;

        int nWalls = spec.minWalls + (int)(rng() % (spec.maxWalls - spec.minWalls + 1));
        int nCr = useCr ? (spec.minCr + (int)(rng() % (spec.maxCr - spec.minCr + 1))) : 0;

        vector<int> cells(N);
        iota(cells.begin(), cells.end(), 0);
        shuffle(cells.begin(), cells.end(), rng);

        uint8_t walls[32] = {0};
        vector<int> wallList;
        for (int i = 0; i < nWalls; i++) { walls[cells[i]] = 1; wallList.push_back(cells[i]); }
        if (!isConnected(walls, S, N - nWalls)) continue;

        vector<int> openCells;
        for (int i = 0; i < N; i++) if (!walls[i]) openCells.push_back(i);
        if ((int)openCells.size() < P + nCr + (useBld ? 3 : 2)) continue;
        shuffle(openCells.begin(), openCells.end(), rng);

        int8_t crIdxAt[32];
        memset(crIdxAt, -1, sizeof(crIdxAt));
        vector<int> crList;
        uint8_t blockedStart[32] = {0};
        for (int i = 0; i < N; i++) if (walls[i]) blockedStart[i] = 1;

        if (useCr) {
            int placedCr = 0;
            for (int c : openCells) {
                if (placedCr >= nCr) break;
                crIdxAt[c] = (int8_t)placedCr;
                crList.push_back(c);
                blockedStart[c] = 1;
                placedCr++;
            }
            if (placedCr < nCr) continue;
        }

        int startBoulder = -1;
        if (useBld) {
            for (int c : openCells) {
                if (blockedStart[c]) continue;
                int r = c / S, col = c % S;
                bool hFree = (col > 0 && col < S - 1 && !walls[r * S + col - 1] && !walls[r * S + col + 1]);
                bool vFree = (r > 0 && r < S - 1 && !walls[(r - 1) * S + col] && !walls[(r + 1) * S + col]);
                if (hFree || vFree) { startBoulder = c; blockedStart[c] = 1; break; }
            }
            if (startBoulder < 0) continue;
        }

        vector<int> freeStart;
        for (int c : openCells) if (!blockedStart[c]) freeStart.push_back(c);
        if ((int)freeStart.size() < P) continue;

        LinkLayout layout;
        int startPos[5];
        uint32_t startState = 0u;
        uint32_t goalMask = 0u;

        if (useLinks) {
            layout.P = P;
            layout.nLinks = spec.nLinks;
            layout.U = P - spec.nLinks;
            uint8_t isFree[32] = {0};
            for (int c : freeStart) isFree[c] = 1;

            auto pickAdjPair = [&](int& aOut, int& bOut, int& drOut, int& dcOut) -> bool {
                vector<array<int, 4>> pairs;
                for (int c : freeStart) {
                    if (!isFree[c]) continue;
                    int r = c / S, col = c % S;
                    if (col + 1 < S && isFree[c + 1]) pairs.push_back({c, c + 1, 0, 1});
                    if (r + 1 < S && isFree[c + S]) pairs.push_back({c, c + S, 1, 0});
                }
                if (pairs.empty()) return false;
                auto pr = pairs[rng() % pairs.size()];
                aOut = pr[0]; bOut = pr[1]; drOut = pr[2]; dcOut = pr[3];
                isFree[aOut] = 0; isFree[bOut] = 0;
                return true;
            };

            if (!pickAdjPair(startPos[0], startPos[1], layout.linkDr[0], layout.linkDc[0])) continue;
            int nextP = 2;
            if (spec.nLinks == 2) {
                if (!pickAdjPair(startPos[2], startPos[3], layout.linkDr[1], layout.linkDc[1])) continue;
                nextP = 4;
            }
            for (int c : freeStart) {
                if (nextP >= P) break;
                if (!isFree[c]) continue;
                startPos[nextP++] = c;
                isFree[c] = 0;
            }
            if (nextP < P) continue;

            int anch[4];
            anch[0] = startPos[0];
            if (spec.nLinks == 2) {
                anch[1] = startPos[2];
                for (int u = 2; u < layout.U; u++) anch[u] = startPos[u + 2];
            } else {
                for (int u = 1; u < layout.U; u++) anch[u] = startPos[u + 1];
            }
            for (int u = 0; u < layout.U; u++) startState |= (uint32_t(anch[u]) << (5 * u));
            if (useCr) startState |= (((1u << nCr) - 1u) << (5 * layout.U));
            goalMask = (1u << (5 * layout.U)) - 1u;
        } else {
            for (int i = 0; i < P; i++) startPos[i] = freeStart[i];
            for (int i = 0; i < P; i++) startState |= (uint32_t(startPos[i]) << (5 * i));
            if (useCr) startState |= (((1u << nCr) - 1u) << (5 * P));
            else if (useBld) startState |= (uint32_t(startBoulder) << (5 * P));
            goalMask = (1u << (5 * spec.C)) - 1u;
        }

        // Exact forward BFS
        unordered_map<uint32_t, int> dist, paths, pdir, brokeCnt, pushCnt;
        unordered_map<uint32_t, uint32_t> parent;
        int maxNodes = 32000;
        dist.reserve(maxNodes);
        paths.reserve(maxNodes);
        pdir.reserve(maxNodes);
        parent.reserve(maxNodes);
        if (useCr) brokeCnt.reserve(maxNodes);
        if (useBld) pushCnt.reserve(maxNodes);

        vector<uint32_t> q;
        q.reserve(maxNodes);
        dist[startState] = 0;
        paths[startState] = 1;
        if (useCr) brokeCnt[startState] = 0;
        if (useBld) pushCnt[startState] = 0;
        q.push_back(startState);

        size_t qh = 0;
        while (qh < q.size() && (int)dist.size() < maxNodes) {
            uint32_t u = q[qh++];
            int d = dist[u];
            if (d >= spec.maxOpt) continue;
            int pu = paths[u];
            int bu = useCr ? brokeCnt[u] : 0;
            int bpu = useBld ? pushCnt[u] : 0;

            for (int dir = 0; dir < 4; dir++) {
                int brokeNow = 0;
                bool bPushed = false;
                uint32_t v = useLinks
                    ? stepLinked(u, S, layout, spec.isIce, useCr, walls, crIdxAt, dir, &brokeNow)
                    : stepUnlinked(u, S, P, spec.isIce, useCr, useBld, walls, crIdxAt, dir, &brokeNow, &bPushed);
                if (v == u) continue;
                int nb = bu + brokeNow;
                int nbp = bpu + (bPushed ? 1 : 0);

                auto it = dist.find(v);
                if (it == dist.end()) {
                    dist[v] = d + 1;
                    parent[v] = u;
                    pdir[v] = dir;
                    paths[v] = pu;
                    if (useCr) brokeCnt[v] = nb;
                    if (useBld) pushCnt[v] = nbp;
                    q.push_back(v);
                } else if (it->second == d + 1) {
                    paths[v] = min(99, paths[v] + pu);
                    bool better = (useCr && nb > brokeCnt[v]) || (useBld && nbp > pushCnt[v]);
                    if (better) {
                        if (useCr) brokeCnt[v] = nb;
                        if (useBld) pushCnt[v] = nbp;
                        parent[v] = u;
                        pdir[v] = dir;
                    }
                }
            }
        }

        int completedDepth = (qh < q.size()) ? dist[q[qh]] : spec.maxOpt;
        int effMaxOpt = min(spec.maxOpt, completedDepth);
        if (effMaxOpt < spec.minOpt) continue;

        // Minimum depth per goal key across ALL extra states FIRST!
        unordered_map<uint32_t, int> bestD, totW;
        unordered_map<uint32_t, uint32_t> bestSt;
        bestD.reserve(dist.size());
        for (const auto& [st, d] : dist) {
            uint32_t gk = st & goalMask;
            auto it = bestD.find(gk);
            if (it == bestD.end() || d < it->second) {
                bestD[gk] = d;
                bestSt[gk] = st;
                totW[gk] = paths[st];
            } else if (d == it->second) {
                totW[gk] = min(99, totW[gk] + paths[st]);
                uint32_t prev = bestSt[gk];
                if ((useCr && brokeCnt[st] > brokeCnt[prev]) || (useBld && pushCnt[st] > pushCnt[prev])) {
                    bestSt[gk] = st;
                }
            }
        }

        vector<pair<uint32_t, int>> cands;
        for (const auto& [gk, opt] : bestD) {
            if (opt < spec.minOpt || opt > effMaxOpt) continue;
            if ((int)byOpt[opt].size() >= wantPerBand * 2) continue;
            int maxW = (opt <= 7) ? 2 : 3;
            if (totW[gk] > maxW) continue;
            uint32_t st = bestSt[gk];
            if (useCr && brokeCnt[st] < 1) continue;
            if (useBld && pushCnt[st] < 1) continue;
            cands.push_back({gk, opt});
        }
        if (cands.empty()) continue;

        shuffle(cands.begin(), cands.end(), rng);
        stable_sort(cands.begin(), cands.end(), [&](const auto& a, const auto& b) {
            return byOpt[a.second].size() < byOpt[b.second].size();
        });

        int checked = 0;
        GimLevel bestCand;
        bool found = false;

        for (const auto& [gk, opt] : cands) {
            if (checked >= 35) break;
            uint32_t endSt = bestSt[gk];

            int gpos[5];
            if (useLinks) {
                int ga[4];
                for (int u = 0; u < layout.U; u++) ga[u] = (gk >> (5 * u)) & 31;
                gpos[0] = ga[0];
                gpos[1] = (ga[0] / S + layout.linkDr[0]) * S + (ga[0] % S + layout.linkDc[0]);
                if (spec.nLinks == 2) {
                    gpos[2] = ga[1];
                    gpos[3] = (ga[1] / S + layout.linkDr[1]) * S + (ga[1] % S + layout.linkDc[1]);
                    for (int u = 2; u < layout.U; u++) gpos[u + 2] = ga[u];
                } else {
                    for (int u = 1; u < layout.U; u++) gpos[u + 1] = ga[u];
                }
            } else {
                for (int i = 0; i < spec.C; i++) gpos[i] = (gk >> (5 * i)) & 31;
            }

            // No goal inside an intact brick? Wait: goals CAN be on shattered bricks or open floor,
            // but keeping goals off cracked cells makes start board visually clean!
            bool badGoal = false;
            int alreadyOnGoal = 0;
            for (int i = 0; i < spec.C; i++) {
                if (useCr && crIdxAt[gpos[i]] >= 0) { badGoal = true; break; }
                if (gpos[i] == startPos[i]) alreadyOnGoal++;
            }
            if (badGoal || alreadyOnGoal > (spec.C >= 4 ? 1 : 0)) continue;

            checked++;

            string sol;
            uint32_t cur = endSt;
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

            // Strict ablations!
            if (useLinks) {
                // 1. Unlinked ablation: treating all dots as unlinked must NOT solve in <= opt
                uint32_t startUnl = 0u, goalUnl = 0u;
                for (int i = 0; i < P; i++) {
                    startUnl |= (uint32_t(startPos[i]) << (5 * i));
                    goalUnl |= (uint32_t(gpos[i]) << (5 * i));
                }
                if (useCr) startUnl |= (((1u << nCr) - 1u) << (5 * P));
                if (solvableUnlinkedWithin(S, P, P, spec.isIce, useCr, walls, crIdxAt, startUnl, goalUnl, opt)) continue;

                // 2. If Overgrown Ruins (vines + bricks): bricks->open AND bricks->walls must both fail!
                if (useCr) {
                    uint32_t startNoCr = startState & goalMask;
                    if (solvableLinkedWithin(S, layout, spec.isIce, false, walls, noCr, startNoCr, gk, opt)) continue;
                    uint8_t solidWalls[32];
                    memcpy(solidWalls, walls, 32);
                    for (int c : crList) solidWalls[c] = 1;
                    if (solvableLinkedWithin(S, layout, spec.isIce, false, solidWalls, noCr, startNoCr, gk, opt)) continue;
                }
            } else if (useCr) {
                // Bricks->open AND Bricks->permanent walls must fail
                uint32_t startNoCr = startState & ((1u << (5 * P)) - 1u);
                if (solvableUnlinkedWithin(S, P, spec.C, spec.isIce, false, walls, noCr, startNoCr, gk, opt)) continue;
                uint8_t solidWalls[32];
                memcpy(solidWalls, walls, 32);
                for (int c : crList) solidWalls[c] = 1;
                if (solvableUnlinkedWithin(S, P, spec.C, spec.isIce, false, solidWalls, noCr, startNoCr, gk, opt)) continue;

                // If Dusty Ruins (402, neutral + bricks): Desert double ablation WITH brick physics!
                if (spec.Nneut > 0) {
                    uint32_t startColCr = 0u;
                    for (int i = 0; i < spec.C; i++) startColCr |= (uint32_t(startPos[i]) << (5 * i));
                    startColCr |= (((1u << nCr) - 1u) << (5 * spec.C));
                    // 1. Remove neutral dot
                    if (solvableUnlinkedWithin(S, spec.C, spec.C, spec.isIce, true, walls, crIdxAt, startColCr, gk, opt)) continue;
                    // 2. Freeze neutral dot as permanent wall
                    uint8_t frozen[32];
                    memcpy(frozen, walls, 32);
                    frozen[startPos[spec.C]] = 1;
                    if (solvableUnlinkedWithin(S, spec.C, spec.C, spec.isIce, true, frozen, crIdxAt, startColCr, gk, opt)) continue;
                }
            } else if (useBld) {
                // Boulder removed AND boulder frozen as wall must both fail
                uint32_t startNoBld = startState & goalMask;
                if (solvableUnlinkedWithin(S, P, spec.C, spec.isIce, false, walls, noCr, startNoBld, gk, opt)) continue;
                uint8_t frozen[32];
                memcpy(frozen, walls, 32);
                frozen[startBoulder] = 1;
                if (solvableUnlinkedWithin(S, P, spec.C, spec.isIce, false, frozen, noCr, startNoBld, gk, opt)) continue;
            }

            int op = totW[gk];
            int bc = useCr ? brokeCnt[endSt] : 0;
            int pc = useBld ? pushCnt[endSt] : 0;
            double qscore = (op == 1 ? 6.0 : (op == 2 ? 3.5 : 1.0))
                + min(bc, 3) * 2.5
                + min(pc, 3) * 2.0
                + __builtin_popcount(dirMask) * 1.5
                - alreadyOnGoal * 3.0
                - (int)byOpt[opt].size() * 2.0;

            if (!found || qscore > bestCand.quality) {
                found = true;
                bestCand = GimLevel();
                bestCand.size = S;
                bestCand.opt = opt;
                bestCand.solution = sol;
                bestCand.walls = wallList;
                sort(bestCand.walls.begin(), bestCand.walls.end());
                bestCand.cracked = crList;
                sort(bestCand.cracked.begin(), bestCand.cracked.end());
                if (useBld) bestCand.boulders = {startBoulder};
                if (useLinks) {
                    bestCand.links.push_back({0, 1});
                    if (spec.nLinks == 2) bestCand.links.push_back({2, 3});
                }
                for (int i = 0; i < spec.C; i++) {
                    bestCand.pawns.push_back({i, startPos[i]});
                    bestCand.goals.push_back({i, gpos[i]});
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
            if (globalSigs.insert(sig).second) byOpt[bestCand.opt].push_back(bestCand);
        }
    }

    for (auto& [o, vec] : byOpt) {
        sort(vec.begin(), vec.end(), [](const GimLevel& a, const GimLevel& b) { return a.quality > b.quality; });
    }

    vector<GimLevel> selected;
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

    sort(selected.begin(), selected.end(), [](const GimLevel& a, const GimLevel& b) {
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

static void writeLevelJson(ostream& out, const GimLevel& lv, int id) {
    out << "{\"id\":" << id
        << ",\"size\":" << lv.size
        << ",\"opt\":" << lv.opt
        << ",\"solution\":\"" << lv.solution << "\""
        << ",\"walls\":[";
    for (size_t i = 0; i < lv.walls.size(); i++) out << (i ? "," : "") << lv.walls[i];
    out << "]";
    if (!lv.cracked.empty()) {
        out << ",\"cracked\":[";
        for (size_t i = 0; i < lv.cracked.size(); i++) out << (i ? "," : "") << lv.cracked[i];
        out << "]";
    }
    if (!lv.boulders.empty()) {
        out << ",\"boulders\":[";
        for (size_t i = 0; i < lv.boulders.size(); i++) out << (i ? "," : "") << lv.boulders[i];
        out << "]";
    }
    if (!lv.links.empty()) {
        out << ",\"links\":[";
        for (size_t i = 0; i < lv.links.size(); i++) {
            out << (i ? "," : "") << "[" << lv.links[i].first << "," << lv.links[i].second << "]";
        }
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
    string outPath = (argc > 1) ? argv[1] : "/tmp/rebal_gimmicks.json";
    vector<GimSpec> specs = {
        // Forest + Ice/Forest + Forest/Temple (5 books)
        {201, "Forest 4x4",          GK_VINES,   false, 4, 3, 0, 1, false, 2, 4, 0, 0, 5,  9, 100, 60000, 400201ULL},
        {11,  "Forest 5x5",          GK_VINES,   false, 5, 4, 0, 1, false, 4, 7, 0, 0, 6, 10, 100, 70000, 400011ULL},
        {202, "Double Vines 5x5",    GK_VINES,   false, 5, 5, 0, 2, false, 3, 6, 0, 0, 6, 11, 100, 80000, 400202ULL},
        {109, "Frozen Dots 5x5",     GK_VINES,   true,  5, 4, 0, 1, false, 3, 6, 0, 0, 6, 10, 100, 80000, 400109ULL},
        {304, "Overgrown Ruins 5x5", GK_VINES,   false, 5, 4, 0, 1, true,  2, 4, 2, 3, 6, 10, 100, 90000, 400304ULL},
        // Temple + Crumbling Ice + Dusty Ruins (4 books)
        {301, "Temple 4x4",          GK_BRICKS,  false, 4, 3, 0, 0, true,  1, 3, 1, 2, 5,  9, 100, 60000, 400301ULL},
        {302, "Temple 5x5",          GK_BRICKS,  false, 5, 4, 0, 0, true,  3, 5, 2, 3, 6, 10, 100, 70000, 400302ULL},
        {303, "Crumbling Ice 5x5",   GK_BRICKS,  true,  5, 4, 0, 0, true,  2, 4, 2, 3, 6, 10, 100, 80000, 400303ULL},
        {402, "Dusty Ruins 5x5",     GK_BRICKS,  false, 5, 3, 1, 0, true,  2, 4, 2, 3, 6, 10, 100, 95000, 400402ULL},
        // Mines + Ice Quarry (3 books)
        {801, "Mines 4x4",           GK_BOULDER, false, 4, 3, 0, 0, false, 1, 3, 0, 0, 5,  9, 100, 60000, 400801ULL},
        {802, "Mines 5x5",           GK_BOULDER, false, 5, 3, 0, 0, false, 2, 5, 0, 0, 6, 10, 100, 70000, 400802ULL},
        {803, "Ice Quarry 5x5",      GK_BOULDER, true,  5, 3, 0, 0, false, 2, 5, 0, 0, 6, 10, 100, 80000, 400803ULL},
    };

    unordered_set<string> globalSigs;
    ofstream out(outPath);
    out << "{\n";
    for (size_t bi = 0; bi < specs.size(); bi++) {
        auto levels = generateGimBook(specs[bi], globalSigs);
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
    cout << "Wrote all 12 forest/temple/mines books to " << outPath << "\n";
    return 0;
}
