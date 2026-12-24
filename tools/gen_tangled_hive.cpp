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
  vector<pair<int, int>> links;
  vector<pair<int, int>> pawns;
  vector<pair<int, int>> goals;
};

string dihedralKey(const LevelOut& lv) {
  int n = lv.size;
  string best;
  for (int sym = 0; sym < 8; sym++) {
    auto mc = [&](int p) { return transformCell(p, n, sym); };
    vector<int> w;
    for (int x : lv.walls) w.push_back(mc(x));
    sort(w.begin(), w.end());
    string wStr;
    for (size_t i = 0; i < w.size(); i++) { if (i) wStr.push_back(','); wStr += to_string(w[i]); }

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
      sort(sp.begin(), sp.end()); sort(gp.begin(), gp.end());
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

    vector<string> ps, gs;
    for (auto& p : tp) ps.push_back(to_string(p.first < 0 ? -1 : remap[p.first]) + ":" + to_string(p.second));
    for (auto& g : tg) gs.push_back(to_string(remap[g.first]) + ":" + to_string(g.second));
    sort(ps.begin(), ps.end()); sort(gs.begin(), gs.end());
    string pStr, gStr;
    for (size_t i = 0; i < ps.size(); i++) { if (i) pStr.push_back(','); pStr += ps[i]; }
    for (size_t i = 0; i < gs.size(); i++) { if (i) gStr.push_back(','); gStr += gs[i]; }
    string key = "classic|4|" + wStr + "|||||" + (lnk.empty() ? "" : lnk[0]) + "|" + pStr + "|" + gStr;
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

struct HFBoard {
  int N, nCells, numEmpty, linkDr, linkDc;
  vector<uint8_t> wall;
};

static inline uint64_t packHF(int anchor, int freeC, const int* epos, int nEmpty) {
  int emp[4];
  for (int i = 0; i < nEmpty; i++) emp[i] = epos[i];
  sort(emp, emp + nEmpty);
  uint64_t k = uint64_t(anchor) | (uint64_t(freeC) << 5);
  for (int i = 0; i < nEmpty; i++) k |= (uint64_t(emp[i]) << (10 + i * 5));
  return k;
}

uint64_t stepHF(const HFBoard& b, uint64_t key, int dir) {
  int N = b.N, nCells = b.nCells;
  int anchor = int(key & 31);
  int freeC = int((key >> 5) & 31);
  int p1 = anchor + b.linkDr * N + b.linkDc;
  int dr = DR[dir], dc = DC[dir], stepOff = dr * N + dc;

  int cellType[16];
  for (int i = 0; i < nCells; i++) cellType[i] = b.wall[i] ? -2 : 99;
  for (int i = 0; i < b.numEmpty; i++) cellType[int((key >> (10 + i * 5)) & 31)] = -1;
  cellType[anchor] = 0;
  cellType[p1] = 1;
  cellType[freeC] = 2;

  int uA[16], uB[16], uTag[16], nU = 1;
  uA[0] = anchor; uB[0] = p1; uTag[0] = 0;
  for (int i = 0; i < nCells; i++) {
    if (cellType[i] >= 2) { uA[nU] = i; uB[nU] = -1; uTag[nU] = cellType[i]; nU++; }
  }

  int canMove[16];
  uint8_t statOcc[16];
  for (int u = 0; u < nU; u++) canMove[u] = 1;
  for (int u = 0; u < nU; u++) {
    int a = uA[u], nr = a / N + dr, nc = a % N + dc;
    if (nr < 0 || nr >= N || nc < 0 || nc >= N || b.wall[nr * N + nc]) { canMove[u] = 0; continue; }
    if (uB[u] >= 0) {
      int br = uB[u] / N + dr, bc = uB[u] % N + dc;
      if (br < 0 || br >= N || bc < 0 || bc >= N || b.wall[br * N + bc]) canMove[u] = 0;
    }
  }
  bool ch = true;
  while (ch) {
    ch = false;
    fill(statOcc, statOcc + nCells, 0);
    for (int u = 0; u < nU; u++) if (!canMove[u]) { statOcc[uA[u]] = 1; if (uB[u] >= 0) statOcc[uB[u]] = 1; }
    for (int u = 0; u < nU; u++) {
      if (!canMove[u]) continue;
      if (statOcc[uA[u] + stepOff] || (uB[u] >= 0 && statOcc[uB[u] + stepOff])) { canMove[u] = 0; ch = true; }
    }
  }
  for (int u = 0; u < nU; u++) if (canMove[u]) { uA[u] += stepOff; if (uB[u] >= 0) uB[u] += stepOff; }

  uint8_t occ[16] = {0};
  int nxtAnchor = uA[0], nxtFree = freeC;
  occ[uA[0]] = 1; occ[uB[0]] = 1;
  for (int u = 1; u < nU; u++) { occ[uA[u]] = 1; if (uTag[u] == 2) nxtFree = uA[u]; }
  int nxtE[4], ek = 0;
  for (int i = 0; i < nCells; i++) if (!b.wall[i] && !occ[i]) nxtE[ek++] = i;
  return packHF(nxtAnchor, nxtFree, nxtE, ek);
}

bool solvableUnlinked(const HFBoard& b, int sA, int sF, const int* sE, int gA, int gF, int maxOpt) {
  int N = b.N, nCells = b.nCells;
  int cpos[3] = {sA, sA + b.linkDr * N + b.linkDc, sF};
  int gpos[3] = {gA, gA + b.linkDr * N + b.linkDc, gF};
  auto packU = [&](const int* cp, const int* ep) {
    int et[4];
    for (int i = 0; i < b.numEmpty; i++) et[i] = ep[i];
    sort(et, et + b.numEmpty);
    uint64_t k = uint64_t(cp[0]) | (uint64_t(cp[1]) << 5) | (uint64_t(cp[2]) << 10);
    for (int i = 0; i < b.numEmpty; i++) k |= (uint64_t(et[i]) << (15 + i * 5));
    return k;
  };
  uint64_t gk = uint64_t(gpos[0]) | (uint64_t(gpos[1]) << 5) | (uint64_t(gpos[2]) << 10);
  uint64_t cm = (1ULL << 15) - 1ULL;

  auto stepU = [&](uint64_t key, int dir) {
    int cp[3] = {int(key & 31), int((key >> 5) & 31), int((key >> 10) & 31)};
    int cell[16];
    for (int i = 0; i < nCells; i++) cell[i] = b.wall[i] ? -2 : 99;
    for (int i = 0; i < b.numEmpty; i++) cell[int((key >> (15 + i * 5)) & 31)] = -1;
    for (int i = 0; i < 3; i++) cell[cp[i]] = i;

    auto proc = [&](int r0, int c0, int sr, int sc) {
      int line[4], len = 0, r = r0, c = c0;
      while (r >= 0 && r < N && c >= 0 && c < N) { line[len++] = r * N + c; r += sr; c += sc; }
      int i = 0;
      while (i < len) {
        if (cell[line[i]] == -2) { i++; continue; }
        int s = i;
        while (i < len && cell[line[i]] != -2) i++;
        for (int k = s + 1; k < i; k++) {
          if (cell[line[k]] != -1 && cell[line[k - 1]] == -1) {
            cell[line[k - 1]] = cell[line[k]];
            cell[line[k]] = -1;
          }
        }
      }
    };
    if (dir == 0) for (int c = 0; c < N; c++) proc(0, c, 1, 0);
    else if (dir == 1) for (int c = 0; c < N; c++) proc(N - 1, c, -1, 0);
    else if (dir == 2) for (int r = 0; r < N; r++) proc(r, 0, 0, 1);
    else for (int r = 0; r < N; r++) proc(r, N - 1, 0, -1);

    int nc[3], ne[4], ek = 0;
    for (int i = 0; i < nCells; i++) {
      if (cell[i] == -1) ne[ek++] = i;
      else if (cell[i] >= 0 && cell[i] < 3) nc[cell[i]] = i;
    }
    return packU(nc, ne);
  };

  uint64_t sk = packU(cpos, sE);
  if ((sk & cm) == gk) return true;
  unordered_map<uint64_t, int> dist;
  vector<uint64_t> q;
  dist[sk] = 0; q.push_back(sk);
  for (size_t qh = 0; qh < q.size() && dist.size() < 25000; qh++) {
    uint64_t u = q[qh]; int d = dist[u];
    if (d >= maxOpt) continue;
    for (int dir = 0; dir < 4; dir++) {
      uint64_t v = stepU(u, dir);
      if (v == u) continue;
      if ((v & cm) == gk) return true;
      if (!dist.count(v)) { dist[v] = d + 1; q.push_back(v); }
    }
  }
  return false;
}

int main() {
  mt19937 rng(20261226);
  const int TOTAL = 100;
  map<int, int> needed;
  for (int i = 0; i < TOTAL; i++) {
    int opt = 6 + int((double(i) / double(TOTAL - 1)) * 7.0 + 0.5); // smooth 6 -> 13 ramp
    needed[opt]++;
  }
  map<int, vector<LevelOut>> buckets;
  set<string> usedCanonical;
  int collected = 0, tries = 0;

  while (collected < TOTAL) {
    tries++;
    int E = (rng() % 3 == 0) ? 2 : 3; // Mix of E=2 (tight!) and E=3 (spacious!)
    int W = 2;
    HFBoard b{4, 16, E, 0, 1, vector<uint8_t>(16, 0)};
    vector<int> cells(16);
    for (int i = 0; i < 16; i++) cells[i] = i;
    shuffle(cells.begin(), cells.end(), rng);
    for (int i = 0; i < W; i++) b.wall[cells[i]] = 1;

    vector<array<int, 3>> pairs;
    for (int r = 0; r < 4; r++) {
      for (int c = 0; c < 4; c++) {
        int p = r * 4 + c;
        if (b.wall[p]) continue;
        if (c + 1 < 4 && !b.wall[p + 1]) pairs.push_back({p, 0, 1});
        if (r + 1 < 4 && !b.wall[p + 4]) pairs.push_back({p, 1, 0});
      }
    }
    if (pairs.empty()) continue;
    auto pr = pairs[rng() % pairs.size()];
    int sA = pr[0]; b.linkDr = pr[1]; b.linkDc = pr[2];
    int p1 = sA + b.linkDr * 4 + b.linkDc;
    int sF = -1, sE[4], ei = 0;
    for (int i = W; i < 16; i++) {
      int c = cells[i];
      if (c == sA || c == p1) continue;
      if (sF < 0) sF = c;
      else if (ei < E) sE[ei++] = c;
    }

    uint64_t sk = packHF(sA, sF, sE, E);
    unordered_map<uint64_t, int> dist, ways, pdir;
    unordered_map<uint64_t, uint64_t> parent;
    vector<uint64_t> q;
    dist[sk] = 0; ways[sk] = 1; q.push_back(sk);
    int completed = -1;
    bool hitCap = false;
    for (size_t qh = 0; qh < q.size(); qh++) {
      uint64_t u = q[qh]; int d = dist[u];
      if (d >= 13) { completed = 13; break; }
      if (dist.size() >= 30000) { hitCap = true; break; }
      for (int dir = 0; dir < 4; dir++) {
        uint64_t v = stepHF(b, u, dir);
        if (v == u) continue;
        auto it = dist.find(v);
        if (it == dist.end()) { dist[v] = d + 1; ways[v] = ways[u]; parent[v] = u; pdir[v] = dir; q.push_back(v); }
        else if (it->second == d + 1) ways[v] = min(999, ways[v] + ways[u]);
      }
      if (qh + 1 == q.size() || dist[q[qh + 1]] > d) completed = d;
    }
    if (!hitCap && completed < 13) completed = q.empty() ? 0 : dist[q.back()];
    if (completed < 6) continue;

    unordered_map<uint64_t, int> minD, totW;
    unordered_map<uint64_t, uint64_t> rep;
    for (auto& kv : dist) {
      if (kv.second > completed) continue;
      uint64_t ck = kv.first & 1023ULL;
      auto it = minD.find(ck);
      if (it == minD.end() || kv.second < it->second) { minD[ck] = kv.second; totW[ck] = ways[kv.first]; rep[ck] = kv.first; }
      else if (kv.second == it->second) totW[ck] = min(999, totW[ck] + ways[kv.first]);
    }

    vector<pair<uint64_t, int>> cands;
    for (auto& kv : minD) {
      if (needed[kv.second] > 0 && totW[kv.first] <= 2) cands.push_back(kv);
    }
    sort(cands.begin(), cands.end(), [&](auto& x, auto& y) {
      if (totW[x.first] != totW[y.first]) return totW[x.first] < totW[y.first];
      return needed[x.second] > needed[y.second];
    });

    int sr = sA / 4, sc = sA % 4;
    for (auto& kv : cands) {
      int d = kv.second;
      if (needed[d] <= 0) continue;
      int gA = int(kv.first & 31), gF = int((kv.first >> 5) & 31);
      int gp1 = gA + b.linkDr * 4 + b.linkDc;
      // Require domino moved perpendicular to its link axis (the signature 2-gap alignment!)
      if (b.linkDr == 0 && (gA / 4) == sr) continue;
      if (b.linkDc == 0 && (gA % 4) == sc) continue;
      if (gF == sF) continue;

      string sol;
      uint64_t cur = rep[kv.first];
      while (cur != sk) { sol.push_back(DCH[pdir[cur]]); cur = parent[cur]; }
      reverse(sol.begin(), sol.end());
      if (isCranky(sol)) continue;
      if (solvableUnlinked(b, sA, sF, sE, gA, gF, d)) continue; // strictly vine-essential!

      LevelOut lv;
      lv.size = 4; lv.opt = d; lv.solution = sol;
      for (int i = 0; i < 16; i++) if (b.wall[i]) lv.walls.push_back(i);
      lv.links.push_back({0, 1});
      lv.pawns.push_back({0, sA}); lv.pawns.push_back({1, p1}); lv.pawns.push_back({2, sF});
      lv.goals.push_back({0, gA}); lv.goals.push_back({1, gp1}); lv.goals.push_back({2, gF});
      set<int> occSet = {sA, p1, sF};
      set<int> empSet(sE, sE + E);
      for (int i = 0; i < 16; i++) {
        if (!b.wall[i] && !occSet.count(i) && !empSet.count(i)) lv.pawns.push_back({-1, i});
      }

      string dk = dihedralKey(lv);
      if (usedCanonical.count(dk)) continue;
      usedCanonical.insert(dk);
      buckets[d].push_back(lv);
      needed[d]--;
      collected++;
      break;
    }
  }

  vector<LevelOut> levels;
  for (auto& kv : buckets) for (auto& lv : kv.second) levels.push_back(lv);

  // Append Book 1108 cleanly into src/data/hive_books.json without modifying Books 910 & 1101-1107!
  ifstream in("src/data/hive_books.json");
  stringstream buf;
  buf << in.rdbuf();
  string orig = buf.str();
  in.close();

  // Strip trailing "]}\n"
  size_t pos = orig.rfind("]}");
  if (pos == string::npos) { cerr << "Bad hive_books.json\n"; return 1; }
  // Replace last "  }\n" before "]}" with "  },\n"
  size_t closeObj = orig.rfind("  }", pos);
  string head = orig.substr(0, closeObj + 3);

  ofstream out("src/data/hive_books.json");
  out << head << ",\n";
  out << "  {\n";
  out << "    \"id\": 1108,\n";
  out << "    \"mode\": \"classic\",\n";
  out << "    \"biome\": \"hive\",\n";
  out << "    \"alsoIn\": [\"forest\"],\n";
  out << "    \"slug\": \"tangled-hive\",\n";
  out << "    \"name\": \"4×4 · Tangled Hive\",\n";
  out << "    \"subtitle\": \"3 colors · align 2 gaps to move vine pair\",\n";
  out << "    \"size\": 4,\n";
  out << "    \"colors\": 3,\n";
  out << "    \"levels\": [\n";
  for (size_t idx = 0; idx < levels.size(); idx++) {
    const auto& lv = levels[idx];
    out << "      {\"id\":" << (idx + 1) << ",\"size\":4,\"opt\":" << lv.opt
        << ",\"solution\":\"" << lv.solution << "\",\"walls\":[";
    for (size_t i = 0; i < lv.walls.size(); i++) out << (i ? "," : "") << lv.walls[i];
    out << "],\"links\":[[0,1]],\"pawns\":[";
    for (size_t i = 0; i < lv.pawns.size(); i++) out << (i ? "," : "") << "[" << lv.pawns[i].first << "," << lv.pawns[i].second << "]";
    out << "],\"goals\":[";
    for (size_t i = 0; i < lv.goals.size(); i++) out << (i ? "," : "") << "[" << lv.goals[i].first << "," << lv.goals[i].second << "]";
    out << "]}" << (idx + 1 < levels.size() ? "," : "") << "\n";
  }
  out << "    ]\n";
  out << "  }\n";
  out << "]}\n";
  cout << "Generated Book 1108 Tangled Hive: " << levels.size() << " levels (opt " << levels.front().opt << "->"
       << levels.back().opt << ", tries=" << tries << ")\n";
  return 0;
}
