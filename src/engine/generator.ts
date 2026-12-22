import { ALL_DIRECTIONS, sortOrderInPlace } from './game';
import type { CustomGenParams, CustomGenResult, Direction, GameMode, LevelData } from './types';

const DIR_DELTA: readonly [number, number][] = [
  [-1, 0], // U
  [1, 0], // D
  [0, -1], // L
  [0, 1], // R
];
const DIR_CHAR: readonly Direction[] = ALL_DIRECTIONS;

export function maxTotalPawnsForSize(size: number): number {
  if (size <= 3) return 4;
  // 5-bit packing fits 6 pawns in 30 bits (size 4..5); 6-bit packing fits 5 pawns in 30 bits (size 6..7).
  return size <= 5 ? 6 : 5;
}

export function normalizeCustomParams(raw: CustomGenParams): CustomGenParams {
  const mode: GameMode = raw.mode === 'ice' ? 'ice' : 'classic';
  const size = Math.max(3, Math.min(7, Math.round(raw.size)));
  const maxTotal = maxTotalPawnsForSize(size);
  const numPawns = Math.max(1, Math.min(Math.min(5, maxTotal), Math.round(raw.numPawns)));
  const numColors = Math.max(1, Math.min(Math.min(5, numPawns), Math.round(raw.numColors)));
  const maxNeutral = Math.min(2, Math.max(0, maxTotal - numPawns));
  const numNeutral = Math.max(0, Math.min(maxNeutral, Math.round(raw.numNeutral)));
  const lengthPreset =
    raw.lengthPreset === 'short' ||
    raw.lengthPreset === 'medium' ||
    raw.lengthPreset === 'long' ||
    raw.lengthPreset === 'exact'
      ? raw.lengthPreset
      : 'medium';
  const exactLength = Math.max(3, Math.min(24, Math.round(raw.exactLength || 10)));
  return { mode, size, numPawns, numColors, numNeutral, lengthPreset, exactLength };
}

export function getTargetLengthRange(params: CustomGenParams): [number, number] {
  switch (params.lengthPreset) {
    case 'short':
      return [4, 6];
    case 'medium':
      return [7, 11];
    case 'long':
      return [12, 18];
    case 'exact':
      return [params.exactLength, params.exactLength];
  }
}

/** Fast deterministic-capable PRNG (Mulberry32). */
function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, lo: number, hi: number): number {
  return lo + Math.floor(rng() * (hi - lo + 1));
}

function isConnectedOpen(walls: Uint8Array, size: number, openCount: number): boolean {
  const nCells = size * size;
  let first = -1;
  for (let i = 0; i < nCells; i++) {
    if (!walls[i]) {
      first = i;
      break;
    }
  }
  if (first < 0) return false;
  const seen = new Uint8Array(nCells);
  const q = new Int16Array(nCells);
  let qh = 0;
  let qt = 0;
  seen[first] = 1;
  q[qt++] = first;
  while (qh < qt) {
    const u = q[qh++];
    const r = Math.floor(u / size);
    const c = u % size;
    for (let d = 0; d < 4; d++) {
      const nr = r + DIR_DELTA[d][0];
      const nc = c + DIR_DELTA[d][1];
      if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
        const v = nr * size + nc;
        if (!walls[v] && !seen[v]) {
          seen[v] = 1;
          q[qt++] = v;
        }
      }
    }
  }
  return qt === openCount;
}

function buildPawnColorLayout(numPawns: number, numColors: number, numNeutral: number): {
  colors: number[];
  coloredGroups: [number, number][];
  allGroups: [number, number][];
} {
  // Distribute numPawns across numColors as evenly as possible, grouped contiguously by color.
  const counts = new Array<number>(numColors).fill(0);
  for (let i = 0; i < numPawns; i++) counts[i % numColors]++;

  const colors: number[] = [];
  const coloredGroups: [number, number][] = [];
  const allGroups: [number, number][] = [];
  for (let c = 0; c < numColors; c++) {
    const l = colors.length;
    for (let k = 0; k < counts[c]; k++) colors.push(c);
    coloredGroups.push([l, colors.length]);
    allGroups.push([l, colors.length]);
  }
  if (numNeutral > 0) {
    const l = colors.length;
    for (let k = 0; k < numNeutral; k++) colors.push(-1);
    allGroups.push([l, colors.length]);
  }
  return { colors, coloredGroups, allGroups };
}

function stepStateArr(
  arr: number[],
  nPawns: number,
  size: number,
  walls: Uint8Array,
  mode: GameMode,
  dirIdx: number,
  order: number[],
  occ: Uint8Array,
  out: number[]
): void {
  const [dr, dc] = DIR_DELTA[dirIdx];
  sortOrderInPlace(order, arr, size, dr, dc);
  occ.fill(0);
  if (mode === 'ice') {
    for (let k = 0; k < nPawns; k++) {
      const i = order[k];
      let r = Math.floor(arr[i] / size);
      let c = arr[i] % size;
      while (true) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 0 || nr >= size || nc < 0 || nc >= size) break;
        const np = nr * size + nc;
        if (walls[np] || occ[np]) break;
        r = nr;
        c = nc;
      }
      const fp = r * size + c;
      occ[fp] = 1;
      out[i] = fp;
    }
  } else {
    for (let k = 0; k < nPawns; k++) {
      const i = order[k];
      const r = Math.floor(arr[i] / size);
      const c = arr[i] % size;
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
        const np = nr * size + nc;
        if (!walls[np] && !occ[np]) {
          occ[np] = 1;
          out[i] = np;
          continue;
        }
      }
      occ[arr[i]] = 1;
      out[i] = arr[i];
    }
  }
}

function packArr(arr: number[], groups: [number, number][], bits: number, tmp: number[]): number {
  const n = arr.length;
  for (let i = 0; i < n; i++) tmp[i] = arr[i];
  for (let g = 0; g < groups.length; g++) {
    const [l, r] = groups[g];
    for (let i = l + 1; i < r; i++) {
      const val = tmp[i];
      let j = i - 1;
      while (j >= l && tmp[j] > val) {
        tmp[j + 1] = tmp[j];
        j--;
      }
      tmp[j + 1] = val;
    }
  }
  let key = 0;
  for (let i = 0; i < n; i++) key |= tmp[i] << (bits * i);
  return key;
}

function unpackArr(key: number, n: number, bits: number, mask: number, out: number[]): void {
  for (let i = 0; i < n; i++) out[i] = (key >>> (bits * i)) & mask;
}

/**
 * Checks if a greedy Manhattan rollout solves the board within maxSteps moves.
 */
function isGreedySolvable(
  startArr: number[],
  goalArr: number[],
  numColored: number,
  coloredGroups: [number, number][],
  allGroups: [number, number][],
  size: number,
  walls: Uint8Array,
  mode: GameMode,
  bits: number,
  coloredMask: number,
  goalKey: number,
  maxSteps: number
): boolean {
  const nPawns = startArr.length;
  const nCells = size * size;
  const occ = new Uint8Array(nCells);
  const order = new Array<number>(nPawns);
  const tmp = new Array<number>(nPawns);
  const cur = startArr.slice();
  const nxt = new Array<number>(nPawns);
  const bestArr = new Array<number>(nPawns);
  const seen = new Set<number>([packArr(cur, allGroups, bits, tmp)]);

  const manhattanScore = (arr: number[]): number => {
    let total = 0;
    for (const [l, r] of coloredGroups) {
      if (r - l === 1) {
        const a = arr[l];
        const b = goalArr[l];
        total += Math.abs(Math.floor(a / size) - Math.floor(b / size)) + Math.abs((a % size) - (b % size));
      } else {
        for (let i = l; i < r; i++) {
          let best = 99;
          const ar = Math.floor(arr[i] / size);
          const ac = arr[i] % size;
          for (let j = l; j < r; j++) {
            const d = Math.abs(ar - Math.floor(goalArr[j] / size)) + Math.abs(ac - (goalArr[j] % size));
            if (d < best) best = d;
          }
          total += best;
        }
      }
    }
    return total;
  };

  for (let step = 0; step < maxSteps; step++) {
    let bestScore = Infinity;
    let bestKey = -1;
    for (let d = 0; d < 4; d++) {
      stepStateArr(cur, nPawns, size, walls, mode, d, order, occ, nxt);
      const nk = packArr(nxt, allGroups, bits, tmp);
      if ((nk & coloredMask) === goalKey) return true;
      if (seen.has(nk)) continue;
      const sc = manhattanScore(nxt);
      if (sc < bestScore) {
        bestScore = sc;
        bestKey = nk;
        for (let i = 0; i < nPawns; i++) bestArr[i] = nxt[i];
      }
    }
    if (bestKey < 0) return false;
    seen.add(bestKey);
    for (let i = 0; i < nPawns; i++) cur[i] = bestArr[i];
  }
  return numColored === 0;
}

/**
 * Returns true if the colored pawns alone CANNOT reach goalKey in <= opt moves
 * under EITHER ablation:
 *  1) removing the neutral bumper(s) completely, OR
 *  2) freezing the neutral bumper(s) in place as static walls.
 * Proves the neutral bumper is genuinely roving (neither redundant nor a disguised wall).
 */
function isNeutralEssential(
  startColored: number[],
  neutralStartPositions: number[],
  goalKey: number,
  coloredGroups: [number, number][],
  size: number,
  walls: Uint8Array,
  mode: GameMode,
  bits: number,
  opt: number
): boolean {
  const nColored = startColored.length;
  const nCells = size * size;
  const cellMask = (1 << bits) - 1;
  const occ = new Uint8Array(nCells);
  const order = new Array<number>(nColored);
  const tmp = new Array<number>(nColored);
  const uArr = new Array<number>(nColored);
  const nxt = new Array<number>(nColored);

  const startKey = packArr(startColored, coloredGroups, bits, tmp);
  if (startKey === goalKey) return false;

  const solvableWithinOpt = (testWalls: Uint8Array): boolean => {
    const dist = new Map<number, number>([[startKey, 0]]);
    const queue: number[] = [startKey];
    let qh = 0;
    const maxNodes = 18000;

    while (qh < queue.length && dist.size < maxNodes) {
      const u = queue[qh++];
      const d = dist.get(u)!;
      if (d >= opt) continue;
      unpackArr(u, nColored, bits, cellMask, uArr);
      for (let dir = 0; dir < 4; dir++) {
        stepStateArr(uArr, nColored, size, testWalls, mode, dir, order, occ, nxt);
        const v = packArr(nxt, coloredGroups, bits, tmp);
        if (v === goalKey) return true;
        if (!dist.has(v)) {
          dist.set(v, d + 1);
          queue.push(v);
        }
      }
    }
    return false;
  };

  if (solvableWithinOpt(walls)) return false;

  const frozenWalls = walls.slice();
  for (let i = 0; i < neutralStartPositions.length; i++) {
    frozenWalls[neutralStartPositions[i]] = 1;
  }
  if (solvableWithinOpt(frozenWalls)) return false;

  return true;
}

interface BestCandidate {
  walls: number[];
  startArr: number[];
  goalArr: number[];
  opt: number;
  solution: string;
  score: number;
  inRange: boolean;
  distFromRange: number;
}

/**
 * On-the-fly exact-optimal random level generator.
 * Uses bounded forward BFS with canonical goal-state tracking so every candidate
 * comes with a mathematically verified exact optimal solution length.
 */
export function generateCustomLevel(
  rawParams: CustomGenParams,
  options?: { seed?: number; timeBudgetMs?: number; minAcceptableOpt?: number }
): CustomGenResult {
  const t0 = performance.now();
  const params = normalizeCustomParams(rawParams);
  const [targetMin, targetMax] = getTargetLengthRange(params);
  const minAcceptableOpt = options?.minAcceptableOpt ?? 3;
  const { mode, size, numPawns, numColors, numNeutral } = params;
  const totalPawns = numPawns + numNeutral;
  const nCells = size * size;
  const bits = size <= 5 ? 5 : 6;
  const cellMask = (1 << bits) - 1;
  const coloredMask = (1 << (bits * numPawns)) - 1;

  const { colors, coloredGroups, allGroups } = buildPawnColorLayout(numPawns, numColors, numNeutral);
  const seed = options?.seed ?? ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
  const rng = createRng(seed);
  const timeBudgetMs = options?.timeBudgetMs ?? 900;

  // Tune per-board state budget so each attempt stays fast (~5-20ms) and covers enough depth.
  const maxStatesPerBoard = mode === 'ice' ? 28000 : totalPawns <= 3 ? 28000 : 22000;
  const bfsMaxDepth = Math.min(24, Math.max(targetMax, params.lengthPreset === 'exact' ? targetMax : targetMax + 1));

  const walls = new Uint8Array(nCells);
  const occ = new Uint8Array(nCells);
  const order = new Array<number>(totalPawns);
  const tmp = new Array<number>(totalPawns);
  const uArr = new Array<number>(totalPawns);
  const nxt = new Array<number>(totalPawns);
  const goalTmp = new Array<number>(totalPawns);
  const openCells: number[] = [];

  const greatScoreThreshold = 55 + (targetMax >= 5 ? 20 : 0) + (numNeutral > 0 ? 22 : 0);
  const goodScoreThreshold = greatScoreThreshold - 20;

  let best: BestCandidate | null = null;
  let attempts = 0;

  while (attempts < 180) {
    const elapsed = performance.now() - t0;
    if (attempts >= 3 && elapsed >= timeBudgetMs) break;
    if (best && best.inRange && best.score >= greatScoreThreshold && attempts >= 3) break;
    if (best && best.inRange && best.score >= goodScoreThreshold && elapsed >= 220) break;
    attempts++;

    // 1. Place random walls with connectedness check.
    walls.fill(0);
    const minWalls =
      numPawns === 1
        ? Math.max(1, Math.floor(nCells * (mode === 'ice' ? 0.14 : 0.2)))
        : Math.max(1, Math.floor(nCells * (mode === 'ice' ? 0.1 : 0.14)));
    const maxWallsCap = Math.max(
      minWalls,
      Math.min(
        nCells - totalPawns - 3,
        Math.floor(nCells * (numPawns === 1 ? (mode === 'ice' ? 0.32 : 0.38) : mode === 'ice' ? 0.28 : 0.3))
      )
    );
    const nWalls = randInt(rng, minWalls, maxWallsCap);

    let placed = 0;
    let wallTries = 0;
    while (placed < nWalls && wallTries < nCells * 4) {
      wallTries++;
      const cell = randInt(rng, 0, nCells - 1);
      if (walls[cell]) continue;
      walls[cell] = 1;
      placed++;
    }

    const openCount = nCells - placed;
    if (openCount < totalPawns + 2) continue;
    if (!isConnectedOpen(walls, size, openCount)) continue;

    // 2. Place starting pawns on distinct open cells.
    openCells.length = 0;
    for (let i = 0; i < nCells; i++) {
      if (!walls[i]) openCells.push(i);
    }
    // Partial Fisher-Yates shuffle for totalPawns starting positions.
    const startArr = new Array<number>(totalPawns);
    for (let i = 0; i < totalPawns; i++) {
      const j = randInt(rng, i, openCells.length - 1);
      const pick = openCells[j];
      openCells[j] = openCells[i];
      openCells[i] = pick;
      startArr[i] = pick;
    }

    const startKey = packArr(startArr, allGroups, bits, tmp);
    unpackArr(startKey, totalPawns, bits, cellMask, startArr);

    // 3. Exact layer-by-layer forward BFS from startKey.
    const dist = new Map<number, number>([[startKey, 0]]);
    const optPaths = new Map<number, number>([[startKey, 1]]);
    const parentKey = new Map<number, number>([[startKey, -1]]);
    const parentDir = new Map<number, number>([[startKey, -1]]);

    const goalBestDepth = new Map<number, number>([[startKey & coloredMask, 0]]);
    const goalOptPaths = new Map<number, number>([[startKey & coloredMask, 1]]);
    const goalRepState = new Map<number, number>([[startKey & coloredMask, startKey]]);

    let frontier: number[] = [startKey];
    let completedDepth = 0;
    let capped = false;

    for (let d = 0; d < bfsMaxDepth && frontier.length > 0; d++) {
      const nextFrontier: number[] = [];
      for (let fi = 0; fi < frontier.length; fi++) {
        const u = frontier[fi];
        const uPaths = optPaths.get(u)!;
        unpackArr(u, totalPawns, bits, cellMask, uArr);

        for (let dirIdx = 0; dirIdx < 4; dirIdx++) {
          stepStateArr(uArr, totalPawns, size, walls, mode, dirIdx, order, occ, nxt);
          const v = packArr(nxt, allGroups, bits, tmp);
          if (v === u) continue;

          const prevD = dist.get(v);
          if (prevD === undefined) {
            if (dist.size >= maxStatesPerBoard) {
              capped = true;
              break;
            }
            dist.set(v, d + 1);
            optPaths.set(v, uPaths);
            parentKey.set(v, u);
            parentDir.set(v, dirIdx);
            nextFrontier.push(v);
          } else if (prevD === d + 1) {
            const curP = optPaths.get(v)!;
            if (curP < 8) optPaths.set(v, Math.min(8, curP + uPaths));
          }
        }
        if (capped) break;
      }
      if (capped) break;

      completedDepth = d + 1;
      for (let ni = 0; ni < nextFrontier.length; ni++) {
        const v = nextFrontier[ni];
        const gKey = v & coloredMask;
        const gPrev = goalBestDepth.get(gKey);
        const vPaths = optPaths.get(v)!;
        if (gPrev === undefined) {
          goalBestDepth.set(gKey, completedDepth);
          goalOptPaths.set(gKey, vPaths);
          goalRepState.set(gKey, v);
        } else if (gPrev === completedDepth) {
          const curGP = goalOptPaths.get(gKey)!;
          if (curGP < 8) goalOptPaths.set(gKey, Math.min(8, curGP + vPaths));
        }
      }
      frontier = nextFrontier;
    }

    if (completedDepth < minAcceptableOpt) continue;

    // 4. Collect and score candidate goals from this board.
    const boardCandidates: { gKey: number; opt: number; paths: number; rep: number; inRange: boolean; distFromRange: number; quickScore: number }[] = [];

    for (const [gKey, opt] of goalBestDepth.entries()) {
      if (opt < minAcceptableOpt || opt > completedDepth) continue;
      const inRange = opt >= targetMin && opt <= targetMax;
      const distFromRange = inRange ? 0 : opt < targetMin ? targetMin - opt : opt - targetMax;
      // If we already have an in-range candidate, skip out-of-range ones immediately.
      if (best?.inRange && !inRange) continue;
      if (best && !best.inRange && distFromRange > best.distFromRange) continue;

      const rep = goalRepState.get(gKey)!;
      unpackArr(rep, totalPawns, bits, cellMask, goalTmp);

      // Reject boards where too many colored pawns start already sitting on their goals.
      let onGoalAtStart = 0;
      for (const [l, r] of coloredGroups) {
        for (let i = l; i < r; i++) {
          for (let j = l; j < r; j++) {
            if (startArr[i] === goalTmp[j]) {
              onGoalAtStart++;
              break;
            }
          }
        }
      }
      if (numPawns >= 2 && onGoalAtStart > Math.floor((numPawns - 1) / 2)) continue;

      const paths = goalOptPaths.get(gKey)!;
      let quickScore = 0;
      if (paths === 1) quickScore += 45;
      else if (paths === 2) quickScore += 32;
      else if (paths <= 4) quickScore += 18;
      else quickScore += 5;

      // Prefer zero pawns already seated at start.
      quickScore += (numPawns - onGoalAtStart) * 5;

      // Prefer non-trivial depth relative to naive Manhattan distance.
      let maxManh = 0;
      for (const [l, r] of coloredGroups) {
        for (let i = l; i < r; i++) {
          let bestM = 99;
          const sr = Math.floor(startArr[i] / size);
          const sc = startArr[i] % size;
          for (let j = l; j < r; j++) {
            const m = Math.abs(sr - Math.floor(goalTmp[j] / size)) + Math.abs(sc - (goalTmp[j] % size));
            if (m < bestM) bestM = m;
          }
          if (bestM > maxManh) maxManh = bestM;
        }
      }
      if (opt > maxManh) quickScore += Math.min(20, (opt - maxManh) * 4);
      if (inRange) quickScore += 10;

      // Small tie-breaking jitter so consecutive generations vary cleanly.
      quickScore += rng() * 3;

      boardCandidates.push({ gKey, opt, paths, rep, inRange, distFromRange, quickScore });
    }

    if (boardCandidates.length === 0) continue;
    boardCandidates.sort((a, b) => a.distFromRange - b.distFromRange || b.quickScore - a.quickScore);

    // Evaluate the top few candidates with anti-greedy + neutral-essentiality checks.
    const evalLimit = Math.min(6, boardCandidates.length);
    for (let ci = 0; ci < evalLimit; ci++) {
      const cand = boardCandidates[ci];
      unpackArr(cand.rep, totalPawns, bits, cellMask, goalTmp);
      const goalArr = goalTmp.slice(0, numPawns);

      let score = cand.quickScore;
      if (cand.opt >= 5) {
        const greedy = isGreedySolvable(
          startArr,
          goalArr,
          numPawns,
          coloredGroups,
          allGroups,
          size,
          walls,
          mode,
          bits,
          coloredMask,
          cand.gKey,
          cand.opt + 1
        );
        if (greedy) {
          score -= 35;
        } else {
          score += 22;
        }
      }

      if (numNeutral > 0) {
        const essential = isNeutralEssential(
          startArr.slice(0, numPawns),
          startArr.slice(numPawns),
          cand.gKey,
          coloredGroups,
          size,
          walls,
          mode,
          bits,
          cand.opt
        );
        if (!essential) {
          score -= 55;
        } else {
          score += 25;
        }
      }

      const isBetter =
        !best ||
        (cand.inRange && !best.inRange) ||
        (cand.inRange === best.inRange && cand.distFromRange < best.distFromRange) ||
        (cand.inRange === best.inRange && cand.distFromRange === best.distFromRange && score > best.score);

      if (isBetter) {
        // Reconstruct exact solution string.
        const dirs: Direction[] = [];
        let cur = cand.rep;
        while (cur !== startKey) {
          const dIdx = parentDir.get(cur)!;
          dirs.push(DIR_CHAR[dIdx]);
          cur = parentKey.get(cur)!;
        }
        dirs.reverse();

        const wallList: number[] = [];
        for (let i = 0; i < nCells; i++) {
          if (walls[i]) wallList.push(i);
        }
        best = {
          walls: wallList,
          startArr: startArr.slice(),
          goalArr,
          opt: cand.opt,
          solution: dirs.join(''),
          score,
          inRange: cand.inRange,
          distFromRange: cand.distFromRange,
        };
      }
    }
  }

  if (!best) {
    if (minAcceptableOpt > 1) {
      return generateCustomLevel(params, {
        seed: (seed + 1337) >>> 0,
        timeBudgetMs: 400,
        minAcceptableOpt: 1,
      });
    }
    throw new Error('Could not generate a solvable puzzle for these settings.');
  }

  const level: LevelData = {
    id: 1,
    size,
    opt: best.opt,
    solution: best.solution,
    walls: best.walls,
    pawns: best.startArr.map((pos, idx) => [colors[idx], pos] as [number, number]),
    goals: best.goalArr.map((pos, idx) => [colors[idx], pos] as [number, number]),
  };

  return {
    level,
    mode,
    exactMatch: best.inRange,
    attempts,
    elapsedMs: Math.round(performance.now() - t0),
  };
}
