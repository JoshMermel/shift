// Prototype campaign generator for Amber, Crystal, and Meadow biomes built on `tools/shift_gen.hpp`.
// Generates:
//   - Amber:   911 Intro pool (Classic 4x4, 3 dots) + 1201 Frozen Amber (Ice 5x5, 3 dots, 100 lvs)
//   - Crystal: 912 Intro pool (Classic 4x4, 2 dots) + 1301 Prism Slide (Ice 5x5, 3 dots, 100 lvs)
//   - Meadow:  913 Intro pool (Classic 4x4, 2 dots) + 1401 Spring Meadow (Classic 5x5, 3 dots, 100 lvs)
//
// Compile & run:
//   clang++ -O3 -std=c++17 tools/gen_amber_crystal_meadow.cpp -o /tmp/gen_acm && /tmp/gen_acm /tmp/acm_out.json

#include "shift_gen.hpp"
#include <fstream>

using namespace std;
using namespace shift;

static constexpr int REF_SLASH[4] = {3, 2, 1, 0}; // '/': U->R, D->L, L->D, R->U
static constexpr int REF_BACK[4] = {2, 3, 0, 1};  // '\': U->L, D->R, L->U, R->D

// ============================================================================
// 1. AMBER: seated colored dots lock in place and act as walls
// ============================================================================
static inline uint32_t stepAmber(
    uint32_t state, int S, int P, bool isIce, bool useAmber,
    const uint8_t* walls, const int* goalPos, int dir, int& metricDelta
) {
  int pos[4], ord[4], nxt[4];
  uint8_t locked[4] = {0};
  uint8_t occ[32] = {0};
  for (int i = 0; i < P; i++) {
    pos[i] = (state >> (5 * i)) & 31;
    ord[i] = i;
    if (useAmber && pos[i] == goalPos[i]) {
      locked[i] = 1;
      occ[pos[i]] = 1;
      nxt[i] = pos[i];
    }
  }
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
  int stepCap = isIce ? S : 1;
  int bumpedLocked = 0;
  for (int k = 0; k < P; k++) {
    int i = ord[k];
    if (locked[i]) continue;
    int r = pos[i] / S, c = pos[i] % S;
    for (int st = 0; st < stepCap; st++) {
      int nr = r + dr, nc = c + dc;
      if (nr < 0 || nr >= S || nc < 0 || nc >= S) break;
      int np = nr * S + nc;
      if (walls[np]) break;
      if (occ[np]) {
        if (useAmber) {
          for (int q = 0; q < P; q++) if (locked[q] && pos[q] == np) bumpedLocked = 1;
        }
        break;
      }
      r = nr; c = nc;
    }
    int fp = r * S + c;
    occ[fp] = 1;
    nxt[i] = fp;
  }
  metricDelta = bumpedLocked;
  uint32_t res = 0;
  for (int i = 0; i < P; i++) res |= (uint32_t(nxt[i]) << (5 * i));
  return res;
}

static vector<GenLevel> generateAmber(
    int S, int P, bool isIce, int minW, int maxW, int minOpt, int maxOpt,
    int targetCount, int perBandQuota, int maxAttempts, uint64_t seed,
    unordered_set<string>& globalSigs, const string& label
) {
  mt19937_64 rng(seed);
  int N = S * S;
  uint32_t gMask = (1u << (5 * P)) - 1u;
  string modeStr = isIce ? "ice" : "classic";

  map<int, vector<pair<double, GenLevel>>> byOpt;
  auto collected = [&]() {
    int tot = 0;
    for (int o = minOpt; o <= maxOpt; o++) tot += min((int)byOpt[o].size(), perBandQuota);
    return tot;
  };

  for (int att = 0; att < maxAttempts && collected() < targetCount; att++) {
    int nW = minW + (int)(rng() % (maxW - minW + 1));
    vector<int> cells(N); iota(cells.begin(), cells.end(), 0);
    shuffle(cells.begin(), cells.end(), rng);
    uint8_t walls[32] = {0}; vector<int> wallList;
    for (int i = 0; i < nW; i++) { walls[cells[i]] = 1; wallList.push_back(cells[i]); }
    if (!isConnected(walls, S, N - nW)) continue;

    vector<int> open;
    for (int i = 0; i < N; i++) if (!walls[i]) open.push_back(i);
    if ((int)open.size() < P * 2 + 1) continue;
    shuffle(open.begin(), open.end(), rng);

    int sPos[4], gPos[4];
    uint32_t sKey = 0, gKey = 0;
    for (int i = 0; i < P; i++) {
      sPos[i] = open[i];
      gPos[i] = open[P + i];
      sKey |= (uint32_t(sPos[i]) << (5 * i));
      gKey |= (uint32_t(gPos[i]) << (5 * i));
    }

    auto stepWithAmber = [&](uint32_t u, int dir, int& md) {
      return stepAmber(u, S, P, isIce, true, walls, gPos, dir, md);
    };
    auto bfs = runExactBfs(sKey, maxOpt, 20000, stepWithAmber);
    auto it = bfs.dist.find(gKey);
    if (it == bfs.dist.end()) continue;
    int opt = it->second;
    if (opt < minOpt || opt > min(maxOpt, bfs.completedDepth)) continue;
    if ((int)byOpt[opt].size() >= perBandQuota * 2) continue;
    int ways = bfs.ways[gKey];
    if (ways > (opt <= 6 ? 2 : 3)) continue;

    // Require at least 1 dot to lock BEFORE the final move (not all simultaneously at end)
    uint32_t prevSt = bfs.parent[gKey];
    int lockedBeforeEnd = 0;
    for (int i = 0; i < P; i++) {
      if (((prevSt >> (5 * i)) & 31) == (uint32_t)gPos[i]) lockedBeforeEnd++;
    }
    if (lockedBeforeEnd == 0) continue;

    // Strict Amber ablation: without Amber locking, must NOT be solvable in <= opt moves!
    auto stepNoAmber = [&](uint32_t u, int dir, int& md) {
      return stepAmber(u, S, P, isIce, false, walls, gPos, dir, md);
    };
    if (solvableWithin(sKey, gMask, gKey, opt, stepNoAmber)) continue;

    string sol = reconstructSolution(bfs, sKey, gKey);
    int dirMask = 0;
    for (char ch : sol) dirMask |= (ch == 'U' ? 1 : ch == 'D' ? 2 : ch == 'L' ? 4 : 8);
    if (__builtin_popcount(dirMask) < (opt <= 3 ? 2 : 3)) continue;

    GenLevel lv;
    lv.size = S; lv.opt = opt; lv.solution = sol; lv.amber = true;
    lv.walls = wallList; sort(lv.walls.begin(), lv.walls.end());
    for (int i = 0; i < P; i++) { lv.pawns.push_back({i, sPos[i]}); lv.goals.push_back({i, gPos[i]}); }

    string sig = dihedralCanonicalKey(lv, modeStr);
    if (!globalSigs.insert(sig).second) continue;
    double q = bfs.metric[gKey] * 5.0 + lockedBeforeEnd * 2.0 + (ways == 1 ? 4.0 : 1.0);
    byOpt[opt].push_back({q, lv});
  }

  vector<GenLevel> out;
  for (auto& [o, vec] : byOpt) {
    sort(vec.begin(), vec.end(), [](const auto& a, const auto& b) { return a.first > b.first; });
  }
  size_t round = 0;
  while ((int)out.size() < targetCount) {
    bool added = false;
    for (int o = minOpt; o <= maxOpt; o++) {
      auto& vec = byOpt[o];
      if (round < vec.size() && (int)out.size() < targetCount) { out.push_back(vec[round].second); added = true; }
    }
    if (!added) break;
    round++;
  }
  cout << "[Amber " << label << "] got " << out.size() << "/" << targetCount << "\n";
  return out;
}

// ============================================================================
// 2. CRYSTAL: diagonal '/' and '\' mirror deflectors (loop-free)
// ============================================================================
static bool hasMirrorLoop(int S, const uint8_t* walls, const uint8_t* mType) {
  int N = S * S;
  for (int m = 0; m < N; m++) {
    if (!mType[m]) continue;
    for (int enterD = 0; enterD < 4; enterD++) {
      uint8_t vis[256] = {0};
      int pos = m;
      int d = (mType[m] == 1) ? REF_SLASH[enterD] : REF_BACK[enterD];
      vis[pos * 4 + d] = 1;
      for (int st = 0; st < N * 4; st++) {
        int nr = pos / S + DR[d], nc = pos % S + DC[d];
        if (nr < 0 || nr >= S || nc < 0 || nc >= S) break;
        int np = nr * S + nc;
        if (walls[np]) break;
        if (mType[np]) {
          pos = np;
          d = (mType[np] == 1) ? REF_SLASH[d] : REF_BACK[d];
          if (vis[pos * 4 + d]) return true;
          vis[pos * 4 + d] = 1;
        } else {
          pos = np;
        }
      }
    }
  }
  return false;
}

static inline uint32_t stepCrystal(
    uint32_t state, int S, int P, bool isIce, const uint8_t* walls, const uint8_t* mType,
    int dir, int& bounceOut
) {
  int N = S * S;
  int curPos[4], curDir[4], target[4], nextDir[4];
  uint8_t active[4], canStep[4], statOcc[32], tCount[32];
  for (int i = 0; i < P; i++) {
    curPos[i] = (state >> (5 * i)) & 31;
    curDir[i] = dir;
    active[i] = 1;
  }
  int maxTicks = isIce ? N * 2 : 1;
  int bounces = 0;
  for (int tick = 0; tick < maxTicks; tick++) {
    int tickBounces[4] = {0, 0, 0, 0};
    for (int i = 0; i < P; i++) {
      canStep[i] = 0; target[i] = curPos[i]; nextDir[i] = curDir[i];
      if (!active[i]) continue;
      int r = curPos[i] / S, c = curPos[i] % S, d = curDir[i];
      bool blocked = false;
      for (int chain = 0; chain <= N; chain++) {
        int nr = r + DR[d], nc = c + DC[d];
        if (nr < 0 || nr >= S || nc < 0 || nc >= S) { blocked = true; break; }
        int np = nr * S + nc;
        if (walls[np]) { blocked = true; break; }
        if (mType[np]) {
          if (chain == N) { blocked = true; break; }
          tickBounces[i]++;
          r = nr; c = nc;
          d = (mType[np] == 1) ? REF_SLASH[d] : REF_BACK[d];
        } else {
          target[i] = np; nextDir[i] = d; canStep[i] = 1; break;
        }
      }
      if (blocked) active[i] = 0;
    }
    bool changed = true;
    while (changed) {
      changed = false;
      memset(statOcc, 0, 32); memset(tCount, 0, 32);
      for (int i = 0; i < P; i++) {
        if (!canStep[i]) statOcc[curPos[i]] = 1;
        else tCount[target[i]]++;
      }
      for (int i = 0; i < P; i++) {
        if (!canStep[i]) continue;
        for (int j = i + 1; j < P; j++) {
          if (canStep[j] && target[i] == curPos[j] && target[j] == curPos[i]) {
            canStep[i] = 0; canStep[j] = 0; changed = true;
          }
        }
      }
      if (changed) continue;
      for (int i = 0; i < P; i++) {
        if (!canStep[i]) continue;
        if (statOcc[target[i]] || tCount[target[i]] > 1) { canStep[i] = 0; changed = true; }
      }
    }
    bool anyMoved = false;
    for (int i = 0; i < P; i++) {
      if (canStep[i]) {
        anyMoved = true;
        curPos[i] = target[i]; curDir[i] = nextDir[i];
        bounces += tickBounces[i];
      } else {
        active[i] = 0;
      }
    }
    if (!anyMoved) break;
  }
  bounceOut = bounces;
  uint32_t res = 0;
  for (int i = 0; i < P; i++) res |= (uint32_t(curPos[i]) << (5 * i));
  return res;
}

static vector<GenLevel> generateCrystal(
    int S, int P, bool isIce, int minW, int maxW, int minM, int maxM,
    int minOpt, int maxOpt, int targetCount, int perBandQuota, int maxAttempts,
    uint64_t seed, unordered_set<string>& globalSigs, const string& label
) {
  mt19937_64 rng(seed);
  int N = S * S;
  uint32_t gMask = (1u << (5 * P)) - 1u;
  uint8_t noMirrors[32] = {0};
  string modeStr = isIce ? "ice" : "classic";

  map<int, vector<pair<double, GenLevel>>> byOpt;
  auto collected = [&]() {
    int tot = 0;
    for (int o = minOpt; o <= maxOpt; o++) tot += min((int)byOpt[o].size(), perBandQuota);
    return tot;
  };

  for (int att = 0; att < maxAttempts && collected() < targetCount; att++) {
    int nW = minW + (int)(rng() % (maxW - minW + 1));
    int nM = minM + (int)(rng() % (maxM - minM + 1));
    vector<int> cells(N); iota(cells.begin(), cells.end(), 0);
    shuffle(cells.begin(), cells.end(), rng);

    uint8_t walls[32] = {0}; vector<int> wallList;
    for (int i = 0; i < nW; i++) { walls[cells[i]] = 1; wallList.push_back(cells[i]); }
    if (!isConnected(walls, S, N - nW)) continue;

    vector<int> open;
    for (int i = 0; i < N; i++) if (!walls[i]) open.push_back(i);
    if ((int)open.size() < P + nM + 2) continue;
    shuffle(open.begin(), open.end(), rng);

    uint8_t mType[32] = {0};
    vector<pair<int, char>> mirList;
    for (int i = 0; i < nM; i++) {
      int cell = open[i];
      uint8_t mt = (rng() & 1) ? 1 : 2;
      mType[cell] = mt;
      mirList.push_back({cell, mt == 1 ? '/' : '\\'});
    }
    if (hasMirrorLoop(S, walls, mType)) continue;

    int sPos[4];
    uint32_t sKey = 0;
    for (int i = 0; i < P; i++) {
      sPos[i] = open[nM + i];
      sKey |= (uint32_t(sPos[i]) << (5 * i));
    }

    auto stepM = [&](uint32_t u, int dir, int& md) {
      int b = 0;
      uint32_t v = stepCrystal(u, S, P, isIce, walls, mType, dir, b);
      md = b;
      return v;
    };
    auto bfs = runExactBfs(sKey, maxOpt, 24000, stepM);
    int effMax = min(maxOpt, bfs.completedDepth);
    auto goals = aggregateGoalMinDepths(bfs, gMask);

    vector<pair<uint32_t, GoalSummary>> cands;
    for (auto& [gk, gs] : goals) {
      if (gs.opt < minOpt || gs.opt > effMax) continue;
      if ((int)byOpt[gs.opt].size() >= perBandQuota * 2) continue;
      if (gs.ways > (gs.opt <= 6 ? 2 : 3)) continue;
      if (bfs.metric[gs.repState] < 1) continue;
      cands.push_back({gk, gs});
    }
    shuffle(cands.begin(), cands.end(), rng);

    int checked = 0;
    for (auto& [gk, gs] : cands) {
      if (++checked > 30) break;
      int gPos[4];
      bool bad = false;
      int same = 0;
      for (int i = 0; i < P; i++) {
        gPos[i] = (gk >> (5 * i)) & 31;
        if (mType[gPos[i]]) { bad = true; break; }
        if (gPos[i] == sPos[i]) same++;
      }
      if (bad || same > 0) continue;

      auto stepPlain = [&](uint32_t u, int dir, int& md) {
        int dummy = 0; md = 0;
        return stepCrystal(u, S, P, isIce, walls, noMirrors, dir, dummy);
      };
      if (solvableWithin(sKey, gMask, gk, gs.opt, stepPlain)) continue;

      string sol = reconstructSolution(bfs, sKey, gs.repState);
      int dirMask = 0;
      for (char ch : sol) dirMask |= (ch == 'U' ? 1 : ch == 'D' ? 2 : ch == 'L' ? 4 : 8);
      if (__builtin_popcount(dirMask) < (gs.opt <= 3 ? 2 : 3)) continue;

      GenLevel lv;
      lv.size = S; lv.opt = gs.opt; lv.solution = sol;
      lv.walls = wallList; sort(lv.walls.begin(), lv.walls.end());
      lv.mirrors = mirList; sort(lv.mirrors.begin(), lv.mirrors.end());
      for (int i = 0; i < P; i++) { lv.pawns.push_back({i, sPos[i]}); lv.goals.push_back({i, gPos[i]}); }

      string sig = dihedralCanonicalKey(lv, modeStr);
      if (!globalSigs.insert(sig).second) continue;
      double q = min(bfs.metric[gs.repState], 5) * 3.0 + (gs.ways == 1 ? 4.0 : 1.0);
      byOpt[gs.opt].push_back({q, lv});
      break;
    }
  }

  vector<GenLevel> out;
  for (auto& [o, vec] : byOpt) {
    sort(vec.begin(), vec.end(), [](const auto& a, const auto& b) { return a.first > b.first; });
  }
  size_t round = 0;
  while ((int)out.size() < targetCount) {
    bool added = false;
    for (int o = minOpt; o <= maxOpt; o++) {
      auto& vec = byOpt[o];
      if (round < vec.size() && (int)out.size() < targetCount) { out.push_back(vec[round].second); added = true; }
    }
    if (!added) break;
    round++;
  }
  cout << "[Crystal " << label << "] got " << out.size() << "/" << targetCount << "\n";
  return out;
}

// ============================================================================
// 3. MEADOW: spring tiles fling entering dots 2 cells over middle cell
// ============================================================================
static inline uint32_t stepMeadow(
    uint32_t state, int S, int P, const uint8_t* walls, const uint8_t* isSpring,
    int dir, int& vaultScoreOut
) {
  int dr = DR[dir], dc = DC[dir];
  int pos[4], target[4], fallback[4];
  uint8_t wantsVault[4] = {0}, canStep[4] = {0}, statOcc[32], tCount[32];
  for (int i = 0; i < P; i++) {
    pos[i] = (state >> (5 * i)) & 31;
    target[i] = pos[i];
    fallback[i] = pos[i];
    int r = pos[i] / S, c = pos[i] % S;
    int nr = r + dr, nc = c + dc;
    if (nr < 0 || nr >= S || nc < 0 || nc >= S) continue;
    int step1 = nr * S + nc;
    if (walls[step1]) continue;
    if (isSpring[step1]) {
      int lr = nr + dr * 2, lc = nc + dc * 2;
      if (lr >= 0 && lr < S && lc >= 0 && lc < S && !walls[lr * S + lc]) {
        target[i] = lr * S + lc;
        fallback[i] = step1;
        wantsVault[i] = 1;
        canStep[i] = 1;
      } else {
        target[i] = step1;
        canStep[i] = 1;
      }
    } else {
      target[i] = step1;
      canStep[i] = 1;
    }
  }
  bool changed = true;
  while (changed) {
    changed = false;
    memset(statOcc, 0, 32); memset(tCount, 0, 32);
    for (int i = 0; i < P; i++) {
      if (!canStep[i]) statOcc[pos[i]] = 1;
      else tCount[target[i]]++;
    }
    for (int i = 0; i < P; i++) {
      if (!canStep[i]) continue;
      for (int j = i + 1; j < P; j++) {
        if (canStep[j] && target[i] == pos[j] && target[j] == pos[i]) {
          if (wantsVault[i]) { target[i] = fallback[i]; wantsVault[i] = 0; } else canStep[i] = 0;
          if (wantsVault[j]) { target[j] = fallback[j]; wantsVault[j] = 0; } else canStep[j] = 0;
          changed = true;
        }
      }
    }
    if (changed) continue;
    for (int i = 0; i < P; i++) {
      if (!canStep[i]) continue;
      if (statOcc[target[i]] || tCount[target[i]] > 1) {
        if (wantsVault[i]) { target[i] = fallback[i]; wantsVault[i] = 0; } else canStep[i] = 0;
        changed = true;
      }
    }
  }
  int vScore = 0;
  uint32_t res = 0;
  for (int i = 0; i < P; i++) {
    int fp = canStep[i] ? target[i] : pos[i];
    if (canStep[i] && wantsVault[i]) {
      int mid = fallback[i] + dr * S + dc;
      vScore += walls[mid] ? 3 : 1; // bonus for vaulting right over a wall!
    }
    res |= (uint32_t(fp) << (5 * i));
  }
  vaultScoreOut = vScore;
  return res;
}

static vector<GenLevel> generateMeadow(
    int S, int P, int minW, int maxW, int minSp, int maxSp,
    int minOpt, int maxOpt, int targetCount, int perBandQuota, int maxAttempts,
    uint64_t seed, unordered_set<string>& globalSigs, const string& label
) {
  mt19937_64 rng(seed);
  int N = S * S;
  uint32_t gMask = (1u << (5 * P)) - 1u;
  uint8_t noSprings[32] = {0};

  map<int, vector<pair<double, GenLevel>>> byOpt;
  auto collected = [&]() {
    int tot = 0;
    for (int o = minOpt; o <= maxOpt; o++) tot += min((int)byOpt[o].size(), perBandQuota);
    return tot;
  };

  for (int att = 0; att < maxAttempts && collected() < targetCount; att++) {
    int nW = minW + (int)(rng() % (maxW - minW + 1));
    int nSp = minSp + (int)(rng() % (maxSp - minSp + 1));
    vector<int> cells(N); iota(cells.begin(), cells.end(), 0);
    shuffle(cells.begin(), cells.end(), rng);

    uint8_t walls[32] = {0}; vector<int> wallList;
    for (int i = 0; i < nW; i++) { walls[cells[i]] = 1; wallList.push_back(cells[i]); }
    if (!isConnected(walls, S, N - nW)) continue;

    vector<int> open;
    for (int i = 0; i < N; i++) if (!walls[i]) open.push_back(i);
    if ((int)open.size() < P + nSp + 2) continue;
    shuffle(open.begin(), open.end(), rng);

    // Prefer placing springs adjacent to a wall so players get to vault OVER walls!
    vector<int> spCands;
    for (int cell : open) {
      int r = cell / S, c = cell % S;
      bool nearWall = false;
      for (int d = 0; d < 4; d++) {
        int nr = r + DR[d], nc = c + DC[d];
        if (nr >= 0 && nr < S && nc >= 0 && nc < S && walls[nr * S + nc]) nearWall = true;
      }
      if (nearWall || (rng() % 3 == 0)) spCands.push_back(cell);
    }
    if ((int)spCands.size() < nSp) continue;
    shuffle(spCands.begin(), spCands.end(), rng);

    uint8_t isSpring[32] = {0};
    vector<int> spList;
    for (int i = 0; i < nSp; i++) { isSpring[spCands[i]] = 1; spList.push_back(spCands[i]); }

    vector<int> nonSp;
    for (int c : open) if (!isSpring[c]) nonSp.push_back(c);
    if ((int)nonSp.size() < P + 2) continue;
    shuffle(nonSp.begin(), nonSp.end(), rng);

    int sPos[4];
    uint32_t sKey = 0;
    for (int i = 0; i < P; i++) { sPos[i] = nonSp[i]; sKey |= (uint32_t(sPos[i]) << (5 * i)); }

    auto stepSp = [&](uint32_t u, int dir, int& md) {
      int v = 0;
      uint32_t nxt = stepMeadow(u, S, P, walls, isSpring, dir, v);
      md = v;
      return nxt;
    };
    auto bfs = runExactBfs(sKey, maxOpt, 24000, stepSp);
    int effMax = min(maxOpt, bfs.completedDepth);
    auto goals = aggregateGoalMinDepths(bfs, gMask);

    vector<pair<uint32_t, GoalSummary>> cands;
    for (auto& [gk, gs] : goals) {
      if (gs.opt < minOpt || gs.opt > effMax) continue;
      if ((int)byOpt[gs.opt].size() >= perBandQuota * 2) continue;
      if (gs.ways > (gs.opt <= 6 ? 2 : 3)) continue;
      if (bfs.metric[gs.repState] < 1) continue;
      cands.push_back({gk, gs});
    }
    shuffle(cands.begin(), cands.end(), rng);

    int checked = 0;
    for (auto& [gk, gs] : cands) {
      if (++checked > 30) break;
      int gPos[4];
      bool bad = false; int same = 0;
      for (int i = 0; i < P; i++) {
        gPos[i] = (gk >> (5 * i)) & 31;
        if (isSpring[gPos[i]]) { bad = true; break; }
        if (gPos[i] == sPos[i]) same++;
      }
      if (bad || same > 0) continue;

      auto stepPlain = [&](uint32_t u, int dir, int& md) {
        int dummy = 0; md = 0;
        return stepMeadow(u, S, P, walls, noSprings, dir, dummy);
      };
      if (solvableWithin(sKey, gMask, gk, gs.opt, stepPlain)) continue;

      string sol = reconstructSolution(bfs, sKey, gs.repState);
      int dirMask = 0;
      for (char ch : sol) dirMask |= (ch == 'U' ? 1 : ch == 'D' ? 2 : ch == 'L' ? 4 : 8);
      if (__builtin_popcount(dirMask) < (gs.opt <= 3 ? 2 : 3)) continue;

      GenLevel lv;
      lv.size = S; lv.opt = gs.opt; lv.solution = sol;
      lv.walls = wallList; sort(lv.walls.begin(), lv.walls.end());
      lv.springs = spList; sort(lv.springs.begin(), lv.springs.end());
      for (int i = 0; i < P; i++) { lv.pawns.push_back({i, sPos[i]}); lv.goals.push_back({i, gPos[i]}); }

      string sig = dihedralCanonicalKey(lv, "classic");
      if (!globalSigs.insert(sig).second) continue;
      double q = min(bfs.metric[gs.repState], 8) * 2.5 + (gs.ways == 1 ? 4.0 : 1.0);
      byOpt[gs.opt].push_back({q, lv});
      break;
    }
  }

  vector<GenLevel> out;
  for (auto& [o, vec] : byOpt) {
    sort(vec.begin(), vec.end(), [](const auto& a, const auto& b) { return a.first > b.first; });
  }
  size_t round = 0;
  while ((int)out.size() < targetCount) {
    bool added = false;
    for (int o = minOpt; o <= maxOpt; o++) {
      auto& vec = byOpt[o];
      if (round < vec.size() && (int)out.size() < targetCount) { out.push_back(vec[round].second); added = true; }
    }
    if (!added) break;
    round++;
  }
  cout << "[Meadow " << label << "] got " << out.size() << "/" << targetCount << "\n";
  return out;
}

static void writeArr(ostream& out, const string& key, const vector<GenLevel>& lvs, bool comma) {
  out << "  \"" << key << "\": [\n";
  for (size_t i = 0; i < lvs.size(); i++) {
    out << "    ";
    writeLevelJson(out, lvs[i], (int)i + 1);
    if (i + 1 < lvs.size()) out << ",";
    out << "\n";
  }
  out << "  ]" << (comma ? "," : "") << "\n";
}

int main(int argc, char** argv) {
  string outPath = (argc > 1) ? argv[1] : "/tmp/acm_out.json";
  unordered_set<string> sigs;

  // Intro pools (160 each -> curated to best 25 via computeDifficulty) + 100-level Showcase books
  auto b911  = generateAmber(4, 3, false, 2, 4, 3, 6, 160, 40, 80000, 500911ULL, sigs, "911 Intro pool");
  auto b1201 = generateAmber(5, 3, true,  3, 5, 5, 9, 100, 20, 90000, 501201ULL, sigs, "1201 Frozen Amber");
  auto b912  = generateCrystal(4, 2, false, 1, 3, 2, 3, 3, 6, 160, 40, 80000, 500912ULL, sigs, "912 Intro pool");
  auto b1301 = generateCrystal(5, 3, true,  2, 4, 3, 4, 5, 9, 100, 20, 90000, 501301ULL, sigs, "1301 Prism Slide");
  auto b913  = generateMeadow(4, 2, 2, 4, 2, 3, 3, 6, 160, 40, 80000, 500913ULL, sigs, "913 Intro pool");
  auto b1401 = generateMeadow(5, 3, 3, 6, 2, 4, 5, 9, 100, 20, 90000, 501401ULL, sigs, "1401 Spring Meadow");

  ofstream out(outPath);
  out << "{\n";
  writeArr(out, "911", b911, true);
  writeArr(out, "1201", b1201, true);
  writeArr(out, "912", b912, true);
  writeArr(out, "1301", b1301, true);
  writeArr(out, "913", b913, true);
  writeArr(out, "1401", b1401, false);
  out << "}\n";
  return 0;
}
