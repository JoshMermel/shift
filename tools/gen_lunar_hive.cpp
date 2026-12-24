#include <algorithm>
#include <array>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <map>
#include <random>
#include <set>
#include <sstream>
#include <string>
#include <unordered_map>
#include <vector>

using namespace std;

static const int DR[4] = {-1, 1, 0, 0};
static const int DC[4] = {0, 0, -1, 1};
static const char DCH[4] = {'U', 'D', 'L', 'R'};

// Dihedral symmetry dir transform table matching tests/site.test.ts
static const int DIR_SYM[4][8] = {
    {0, 3, 1, 2, 0, 1, 2, 3}, // U -> U,R,D,L,U,D,L,R
    {1, 2, 0, 3, 1, 0, 3, 2}, // D -> D,L,U,R,D,U,R,L
    {2, 0, 3, 1, 3, 2, 0, 1}, // L -> L,U,R,D,R,L,U,D
    {3, 1, 2, 0, 2, 3, 1, 0}, // R -> R,D,L,U,L,R,D,U
};

static inline int transformCell(int pos, int n, int sym) {
  int r = pos / n, c = pos % n;
  switch (sym) {
    case 0: return r * n + c;
    case 1: return c * n + (n - 1 - r);
    case 2: return (n - 1 - r) * n + (n - 1 - c);
    case 3: return (n - 1 - c) * n + r;
    case 4: return r * n + (n - 1 - c);
    case 5: return (n - 1 - r) * n + c;
    case 6: return c * n + r;
    default: return (n - 1 - c) * n + (n - 1 - r);
  }
}

struct LevelOut {
  int size = 4;
  int opt = 0;
  string solution;
  vector<int> walls;
  vector<int> cracked;
  vector<int> pads;
  vector<pair<int, int>> currents; // [cell, dirIdx]
  vector<int> boulders;
  vector<pair<int, int>> links; // [pawnIdxA, pawnIdxB]
  vector<pair<int, int>> pawns; // [color, pos]
  vector<pair<int, int>> goals; // [color, pos]
};

string dihedralKey(const LevelOut& lv, const string& mode) {
  int n = lv.size;
  string best;
  auto joinSorted = [](vector<int> v) {
    sort(v.begin(), v.end());
    string s;
    for (size_t i = 0; i < v.size(); i++) {
      if (i) s.push_back(',');
      s += to_string(v[i]);
    }
    return s;
  };
  for (int sym = 0; sym < 8; sym++) {
    auto mc = [&](int p) { return transformCell(p, n, sym); };
    vector<int> w, cr, pd, bl;
    for (int x : lv.walls) w.push_back(mc(x));
    for (int x : lv.cracked) cr.push_back(mc(x));
    for (int x : lv.pads) pd.push_back(mc(x));
    for (int x : lv.boulders) bl.push_back(mc(x));

    vector<pair<int, int>> cur;
    for (auto& p : lv.currents) cur.push_back({mc(p.first), DIR_SYM[p.second][sym]});
    sort(cur.begin(), cur.end());
    string curStr;
    for (size_t i = 0; i < cur.size(); i++) {
      if (i) curStr.push_back(',');
      curStr += to_string(cur[i].first) + DCH[cur[i].second];
    }

    vector<pair<int, int>> tp, tg;
    for (auto& p : lv.pawns) tp.push_back({p.first, mc(p.second)});
    for (auto& g : lv.goals) tg.push_back({g.first, mc(g.second)});

    set<int> cidSet;
    for (auto& p : tp) if (p.first >= 0) cidSet.insert(p.first);
    vector<int> cids(cidSet.begin(), cidSet.end());
    map<int, string> sig;
    for (int cid : cids) {
      vector<int> sp, gp;
      for (auto& p : tp) if (p.first == cid) sp.push_back(p.second);
      for (auto& g : tg) if (g.first == cid) gp.push_back(g.second);
      sort(sp.begin(), sp.end());
      sort(gp.begin(), gp.end());
      string s;
      for (size_t i = 0; i < sp.size(); i++) { if (i) s.push_back('.'); s += to_string(sp[i]); }
      s.push_back('/');
      for (size_t i = 0; i < gp.size(); i++) { if (i) s.push_back('.'); s += to_string(gp[i]); }
      sig[cid] = s;
    }
    sort(cids.begin(), cids.end(), [&](int a, int b) { return sig[a] < sig[b]; });
    map<int, int> remap;
    for (size_t i = 0; i < cids.size(); i++) remap[cids[i]] = (int)i;

    vector<string> lnk;
    for (auto& l : lv.links) {
      int a = tp[l.first].second, b = tp[l.second].second;
      if (a > b) swap(a, b);
      lnk.push_back(to_string(a) + "-" + to_string(b));
    }
    sort(lnk.begin(), lnk.end());
    string lnkStr;
    for (size_t i = 0; i < lnk.size(); i++) { if (i) lnkStr.push_back(','); lnkStr += lnk[i]; }

    vector<string> ps, gs;
    for (auto& p : tp) ps.push_back(to_string(p.first < 0 ? -1 : remap[p.first]) + ":" + to_string(p.second));
    for (auto& g : tg) gs.push_back(to_string(remap[g.first]) + ":" + to_string(g.second));
    sort(ps.begin(), ps.end());
    sort(gs.begin(), gs.end());
    string pStr, gStr;
    for (size_t i = 0; i < ps.size(); i++) { if (i) pStr.push_back(','); pStr += ps[i]; }
    for (size_t i = 0; i < gs.size(); i++) { if (i) gStr.push_back(','); gStr += gs[i]; }

    string key = mode + "|" + to_string(n) + "|" + joinSorted(w) + "|" + joinSorted(cr) + "|" + joinSorted(pd) + "|" +
                 curStr + "|" + joinSorted(bl) + "|" + lnkStr + "|" + pStr + "|" + gStr;
    if (sym == 0 || key < best) best = key;
  }
  return best;
}

bool isCranky(const string& sol) {
  int n = (int)sol.size();
  for (int p = 2; p <= 6; p++) {
    for (int i = 0; i + 2 * p <= n; i++) {
      if (sol.compare(i, p, sol, i + p, p) == 0) return true;
    }
  }
  return false;
}

vector<int> makeRamp(int count, int lo, int hi) {
  vector<int> out(count);
  for (int i = 0; i < count; i++) {
    double t = count <= 1 ? 0.0 : double(i) / double(count - 1);
    out[i] = lo + int(t * double(hi - lo) + 0.5);
  }
  return out;
}

// ==================== LUNAR ENGINE (PLAIN + ALL 6 GIMMICKS) ====================

enum LunarKind { LK_PLAIN, LK_DESERT, LK_TIDE, LK_TEMPLE, LK_MINES, LK_FOREST, LK_SWAMP };

struct LunarBoard {
  int N, nCells, bits, nColored, nNeutral, nPawns;
  vector<uint8_t> wall;
  vector<int> color; // nPawns entries; last nNeutral are -1
  vector<int> cracked; // up to 3
  vector<int> pads;    // up to 3
  vector<int> curDir;  // nCells entries, -1 or 0..3
  int initBoulder = -1;
  bool hasLink = false; // links pawn 0 & pawn 1
  int linkDr = 0, linkDc = 0;
  int maxStep = 2;
};

static inline uint64_t packLunar(const LunarBoard& b, const int* pos, int extra) {
  int tmp[8];
  for (int i = 0; i < b.nPawns; i++) tmp[i] = pos[i];
  if (!b.hasLink) {
    // Sort within identical color groups (including neutral)
    int i = 0;
    while (i < b.nPawns) {
      int j = i + 1;
      while (j < b.nPawns && b.color[j] == b.color[i]) j++;
      sort(tmp + i, tmp + j);
      i = j;
    }
  }
  uint64_t k = 0;
  for (int i = 0; i < b.nPawns; i++) k |= (uint64_t(tmp[i]) << (b.bits * i));
  k |= (uint64_t(extra) << (b.bits * b.nPawns));
  return k;
}

static inline void unpackLunar(const LunarBoard& b, uint64_t key, int* pos, int& extra) {
  uint64_t mask = (1ULL << b.bits) - 1ULL;
  for (int i = 0; i < b.nPawns; i++) pos[i] = int((key >> (b.bits * i)) & mask);
  extra = int(key >> (b.bits * b.nPawns));
}

uint64_t stepLunar(const LunarBoard& b, uint64_t key, int dir, int* outPartials = nullptr) {
  int pos[8], extra = 0;
  unpackLunar(b, key, pos, extra);
  int N = b.N, dr = DR[dir], dc = DC[dir];
  int partials = 0;

  if (b.hasLink) {
    // Units: [0,1], [2], [3], ...
    int nUnits = b.nPawns - 1;
    int stepOff = dr * N + dc;
    int canMove[8];
    uint8_t statOcc[64];
    int slid[8] = {0};
    for (int tick = 0; tick < b.maxStep; tick++) {
      for (int u = 0; u < nUnits; u++) canMove[u] = 1;
      for (int u = 0; u < nUnits; u++) {
        int a = (u == 0) ? 0 : (u + 1);
        int cnt = (u == 0) ? 2 : 1;
        for (int k = 0; k < cnt; k++) {
          int p = pos[a + k];
          int nr = p / N + dr, nc = p % N + dc;
          if (nr < 0 || nr >= N || nc < 0 || nc >= N || b.wall[nr * N + nc]) {
            canMove[u] = 0;
            break;
          }
        }
      }
      bool ch = true;
      while (ch) {
        ch = false;
        fill(statOcc, statOcc + b.nCells, 0);
        for (int u = 0; u < nUnits; u++) {
          if (!canMove[u]) {
            int a = (u == 0) ? 0 : (u + 1);
            int cnt = (u == 0) ? 2 : 1;
            for (int k = 0; k < cnt; k++) statOcc[pos[a + k]] = 1;
          }
        }
        for (int u = 0; u < nUnits; u++) {
          if (!canMove[u]) continue;
          int a = (u == 0) ? 0 : (u + 1);
          int cnt = (u == 0) ? 2 : 1;
          for (int k = 0; k < cnt; k++) {
            if (statOcc[pos[a + k] + stepOff]) {
              canMove[u] = 0;
              ch = true;
              break;
            }
          }
        }
      }
      bool any = false;
      for (int u = 0; u < nUnits; u++) {
        if (!canMove[u]) continue;
        any = true;
        int a = (u == 0) ? 0 : (u + 1);
        int cnt = (u == 0) ? 2 : 1;
        for (int k = 0; k < cnt; k++) {
          pos[a + k] += stepOff;
          slid[a + k]++;
        }
      }
      if (!any) break;
    }
    for (int i = 0; i < b.nPawns; i++) if (b.maxStep == 2 && slid[i] == 1) partials++;
    if (outPartials) *outPartials = partials;
    return packLunar(b, pos, 0);
  }

  int ord[8], nxt[8];
  for (int i = 0; i < b.nPawns; i++) ord[i] = i;
  sort(ord, ord + b.nPawns, [&](int a, int c) {
    return ((pos[a] / N) * dr + (pos[a] % N) * dc) > ((pos[c] / N) * dr + (pos[c] % N) * dc);
  });

  uint8_t occ[64] = {0};
  bool hasCracked = !b.cracked.empty();
  bool hasPads = !b.pads.empty();
  bool hasBoulder = b.initBoulder >= 0;
  bool hasCurrents = !b.curDir.empty();
  int brokenBits = 0, touchedBits = 0;
  int bpos = hasBoulder ? extra : -1;
  bool bMoved = false;

  int crackedIdx[64], padIdx[64];
  if (hasCracked) {
    fill(crackedIdx, crackedIdx + b.nCells, -1);
    for (size_t i = 0; i < b.cracked.size(); i++) crackedIdx[b.cracked[i]] = (int)i;
  }
  if (hasPads) {
    fill(padIdx, padIdx + b.nCells, -1);
    for (size_t i = 0; i < b.pads.size(); i++) padIdx[b.pads[i]] = (int)i;
  }

  for (int k = 0; k < b.nPawns; k++) {
    int i = ord[k];
    int r = pos[i] / N, c = pos[i] % N;
    int moved = 0;
    for (int s = 0; s < b.maxStep; s++) {
      int nr = r + dr, nc = c + dc;
      if (nr < 0 || nr >= N || nc < 0 || nc >= N) break;
      int np = nr * N + nc;
      if (hasCracked) {
        int ci = crackedIdx[np];
        if (ci >= 0 && ((extra >> ci) & 1)) {
          brokenBits |= (1 << ci);
          break;
        }
      }
      if (hasPads) {
        int pi = padIdx[np];
        if (pi >= 0 && !((extra >> pi) & 1)) break; // sunk water
      }
      if (b.wall[np] || occ[np]) break;
      if (hasBoulder && np == bpos) {
        int br = nr + dr, bc = nc + dc;
        if (!bMoved && br >= 0 && br < N && bc >= 0 && bc < N) {
          int bnp = br * N + bc;
          if (!b.wall[bnp] && !occ[bnp]) {
            bpos = bnp;
            bMoved = true;
            r = nr;
            c = nc;
            moved++;
          }
        }
        break;
      }
      if (hasPads) {
        int cur = r * N + c;
        int cpi = padIdx[cur];
        if (cpi >= 0 && ((extra >> cpi) & 1)) touchedBits |= (1 << cpi);
      }
      r = nr;
      c = nc;
      moved++;
    }
    if (b.maxStep == 2 && moved == 1) partials++;
    int fp = r * N + c;
    occ[fp] = 1;
    nxt[i] = fp;
  }

  int nextExtra = extra;
  if (hasCracked) nextExtra = extra & ~brokenBits;
  else if (hasPads) {
    for (size_t j = 0; j < b.pads.size(); j++) {
      if (occ[b.pads[j]]) touchedBits &= ~(1 << j);
    }
    nextExtra = extra & ~touchedBits;
  } else if (hasBoulder) {
    nextExtra = bpos;
  }

  if (hasCurrents) {
    // Simultaneous drift phase matching stepLevel in game.ts
    int want[8];
    int claim[64] = {0};
    for (int i = 0; i < b.nPawns; i++) {
      int p = nxt[i];
      int cd = b.curDir[p];
      if (cd < 0) { want[i] = p; continue; }
      int nr = p / N + DR[cd], nc = p % N + DC[cd];
      if (nr < 0 || nr >= N || nc < 0 || nc >= N || b.wall[nr * N + nc]) { want[i] = p; continue; }
      want[i] = nr * N + nc;
    }
    for (int i = 0; i < b.nPawns; i++) if (want[i] != nxt[i]) claim[want[i]]++;
    for (int i = 0; i < b.nPawns; i++) if (want[i] != nxt[i] && claim[want[i]] > 1) want[i] = nxt[i];
    bool ch = true;
    while (ch) {
      ch = false;
      uint8_t stay[64] = {0};
      for (int i = 0; i < b.nPawns; i++) if (want[i] == nxt[i]) stay[nxt[i]] = 1;
      for (int i = 0; i < b.nPawns; i++) {
        if (want[i] != nxt[i] && stay[want[i]]) {
          want[i] = nxt[i];
          ch = true;
        }
      }
      for (int i = 0; i < b.nPawns; i++) {
        if (want[i] == nxt[i]) continue;
        for (int j = i + 1; j < b.nPawns; j++) {
          if (want[j] != nxt[j] && want[i] == nxt[j] && want[j] == nxt[i]) {
            want[i] = nxt[i];
            want[j] = nxt[j];
            ch = true;
          }
        }
      }
    }
    for (int i = 0; i < b.nPawns; i++) nxt[i] = want[i];
  }

  if (outPartials) *outPartials = partials;
  return packLunar(b, nxt, nextExtra);
}

// Check if goal color configuration is reachable within <= maxOpt moves on a given board
bool solvableWithin(const LunarBoard& b, uint64_t startKey, uint64_t goalColorKey, int maxOpt, int maxNodes = 60000) {
  uint64_t cMask = (1ULL << (b.bits * b.nColored)) - 1ULL;
  auto matchGoal = [&](uint64_t k) {
    if (!b.hasLink) return (k & cMask) == goalColorKey;
    int pos[8], ex = 0;
    unpackLunar(b, k, pos, ex);
    uint64_t ck = 0;
    for (int i = 0; i < b.nColored; i++) ck |= (uint64_t(pos[i]) << (b.bits * i));
    return ck == goalColorKey;
  };
  if (matchGoal(startKey)) return true;
  unordered_map<uint64_t, int> dist;
  dist.reserve(8192);
  vector<uint64_t> q;
  q.reserve(8192);
  dist[startKey] = 0;
  q.push_back(startKey);
  for (size_t qh = 0; qh < q.size() && (int)dist.size() < maxNodes; qh++) {
    uint64_t u = q[qh];
    int d = dist[u];
    if (d >= maxOpt) continue;
    for (int dir = 0; dir < 4; dir++) {
      uint64_t v = stepLunar(b, u, dir);
      if (v == u) continue;
      if (matchGoal(v)) return true;
      if (!dist.count(v)) {
        dist[v] = d + 1;
        q.push_back(v);
      }
    }
  }
  return false;
}

vector<LevelOut> generateLunarBook(
    LunarKind kind, int N, int W, int nColored, int nColors, int nNeutral,
    const vector<int>& optRamp, bool requireUnique, bool requireDiffClassic,
    mt19937& rng, set<string>& usedCanonical, const string& label) {
  int nCells = N * N;
  int bits = N <= 5 ? 5 : 6;
  int total = (int)optRamp.size();

  // Group needed slots by target opt so each random board can fill any needed opt slot!
  map<int, int> needed;
  for (int o : optRamp) needed[o]++;
  int maxTarget = *max_element(optRamp.begin(), optRamp.end());
  int minTarget = *min_element(optRamp.begin(), optRamp.end());

  map<int, vector<LevelOut>> buckets;
  int collected = 0;
  int tries = 0;

  while (collected < total) {
    tries++;
    if (tries > 200000) {
      cerr << "Timeout generating " << label << " (" << collected << "/" << total << ")\n";
      exit(1);
    }

    LunarBoard b;
    b.N = N;
    b.nCells = nCells;
    b.bits = bits;
    b.nColored = nColored;
    b.nNeutral = nNeutral;
    b.nPawns = nColored + nNeutral;
    b.maxStep = 2;
    b.wall.assign(nCells, 0);
    b.color.resize(b.nPawns);
    for (int i = 0; i < nColored; i++) b.color[i] = i % nColors;
    sort(b.color.begin(), b.color.begin() + nColored);
    for (int i = 0; i < nNeutral; i++) b.color[nColored + i] = -1;

    vector<int> cells(nCells);
    for (int i = 0; i < nCells; i++) cells[i] = i;
    shuffle(cells.begin(), cells.end(), rng);

    int cursor = 0;
    for (int i = 0; i < W; i++) b.wall[cells[cursor++]] = 1;

    int startPos[8];
    int initExtra = 0;

    if (kind == LK_FOREST) {
      // Pick an adjacent non-wall pair for pawn 0 & pawn 1
      b.hasLink = true;
      vector<pair<int, int>> adjPairs;
      for (int r = 0; r < N; r++) {
        for (int c = 0; c < N; c++) {
          int p = r * N + c;
          if (b.wall[p]) continue;
          if (c + 1 < N && !b.wall[p + 1]) adjPairs.push_back({p, p + 1});
          if (r + 1 < N && !b.wall[p + N]) adjPairs.push_back({p, p + N});
        }
      }
      if (adjPairs.empty()) continue;
      auto pr = adjPairs[rng() % adjPairs.size()];
      startPos[0] = pr.first;
      startPos[1] = pr.second;
      b.linkDr = pr.second / N - pr.first / N;
      b.linkDc = pr.second % N - pr.first % N;
      int placed = 2;
      for (int i = cursor; i < nCells && placed < b.nPawns; i++) {
        if (cells[i] != startPos[0] && cells[i] != startPos[1]) startPos[placed++] = cells[i];
      }
      if (placed < b.nPawns) continue;
    } else {
      for (int i = 0; i < b.nPawns; i++) startPos[i] = cells[cursor++];
    }

    if (kind == LK_TEMPLE) {
      int kCr = 2 + (rng() % 2); // 2-3 bricks
      for (int i = 0; i < kCr; i++) b.cracked.push_back(cells[cursor++]);
      initExtra = (1 << kCr) - 1;
    } else if (kind == LK_SWAMP) {
      int kPd = 2 + (rng() % 2); // 2-3 pads (NEVER under a starting pawn because cursor > pawns!)
      for (int i = 0; i < kPd; i++) b.pads.push_back(cells[cursor++]);
      initExtra = (1 << kPd) - 1;
    } else if (kind == LK_MINES) {
      b.initBoulder = cells[cursor++];
      initExtra = b.initBoulder;
    } else if (kind == LK_TIDE) {
      b.curDir.assign(nCells, -1);
      int kCur = 3 + (rng() % 3); // 3-5 current tiles
      // Allow currents on non-wall cells (including pawns/goals)
      vector<int> openCells;
      for (int i = 0; i < nCells; i++) if (!b.wall[i]) openCells.push_back(i);
      shuffle(openCells.begin(), openCells.end(), rng);
      for (int i = 0; i < kCur && i < (int)openCells.size(); i++) {
        int cp = openCells[i];
        int r = cp / N, c = cp % N;
        vector<int> validD;
        for (int d = 0; d < 4; d++) {
          int nr = r + DR[d], nc = c + DC[d];
          if (nr >= 0 && nr < N && nc >= 0 && nc < N && !b.wall[nr * N + nc]) validD.push_back(d);
        }
        if (!validD.empty()) b.curDir[cp] = validD[rng() % validD.size()];
      }
    }

    uint64_t startKey = packLunar(b, startPos, initExtra);
    unordered_map<uint64_t, int> dist, ways, pdir;
    unordered_map<uint64_t, uint64_t> parent;
    dist.reserve(16384);
    vector<uint64_t> q;
    q.reserve(16384);
    dist[startKey] = 0;
    ways[startKey] = 1;
    q.push_back(startKey);

    const int MAX_NODES = 32000;
    int completedDepth = -1;
    bool hitCap = false;
    for (size_t qh = 0; qh < q.size(); qh++) {
      uint64_t u = q[qh];
      int d = dist[u];
      if (d >= maxTarget) { completedDepth = maxTarget; break; }
      if ((int)dist.size() >= MAX_NODES) { hitCap = true; break; }
      for (int dir = 0; dir < 4; dir++) {
        uint64_t v = stepLunar(b, u, dir);
        if (v == u) continue;
        auto it = dist.find(v);
        if (it == dist.end()) {
          dist[v] = d + 1;
          parent[v] = u;
          pdir[v] = dir;
          ways[v] = ways[u];
          q.push_back(v);
        } else if (it->second == d + 1) {
          ways[v] = min(999, ways[v] + ways[u]);
        }
      }
      if (qh + 1 == q.size() || dist[q[qh + 1]] > d) completedDepth = d;
    }
    if (!hitCap && completedDepth < maxTarget) completedDepth = q.empty() ? 0 : dist[q.back()];
    if (completedDepth < minTarget) continue;

    // Collapse by colored-dot configuration FIRST over ALL depths <= completedDepth (zero filter-before-min bug!)
    uint64_t cMask = (1ULL << (bits * nColored)) - 1ULL;
    unordered_map<uint64_t, int> minD, totW;
    unordered_map<uint64_t, uint64_t> rep;
    for (auto& kv : dist) {
      if (kv.second > completedDepth) continue;
      uint64_t ck = kv.first & cMask;
      auto it = minD.find(ck);
      if (it == minD.end() || kv.second < it->second) {
        minD[ck] = kv.second;
        totW[ck] = ways[kv.first];
        rep[ck] = kv.first;
      } else if (kv.second == it->second) {
        totW[ck] = min(999, totW[ck] + ways[kv.first]);
      }
    }

    // Take at most 1 level per random board so every level has a distinct board layout!
    bool pickedFromBoard = false;
    vector<pair<uint64_t, int>> cands;
    for (auto& kv : minD) {
      int d = kv.second;
      if (needed[d] <= 0) continue;
      int w = totW[kv.first];
      if (requireUnique ? (w != 1) : (w > 2)) continue;
      cands.push_back(kv);
    }
    // Prefer unique optimal first, then higher needed count
    sort(cands.begin(), cands.end(), [&](auto& a, auto& c) {
      int wa = totW[a.first], wc = totW[c.first];
      if (wa != wc) return wa < wc;
      return needed[a.second] > needed[c.second];
    });

    for (auto& kv : cands) {
      if (pickedFromBoard) break;
      uint64_t ck = kv.first;
      int d = kv.second;
      if (needed[d] <= 0) continue;

      int gpos[8];
      for (int i = 0; i < nColored; i++) gpos[i] = int((ck >> (bits * i)) & ((1 << bits) - 1));

      // No dot starts already seated on a matching-color goal
      bool overlap = false;
      for (int i = 0; i < nColored; i++) {
        for (int j = 0; j < nColored; j++) {
          if (b.color[i] == b.color[j] && startPos[i] == gpos[j]) overlap = true;
        }
      }
      if (overlap) continue;

      // Reconstruct solution & check parity clipping
      string sol;
      int partials = 0;
      uint64_t cur = rep[ck];
      while (cur != startKey) {
        int dir = pdir[cur];
        uint64_t prev = parent[cur];
        int ps = 0;
        stepLunar(b, prev, dir, &ps);
        partials += ps;
        sol.push_back(DCH[dir]);
        cur = prev;
      }
      reverse(sol.begin(), sol.end());
      if (d >= 5 && partials < 1) continue;

      // Gimmick ablations (must FAIL to solve in <= d moves when gimmick is removed/frozen!)
      if (kind == LK_DESERT) {
        // Double ablation: (1) remove neutral dot, (2) freeze neutral dot as wall
        LunarBoard bRem = b;
        bRem.nNeutral = 0; bRem.nPawns = nColored;
        bRem.color.resize(nColored);
        uint64_t skRem = packLunar(bRem, startPos, 0);
        if (solvableWithin(bRem, skRem, ck, d, 40000)) continue;

        LunarBoard bFrz = bRem;
        for (int i = 0; i < nNeutral; i++) bFrz.wall[startPos[nColored + i]] = 1;
        if (solvableWithin(bFrz, skRem, ck, d, 40000)) continue;
      } else if (kind == LK_TEMPLE) {
        // Freeze bricks as permanent walls -> must fail within d
        LunarBoard bAbl = b;
        for (int c : b.cracked) bAbl.wall[c] = 1;
        bAbl.cracked.clear();
        uint64_t skAbl = packLunar(bAbl, startPos, 0);
        if (solvableWithin(bAbl, skAbl, ck, d, 40000)) continue;
      } else if (kind == LK_SWAMP) {
        // (1) Pads as walls -> must fail; (2) Pads as plain open floor -> must fail (sinking must matter!)
        LunarBoard bWall = b;
        for (int p : b.pads) bWall.wall[p] = 1;
        bWall.pads.clear();
        uint64_t skW = packLunar(bWall, startPos, 0);
        if (solvableWithin(bWall, skW, ck, d, 40000)) continue;

        LunarBoard bOpen = b;
        bOpen.pads.clear();
        uint64_t skO = packLunar(bOpen, startPos, 0);
        if (solvableWithin(bOpen, skO, ck, d, 40000)) continue;
      } else if (kind == LK_TIDE) {
        // Remove currents -> must fail within d
        LunarBoard bAbl = b;
        bAbl.curDir.clear();
        uint64_t skA = packLunar(bAbl, startPos, 0);
        if (solvableWithin(bAbl, skA, ck, d, 40000)) continue;
      } else if (kind == LK_MINES) {
        // Freeze boulder as wall -> must fail within d
        LunarBoard bAbl = b;
        bAbl.wall[b.initBoulder] = 1;
        bAbl.initBoulder = -1;
        uint64_t skA = packLunar(bAbl, startPos, 0);
        if (solvableWithin(bAbl, skA, ck, d, 40000)) continue;
      } else if (kind == LK_FOREST) {
        // Cut vine link -> must fail within d (using same unsorted color key for distinct colors)
        LunarBoard bAbl = b;
        bAbl.hasLink = false;
        uint64_t skA = packLunar(bAbl, startPos, 0);
        if (solvableWithin(bAbl, skA, ck, d, 40000)) continue;
      }

      if (requireDiffClassic) {
        LunarBoard bCl = b;
        bCl.maxStep = 1;
        if (solvableWithin(bCl, startKey, ck, d, 30000)) {
          // Only reject if Classic solves in <= d moves AND exact same d? Actually rejecting Classic <= d makes Lunar even punchier,
          // or check exact same opt; let's check if Classic solves in exact d or less - wait, Classic can sometimes be shorter on 4x4!
          // Let's check exact-equal only if we want, OR check solvableWithin(d) vs solvableWithin(d-1):
          // Wait: if solvableWithin(d) && !solvableWithin(d-1), then opt_classic == d!
          if (!solvableWithin(bCl, startKey, ck, d - 1, 30000)) continue;
        }
      }

      LevelOut lv;
      lv.size = N;
      lv.opt = d;
      lv.solution = sol;
      for (int i = 0; i < nCells; i++) if (b.wall[i]) lv.walls.push_back(i);
      lv.cracked = b.cracked;
      sort(lv.cracked.begin(), lv.cracked.end());
      lv.pads = b.pads;
      sort(lv.pads.begin(), lv.pads.end());
      if (b.initBoulder >= 0) lv.boulders.push_back(b.initBoulder);
      if (b.hasLink) lv.links.push_back({0, 1});
      if (!b.curDir.empty()) {
        for (int i = 0; i < nCells; i++) if (b.curDir[i] >= 0) lv.currents.push_back({i, b.curDir[i]});
      }
      for (int i = 0; i < b.nPawns; i++) lv.pawns.push_back({b.color[i], startPos[i]});
      for (int i = 0; i < nColored; i++) lv.goals.push_back({b.color[i], gpos[i]});

      string dkey = dihedralKey(lv, "lunar");
      if (usedCanonical.count(dkey)) continue;
      usedCanonical.insert(dkey);
      buckets[d].push_back(lv);
      needed[d]--;
      collected++;
      pickedFromBoard = true;
    }
  }

  vector<LevelOut> out;
  for (auto& kv : buckets) {
    for (auto& lv : kv.second) out.push_back(lv);
  }
  cout << "  [Lunar] " << label << ": " << out.size() << " levels (opt " << out.front().opt << "->" << out.back().opt
       << ", tries=" << tries << ")\n";
  return out;
}

// ==================== HIVE (CROWDED) ENGINE ====================

struct HiveBoard {
  int N, nCells, numColored, numEmpty;
  vector<uint8_t> wall;
  int maxStep; // 1=classic, 2=lunar, N=ice
};

static inline uint64_t packHive(const int* cpos, int nc, const int* epos, int ne) {
  int emp[8];
  for (int i = 0; i < ne; i++) emp[i] = epos[i];
  sort(emp, emp + ne);
  uint64_t key = 0;
  int sh = 0;
  for (int i = 0; i < nc; i++, sh += 5) key |= (uint64_t(cpos[i]) << sh);
  for (int i = 0; i < ne; i++, sh += 5) key |= (uint64_t(emp[i]) << sh);
  return key;
}

static inline void unpackHive(uint64_t key, int nc, int ne, int* cpos, int* epos) {
  int sh = 0;
  for (int i = 0; i < nc; i++, sh += 5) cpos[i] = int((key >> sh) & 31);
  for (int i = 0; i < ne; i++, sh += 5) epos[i] = int((key >> sh) & 31);
}

uint64_t stepHive(const HiveBoard& cfg, uint64_t key, int dir) {
  int cpos[8], epos[8];
  unpackHive(key, cfg.numColored, cfg.numEmpty, cpos, epos);
  int cell[36];
  for (int i = 0; i < cfg.nCells; i++) cell[i] = cfg.wall[i] ? -2 : 99;
  for (int i = 0; i < cfg.numEmpty; i++) cell[epos[i]] = -1;
  for (int i = 0; i < cfg.numColored; i++) cell[cpos[i]] = i;
  int N = cfg.N;

  auto processLine = [&](int r0, int c0, int sr, int sc) {
    int line[8], len = 0, r = r0, c = c0;
    while (r >= 0 && r < N && c >= 0 && c < N) {
      line[len++] = r * N + c;
      r += sr;
      c += sc;
    }
    int i = 0;
    while (i < len) {
      if (cell[line[i]] == -2) { i++; continue; }
      int s = i;
      while (i < len && cell[line[i]] != -2) i++;
      int e = i;
      if (cfg.maxStep >= N) {
        int w = s;
        for (int k = s; k < e; k++) {
          if (cell[line[k]] != -1) {
            int tok = cell[line[k]];
            cell[line[k]] = -1;
            cell[line[w++]] = tok;
          }
        }
      } else {
        for (int step = 0; step < cfg.maxStep; step++) {
          for (int k = s + 1; k < e; k++) {
            if (cell[line[k]] != -1 && cell[line[k - 1]] == -1) {
              cell[line[k - 1]] = cell[line[k]];
              cell[line[k]] = -1;
            }
          }
        }
      }
    }
  };

  if (dir == 0) for (int c = 0; c < N; c++) processLine(0, c, 1, 0);
  else if (dir == 1) for (int c = 0; c < N; c++) processLine(N - 1, c, -1, 0);
  else if (dir == 2) for (int r = 0; r < N; r++) processLine(r, 0, 0, 1);
  else for (int r = 0; r < N; r++) processLine(r, N - 1, 0, -1);

  int nc[8], ne[8], k = 0;
  for (int i = 0; i < cfg.nCells; i++) {
    if (cell[i] == -1) ne[k++] = i;
    else if (cell[i] >= 0 && cell[i] < cfg.numColored) nc[cell[i]] = i;
  }
  return packHive(nc, cfg.numColored, ne, k);
}

int solveHiveExact(const HiveBoard& cfg, uint64_t startKey, uint64_t goalColorKey, int maxNodes = 40000) {
  uint64_t cm = (1ULL << (cfg.numColored * 5)) - 1ULL;
  if ((startKey & cm) == goalColorKey) return 0;
  unordered_map<uint64_t, int> dist;
  dist.reserve(8192);
  vector<uint64_t> q;
  q.reserve(8192);
  dist[startKey] = 0;
  q.push_back(startKey);
  for (size_t qh = 0; qh < q.size() && (int)dist.size() < maxNodes; qh++) {
    uint64_t u = q[qh];
    int d = dist[u];
    for (int dir = 0; dir < 4; dir++) {
      uint64_t v = stepHive(cfg, u, dir);
      if (v == u) continue;
      if ((v & cm) == goalColorKey) return d + 1;
      if (!dist.count(v)) { dist[v] = d + 1; q.push_back(v); }
    }
  }
  return -1;
}

vector<LevelOut> generateHiveBook(
    const string& modeStr, int maxStep, int N, int W, int C, int Emin, int Emax,
    const vector<int>& optRamp, bool requireUnique, bool diffClassic, bool diffIce,
    mt19937& rng, set<string>& usedCanonical, const string& label) {
  int nCells = N * N;
  int total = (int)optRamp.size();
  map<int, int> needed;
  for (int o : optRamp) needed[o]++;
  int maxTarget = *max_element(optRamp.begin(), optRamp.end());
  int minTarget = *min_element(optRamp.begin(), optRamp.end());

  map<int, vector<LevelOut>> buckets;
  int collected = 0, tries = 0;

  while (collected < total) {
    tries++;
    if (tries > 200000) {
      cerr << "Timeout generating " << label << " (" << collected << "/" << total << ")\n";
      exit(1);
    }

    int E = Emin + (Emax > Emin ? int(rng() % (Emax - Emin + 1)) : 0);
    HiveBoard cfg{N, nCells, C, E, vector<uint8_t>(nCells, 0), maxStep};
    vector<int> cells(nCells);
    for (int i = 0; i < nCells; i++) cells[i] = i;
    shuffle(cells.begin(), cells.end(), rng);
    for (int i = 0; i < W; i++) cfg.wall[cells[i]] = 1;
    int cpos[8], epos[8];
    for (int i = 0; i < C; i++) cpos[i] = cells[W + i];
    for (int i = 0; i < E; i++) epos[i] = cells[W + C + i];

    uint64_t startKey = packHive(cpos, C, epos, E);
    unordered_map<uint64_t, int> dist, ways, pdir;
    unordered_map<uint64_t, uint64_t> parent;
    dist.reserve(16384);
    vector<uint64_t> q;
    q.reserve(16384);
    dist[startKey] = 0;
    ways[startKey] = 1;
    q.push_back(startKey);

    const int MAX_NODES = 35000;
    int completedDepth = -1;
    bool hitCap = false;
    for (size_t qh = 0; qh < q.size(); qh++) {
      uint64_t u = q[qh];
      int d = dist[u];
      if (d >= maxTarget) { completedDepth = maxTarget; break; }
      if ((int)dist.size() >= MAX_NODES) { hitCap = true; break; }
      for (int dir = 0; dir < 4; dir++) {
        uint64_t v = stepHive(cfg, u, dir);
        if (v == u) continue;
        auto it = dist.find(v);
        if (it == dist.end()) {
          dist[v] = d + 1;
          parent[v] = u;
          pdir[v] = dir;
          ways[v] = ways[u];
          q.push_back(v);
        } else if (it->second == d + 1) {
          ways[v] = min(999, ways[v] + ways[u]);
        }
      }
      if (qh + 1 == q.size() || dist[q[qh + 1]] > d) completedDepth = d;
    }
    if (!hitCap && completedDepth < maxTarget) completedDepth = q.empty() ? 0 : dist[q.back()];
    if (completedDepth < minTarget) continue;

    uint64_t colorMask = (1ULL << (C * 5)) - 1ULL;
    unordered_map<uint64_t, int> minD, totW;
    unordered_map<uint64_t, uint64_t> rep;
    for (auto& kv : dist) {
      if (kv.second > completedDepth) continue;
      uint64_t ck = kv.first & colorMask;
      auto it = minD.find(ck);
      if (it == minD.end() || kv.second < it->second) {
        minD[ck] = kv.second;
        totW[ck] = ways[kv.first];
        rep[ck] = kv.first;
      } else if (kv.second == it->second) {
        totW[ck] = min(999, totW[ck] + ways[kv.first]);
      }
    }

    vector<pair<uint64_t, int>> cands;
    for (auto& kv : minD) {
      int d = kv.second;
      if (needed[d] <= 0) continue;
      int w = totW[kv.first];
      if (requireUnique ? (w != 1) : (w > 2)) continue;
      cands.push_back(kv);
    }
    sort(cands.begin(), cands.end(), [&](auto& a, auto& b) {
      int wa = totW[a.first], wb = totW[b.first];
      if (wa != wb) return wa < wb;
      return needed[a.second] > needed[b.second];
    });

    for (auto& kv : cands) {
      uint64_t ck = kv.first;
      int d = kv.second;
      if (needed[d] <= 0) continue;

      int gpos[8];
      bool anySame = false;
      for (int i = 0; i < C; i++) {
        gpos[i] = int((ck >> (i * 5)) & 31);
        if (gpos[i] == cpos[i]) anySame = true;
      }
      if (anySame) continue;

      string sol;
      uint64_t cur = rep[ck];
      while (cur != startKey) {
        sol.push_back(DCH[pdir[cur]]);
        cur = parent[cur];
      }
      reverse(sol.begin(), sol.end());
      if (isCranky(sol)) continue;

      if (diffClassic) {
        HiveBoard alt = cfg; alt.maxStep = 1;
        if (solveHiveExact(alt, startKey, ck, 35000) == d) continue;
      }
      if (diffIce) {
        HiveBoard alt = cfg; alt.maxStep = N;
        if (solveHiveExact(alt, startKey, ck, 35000) == d) continue;
      }

      LevelOut lv;
      lv.size = N;
      lv.opt = d;
      lv.solution = sol;
      set<int> empSet(epos, epos + E);
      set<int> colSet(cpos, cpos + C);
      for (int i = 0; i < nCells; i++) if (cfg.wall[i]) lv.walls.push_back(i);
      for (int i = 0; i < C; i++) {
        lv.pawns.push_back({i, cpos[i]});
        lv.goals.push_back({i, gpos[i]});
      }
      for (int i = 0; i < nCells; i++) {
        if (!cfg.wall[i] && !empSet.count(i) && !colSet.count(i)) lv.pawns.push_back({-1, i});
      }

      string dkey = dihedralKey(lv, modeStr);
      if (usedCanonical.count(dkey)) continue;
      usedCanonical.insert(dkey);
      buckets[d].push_back(lv);
      needed[d]--;
      collected++;
      break; // 1 level per board
    }
  }

  vector<LevelOut> out;
  for (auto& kv : buckets) {
    for (auto& lv : kv.second) out.push_back(lv);
  }
  cout << "  [Hive]  " << label << ": " << out.size() << " levels (opt " << out.front().opt << "->" << out.back().opt
       << ", tries=" << tries << ")\n";
  return out;
}

// ==================== JSON SERIALIZATION (1 LEVEL PER LINE) ====================

void writeBookJson(ostream& out, int id, const string& mode, const string& biome, const vector<string>& alsoIn,
                   const string& slug, const string& name, const string& subtitle, int size, int colors,
                   const vector<LevelOut>& levels, bool trailingComma) {
  out << "  {\n";
  out << "    \"id\": " << id << ",\n";
  out << "    \"mode\": \"" << mode << "\",\n";
  out << "    \"biome\": \"" << biome << "\",\n";
  if (!alsoIn.empty()) {
    out << "    \"alsoIn\": [";
    for (size_t i = 0; i < alsoIn.size(); i++) out << (i ? ", " : "") << "\"" << alsoIn[i] << "\"";
    out << "],\n";
  }
  out << "    \"slug\": \"" << slug << "\",\n";
  out << "    \"name\": \"" << name << "\",\n";
  out << "    \"subtitle\": \"" << subtitle << "\",\n";
  out << "    \"size\": " << size << ",\n";
  out << "    \"colors\": " << colors << ",\n";
  out << "    \"levels\": [\n";
  for (size_t idx = 0; idx < levels.size(); idx++) {
    const auto& lv = levels[idx];
    out << "      {\"id\":" << (idx + 1) << ",\"size\":" << lv.size << ",\"opt\":" << lv.opt
        << ",\"solution\":\"" << lv.solution << "\",\"walls\":[";
    for (size_t i = 0; i < lv.walls.size(); i++) out << (i ? "," : "") << lv.walls[i];
    out << "]";
    if (!lv.cracked.empty()) {
      out << ",\"cracked\":[";
      for (size_t i = 0; i < lv.cracked.size(); i++) out << (i ? "," : "") << lv.cracked[i];
      out << "]";
    }
    if (!lv.pads.empty()) {
      out << ",\"pads\":[";
      for (size_t i = 0; i < lv.pads.size(); i++) out << (i ? "," : "") << lv.pads[i];
      out << "]";
    }
    if (!lv.currents.empty()) {
      out << ",\"currents\":[";
      for (size_t i = 0; i < lv.currents.size(); i++) {
        out << (i ? "," : "") << "[" << lv.currents[i].first << ",\"" << DCH[lv.currents[i].second] << "\"]";
      }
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
    out << "]}" << (idx + 1 < levels.size() ? "," : "") << "\n";
  }
  out << "    ]\n";
  out << "  }" << (trailingComma ? "," : "") << "\n";
}

int main() {
  mt19937 rng(20261224);
  set<string> usedLunar, usedHive;

  cout << "=== Generating Lunar Biome (12 books · 1,125 levels) ===\n";
  auto l909  = generateLunarBook(LK_PLAIN,  4, 3, 2, 2, 0, makeRamp(25, 3, 7),  true,  false, rng, usedLunar, "909 Intro");
  auto l1001 = generateLunarBook(LK_PLAIN,  4, 3, 3, 1, 0, makeRamp(100, 6, 12), false, true,  rng, usedLunar, "1001 4x4 1-Color");
  auto l1002 = generateLunarBook(LK_PLAIN,  4, 3, 3, 3, 0, makeRamp(100, 7, 14), false, true,  rng, usedLunar, "1002 4x4 3-Colors");
  auto l1003 = generateLunarBook(LK_PLAIN,  5, 4, 2, 2, 0, makeRamp(100, 7, 14), false, true,  rng, usedLunar, "1003 5x5 2-Dots");
  auto l1004 = generateLunarBook(LK_PLAIN,  5, 5, 3, 3, 0, makeRamp(100, 8, 15), false, true,  rng, usedLunar, "1004 5x5 3-Colors");
  auto l1005 = generateLunarBook(LK_PLAIN,  6, 7, 2, 2, 0, makeRamp(100, 8, 15), false, true,  rng, usedLunar, "1005 6x6 2-Dots");
  auto l1006 = generateLunarBook(LK_TIDE,   5, 4, 3, 3, 0, makeRamp(100, 8, 14), false, false, rng, usedLunar, "1006 Lunar Tides");
  auto l1007 = generateLunarBook(LK_TEMPLE, 5, 3, 3, 3, 0, makeRamp(100, 8, 14), false, false, rng, usedLunar, "1007 Crater Ruins");
  auto l1008 = generateLunarBook(LK_DESERT, 5, 4, 2, 2, 1, makeRamp(100, 8, 14), false, false, rng, usedLunar, "1008 Moon Dust");
  auto l1009 = generateLunarBook(LK_MINES,  5, 4, 3, 3, 0, makeRamp(100, 8, 14), false, false, rng, usedLunar, "1009 Meteor Quarry");
  auto l1010 = generateLunarBook(LK_FOREST, 5, 4, 3, 3, 0, makeRamp(100, 8, 14), false, false, rng, usedLunar, "1010 Tethered Orbit");
  auto l1011 = generateLunarBook(LK_SWAMP,  5, 4, 3, 3, 0, makeRamp(100, 8, 14), false, false, rng, usedLunar, "1011 Crater Pools");

  ofstream lunarOut("src/data/lunar_books.json");
  lunarOut << "{\"books\": [\n";
  writeBookJson(lunarOut, 909,  "lunar", "lunar", {},           "lunar-intro",       "Intro",              "25 gentle 4×4 starters · 2-space leaps",    4, 2, l909,  true);
  writeBookJson(lunarOut, 1001, "lunar", "lunar", {},           "lunar-4x4-1c",      "4×4 · 1 Color",      "3 dots · parity juggling",                  4, 1, l1001, true);
  writeBookJson(lunarOut, 1002, "lunar", "lunar", {},           "lunar-4x4-3c",      "4×4 · 3 Colors",     "3 colors · tight low-G clipping",           4, 3, l1002, true);
  writeBookJson(lunarOut, 1003, "lunar", "lunar", {},           "lunar-5x5-2d",      "5×5 · 2 Dots",       "2 colors · odd-grid parity alignment",      5, 2, l1003, true);
  writeBookJson(lunarOut, 1004, "lunar", "lunar", {},           "lunar-5x5-3c",      "5×5 · 3 Colors",     "3 colors · deep parity coordination",       5, 3, l1004, true);
  writeBookJson(lunarOut, 1005, "lunar", "lunar", {},           "lunar-6x6-2d",      "6×6 · 2 Dots",       "2 colors · wide lunar leaps",               6, 2, l1005, true);
  writeBookJson(lunarOut, 1006, "lunar", "lunar", {"tidepool"}, "lunar-tides",       "5×5 · Lunar Tides",  "3 colors · 2-space leap + 1-cell drift",    5, 3, l1006, true);
  writeBookJson(lunarOut, 1007, "lunar", "lunar", {"temple"},   "crater-ruins",      "5×5 · Crater Ruins", "3 colors · leap & shatter",                 5, 3, l1007, true);
  writeBookJson(lunarOut, 1008, "lunar", "lunar", {"desert"},   "moon-dust",         "5×5 · Moon Dust",    "2 colored + 1 neutral ○",                   5, 2, l1008, true);
  writeBookJson(lunarOut, 1009, "lunar", "lunar", {"mines"},    "meteor-quarry",     "5×5 · Meteor Quarry","3 colors · leap & shove",                   5, 3, l1009, true);
  writeBookJson(lunarOut, 1010, "lunar", "lunar", {"forest"},   "tethered-orbit",    "5×5 · Tethered Orbit","3 colors · 1 vine-linked pair",            5, 3, l1010, true);
  writeBookJson(lunarOut, 1011, "lunar", "lunar", {"swamp"},    "crater-pools",      "5×5 · Crater Pools", "3 colors · leap & sink",                    5, 3, l1011, false);
  lunarOut << "]}\n";
  lunarOut.close();

  cout << "=== Generating Hive Biome (8 books · 725 levels) ===\n";
  // Intro: 10 1-color starters (opt 4..5) + 15 2-color starters (opt 5..7) -> wait: book.colors must match book.levels[0].goals unique colors!
  // Let's keep Intro cleanly 2-color (or 1-color) consistently so book.colors matches every level! 2 colors on 4x4 with E=1..2 is super clear!
  auto h910  = generateHiveBook("classic", 1, 4, 2, 2, 1, 2, makeRamp(25, 4, 7),   true,  false, false, rng, usedHive, "910 Intro");
  auto h1101 = generateHiveBook("classic", 1, 4, 2, 2, 1, 1, makeRamp(100, 6, 12), false, false, false, rng, usedHive, "1101 4x4 Single Gap");
  auto h1102 = generateHiveBook("classic", 1, 4, 0, 2, 2, 2, makeRamp(100, 6, 12), false, false, true,  rng, usedHive, "1102 4x4 Open Swarm");
  auto h1103 = generateHiveBook("classic", 1, 4, 2, 2, 2, 3, makeRamp(100, 7, 13), false, false, true,  rng, usedHive, "1103 4x4 Twin Gaps");
  auto h1104 = generateHiveBook("classic", 1, 5, 4, 2, 2, 2, makeRamp(100, 8, 14), false, false, true,  rng, usedHive, "1104 5x5 Crowded");
  auto h1105 = generateHiveBook("ice",     4, 4, 2, 2, 2, 3, makeRamp(100, 7, 13), false, true,  false, rng, usedHive, "1105 4x4 Frozen Hive");
  auto h1106 = generateHiveBook("ice",     5, 5, 4, 2, 2, 3, makeRamp(100, 8, 14), false, true,  false, rng, usedHive, "1106 5x5 Glacier Swarm");
  auto h1107 = generateHiveBook("lunar",   2, 4, 2, 2, 3, 3, makeRamp(100, 7, 13), false, true,  true,  rng, usedHive, "1107 4x4 Lunar Hive");

  ofstream hiveOut("src/data/hive_books.json");
  hiveOut << "{\"books\": [\n";
  writeBookJson(hiveOut, 910,  "classic", "hive", {},        "hive-intro",       "Intro",               "25 gentle 4×4 starters · steer empty gaps", 4, 2, h910,  true);
  writeBookJson(hiveOut, 1101, "classic", "hive", {},        "hive-single-gap",  "4×4 · Single Gap",    "2 colors · 1 empty gap · 15-puzzle hybrid", 4, 2, h1101, true);
  writeBookJson(hiveOut, 1102, "classic", "hive", {},        "hive-open-swarm",  "4×4 · Open Swarm",    "2 colors · 2 empty gaps · zero walls",      4, 2, h1102, true);
  writeBookJson(hiveOut, 1103, "classic", "hive", {},        "hive-twin-gaps",   "4×4 · Twin Gaps",     "2 colors · 2–3 gaps · walls & crowd",       4, 2, h1103, true);
  writeBookJson(hiveOut, 1104, "classic", "hive", {},        "hive-5x5",         "5×5 · Crowded",       "2 colors · 2 empty gaps · wide swarm",      5, 2, h1104, true);
  writeBookJson(hiveOut, 1105, "ice",     "hive", {"ice"},   "frozen-hive",      "4×4 · Frozen Hive",   "2 colors · gaps merge on ice",              4, 2, h1105, true);
  writeBookJson(hiveOut, 1106, "ice",     "hive", {"ice"},   "glacier-swarm",    "5×5 · Glacier Swarm", "2 colors · wide ice swarm",                 5, 2, h1106, true);
  writeBookJson(hiveOut, 1107, "lunar",   "hive", {"lunar"}, "lunar-hive",       "4×4 · Lunar Hive",    "2 colors · 3 gaps · 2-space leaps",         4, 2, h1107, false);
  hiveOut << "]}\n";
  hiveOut.close();

  cout << "DONE! Generated 1,125 Lunar + 725 Hive = 1,850 levels across 20 books.\n";
  return 0;
}
