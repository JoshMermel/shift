// Shared C++17 campaign puzzle generator core for SHIFT.
// Provides:
//   - Board connectivity, dihedral transforms (cells, directions, mirrors), canonical dedup key
//   - Generic exact layer-by-layer forward BFS with guaranteed `completedDepth`
//   - Safe min-depth-before-filter goal aggregation (eliminating filter-before-min bugs)
//   - Generic depth-bounded BFS ablation checker
//   - Canonical 1-level-per-line JSON serializer matching `src/data/*.json`
#pragma once

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstring>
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

namespace shift {

static constexpr int DR[4] = {-1, 1, 0, 0};
static constexpr int DC[4] = {0, 0, -1, 1};
static constexpr char DCH[4] = {'U', 'D', 'L', 'R'};

// Exact dihedral direction transform table matching tests/site.test.ts
static constexpr int DIR_SYM[4][8] = {
    {0, 3, 1, 2, 0, 1, 2, 3}, // U -> U,R,D,L,U,D,L,R
    {1, 2, 0, 3, 1, 0, 3, 2}, // D -> D,L,U,R,D,U,R,L
    {2, 0, 3, 1, 3, 2, 0, 1}, // L -> L,U,R,D,R,L,U,D
    {3, 1, 2, 0, 2, 3, 1, 0}, // R -> R,D,L,U,L,R,D,U
};

// Mirror flip table under the 8 symmetries: 1 means '/' <-> '\\' swaps
static constexpr bool MIRROR_FLIP_SYM[8] = {false, true, false, true, true, true, false, false};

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

static inline char transformMirror(char mk, int sym) {
  if (!MIRROR_FLIP_SYM[sym]) return mk;
  return (mk == '/') ? '\\' : '/';
}

static inline bool isConnected(const uint8_t* walls, int S, int expectedOpen) {
  int N = S * S;
  int start = -1;
  for (int i = 0; i < N; i++) {
    if (!walls[i]) {
      start = i;
      break;
    }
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
        if (!walls[v] && !vis[v]) {
          vis[v] = 1;
          q[qt++] = v;
        }
      }
    }
  }
  return qt == expectedOpen;
}

struct GenLevel {
  int size = 4;
  int opt = 0;
  std::string solution;
  std::vector<int> walls;
  std::vector<int> cracked;
  std::vector<int> pads;
  std::vector<std::pair<int, int>> currents; // (cell, dir 0..3)
  std::vector<int> boulders;
  std::vector<std::pair<int, int>> links;
  bool amber = false;
  std::vector<std::pair<int, char>> mirrors; // (cell, '/' or '\\')
  std::vector<int> springs;
  std::vector<std::pair<int, int>> pawns; // (color, cell); -1 = neutral
  std::vector<std::pair<int, int>> goals; // (color, cell)
};

static inline std::string dihedralCanonicalKey(const GenLevel& lv, const std::string& mode) {
  int n = lv.size;
  std::string best;
  auto joinInts = [](std::vector<int> v) {
    std::sort(v.begin(), v.end());
    std::string s;
    for (size_t i = 0; i < v.size(); i++) {
      if (i) s.push_back(',');
      s += std::to_string(v[i]);
    }
    return s;
  };
  for (int sym = 0; sym < 8; sym++) {
    auto mc = [&](int p) { return transformCell(p, n, sym); };
    std::vector<int> w, cr, pd, bl, sp;
    for (int x : lv.walls) w.push_back(mc(x));
    for (int x : lv.cracked) cr.push_back(mc(x));
    for (int x : lv.pads) pd.push_back(mc(x));
    for (int x : lv.boulders) bl.push_back(mc(x));
    for (int x : lv.springs) sp.push_back(mc(x));

    std::vector<std::pair<int, int>> cur;
    for (auto [c, d] : lv.currents) cur.push_back({mc(c), DIR_SYM[d][sym]});
    std::sort(cur.begin(), cur.end());
    std::string curStr;
    for (size_t i = 0; i < cur.size(); i++) {
      if (i) curStr.push_back(',');
      curStr += std::to_string(cur[i].first) + DCH[cur[i].second];
    }

    std::vector<std::pair<int, char>> mir;
    for (auto [c, mk] : lv.mirrors) mir.push_back({mc(c), transformMirror(mk, sym)});
    std::sort(mir.begin(), mir.end());
    std::string mirStr;
    for (size_t i = 0; i < mir.size(); i++) {
      if (i) mirStr.push_back(',');
      mirStr += std::to_string(mir[i].first) + mir[i].second;
    }

    std::vector<std::pair<int, int>> tp, tg;
    for (auto [c, p] : lv.pawns) tp.push_back({c, mc(p)});
    for (auto [c, g] : lv.goals) tg.push_back({c, mc(g)});

    std::set<int> cset;
    for (auto [c, _] : tp) if (c >= 0) cset.insert(c);
    std::vector<int> cids(cset.begin(), cset.end());
    std::map<int, std::string> csig;
    for (int cid : cids) {
      std::vector<int> ps, gs;
      for (auto [c, p] : tp) if (c == cid) ps.push_back(p);
      for (auto [c, g] : tg) if (c == cid) gs.push_back(g);
      std::sort(ps.begin(), ps.end());
      std::sort(gs.begin(), gs.end());
      std::string s;
      for (size_t i = 0; i < ps.size(); i++) { if (i) s.push_back('.'); s += std::to_string(ps[i]); }
      s.push_back('/');
      for (size_t i = 0; i < gs.size(); i++) { if (i) s.push_back('.'); s += std::to_string(gs[i]); }
      csig[cid] = s;
    }
    std::sort(cids.begin(), cids.end(), [&](int a, int b) { return csig[a] < csig[b]; });
    std::map<int, int> remap;
    for (size_t i = 0; i < cids.size(); i++) remap[cids[i]] = (int)i;

    std::vector<std::string> lk;
    for (auto [a, b] : lv.links) {
      int pa = tp[a].second, pb = tp[b].second;
      lk.push_back(pa < pb ? (std::to_string(pa) + "-" + std::to_string(pb))
                           : (std::to_string(pb) + "-" + std::to_string(pa)));
    }
    std::sort(lk.begin(), lk.end());
    std::string lkStr;
    for (size_t i = 0; i < lk.size(); i++) { if (i) lkStr.push_back(','); lkStr += lk[i]; }

    std::vector<std::string> pStrs, gStrs;
    for (auto [c, p] : tp) pStrs.push_back(std::to_string(c < 0 ? -1 : remap[c]) + ":" + std::to_string(p));
    for (auto [c, g] : tg) gStrs.push_back(std::to_string(remap[c]) + ":" + std::to_string(g));
    std::sort(pStrs.begin(), pStrs.end());
    std::sort(gStrs.begin(), gStrs.end());
    std::string ps, gs;
    for (size_t i = 0; i < pStrs.size(); i++) { if (i) ps.push_back(','); ps += pStrs[i]; }
    for (size_t i = 0; i < gStrs.size(); i++) { if (i) gs.push_back(','); gs += gStrs[i]; }

    std::string key = mode + "|" + std::to_string(n) + "|" + joinInts(w) + "|" + joinInts(cr) + "|" +
                      joinInts(pd) + "|" + curStr + "|" + joinInts(bl) + "|" + lkStr + "|" +
                      (lv.amber ? "1" : "") + "|" + mirStr + "|" + joinInts(sp) + "|" + ps + "|" + gs;
    if (sym == 0 || key < best) best = key;
  }
  return best;
}

struct BfsResult {
  std::unordered_map<uint32_t, int> dist;
  std::unordered_map<uint32_t, uint32_t> parent;
  std::unordered_map<uint32_t, int> pdir;
  std::unordered_map<uint32_t, int> ways;
  std::unordered_map<uint32_t, int> metric; // gimmick usage counter along best path
  int completedDepth = 0;
};

/**
 * Exact layer-by-layer forward BFS with guaranteed `completedDepth`.
 * `stepFn(uint32_t state, int dir, int& metricDelta) -> uint32_t nextState`
 */
template <typename StepFn>
inline BfsResult runExactBfs(uint32_t startKey, int maxDepth, int maxNodes, StepFn&& stepFn) {
  BfsResult out;
  out.dist.reserve(maxNodes);
  out.parent.reserve(maxNodes);
  out.pdir.reserve(maxNodes);
  out.ways.reserve(maxNodes);
  out.metric.reserve(maxNodes);

  std::vector<uint32_t> q;
  q.reserve(maxNodes);
  out.dist[startKey] = 0;
  out.ways[startKey] = 1;
  out.metric[startKey] = 0;
  q.push_back(startKey);

  size_t qh = 0;
  while (qh < q.size() && (int)out.dist.size() < maxNodes) {
    uint32_t u = q[qh++];
    int d = out.dist[u];
    if (d >= maxDepth) continue;
    int wu = out.ways[u];
    int mu = out.metric[u];
    for (int dir = 0; dir < 4; dir++) {
      int mDelta = 0;
      uint32_t v = stepFn(u, dir, mDelta);
      if (v == u) continue;
      int nm = mu + mDelta;
      auto it = out.dist.find(v);
      if (it == out.dist.end()) {
        out.dist[v] = d + 1;
        out.parent[v] = u;
        out.pdir[v] = dir;
        out.ways[v] = wu;
        out.metric[v] = nm;
        q.push_back(v);
      } else if (it->second == d + 1) {
        out.ways[v] = std::min(99, out.ways[v] + wu);
        if (nm > out.metric[v]) {
          out.metric[v] = nm;
          out.parent[v] = u;
          out.pdir[v] = dir;
        }
      }
    }
  }
  out.completedDepth = (qh < q.size()) ? out.dist[q[qh]] : maxDepth;
  return out;
}

struct GoalSummary {
  int opt = 0;
  int ways = 0;
  uint32_t repState = 0;
};

/**
 * Always computes minimum depth per goal configuration OVER ALL depths FIRST,
 * preventing any filter-before-min optimality bug when extra state bits exist.
 */
inline std::unordered_map<uint32_t, GoalSummary> aggregateGoalMinDepths(
    const BfsResult& bfs, uint32_t goalMask) {
  std::unordered_map<uint32_t, GoalSummary> out;
  out.reserve(bfs.dist.size());
  for (const auto& [st, d] : bfs.dist) {
    uint32_t gk = st & goalMask;
    auto it = out.find(gk);
    int w = bfs.ways.at(st);
    int m = bfs.metric.at(st);
    if (it == out.end() || d < it->second.opt) {
      out[gk] = {d, w, st};
    } else if (d == it->second.opt) {
      it->second.ways = std::min(99, it->second.ways + w);
      if (m > bfs.metric.at(it->second.repState)) it->second.repState = st;
    }
  }
  return out;
}

inline std::string reconstructSolution(const BfsResult& bfs, uint32_t startKey, uint32_t endState) {
  std::string sol;
  uint32_t cur = endState;
  while (cur != startKey) {
    sol.push_back(DCH[bfs.pdir.at(cur)]);
    cur = bfs.parent.at(cur);
  }
  std::reverse(sol.begin(), sol.end());
  return sol;
}

/**
 * Depth-bounded exact ablation check: returns true if goalKey is reachable within <= maxDepth moves.
 */
template <typename StepFn>
inline bool solvableWithin(
    uint32_t startKey, uint32_t goalMask, uint32_t goalKey, int maxDepth, StepFn&& stepFn) {
  if ((startKey & goalMask) == goalKey) return true;
  std::unordered_set<uint32_t> vis;
  vis.reserve(4096);
  vis.insert(startKey);
  std::vector<std::pair<uint32_t, int>> q;
  q.reserve(4096);
  q.push_back({startKey, 0});
  size_t qh = 0;
  while (qh < q.size()) {
    auto [u, d] = q[qh++];
    if (d >= maxDepth) continue;
    for (int dir = 0; dir < 4; dir++) {
      int dummy = 0;
      uint32_t v = stepFn(u, dir, dummy);
      if (v == u) continue;
      if ((v & goalMask) == goalKey) return true;
      if (vis.insert(v).second) q.push_back({v, d + 1});
    }
  }
  return false;
}

static inline void writeLevelJson(std::ostream& out, const GenLevel& lv, int id) {
  out << "{\"id\":" << id << ",\"size\":" << lv.size << ",\"opt\":" << lv.opt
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
  if (lv.amber) {
    out << ",\"amber\":true";
  }
  if (!lv.mirrors.empty()) {
    out << ",\"mirrors\":[";
    for (size_t i = 0; i < lv.mirrors.size(); i++) {
      out << (i ? "," : "") << "[" << lv.mirrors[i].first << ",\""
          << (lv.mirrors[i].second == '\\' ? "\\\\" : "/") << "\"]";
    }
    out << "]";
  }
  if (!lv.springs.empty()) {
    out << ",\"springs\":[";
    for (size_t i = 0; i < lv.springs.size(); i++) out << (i ? "," : "") << lv.springs[i];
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

} // namespace shift
