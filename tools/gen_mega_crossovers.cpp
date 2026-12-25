// Campaign generator for 11 cross-biome hybrid books built on `tools/shift_gen.hpp`.
// Generates 100-level pools for:
//   1404  5x5 Lily Springs    (Meadow + Swamp, Classic)
//   1204  5x5 Sealed Ruins    (Amber + Temple, Classic)
//   1205  5x5 Fossil Orbit    (Amber + Lunar, Lunar)
//   1304  5x5 Starlight Prism (Crystal + Lunar, Lunar)
//   1109  4x4 Royal Jelly     (Hive + Amber, Classic)
//   1206  5x5 Gilded Quarry   (Amber + Mines, Classic)
//    604  5x5 Sunken Ruins    (Swamp + Temple, Classic)
//   1305  5x5 Mirage          (Crystal + Desert, Classic)
//   1405  5x5 Tumbleweed      (Meadow + Desert, Classic)
//   1306  5x5 Amber Prism     (Crystal + Amber, Classic)
//   1406  5x5 Low-G Springs   (Meadow + Lunar, Lunar)
//
// Compile & run:
//   clang++ -O3 -std=c++17 tools/gen_mega_crossovers.cpp -o /tmp/gen_mega && /tmp/gen_mega /tmp/mega_crossovers.json

#include "shift_gen.hpp"
#include <fstream>

using namespace std;
using namespace shift;

static constexpr int REF_SLASH[4] = {3, 2, 1, 0}; // '/': U->R, D->L, L->D, R->U
static constexpr int REF_BACK[4] = {2, 3, 0, 1};  // '\': U->L, D->R, L->U, R->D

// ============================================================================
// Shared physics steppers matching src/engine/game.ts 1:1
// ============================================================================

// Unlinked step: Classic (stepCap=1), Lunar (stepCap=2), Ice (stepCap=S)
// Supports Amber + Cracked + Pads + 1 Boulder simultaneously.
// State layout (5-bit cell slots):
//   bits [0 .. 5*P - 1]:          pawn positions (colors 0..nColored-1, then neutral if any)
//   bits [5*P .. 5*P+nC-1]:       cracked mask
//   bits [5*P+nC .. +nPd-1]:      pads mask
//   bits [5*P+nC+nPd .. +4]:      boulder pos (if hasBoulder)
static inline uint32_t stepUnlinked(
    uint32_t state, int S, int P, int nColored, int stepCap,
    bool useAmber, int nC, int nPd, bool hasBoulder,
    const uint8_t* walls, const int* goalPos,
    const int8_t* crackedIdxAt, const int8_t* padIdxAt,
    int dir, int& metricDelta
) {
  int pos[6], ord[6], nxt[6];
  uint8_t locked[6] = {0};
  uint8_t occ[32] = {0};
  for (int i = 0; i < P; i++) {
    pos[i] = (state >> (5 * i)) & 31;
    ord[i] = i;
    if (useAmber && i < nColored && pos[i] == goalPos[i]) {
      locked[i] = 1;
      occ[pos[i]] = 1;
      nxt[i] = pos[i];
    }
  }
  int cShift = 5 * P;
  int pShift = cShift + nC;
  int bShift = pShift + nPd;
  int cMask = nC > 0 ? ((state >> cShift) & ((1 << nC) - 1)) : 0;
  int pMask = nPd > 0 ? ((state >> pShift) & ((1 << nPd) - 1)) : 0;
  int bPos = hasBoulder ? ((state >> bShift) & 31) : -1;
  bool bMoved = false;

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

  int broken = 0;
  int touchedPads = 0;
  int mDelta = 0;

  for (int k = 0; k < P; k++) {
    int i = ord[k];
    if (locked[i]) continue;
    int startCell = pos[i];
    int r = startCell / S, c = startCell % S;
    if (nPd > 0) {
      int pi = padIdxAt[startCell];
      if (pi >= 0 && ((pMask >> pi) & 1)) touchedPads |= (1 << pi);
    }
    for (int st = 0; st < stepCap; st++) {
      int nr = r + dr, nc = c + dc;
      if (nr < 0 || nr >= S || nc < 0 || nc >= S) break;
      int np = nr * S + nc;
      if (nC > 0) {
        int ci = crackedIdxAt[np];
        if (ci >= 0 && ((cMask >> ci) & 1)) {
          broken |= (1 << ci);
          mDelta++;
          break;
        }
      }
      if (nPd > 0) {
        int pi = padIdxAt[np];
        if (pi >= 0 && !((pMask >> pi) & 1)) break;
      }
      if (walls[np] || occ[np]) {
        if (useAmber && occ[np]) {
          for (int q = 0; q < nColored; q++) if (locked[q] && pos[q] == np) mDelta++;
        }
        break;
      }
      if (hasBoulder && np == bPos) {
        int br = nr + dr, bc = nc + dc;
        if (!bMoved && br >= 0 && br < S && bc >= 0 && bc < S) {
          int bnp = br * S + bc;
          if (!walls[bnp] && !occ[bnp]) {
            bPos = bnp;
            bMoved = true;
            r = nr; c = nc;
            mDelta++;
          }
        }
        break;
      }
      r = nr; c = nc;
      if (nPd > 0) {
        int pi = padIdxAt[np];
        if (pi >= 0) touchedPads |= (1 << pi);
      }
    }
    int fp = r * S + c;
    occ[fp] = 1;
    nxt[i] = fp;
  }

  int nextPMask = pMask;
  if (nPd > 0 && touchedPads) {
    for (int i = 0; i < P; i++) {
      int pi = padIdxAt[nxt[i]];
      if (pi >= 0) touchedPads &= ~(1 << pi);
    }
    if (pMask & touchedPads) mDelta++;
    nextPMask = pMask & ~touchedPads;
  }
  int nextCMask = nC > 0 ? (cMask & ~broken) : 0;

  metricDelta = mDelta;
  uint32_t res = 0;
  for (int i = 0; i < P; i++) res |= (uint32_t(nxt[i]) << (5 * i));
  if (nC > 0) res |= (uint32_t(nextCMask) << cShift);
  if (nPd > 0) res |= (uint32_t(nextPMask) << pShift);
  if (hasBoulder) res |= (uint32_t(bPos) << bShift);
  return res;
}

// Crystal step: Classic (maxTicks=1), Lunar (maxTicks=2), Ice (maxTicks=N*2)
// Supports Amber + Neutral dots!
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
    uint32_t state, int S, int P, int nColored, int maxTicks, bool useAmber,
    const uint8_t* walls, const uint8_t* mType, const int* goalPos,
    int dir, int& bounceOut
) {
  int N = S * S;
  int curPos[6], curDir[6], target[6], nextDir[6];
  uint8_t active[6], canStep[6], statOcc[32], tCount[32];
  for (int i = 0; i < P; i++) {
    curPos[i] = (state >> (5 * i)) & 31;
    curDir[i] = dir;
    bool isLocked = useAmber && i < nColored && curPos[i] == goalPos[i];
    active[i] = isLocked ? 0 : 1;
  }
  int bounces = 0;
  for (int tick = 0; tick < maxTicks; tick++) {
    int tickBounces[6] = {0};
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
            if ((tickBounces[i] > 0) != (tickBounces[j] > 0)) {
              if (tickBounces[i] > 0) canStep[i] = 0;
              else canStep[j] = 0;
            } else {
              canStep[i] = 0; canStep[j] = 0;
            }
            changed = true;
          }
        }
      }
      if (changed) continue;
      for (int i = 0; i < P; i++) {
        if (!canStep[i] || tickBounces[i] == 0) continue;
        if (statOcc[target[i]] || tCount[target[i]] > 1) { canStep[i] = 0; changed = true; }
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

// Meadow step: Classic (maxTicks=1), Lunar (maxTicks=2), Ice (maxTicks=S*2)
// Supports Swamp lily pads (`nPd > 0`) AND Neutral dots!
static inline uint32_t stepMeadow(
    uint32_t state, int S, int P, int maxTicks, int nPd,
    const uint8_t* walls, const uint8_t* isSpring, const int8_t* padIdxAt,
    int dir, int& vaultOut
) {
  int curPos[6], target[6], fallback[6];
  uint8_t active[6], wantsVault[6], canStep[6], statOcc[32], tCount[32];
  int pShift = 5 * P;
  int pMask = nPd > 0 ? ((state >> pShift) & ((1 << nPd) - 1)) : 0;
  auto isWater = [&](int cell) -> bool {
    if (nPd <= 0) return false;
    int pi = padIdxAt[cell];
    return pi >= 0 && !((pMask >> pi) & 1);
  };
  int touchedPads = 0;
  for (int i = 0; i < P; i++) {
    curPos[i] = (state >> (5 * i)) & 31;
    active[i] = 1;
    if (nPd > 0) {
      int pi = padIdxAt[curPos[i]];
      if (pi >= 0 && ((pMask >> pi) & 1)) touchedPads |= (1 << pi);
    }
  }
  int dr = DR[dir], dc = DC[dir];
  int vaults = 0;
  for (int tick = 0; tick < maxTicks; tick++) {
    for (int i = 0; i < P; i++) {
      target[i] = curPos[i]; fallback[i] = curPos[i];
      wantsVault[i] = 0; canStep[i] = 0;
      if (!active[i]) continue;
      int nr = curPos[i] / S + dr, nc = curPos[i] % S + dc;
      if (nr < 0 || nr >= S || nc < 0 || nc >= S) { active[i] = 0; continue; }
      int step1 = nr * S + nc;
      if (walls[step1] || isWater(step1)) { active[i] = 0; continue; }
      if (isSpring[step1]) {
        int lr = nr + dr * 2, lc = nc + dc * 2;
        int land = lr * S + lc;
        if (lr >= 0 && lr < S && lc >= 0 && lc < S && !walls[land] && !isWater(land)) {
          target[i] = land; fallback[i] = step1; wantsVault[i] = 1; canStep[i] = 1;
        } else {
          target[i] = step1; canStep[i] = 1;
        }
      } else {
        target[i] = step1; canStep[i] = 1;
      }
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
            if (wantsVault[i]) { target[i] = fallback[i]; wantsVault[i] = 0; } else canStep[i] = 0;
            if (wantsVault[j]) { target[j] = fallback[j]; wantsVault[j] = 0; } else canStep[j] = 0;
            changed = true;
          }
        }
      }
      if (changed) continue;
      // Pass 1: resolve spring vault collisions first so a vault falls back to its spring
      // instead of cancelling a normal step into the same landing cell.
      for (int i = 0; i < P; i++) {
        if (!canStep[i] || !wantsVault[i]) continue;
        if (statOcc[target[i]] || tCount[target[i]] > 1) {
          target[i] = fallback[i];
          wantsVault[i] = 0;
          changed = true;
        }
      }
      if (changed) continue;
      // Pass 2: resolve remaining non-vault collisions with fresh occupancy counts.
      for (int i = 0; i < P; i++) {
        if (!canStep[i]) continue;
        if (statOcc[target[i]] || tCount[target[i]] > 1) {
          canStep[i] = 0;
          changed = true;
        }
      }
    }
    bool anyMoved = false;
    for (int i = 0; i < P; i++) {
      if (canStep[i]) {
        anyMoved = true;
        if (wantsVault[i]) vaults++;
        else if (isSpring[target[i]]) active[i] = 0;
        curPos[i] = target[i];
        if (nPd > 0) {
          int pi = padIdxAt[curPos[i]];
          if (pi >= 0) touchedPads |= (1 << pi);
        }
      } else {
        active[i] = 0;
      }
    }
    if (!anyMoved) break;
  }

  int nextPMask = pMask;
  if (nPd > 0 && touchedPads) {
    for (int i = 0; i < P; i++) {
      int pi = padIdxAt[curPos[i]];
      if (pi >= 0) touchedPads &= ~(1 << pi);
    }
    nextPMask = pMask & ~touchedPads;
  }
  vaultOut = vaults;
  uint32_t res = 0;
  for (int i = 0; i < P; i++) res |= (uint32_t(curPos[i]) << (5 * i));
  if (nPd > 0) res |= (uint32_t(nextPMask) << pShift);
  return res;
}

// ============================================================================
// Helper: collect balanced opt bands from byOpt map
// ============================================================================
static vector<GenLevel> selectBalanced(
    map<int, vector<pair<double, GenLevel>>>& byOpt, int minOpt, int maxOpt, int targetCount
) {
  for (auto& [o, vec] : byOpt) {
    sort(vec.begin(), vec.end(), [](const auto& a, const auto& b) { return a.first > b.first; });
  }
  vector<GenLevel> out;
  size_t round = 0;
  while ((int)out.size() < targetCount) {
    bool added = false;
    for (int o = minOpt; o <= maxOpt; o++) {
      auto& vec = byOpt[o];
      if (round < vec.size() && (int)out.size() < targetCount) {
        out.push_back(vec[round].second);
        added = true;
      }
    }
    if (!added) break;
    round++;
  }
  return out;
}

static bool hasDirVariety(const string& sol, int minDirs) {
  int mask = 0;
  for (char ch : sol) mask |= (ch == 'U' ? 1 : ch == 'D' ? 2 : ch == 'L' ? 4 : 8);
  return __builtin_popcount(mask) >= minDirs;
}

// ============================================================================
// 1. 1404 Lily Springs (Meadow + Swamp, 5x5 Classic)
// ============================================================================
static vector<GenLevel> genLilySprings(uint64_t seed, unordered_set<string>& globalSigs) {
  mt19937_64 rng(seed);
  const int S = 5, N = 25, P = 3, minOpt = 5, maxOpt = 9, target = 100, quota = 22;
  uint32_t gMask = (1u << (5 * P)) - 1u;
  uint8_t noSprings[32] = {0};
  int8_t noPads[32]; memset(noPads, -1, 32);

  map<int, vector<pair<double, GenLevel>>> byOpt;
  auto collected = [&]() {
    int tot = 0;
    for (int o = minOpt; o <= maxOpt; o++) tot += min((int)byOpt[o].size(), quota);
    return tot;
  };

  for (int att = 0; att < 140000 && collected() < target; att++) {
    int nW = 2 + (int)(rng() % 3);
    int nSp = 2 + (int)(rng() % 2);
    int nPd = 2 + (int)(rng() % 3);
    vector<int> cells(N); iota(cells.begin(), cells.end(), 0);
    shuffle(cells.begin(), cells.end(), rng);
    uint8_t walls[32] = {0}; vector<int> wallList;
    for (int i = 0; i < nW; i++) { walls[cells[i]] = 1; wallList.push_back(cells[i]); }
    if (!isConnected(walls, S, N - nW)) continue;

    vector<int> open;
    for (int i = 0; i < N; i++) if (!walls[i]) open.push_back(i);
    shuffle(open.begin(), open.end(), rng);

    uint8_t isSpring[32] = {0}; vector<int> spList;
    int8_t padIdxAt[32]; memset(padIdxAt, -1, 32); vector<int> pdList;
    int idx = 0;
    for (int i = 0; i < nSp; i++) { isSpring[open[idx]] = 1; spList.push_back(open[idx]); idx++; }
    for (int i = 0; i < nPd; i++) { padIdxAt[open[idx]] = (int8_t)i; pdList.push_back(open[idx]); idx++; }

    // Pawns NEVER start on springs or pads
    int sPos[3];
    uint32_t sKey = ((uint32_t)((1 << nPd) - 1)) << (5 * P);
    for (int i = 0; i < P; i++) { sPos[i] = open[idx++]; sKey |= (uint32_t(sPos[i]) << (5 * i)); }

    auto stepBoth = [&](uint32_t u, int dir, int& md) {
      return stepMeadow(u, S, P, 1, nPd, walls, isSpring, padIdxAt, dir, md);
    };
    auto bfs = runExactBfs(sKey, maxOpt, 22000, stepBoth);
    auto minByGoal = aggregateGoalMinDepths(bfs, gMask);

    vector<pair<uint32_t, GoalSummary>> cands;
    for (const auto& [gk, gs] : minByGoal) {
      if (gs.opt < minOpt || gs.opt > min(maxOpt, bfs.completedDepth)) continue;
      if (gs.ways > 2) continue;
      if ((int)byOpt[gs.opt].size() >= quota * 2) continue;
      int endPMask = (gs.repState >> (5 * P)) & ((1 << nPd) - 1);
      if (endPMask == ((1 << nPd) - 1)) continue; // at least 1 pad must sink!
      if (bfs.metric[gs.repState] == 0) continue; // at least 1 spring must vault!
      bool bad = false;
      for (int i = 0; i < P; i++) {
        int gp = (gk >> (5 * i)) & 31;
        if (isSpring[gp] || gp == sPos[i]) { bad = true; break; }
      }
      if (!bad) cands.push_back({gk, gs});
    }
    if (cands.empty()) continue;
    shuffle(cands.begin(), cands.end(), rng);

    for (auto& [gk, gs] : cands) {
      if ((int)byOpt[gs.opt].size() >= quota * 2) continue;
      // Ablation 1: without springs, cannot solve in <= opt
      auto stepNoSprings = [&](uint32_t u, int dir, int& md) {
        return stepMeadow(u, S, P, 1, nPd, walls, noSprings, padIdxAt, dir, md);
      };
      if (solvableWithin(sKey, gMask, gk, gs.opt, stepNoSprings)) continue;

      // Ablation 2: with pads as permanent walls, cannot solve in <= opt
      uint8_t padsAsWalls[32]; memcpy(padsAsWalls, walls, 32);
      for (int p : pdList) padsAsWalls[p] = 1;
      uint32_t sNoPd = sKey & gMask;
      auto stepPadsWall = [&](uint32_t u, int dir, int& md) {
        return stepMeadow(u, S, P, 1, 0, padsAsWalls, isSpring, noPads, dir, md);
      };
      if (solvableWithin(sNoPd, gMask, gk, gs.opt, stepPadsWall)) continue;

      // Ablation 3: with pads as plain floor (never sinking), cannot solve in <= opt
      auto stepPadsFloor = [&](uint32_t u, int dir, int& md) {
        return stepMeadow(u, S, P, 1, 0, walls, isSpring, noPads, dir, md);
      };
      if (solvableWithin(sNoPd, gMask, gk, gs.opt, stepPadsFloor)) continue;

      string sol = reconstructSolution(bfs, sKey, gs.repState);
      if (!hasDirVariety(sol, 3)) continue;

      GenLevel lv;
      lv.size = S; lv.opt = gs.opt; lv.solution = sol;
      lv.walls = wallList; sort(lv.walls.begin(), lv.walls.end());
      lv.springs = spList; sort(lv.springs.begin(), lv.springs.end());
      lv.pads = pdList; sort(lv.pads.begin(), lv.pads.end());
      for (int i = 0; i < P; i++) {
        lv.pawns.push_back({i, sPos[i]});
        lv.goals.push_back({i, (int)((gk >> (5 * i)) & 31)});
      }
      string sig = dihedralCanonicalKey(lv, "classic");
      if (!globalSigs.insert(sig).second) continue;
      int sunkCount = nPd - __builtin_popcount((gs.repState >> (5 * P)) & ((1 << nPd) - 1));
      double q = bfs.metric[gs.repState] * 5.0 + sunkCount * 4.0 + (gs.ways == 1 ? 4.0 : 1.0);
      byOpt[gs.opt].push_back({q, lv});
      break;
    }
  }
  auto out = selectBalanced(byOpt, minOpt, maxOpt, target);
  cout << "[1404 Lily Springs] got " << out.size() << "/" << target << "\n";
  return out;
}

// ============================================================================
// 2. 1204 Sealed Ruins (Amber + Temple, 5x5 Classic)
// ============================================================================
static vector<GenLevel> genSealedRuins(uint64_t seed, unordered_set<string>& globalSigs) {
  mt19937_64 rng(seed);
  const int S = 5, N = 25, P = 3, minOpt = 5, maxOpt = 9, target = 100, quota = 22;
  uint32_t gMask = (1u << (5 * P)) - 1u;
  int8_t noPads[32]; memset(noPads, -1, 32);
  int8_t noCr[32]; memset(noCr, -1, 32);

  map<int, vector<pair<double, GenLevel>>> byOpt;
  auto collected = [&]() {
    int tot = 0;
    for (int o = minOpt; o <= maxOpt; o++) tot += min((int)byOpt[o].size(), quota);
    return tot;
  };

  for (int att = 0; att < 180000 && collected() < target; att++) {
    int nW = 2 + (int)(rng() % 3);
    int nC = 2 + (int)(rng() % 2);
    vector<int> cells(N); iota(cells.begin(), cells.end(), 0);
    shuffle(cells.begin(), cells.end(), rng);
    uint8_t walls[32] = {0}; vector<int> wallList;
    for (int i = 0; i < nW; i++) { walls[cells[i]] = 1; wallList.push_back(cells[i]); }
    if (!isConnected(walls, S, N - nW)) continue;

    vector<int> open;
    for (int i = 0; i < N; i++) if (!walls[i]) open.push_back(i);
    shuffle(open.begin(), open.end(), rng);

    int8_t crIdx[32]; memset(crIdx, -1, 32); vector<int> crList;
    int idx = 0;
    for (int i = 0; i < nC; i++) { crIdx[open[idx]] = (int8_t)i; crList.push_back(open[idx]); idx++; }

    int sPos[3], gPos[3];
    uint32_t sKey = ((uint32_t)((1 << nC) - 1)) << (5 * P), gKey = 0;
    for (int i = 0; i < P; i++) { sPos[i] = open[idx++]; sKey |= (uint32_t(sPos[i]) << (5 * i)); }
    for (int i = 0; i < P; i++) { gPos[i] = open[idx++]; gKey |= (uint32_t(gPos[i]) << (5 * i)); }

    auto stepBoth = [&](uint32_t u, int dir, int& md) {
      return stepUnlinked(u, S, P, P, 1, true, nC, 0, false, walls, gPos, crIdx, noPads, dir, md);
    };
    auto bfs = runExactBfs(sKey, maxOpt, 20000, stepBoth);
    auto minByGoal = aggregateGoalMinDepths(bfs, gMask);
    auto it = minByGoal.find(gKey);
    if (it == minByGoal.end()) continue;
    auto gs = it->second;
    if (gs.opt < minOpt || gs.opt > min(maxOpt, bfs.completedDepth)) continue;
    if (gs.ways > 2 || (int)byOpt[gs.opt].size() >= quota * 2) continue;

    int endCMask = (gs.repState >> (5 * P)) & ((1 << nC) - 1);
    if (endCMask == ((1 << nC) - 1)) continue; // must shatter at least 1 brick

    // Must lock at least 1 dot before final move
    uint32_t prevSt = bfs.parent[gs.repState];
    int lockedBefore = 0;
    for (int i = 0; i < P; i++) if ((int)((prevSt >> (5 * i)) & 31) == gPos[i]) lockedBefore++;
    if (lockedBefore == 0) continue;

    // Ablation 1: without Amber locking, must NOT solve in <= opt
    auto stepNoAmber = [&](uint32_t u, int dir, int& md) {
      return stepUnlinked(u, S, P, P, 1, false, nC, 0, false, walls, gPos, crIdx, noPads, dir, md);
    };
    if (solvableWithin(sKey, gMask, gKey, gs.opt, stepNoAmber)) continue;

    // Ablation 2: with bricks as solid walls, must NOT solve in <= opt
    uint8_t crWalls[32]; memcpy(crWalls, walls, 32);
    for (int c : crList) crWalls[c] = 1;
    uint32_t sNoCr = sKey & gMask;
    auto stepBricksWall = [&](uint32_t u, int dir, int& md) {
      return stepUnlinked(u, S, P, P, 1, true, 0, 0, false, crWalls, gPos, noCr, noPads, dir, md);
    };
    if (solvableWithin(sNoCr, gMask, gKey, gs.opt, stepBricksWall)) continue;

    // Ablation 3: with bricks removed completely, must NOT solve in <= opt
    auto stepNoBricks = [&](uint32_t u, int dir, int& md) {
      return stepUnlinked(u, S, P, P, 1, true, 0, 0, false, walls, gPos, noCr, noPads, dir, md);
    };
    if (solvableWithin(sNoCr, gMask, gKey, gs.opt, stepNoBricks)) continue;

    string sol = reconstructSolution(bfs, sKey, gs.repState);
    if (!hasDirVariety(sol, 3)) continue;

    GenLevel lv;
    lv.size = S; lv.opt = gs.opt; lv.solution = sol; lv.amber = true;
    lv.walls = wallList; sort(lv.walls.begin(), lv.walls.end());
    lv.cracked = crList; sort(lv.cracked.begin(), lv.cracked.end());
    for (int i = 0; i < P; i++) { lv.pawns.push_back({i, sPos[i]}); lv.goals.push_back({i, gPos[i]}); }

    string sig = dihedralCanonicalKey(lv, "classic");
    if (!globalSigs.insert(sig).second) continue;
    int brokenCnt = nC - __builtin_popcount(endCMask);
    double q = bfs.metric[gs.repState] * 4.0 + brokenCnt * 5.0 + lockedBefore * 3.0 + (gs.ways == 1 ? 4.0 : 1.0);
    byOpt[gs.opt].push_back({q, lv});
  }
  auto out = selectBalanced(byOpt, minOpt, maxOpt, target);
  cout << "[1204 Sealed Ruins] got " << out.size() << "/" << target << "\n";
  return out;
}

// ============================================================================
// 3. 1205 Fossil Orbit (Amber + Lunar, 5x5 Lunar)
// ============================================================================
static vector<GenLevel> genFossilOrbit(uint64_t seed, unordered_set<string>& globalSigs) {
  mt19937_64 rng(seed);
  const int S = 5, N = 25, P = 3, minOpt = 5, maxOpt = 9, target = 100, quota = 22;
  uint32_t gMask = (1u << (5 * P)) - 1u;
  int8_t none[32]; memset(none, -1, 32);

  map<int, vector<pair<double, GenLevel>>> byOpt;
  auto collected = [&]() {
    int tot = 0;
    for (int o = minOpt; o <= maxOpt; o++) tot += min((int)byOpt[o].size(), quota);
    return tot;
  };

  for (int att = 0; att < 180000 && collected() < target; att++) {
    int nW = 3 + (int)(rng() % 4);
    vector<int> cells(N); iota(cells.begin(), cells.end(), 0);
    shuffle(cells.begin(), cells.end(), rng);
    uint8_t walls[32] = {0}; vector<int> wallList;
    for (int i = 0; i < nW; i++) { walls[cells[i]] = 1; wallList.push_back(cells[i]); }
    if (!isConnected(walls, S, N - nW)) continue;

    vector<int> open;
    for (int i = 0; i < N; i++) if (!walls[i]) open.push_back(i);
    shuffle(open.begin(), open.end(), rng);

    int sPos[3], gPos[3];
    uint32_t sKey = 0, gKey = 0;
    for (int i = 0; i < P; i++) { sPos[i] = open[i]; gPos[i] = open[P + i]; sKey |= (uint32_t(sPos[i]) << (5 * i)); gKey |= (uint32_t(gPos[i]) << (5 * i)); }

    auto stepBoth = [&](uint32_t u, int dir, int& md) {
      return stepUnlinked(u, S, P, P, 2, true, 0, 0, false, walls, gPos, none, none, dir, md);
    };
    auto bfs = runExactBfs(sKey, maxOpt, 20000, stepBoth);
    auto it = bfs.dist.find(gKey);
    if (it == bfs.dist.end()) continue;
    int opt = it->second;
    if (opt < minOpt || opt > min(maxOpt, bfs.completedDepth)) continue;
    if (bfs.ways[gKey] > 2 || (int)byOpt[opt].size() >= quota * 2) continue;

    uint32_t prevSt = bfs.parent[gKey];
    int lockedBefore = 0;
    for (int i = 0; i < P; i++) if ((int)((prevSt >> (5 * i)) & 31) == gPos[i]) lockedBefore++;
    if (lockedBefore == 0) continue;

    // Ablation 1: plain Lunar (no Amber)
    auto stepNoAmber = [&](uint32_t u, int dir, int& md) {
      return stepUnlinked(u, S, P, P, 2, false, 0, 0, false, walls, gPos, none, none, dir, md);
    };
    if (solvableWithin(sKey, gMask, gKey, opt, stepNoAmber)) continue;

    // Ablation 2: Classic Amber (no 2-step Lunar leap)
    auto stepClassicAmber = [&](uint32_t u, int dir, int& md) {
      return stepUnlinked(u, S, P, P, 1, true, 0, 0, false, walls, gPos, none, none, dir, md);
    };
    if (solvableWithin(sKey, gMask, gKey, opt, stepClassicAmber)) continue;

    string sol = reconstructSolution(bfs, sKey, gKey);
    if (!hasDirVariety(sol, 3)) continue;

    GenLevel lv;
    lv.size = S; lv.opt = opt; lv.solution = sol; lv.amber = true;
    lv.walls = wallList; sort(lv.walls.begin(), lv.walls.end());
    for (int i = 0; i < P; i++) { lv.pawns.push_back({i, sPos[i]}); lv.goals.push_back({i, gPos[i]}); }

    string sig = dihedralCanonicalKey(lv, "lunar");
    if (!globalSigs.insert(sig).second) continue;
    double q = bfs.metric[gKey] * 5.0 + lockedBefore * 3.0 + (bfs.ways[gKey] == 1 ? 4.0 : 1.0);
    byOpt[opt].push_back({q, lv});
  }
  auto out = selectBalanced(byOpt, minOpt, maxOpt, target);
  cout << "[1205 Fossil Orbit] got " << out.size() << "/" << target << "\n";
  return out;
}

// ============================================================================
// 4. 1304 Starlight Prism (Crystal + Lunar, 5x5 Lunar)
// ============================================================================
static vector<GenLevel> genStarlightPrism(uint64_t seed, unordered_set<string>& globalSigs) {
  mt19937_64 rng(seed);
  const int S = 5, N = 25, P = 3, minOpt = 5, maxOpt = 9, target = 100, quota = 22;
  uint32_t gMask = (1u << (5 * P)) - 1u;
  uint8_t noMir[32] = {0};
  int dummyG[3] = {-1, -1, -1};

  map<int, vector<pair<double, GenLevel>>> byOpt;
  auto collected = [&]() {
    int tot = 0;
    for (int o = minOpt; o <= maxOpt; o++) tot += min((int)byOpt[o].size(), quota);
    return tot;
  };

  for (int att = 0; att < 120000 && collected() < target; att++) {
    int nW = 2 + (int)(rng() % 3);
    int nM = 2 + (int)(rng() % 3);
    vector<int> cells(N); iota(cells.begin(), cells.end(), 0);
    shuffle(cells.begin(), cells.end(), rng);
    uint8_t walls[32] = {0}; vector<int> wallList;
    for (int i = 0; i < nW; i++) { walls[cells[i]] = 1; wallList.push_back(cells[i]); }
    if (!isConnected(walls, S, N - nW)) continue;

    vector<int> open;
    for (int i = 0; i < N; i++) if (!walls[i]) open.push_back(i);
    shuffle(open.begin(), open.end(), rng);

    uint8_t mType[32] = {0}; vector<pair<int, char>> mirList;
    for (int i = 0; i < nM; i++) {
      uint8_t kind = (rng() & 1) ? 1 : 2;
      mType[open[i]] = kind;
      mirList.push_back({open[i], kind == 1 ? '/' : '\\'});
    }
    if (hasMirrorLoop(S, walls, mType)) continue;

    int sPos[3]; uint32_t sKey = 0;
    for (int i = 0; i < P; i++) { sPos[i] = open[nM + i]; sKey |= (uint32_t(sPos[i]) << (5 * i)); }

    auto stepBoth = [&](uint32_t u, int dir, int& b) {
      return stepCrystal(u, S, P, P, 2, false, walls, mType, dummyG, dir, b);
    };
    auto bfs = runExactBfs(sKey, maxOpt, 20000, stepBoth);

    vector<pair<uint32_t, int>> cands;
    for (const auto& [st, d] : bfs.dist) {
      if (d < minOpt || d > min(maxOpt, bfs.completedDepth)) continue;
      if (bfs.ways[st] > 2 || bfs.metric[st] == 0) continue;
      if ((int)byOpt[d].size() >= quota * 2) continue;
      bool bad = false;
      for (int i = 0; i < P; i++) {
        int gp = (st >> (5 * i)) & 31;
        if (mType[gp] || gp == sPos[i]) { bad = true; break; }
      }
      if (!bad) cands.push_back({st, d});
    }
    if (cands.empty()) continue;
    shuffle(cands.begin(), cands.end(), rng);

    for (auto& [st, opt] : cands) {
      if ((int)byOpt[opt].size() >= quota * 2) continue;
      // Ablation 1: plain Lunar (no mirrors)
      auto stepNoMir = [&](uint32_t u, int dir, int& b) {
        return stepCrystal(u, S, P, P, 2, false, walls, noMir, dummyG, dir, b);
      };
      if (solvableWithin(sKey, gMask, st, opt, stepNoMir)) continue;

      // Ablation 2: Classic Crystal (no 2-step Lunar leap)
      auto stepClassicMir = [&](uint32_t u, int dir, int& b) {
        return stepCrystal(u, S, P, P, 1, false, walls, mType, dummyG, dir, b);
      };
      if (solvableWithin(sKey, gMask, st, opt, stepClassicMir)) continue;

      string sol = reconstructSolution(bfs, sKey, st);
      if (!hasDirVariety(sol, 3)) continue;

      GenLevel lv;
      lv.size = S; lv.opt = opt; lv.solution = sol;
      lv.walls = wallList; sort(lv.walls.begin(), lv.walls.end());
      lv.mirrors = mirList; sort(lv.mirrors.begin(), lv.mirrors.end());
      for (int i = 0; i < P; i++) { lv.pawns.push_back({i, sPos[i]}); lv.goals.push_back({i, (int)((st >> (5 * i)) & 31)}); }
      string sig = dihedralCanonicalKey(lv, "lunar");
      if (!globalSigs.insert(sig).second) continue;
      double q = bfs.metric[st] * 5.0 + (bfs.ways[st] == 1 ? 4.0 : 1.0);
      byOpt[opt].push_back({q, lv});
      break;
    }
  }
  auto out = selectBalanced(byOpt, minOpt, maxOpt, target);
  cout << "[1304 Starlight Prism] got " << out.size() << "/" << target << "\n";
  return out;
}

// ============================================================================
// 5. 1109 Royal Jelly (Hive + Amber, 4x4 Classic, 3 colored + 1-2 empty gaps)
// Complement key: 3 colored cells (4 bits each) + E empty gap cells (4 bits each, sorted)
// ============================================================================
static inline uint32_t stepHiveAmber(
    uint32_t key, int S, int nCol, int nEmp, bool useAmber,
    const uint8_t* walls, const int* goalPos, int dir, int& mDelta
) {
  int N = S * S;
  int colPos[4], empPos[3];
  uint8_t cellType[16]; // 0=neutral, 1=wall, 2=empty, 3+i=colored i
  memset(cellType, 0, 16);
  for (int i = 0; i < N; i++) if (walls[i]) cellType[i] = 1;
  for (int i = 0; i < nCol; i++) {
    colPos[i] = (key >> (4 * i)) & 15;
    cellType[colPos[i]] = (uint8_t)(3 + i);
  }
  for (int i = 0; i < nEmp; i++) {
    empPos[i] = (key >> (4 * (nCol + i))) & 15;
    cellType[empPos[i]] = 2;
  }

  // Build full pawn list (colored 0..nCol-1, neutral nCol..P-1)
  int pos[16], nxt[16], ord[16];
  uint8_t locked[16] = {0};
  uint8_t occ[16] = {0};
  int P = 0;
  for (int i = 0; i < nCol; i++) {
    pos[P] = colPos[i];
    if (useAmber && pos[P] == goalPos[i]) {
      locked[P] = 1;
      occ[pos[P]] = 1;
      nxt[P] = pos[P];
    }
    P++;
  }
  for (int cell = 0; cell < N; cell++) {
    if (cellType[cell] == 0) pos[P++] = cell;
  }
  for (int i = 0; i < P; i++) ord[i] = i;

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

  int bumped = 0;
  for (int k = 0; k < P; k++) {
    int i = ord[k];
    if (locked[i]) continue;
    int r = pos[i] / S, c = pos[i] % S;
    int nr = r + dr, nc = c + dc;
    if (nr >= 0 && nr < S && nc >= 0 && nc < S) {
      int np = nr * S + nc;
      if (!walls[np] && !occ[np]) {
        r = nr; c = nc;
      } else if (useAmber && occ[np]) {
        for (int q = 0; q < nCol; q++) if (locked[q] && pos[q] == np) bumped = 1;
      }
    }
    int fp = r * S + c;
    occ[fp] = 1;
    nxt[i] = fp;
  }
  mDelta = bumped;

  uint32_t res = 0;
  for (int i = 0; i < nCol; i++) res |= (uint32_t(nxt[i]) << (4 * i));
  int ek = 0;
  for (int cell = 0; cell < N; cell++) {
    if (!walls[cell] && !occ[cell]) {
      res |= (uint32_t(cell) << (4 * (nCol + ek)));
      ek++;
    }
  }
  return res;
}

static vector<GenLevel> genRoyalJelly(uint64_t seed, unordered_set<string>& globalSigs) {
  mt19937_64 rng(seed);
  const int S = 4, N = 16, nCol = 3, minOpt = 5, maxOpt = 9, target = 100, quota = 22;
  uint32_t colMask = (1u << (4 * nCol)) - 1u;
  int8_t none[32]; memset(none, -1, 32);

  map<int, vector<pair<double, GenLevel>>> byOpt;
  auto collected = [&]() {
    int tot = 0;
    for (int o = minOpt; o <= maxOpt; o++) tot += min((int)byOpt[o].size(), quota);
    return tot;
  };

  for (int att = 0; att < 200000 && collected() < target; att++) {
    int nW = 1 + (int)(rng() % 2);
    int nEmp = 2; // 2 empty gaps gives rich 4x4 Hive+Amber puzzles with 10-11 neutral dots!
    vector<int> cells(N); iota(cells.begin(), cells.end(), 0);
    shuffle(cells.begin(), cells.end(), rng);
    uint8_t walls[32] = {0}; vector<int> wallList;
    for (int i = 0; i < nW; i++) { walls[cells[i]] = 1; wallList.push_back(cells[i]); }
    if (!isConnected(walls, S, N - nW)) continue;

    vector<int> open;
    for (int i = 0; i < N; i++) if (!walls[i]) open.push_back(i);
    shuffle(open.begin(), open.end(), rng);

    int sCol[3], gPos[3];
    for (int i = 0; i < nCol; i++) sCol[i] = open[i];
    vector<int> emp = {open[nCol], open[nCol + 1]};
    sort(emp.begin(), emp.end());

    // Pick 3 distinct goal cells on open cells not matching start
    vector<int> gPool = open;
    shuffle(gPool.begin(), gPool.end(), rng);
    bool dupStart = false;
    for (int i = 0; i < nCol; i++) {
      gPos[i] = gPool[i];
      if (gPos[i] == sCol[i]) dupStart = true;
    }
    if (dupStart) continue;

    uint32_t sKey = 0, gKey = 0;
    for (int i = 0; i < nCol; i++) {
      sKey |= (uint32_t(sCol[i]) << (4 * i));
      gKey |= (uint32_t(gPos[i]) << (4 * i));
    }
    for (int i = 0; i < nEmp; i++) sKey |= (uint32_t(emp[i]) << (4 * (nCol + i)));

    auto stepBoth = [&](uint32_t u, int dir, int& md) {
      return stepHiveAmber(u, S, nCol, nEmp, true, walls, gPos, dir, md);
    };
    auto bfs = runExactBfs(sKey, maxOpt, 22000, stepBoth);
    auto minByGoal = aggregateGoalMinDepths(bfs, colMask);
    auto it = minByGoal.find(gKey);
    if (it == minByGoal.end()) continue;
    auto gs = it->second;
    if (gs.opt < minOpt || gs.opt > min(maxOpt, bfs.completedDepth)) continue;
    if (gs.ways > 2 || (int)byOpt[gs.opt].size() >= quota * 2) continue;

    uint32_t prevSt = bfs.parent[gs.repState];
    int lockedBefore = 0;
    for (int i = 0; i < nCol; i++) if ((int)((prevSt >> (4 * i)) & 15) == gPos[i]) lockedBefore++;
    if (lockedBefore == 0) continue;

    // Ablation 1: plain Hive (no Amber locking), must NOT solve in <= opt
    auto stepNoAmber = [&](uint32_t u, int dir, int& md) {
      return stepHiveAmber(u, S, nCol, nEmp, false, walls, gPos, dir, md);
    };
    if (solvableWithin(sKey, colMask, gKey, gs.opt, stepNoAmber)) continue;

    // Ablation 2: without neutral dots (plain 4x4 Amber), must NOT solve via same opt OR shorter?
    // Actually without neutral dots a 4x4 3-dot board is much freer, so check that the stored solution
    // does NOT solve without neutral dots (neutral dots genuinely constrain/drive the solution)!
    string sol = reconstructSolution(bfs, sKey, gs.repState);
    if (!hasDirVariety(sol, 3)) continue;
    uint32_t plainKey = 0, plainGoal = 0;
    for (int i = 0; i < nCol; i++) {
      plainKey |= (uint32_t(sCol[i]) << (5 * i));
      plainGoal |= (uint32_t(gPos[i]) << (5 * i));
    }
    uint32_t cur = plainKey;
    for (char ch : sol) {
      int d = (ch == 'U' ? 0 : ch == 'D' ? 1 : ch == 'L' ? 2 : 3);
      int dm = 0;
      cur = stepUnlinked(cur, S, nCol, nCol, 1, true, 0, 0, false, walls, gPos, none, none, d, dm);
    }
    if (cur == plainGoal) continue; // stored solution must rely on the Hive neutral crowd!

    GenLevel lv;
    lv.size = S; lv.opt = gs.opt; lv.solution = sol; lv.amber = true;
    lv.walls = wallList; sort(lv.walls.begin(), lv.walls.end());
    for (int i = 0; i < nCol; i++) { lv.pawns.push_back({i, sCol[i]}); lv.goals.push_back({i, gPos[i]}); }
    uint8_t used[16] = {0};
    for (int w : wallList) used[w] = 1;
    for (int i = 0; i < nCol; i++) used[sCol[i]] = 1;
    for (int e : emp) used[e] = 1;
    for (int c = 0; c < N; c++) if (!used[c]) lv.pawns.push_back({-1, c});

    string sig = dihedralCanonicalKey(lv, "classic");
    if (!globalSigs.insert(sig).second) continue;
    double q = bfs.metric[gs.repState] * 5.0 + lockedBefore * 3.0 + (gs.ways == 1 ? 4.0 : 1.0);
    byOpt[gs.opt].push_back({q, lv});
  }
  auto out = selectBalanced(byOpt, minOpt, maxOpt, target);
  cout << "[1109 Royal Jelly] got " << out.size() << "/" << target << "\n";
  return out;
}

// ============================================================================
// 6. 1206 Gilded Quarry (Amber + Mines, 5x5 Classic)
// ============================================================================
static vector<GenLevel> genGildedQuarry(uint64_t seed, unordered_set<string>& globalSigs) {
  mt19937_64 rng(seed);
  const int S = 5, N = 25, P = 3, minOpt = 5, maxOpt = 9, target = 100, quota = 22;
  uint32_t gMask = (1u << (5 * P)) - 1u;
  int8_t none[32]; memset(none, -1, 32);

  map<int, vector<pair<double, GenLevel>>> byOpt;
  auto collected = [&]() {
    int tot = 0;
    for (int o = minOpt; o <= maxOpt; o++) tot += min((int)byOpt[o].size(), quota);
    return tot;
  };

  for (int att = 0; att < 180000 && collected() < target; att++) {
    int nW = 2 + (int)(rng() % 3);
    vector<int> cells(N); iota(cells.begin(), cells.end(), 0);
    shuffle(cells.begin(), cells.end(), rng);
    uint8_t walls[32] = {0}; vector<int> wallList;
    for (int i = 0; i < nW; i++) { walls[cells[i]] = 1; wallList.push_back(cells[i]); }
    if (!isConnected(walls, S, N - nW)) continue;

    vector<int> open;
    for (int i = 0; i < N; i++) if (!walls[i]) open.push_back(i);
    shuffle(open.begin(), open.end(), rng);

    int bStart = open[0];
    int sPos[3], gPos[3];
    uint32_t sKey = uint32_t(bStart) << (5 * P), gKey = 0;
    for (int i = 0; i < P; i++) { sPos[i] = open[1 + i]; sKey |= (uint32_t(sPos[i]) << (5 * i)); }
    for (int i = 0; i < P; i++) { gPos[i] = open[1 + P + i]; gKey |= (uint32_t(gPos[i]) << (5 * i)); }

    auto stepBoth = [&](uint32_t u, int dir, int& md) {
      return stepUnlinked(u, S, P, P, 1, true, 0, 0, true, walls, gPos, none, none, dir, md);
    };
    auto bfs = runExactBfs(sKey, maxOpt, 22000, stepBoth);
    auto minByGoal = aggregateGoalMinDepths(bfs, gMask);
    auto it = minByGoal.find(gKey);
    if (it == minByGoal.end()) continue;
    auto gs = it->second;
    if (gs.opt < minOpt || gs.opt > min(maxOpt, bfs.completedDepth)) continue;
    if (gs.ways > 2 || (int)byOpt[gs.opt].size() >= quota * 2) continue;

    int endB = (gs.repState >> (5 * P)) & 31;
    if (endB == bStart) continue; // boulder must actually move!

    uint32_t prevSt = bfs.parent[gs.repState];
    int lockedBefore = 0;
    for (int i = 0; i < P; i++) if ((int)((prevSt >> (5 * i)) & 31) == gPos[i]) lockedBefore++;
    if (lockedBefore == 0) continue;

    // Ablation 1: without Amber locking, must NOT solve in <= opt
    auto stepNoAmber = [&](uint32_t u, int dir, int& md) {
      return stepUnlinked(u, S, P, P, 1, false, 0, 0, true, walls, gPos, none, none, dir, md);
    };
    if (solvableWithin(sKey, gMask, gKey, gs.opt, stepNoAmber)) continue;

    // Ablation 2: with boulder frozen as a static wall, must NOT solve in <= opt
    uint8_t bWalls[32]; memcpy(bWalls, walls, 32);
    bWalls[bStart] = 1;
    uint32_t sNoB = sKey & gMask;
    auto stepBWall = [&](uint32_t u, int dir, int& md) {
      return stepUnlinked(u, S, P, P, 1, true, 0, 0, false, bWalls, gPos, none, none, dir, md);
    };
    if (solvableWithin(sNoB, gMask, gKey, gs.opt, stepBWall)) continue;

    // Ablation 3: with boulder removed, must NOT solve in <= opt
    auto stepNoB = [&](uint32_t u, int dir, int& md) {
      return stepUnlinked(u, S, P, P, 1, true, 0, 0, false, walls, gPos, none, none, dir, md);
    };
    if (solvableWithin(sNoB, gMask, gKey, gs.opt, stepNoB)) continue;

    string sol = reconstructSolution(bfs, sKey, gs.repState);
    if (!hasDirVariety(sol, 3)) continue;

    GenLevel lv;
    lv.size = S; lv.opt = gs.opt; lv.solution = sol; lv.amber = true;
    lv.walls = wallList; sort(lv.walls.begin(), lv.walls.end());
    lv.boulders = {bStart};
    for (int i = 0; i < P; i++) { lv.pawns.push_back({i, sPos[i]}); lv.goals.push_back({i, gPos[i]}); }

    string sig = dihedralCanonicalKey(lv, "classic");
    if (!globalSigs.insert(sig).second) continue;
    double q = bfs.metric[gs.repState] * 5.0 + lockedBefore * 3.0 + (gs.ways == 1 ? 4.0 : 1.0);
    byOpt[gs.opt].push_back({q, lv});
  }
  auto out = selectBalanced(byOpt, minOpt, maxOpt, target);
  cout << "[1206 Gilded Quarry] got " << out.size() << "/" << target << "\n";
  return out;
}

// ============================================================================
// 7. 604 Sunken Ruins (Swamp + Temple, 5x5 Classic)
// ============================================================================
static vector<GenLevel> genSunkenRuins(uint64_t seed, unordered_set<string>& globalSigs) {
  mt19937_64 rng(seed);
  const int S = 5, N = 25, P = 3, minOpt = 5, maxOpt = 9, target = 100, quota = 22;
  uint32_t gMask = (1u << (5 * P)) - 1u;
  int8_t none[32]; memset(none, -1, 32);
  int dummyG[3] = {-1, -1, -1};

  map<int, vector<pair<double, GenLevel>>> byOpt;
  auto collected = [&]() {
    int tot = 0;
    for (int o = minOpt; o <= maxOpt; o++) tot += min((int)byOpt[o].size(), quota);
    return tot;
  };

  for (int att = 0; att < 140000 && collected() < target; att++) {
    int nW = 2 + (int)(rng() % 3);
    int nC = 2 + (int)(rng() % 2);
    int nPd = 2 + (int)(rng() % 3);
    vector<int> cells(N); iota(cells.begin(), cells.end(), 0);
    shuffle(cells.begin(), cells.end(), rng);
    uint8_t walls[32] = {0}; vector<int> wallList;
    for (int i = 0; i < nW; i++) { walls[cells[i]] = 1; wallList.push_back(cells[i]); }
    if (!isConnected(walls, S, N - nW)) continue;

    vector<int> open;
    for (int i = 0; i < N; i++) if (!walls[i]) open.push_back(i);
    shuffle(open.begin(), open.end(), rng);

    int8_t crIdx[32], pdIdx[32];
    memset(crIdx, -1, 32); memset(pdIdx, -1, 32);
    vector<int> crList, pdList;
    int idx = 0;
    for (int i = 0; i < nC; i++) { crIdx[open[idx]] = (int8_t)i; crList.push_back(open[idx]); idx++; }
    for (int i = 0; i < nPd; i++) { pdIdx[open[idx]] = (int8_t)i; pdList.push_back(open[idx]); idx++; }

    int sPos[3];
    uint32_t sKey = (uint32_t((1 << nC) - 1) << (5 * P)) | (uint32_t((1 << nPd) - 1) << (5 * P + nC));
    for (int i = 0; i < P; i++) { sPos[i] = open[idx++]; sKey |= (uint32_t(sPos[i]) << (5 * i)); }

    auto stepBoth = [&](uint32_t u, int dir, int& md) {
      return stepUnlinked(u, S, P, P, 1, false, nC, nPd, false, walls, dummyG, crIdx, pdIdx, dir, md);
    };
    auto bfs = runExactBfs(sKey, maxOpt, 24000, stepBoth);
    auto minByGoal = aggregateGoalMinDepths(bfs, gMask);

    vector<pair<uint32_t, GoalSummary>> cands;
    for (const auto& [gk, gs] : minByGoal) {
      if (gs.opt < minOpt || gs.opt > min(maxOpt, bfs.completedDepth)) continue;
      if (gs.ways > 2 || (int)byOpt[gs.opt].size() >= quota * 2) continue;
      int endC = (gs.repState >> (5 * P)) & ((1 << nC) - 1);
      int endP = (gs.repState >> (5 * P + nC)) & ((1 << nPd) - 1);
      if (endC == ((1 << nC) - 1) || endP == ((1 << nPd) - 1)) continue; // must break >=1 brick AND sink >=1 pad!
      bool sameStart = false;
      for (int i = 0; i < P; i++) if ((int)((gk >> (5 * i)) & 31) == sPos[i]) sameStart = true;
      if (!sameStart) cands.push_back({gk, gs});
    }
    if (cands.empty()) continue;
    shuffle(cands.begin(), cands.end(), rng);

    for (auto& [gk, gs] : cands) {
      if ((int)byOpt[gs.opt].size() >= quota * 2) continue;
      // Ablation 1: bricks as solid walls (keep pads)
      uint8_t crWalls[32]; memcpy(crWalls, walls, 32);
      for (int c : crList) crWalls[c] = 1;
      uint32_t sOnlyPd = (sKey & gMask) | (uint32_t((1 << nPd) - 1) << (5 * P));
      auto stepBrWall = [&](uint32_t u, int dir, int& md) {
        return stepUnlinked(u, S, P, P, 1, false, 0, nPd, false, crWalls, dummyG, none, pdIdx, dir, md);
      };
      if (solvableWithin(sOnlyPd, gMask, gk, gs.opt, stepBrWall)) continue;

      // Ablation 2: pads as solid walls (keep bricks)
      uint8_t pdWalls[32]; memcpy(pdWalls, walls, 32);
      for (int p : pdList) pdWalls[p] = 1;
      uint32_t sOnlyCr = (sKey & gMask) | (uint32_t((1 << nC) - 1) << (5 * P));
      auto stepPdWall = [&](uint32_t u, int dir, int& md) {
        return stepUnlinked(u, S, P, P, 1, false, nC, 0, false, pdWalls, dummyG, crIdx, none, dir, md);
      };
      if (solvableWithin(sOnlyCr, gMask, gk, gs.opt, stepPdWall)) continue;

      // Ablation 3: pads as plain floor (keep bricks) — pads sinking must actually be used as a brake/obstacle!
      auto stepPdFloor = [&](uint32_t u, int dir, int& md) {
        return stepUnlinked(u, S, P, P, 1, false, nC, 0, false, walls, dummyG, crIdx, none, dir, md);
      };
      if (solvableWithin(sOnlyCr, gMask, gk, gs.opt, stepPdFloor)) continue;

      string sol = reconstructSolution(bfs, sKey, gs.repState);
      if (!hasDirVariety(sol, 3)) continue;

      GenLevel lv;
      lv.size = S; lv.opt = gs.opt; lv.solution = sol;
      lv.walls = wallList; sort(lv.walls.begin(), lv.walls.end());
      lv.cracked = crList; sort(lv.cracked.begin(), lv.cracked.end());
      lv.pads = pdList; sort(lv.pads.begin(), lv.pads.end());
      for (int i = 0; i < P; i++) { lv.pawns.push_back({i, sPos[i]}); lv.goals.push_back({i, (int)((gk >> (5 * i)) & 31)}); }
      string sig = dihedralCanonicalKey(lv, "classic");
      if (!globalSigs.insert(sig).second) continue;
      int brk = nC - __builtin_popcount((gs.repState >> (5 * P)) & ((1 << nC) - 1));
      int snk = nPd - __builtin_popcount((gs.repState >> (5 * P + nC)) & ((1 << nPd) - 1));
      double q = brk * 5.0 + snk * 5.0 + (gs.ways == 1 ? 4.0 : 1.0);
      byOpt[gs.opt].push_back({q, lv});
      break;
    }
  }
  auto out = selectBalanced(byOpt, minOpt, maxOpt, target);
  cout << "[ 604 Sunken Ruins] got " << out.size() << "/" << target << "\n";
  return out;
}

// ============================================================================
// 8. 1305 Mirage (Crystal + Desert, 5x5 Classic, 3 colored + 1 neutral)
// Enforces full Desert double-ablation (neutral removed AND neutral frozen as wall) + no-mirror ablation!
// ============================================================================
static vector<GenLevel> genMirage(uint64_t seed, unordered_set<string>& globalSigs) {
  mt19937_64 rng(seed);
  const int S = 5, N = 25, nCol = 3, P = 4, minOpt = 5, maxOpt = 9, target = 100, quota = 22;
  uint32_t colMask = (1u << (5 * nCol)) - 1u;
  uint8_t noMir[32] = {0};
  int dummyG[4] = {-1, -1, -1, -1};

  map<int, vector<pair<double, GenLevel>>> byOpt;
  auto collected = [&]() {
    int tot = 0;
    for (int o = minOpt; o <= maxOpt; o++) tot += min((int)byOpt[o].size(), quota);
    return tot;
  };

  for (int att = 0; att < 140000 && collected() < target; att++) {
    int nW = 2 + (int)(rng() % 3);
    int nM = 2 + (int)(rng() % 3);
    vector<int> cells(N); iota(cells.begin(), cells.end(), 0);
    shuffle(cells.begin(), cells.end(), rng);
    uint8_t walls[32] = {0}; vector<int> wallList;
    for (int i = 0; i < nW; i++) { walls[cells[i]] = 1; wallList.push_back(cells[i]); }
    if (!isConnected(walls, S, N - nW)) continue;

    vector<int> open;
    for (int i = 0; i < N; i++) if (!walls[i]) open.push_back(i);
    shuffle(open.begin(), open.end(), rng);

    uint8_t mType[32] = {0}; vector<pair<int, char>> mirList;
    for (int i = 0; i < nM; i++) {
      uint8_t kind = (rng() & 1) ? 1 : 2;
      mType[open[i]] = kind;
      mirList.push_back({open[i], kind == 1 ? '/' : '\\'});
    }
    if (hasMirrorLoop(S, walls, mType)) continue;

    int sPos[4]; uint32_t sKey = 0;
    for (int i = 0; i < P; i++) { sPos[i] = open[nM + i]; sKey |= (uint32_t(sPos[i]) << (5 * i)); }

    auto stepBoth = [&](uint32_t u, int dir, int& b) {
      return stepCrystal(u, S, P, nCol, 1, false, walls, mType, dummyG, dir, b);
    };
    auto bfs = runExactBfs(sKey, maxOpt, 24000, stepBoth);
    auto minByGoal = aggregateGoalMinDepths(bfs, colMask);

    vector<pair<uint32_t, GoalSummary>> cands;
    for (const auto& [gk, gs] : minByGoal) {
      if (gs.opt < minOpt || gs.opt > min(maxOpt, bfs.completedDepth)) continue;
      if (gs.ways > 2 || bfs.metric[gs.repState] == 0) continue;
      if ((int)byOpt[gs.opt].size() >= quota * 2) continue;
      bool bad = false;
      for (int i = 0; i < nCol; i++) {
        int gp = (gk >> (5 * i)) & 31;
        if (mType[gp] || gp == sPos[i]) { bad = true; break; }
      }
      if (!bad) cands.push_back({gk, gs});
    }
    if (cands.empty()) continue;
    shuffle(cands.begin(), cands.end(), rng);

    for (auto& [gk, gs] : cands) {
      if ((int)byOpt[gs.opt].size() >= quota * 2) continue;
      // Ablation 1: without mirrors (keep neutral dot), must NOT solve in <= opt
      auto stepNoMir = [&](uint32_t u, int dir, int& b) {
        return stepCrystal(u, S, P, nCol, 1, false, walls, noMir, dummyG, dir, b);
      };
      if (solvableWithin(sKey, colMask, gk, gs.opt, stepNoMir)) continue;

      // Ablation 2 (Desert gate A): neutral dot removed, must NOT solve in <= opt
      uint32_t sNoNeu = sKey & colMask;
      auto stepNoNeu = [&](uint32_t u, int dir, int& b) {
        return stepCrystal(u, S, nCol, nCol, 1, false, walls, mType, dummyG, dir, b);
      };
      if (solvableWithin(sNoNeu, colMask, gk, gs.opt, stepNoNeu)) continue;

      // Ablation 3 (Desert gate B): neutral dot frozen as static wall, must NOT solve in <= opt
      uint8_t nWalls[32]; memcpy(nWalls, walls, 32);
      nWalls[sPos[3]] = 1;
      auto stepNeuWall = [&](uint32_t u, int dir, int& b) {
        return stepCrystal(u, S, nCol, nCol, 1, false, nWalls, mType, dummyG, dir, b);
      };
      if (solvableWithin(sNoNeu, colMask, gk, gs.opt, stepNeuWall)) continue;

      string sol = reconstructSolution(bfs, sKey, gs.repState);
      if (!hasDirVariety(sol, 3)) continue;

      GenLevel lv;
      lv.size = S; lv.opt = gs.opt; lv.solution = sol;
      lv.walls = wallList; sort(lv.walls.begin(), lv.walls.end());
      lv.mirrors = mirList; sort(lv.mirrors.begin(), lv.mirrors.end());
      for (int i = 0; i < nCol; i++) { lv.pawns.push_back({i, sPos[i]}); lv.goals.push_back({i, (int)((gk >> (5 * i)) & 31)}); }
      lv.pawns.push_back({-1, sPos[3]});

      string sig = dihedralCanonicalKey(lv, "classic");
      if (!globalSigs.insert(sig).second) continue;
      double q = bfs.metric[gs.repState] * 5.0 + (gs.ways == 1 ? 4.0 : 1.0);
      byOpt[gs.opt].push_back({q, lv});
      break;
    }
  }
  auto out = selectBalanced(byOpt, minOpt, maxOpt, target);
  cout << "[1305 Mirage] got " << out.size() << "/" << target << "\n";
  return out;
}

// ============================================================================
// 9. 1405 Tumbleweed (Meadow + Desert, 5x5 Classic, 3 colored + 1 neutral)
// Enforces full Desert double-ablation + no-spring ablation!
// ============================================================================
static vector<GenLevel> genTumbleweed(uint64_t seed, unordered_set<string>& globalSigs) {
  mt19937_64 rng(seed);
  const int S = 5, N = 25, nCol = 3, P = 4, minOpt = 5, maxOpt = 9, target = 100, quota = 22;
  uint32_t colMask = (1u << (5 * nCol)) - 1u;
  uint8_t noSp[32] = {0};
  int8_t noPd[32]; memset(noPd, -1, 32);

  map<int, vector<pair<double, GenLevel>>> byOpt;
  auto collected = [&]() {
    int tot = 0;
    for (int o = minOpt; o <= maxOpt; o++) tot += min((int)byOpt[o].size(), quota);
    return tot;
  };

  for (int att = 0; att < 140000 && collected() < target; att++) {
    int nW = 2 + (int)(rng() % 3);
    int nSp = 2 + (int)(rng() % 2);
    vector<int> cells(N); iota(cells.begin(), cells.end(), 0);
    shuffle(cells.begin(), cells.end(), rng);
    uint8_t walls[32] = {0}; vector<int> wallList;
    for (int i = 0; i < nW; i++) { walls[cells[i]] = 1; wallList.push_back(cells[i]); }
    if (!isConnected(walls, S, N - nW)) continue;

    vector<int> open;
    for (int i = 0; i < N; i++) if (!walls[i]) open.push_back(i);
    shuffle(open.begin(), open.end(), rng);

    uint8_t isSp[32] = {0}; vector<int> spList;
    for (int i = 0; i < nSp; i++) { isSp[open[i]] = 1; spList.push_back(open[i]); }

    int sPos[4]; uint32_t sKey = 0;
    for (int i = 0; i < P; i++) { sPos[i] = open[nSp + i]; sKey |= (uint32_t(sPos[i]) << (5 * i)); }

    auto stepBoth = [&](uint32_t u, int dir, int& v) {
      return stepMeadow(u, S, P, 1, 0, walls, isSp, noPd, dir, v);
    };
    auto bfs = runExactBfs(sKey, maxOpt, 24000, stepBoth);
    auto minByGoal = aggregateGoalMinDepths(bfs, colMask);

    vector<pair<uint32_t, GoalSummary>> cands;
    for (const auto& [gk, gs] : minByGoal) {
      if (gs.opt < minOpt || gs.opt > min(maxOpt, bfs.completedDepth)) continue;
      if (gs.ways > 2 || bfs.metric[gs.repState] == 0) continue;
      if ((int)byOpt[gs.opt].size() >= quota * 2) continue;
      bool bad = false;
      for (int i = 0; i < nCol; i++) {
        int gp = (gk >> (5 * i)) & 31;
        if (isSp[gp] || gp == sPos[i]) { bad = true; break; }
      }
      if (!bad) cands.push_back({gk, gs});
    }
    if (cands.empty()) continue;
    shuffle(cands.begin(), cands.end(), rng);

    for (auto& [gk, gs] : cands) {
      if ((int)byOpt[gs.opt].size() >= quota * 2) continue;
      // Ablation 1: without springs
      auto stepNoSp = [&](uint32_t u, int dir, int& v) {
        return stepMeadow(u, S, P, 1, 0, walls, noSp, noPd, dir, v);
      };
      if (solvableWithin(sKey, colMask, gk, gs.opt, stepNoSp)) continue;

      // Ablation 2 (Desert gate A): neutral dot removed
      uint32_t sNoNeu = sKey & colMask;
      auto stepNoNeu = [&](uint32_t u, int dir, int& v) {
        return stepMeadow(u, S, nCol, 1, 0, walls, isSp, noPd, dir, v);
      };
      if (solvableWithin(sNoNeu, colMask, gk, gs.opt, stepNoNeu)) continue;

      // Ablation 3 (Desert gate B): neutral dot frozen as static wall
      uint8_t nWalls[32]; memcpy(nWalls, walls, 32);
      nWalls[sPos[3]] = 1;
      auto stepNeuWall = [&](uint32_t u, int dir, int& v) {
        return stepMeadow(u, S, nCol, 1, 0, nWalls, isSp, noPd, dir, v);
      };
      if (solvableWithin(sNoNeu, colMask, gk, gs.opt, stepNeuWall)) continue;

      string sol = reconstructSolution(bfs, sKey, gs.repState);
      if (!hasDirVariety(sol, 3)) continue;

      GenLevel lv;
      lv.size = S; lv.opt = gs.opt; lv.solution = sol;
      lv.walls = wallList; sort(lv.walls.begin(), lv.walls.end());
      lv.springs = spList; sort(lv.springs.begin(), lv.springs.end());
      for (int i = 0; i < nCol; i++) { lv.pawns.push_back({i, sPos[i]}); lv.goals.push_back({i, (int)((gk >> (5 * i)) & 31)}); }
      lv.pawns.push_back({-1, sPos[3]});

      string sig = dihedralCanonicalKey(lv, "classic");
      if (!globalSigs.insert(sig).second) continue;
      double q = bfs.metric[gs.repState] * 5.0 + (gs.ways == 1 ? 4.0 : 1.0);
      byOpt[gs.opt].push_back({q, lv});
      break;
    }
  }
  auto out = selectBalanced(byOpt, minOpt, maxOpt, target);
  cout << "[1405 Tumbleweed] got " << out.size() << "/" << target << "\n";
  return out;
}

// ============================================================================
// 10. 1306 Amber Prism (Crystal + Amber, 5x5 Classic)
// ============================================================================
static vector<GenLevel> genAmberPrism(uint64_t seed, unordered_set<string>& globalSigs) {
  mt19937_64 rng(seed);
  const int S = 5, N = 25, P = 3, minOpt = 5, maxOpt = 9, target = 100, quota = 22;
  uint32_t gMask = (1u << (5 * P)) - 1u;
  uint8_t noMir[32] = {0};

  map<int, vector<pair<double, GenLevel>>> byOpt;
  auto collected = [&]() {
    int tot = 0;
    for (int o = minOpt; o <= maxOpt; o++) tot += min((int)byOpt[o].size(), quota);
    return tot;
  };

  for (int att = 0; att < 180000 && collected() < target; att++) {
    int nW = 2 + (int)(rng() % 3);
    int nM = 2 + (int)(rng() % 3);
    vector<int> cells(N); iota(cells.begin(), cells.end(), 0);
    shuffle(cells.begin(), cells.end(), rng);
    uint8_t walls[32] = {0}; vector<int> wallList;
    for (int i = 0; i < nW; i++) { walls[cells[i]] = 1; wallList.push_back(cells[i]); }
    if (!isConnected(walls, S, N - nW)) continue;

    vector<int> open;
    for (int i = 0; i < N; i++) if (!walls[i]) open.push_back(i);
    shuffle(open.begin(), open.end(), rng);

    uint8_t mType[32] = {0}; vector<pair<int, char>> mirList;
    for (int i = 0; i < nM; i++) {
      uint8_t kind = (rng() & 1) ? 1 : 2;
      mType[open[i]] = kind;
      mirList.push_back({open[i], kind == 1 ? '/' : '\\'});
    }
    if (hasMirrorLoop(S, walls, mType)) continue;

    int sPos[3], gPos[3];
    uint32_t sKey = 0, gKey = 0;
    for (int i = 0; i < P; i++) { sPos[i] = open[nM + i]; sKey |= (uint32_t(sPos[i]) << (5 * i)); }
    for (int i = 0; i < P; i++) { gPos[i] = open[nM + P + i]; gKey |= (uint32_t(gPos[i]) << (5 * i)); }

    auto stepBoth = [&](uint32_t u, int dir, int& b) {
      return stepCrystal(u, S, P, P, 1, true, walls, mType, gPos, dir, b);
    };
    auto bfs = runExactBfs(sKey, maxOpt, 20000, stepBoth);
    auto it = bfs.dist.find(gKey);
    if (it == bfs.dist.end()) continue;
    int opt = it->second;
    if (opt < minOpt || opt > min(maxOpt, bfs.completedDepth)) continue;
    if (bfs.ways[gKey] > 2 || bfs.metric[gKey] == 0) continue;
    if ((int)byOpt[opt].size() >= quota * 2) continue;

    uint32_t prevSt = bfs.parent[gKey];
    int lockedBefore = 0;
    for (int i = 0; i < P; i++) if ((int)((prevSt >> (5 * i)) & 31) == gPos[i]) lockedBefore++;
    if (lockedBefore == 0) continue;

    // Ablation 1: without Amber locking (plain Crystal)
    auto stepNoAmber = [&](uint32_t u, int dir, int& b) {
      return stepCrystal(u, S, P, P, 1, false, walls, mType, gPos, dir, b);
    };
    if (solvableWithin(sKey, gMask, gKey, opt, stepNoAmber)) continue;

    // Ablation 2: without Mirrors (plain Amber)
    auto stepNoMir = [&](uint32_t u, int dir, int& b) {
      return stepCrystal(u, S, P, P, 1, true, walls, noMir, gPos, dir, b);
    };
    if (solvableWithin(sKey, gMask, gKey, opt, stepNoMir)) continue;

    string sol = reconstructSolution(bfs, sKey, gKey);
    if (!hasDirVariety(sol, 3)) continue;

    GenLevel lv;
    lv.size = S; lv.opt = opt; lv.solution = sol; lv.amber = true;
    lv.walls = wallList; sort(lv.walls.begin(), lv.walls.end());
    lv.mirrors = mirList; sort(lv.mirrors.begin(), lv.mirrors.end());
    for (int i = 0; i < P; i++) { lv.pawns.push_back({i, sPos[i]}); lv.goals.push_back({i, gPos[i]}); }

    string sig = dihedralCanonicalKey(lv, "classic");
    if (!globalSigs.insert(sig).second) continue;
    double q = bfs.metric[gKey] * 5.0 + lockedBefore * 3.0 + (bfs.ways[gKey] == 1 ? 4.0 : 1.0);
    byOpt[opt].push_back({q, lv});
  }
  auto out = selectBalanced(byOpt, minOpt, maxOpt, target);
  cout << "[1306 Amber Prism] got " << out.size() << "/" << target << "\n";
  return out;
}

// ============================================================================
// 11. 1406 Low-G Springs (Meadow + Lunar, 5x5 Lunar)
// ============================================================================
static vector<GenLevel> genLowGSprings(uint64_t seed, unordered_set<string>& globalSigs) {
  mt19937_64 rng(seed);
  const int S = 5, N = 25, P = 3, minOpt = 5, maxOpt = 9, target = 100, quota = 22;
  uint32_t gMask = (1u << (5 * P)) - 1u;
  uint8_t noSp[32] = {0};
  int8_t noPd[32]; memset(noPd, -1, 32);

  map<int, vector<pair<double, GenLevel>>> byOpt;
  auto collected = [&]() {
    int tot = 0;
    for (int o = minOpt; o <= maxOpt; o++) tot += min((int)byOpt[o].size(), quota);
    return tot;
  };

  for (int att = 0; att < 120000 && collected() < target; att++) {
    int nW = 2 + (int)(rng() % 3);
    int nSp = 2 + (int)(rng() % 2);
    vector<int> cells(N); iota(cells.begin(), cells.end(), 0);
    shuffle(cells.begin(), cells.end(), rng);
    uint8_t walls[32] = {0}; vector<int> wallList;
    for (int i = 0; i < nW; i++) { walls[cells[i]] = 1; wallList.push_back(cells[i]); }
    if (!isConnected(walls, S, N - nW)) continue;

    vector<int> open;
    for (int i = 0; i < N; i++) if (!walls[i]) open.push_back(i);
    shuffle(open.begin(), open.end(), rng);

    uint8_t isSp[32] = {0}; vector<int> spList;
    for (int i = 0; i < nSp; i++) { isSp[open[i]] = 1; spList.push_back(open[i]); }

    int sPos[3]; uint32_t sKey = 0;
    for (int i = 0; i < P; i++) { sPos[i] = open[nSp + i]; sKey |= (uint32_t(sPos[i]) << (5 * i)); }

    auto stepBoth = [&](uint32_t u, int dir, int& v) {
      return stepMeadow(u, S, P, 2, 0, walls, isSp, noPd, dir, v);
    };
    auto bfs = runExactBfs(sKey, maxOpt, 20000, stepBoth);

    vector<pair<uint32_t, int>> cands;
    for (const auto& [st, d] : bfs.dist) {
      if (d < minOpt || d > min(maxOpt, bfs.completedDepth)) continue;
      if (bfs.ways[st] > 2 || bfs.metric[st] == 0) continue;
      if ((int)byOpt[d].size() >= quota * 2) continue;
      bool bad = false;
      for (int i = 0; i < P; i++) {
        int gp = (st >> (5 * i)) & 31;
        if (isSp[gp] || gp == sPos[i]) { bad = true; break; }
      }
      if (!bad) cands.push_back({st, d});
    }
    if (cands.empty()) continue;
    shuffle(cands.begin(), cands.end(), rng);

    for (auto& [st, opt] : cands) {
      if ((int)byOpt[opt].size() >= quota * 2) continue;
      // Ablation 1: plain Lunar (no springs)
      auto stepNoSp = [&](uint32_t u, int dir, int& v) {
        return stepMeadow(u, S, P, 2, 0, walls, noSp, noPd, dir, v);
      };
      if (solvableWithin(sKey, gMask, st, opt, stepNoSp)) continue;

      // Ablation 2: Classic Meadow (no 2-step Lunar)
      auto stepClassicSp = [&](uint32_t u, int dir, int& v) {
        return stepMeadow(u, S, P, 1, 0, walls, isSp, noPd, dir, v);
      };
      if (solvableWithin(sKey, gMask, st, opt, stepClassicSp)) continue;

      string sol = reconstructSolution(bfs, sKey, st);
      if (!hasDirVariety(sol, 3)) continue;

      GenLevel lv;
      lv.size = S; lv.opt = opt; lv.solution = sol;
      lv.walls = wallList; sort(lv.walls.begin(), lv.walls.end());
      lv.springs = spList; sort(lv.springs.begin(), lv.springs.end());
      for (int i = 0; i < P; i++) { lv.pawns.push_back({i, sPos[i]}); lv.goals.push_back({i, (int)((st >> (5 * i)) & 31)}); }
      string sig = dihedralCanonicalKey(lv, "lunar");
      if (!globalSigs.insert(sig).second) continue;
      double q = bfs.metric[st] * 5.0 + (bfs.ways[st] == 1 ? 4.0 : 1.0);
      byOpt[opt].push_back({q, lv});
      break;
    }
  }
  auto out = selectBalanced(byOpt, minOpt, maxOpt, target);
  cout << "[1406 Low-G Springs] got " << out.size() << "/" << target << "\n";
  return out;
}

int main(int argc, char** argv) {
  string outPath = (argc > 1) ? argv[1] : "/tmp/mega_crossovers.json";
  unordered_set<string> globalSigs;

  struct Pack { string key; vector<GenLevel> levels; };
  vector<Pack> packs = {
      {"lily_springs", genLilySprings(1404001ULL, globalSigs)},
      {"sealed_ruins", genSealedRuins(1204001ULL, globalSigs)},
      {"fossil_orbit", genFossilOrbit(1205001ULL, globalSigs)},
      {"starlight_prism", genStarlightPrism(1304001ULL, globalSigs)},
      {"royal_jelly", genRoyalJelly(1109001ULL, globalSigs)},
      {"gilded_quarry", genGildedQuarry(1206001ULL, globalSigs)},
      {"sunken_ruins", genSunkenRuins(604001ULL, globalSigs)},
      {"mirage", genMirage(1305001ULL, globalSigs)},
      {"tumbleweed", genTumbleweed(1405001ULL, globalSigs)},
      {"amber_prism", genAmberPrism(1306001ULL, globalSigs)},
      {"low_g_springs", genLowGSprings(1406001ULL, globalSigs)},
  };

  ofstream f(outPath);
  f << "{\n";
  for (size_t p = 0; p < packs.size(); p++) {
    f << "  \"" << packs[p].key << "\": [\n";
    for (size_t i = 0; i < packs[p].levels.size(); i++) {
      f << "    ";
      writeLevelJson(f, packs[p].levels[i], (int)i + 1);
      if (i + 1 < packs[p].levels.size()) f << ",";
      f << "\n";
    }
    f << "  ]" << (p + 1 < packs.size() ? "," : "") << "\n";
  }
  f << "}\n";
  cout << "Wrote " << outPath << "\n";
  return 0;
}
