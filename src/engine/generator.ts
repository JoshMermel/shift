import { ALL_DIRECTIONS, createInitialPawns, sortOrderInPlace, stepLevel } from './game';
import type { Biome, CustomGenParams, CustomGenResult, Direction, GameMode, LevelData } from './types';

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

export function maxTotalPawnsForParams(
  params: Pick<CustomGenParams, 'size' | 'vines' | 'cracked' | 'pads' | 'currents' | 'boulder' | 'crowded'>
): number {
  const size = Math.max(3, Math.min(7, Math.round(params.size)));
  if (params.crowded) return params.vines ? 3 : 2;
  if (size <= 3) return 4;
  const bits = size <= 5 ? 5 : 6;
  const extraBits = params.boulder ? bits : params.cracked || params.pads ? 3 : 0;
  const slots = Math.floor((30 - extraBits) / bits);
  const rawMax = slots + (params.vines ? 1 : 0);
  return Math.min(maxTotalPawnsForSize(size), rawMax);
}

export function customBiomesForParams(params: CustomGenParams): Biome[] {
  const list: Biome[] = [];
  if (params.crowded) {
    list.push('hive');
    if (params.vines) list.push('forest');
    if (params.mode === 'ice') list.push('ice');
    else if (params.mode === 'lunar') list.push('lunar');
    return list;
  }
  if (params.mode === 'ice') list.push('ice');
  else if (params.mode === 'lunar') list.push('lunar');
  if (params.boulder) list.push('mines');
  if (params.currents) list.push('tidepool');
  if (params.pads) list.push('swamp');
  if (params.vines) list.push('forest');
  if (params.numNeutral > 0) list.push('desert');
  if (params.cracked) list.push('temple');
  return list.length > 0 ? list : ['caves'];
}

export function normalizeCustomParams(raw: CustomGenParams): CustomGenParams {
  const mode: GameMode = raw.mode === 'ice' ? 'ice' : raw.mode === 'lunar' ? 'lunar' : 'classic';
  const size = Math.max(3, Math.min(7, Math.round(raw.size)));

  let crowded = size >= 4 && size <= 5 && Boolean(raw.crowded);
  let vines = size >= 4 && Boolean(raw.vines);
  let cracked = !crowded && size >= 4 && Boolean(raw.cracked);
  let pads = !crowded && size >= 4 && Boolean(raw.pads);
  let currents = !crowded && size >= 4 && Boolean(raw.currents);
  let boulder = !crowded && size >= 4 && Boolean(raw.boulder);

  // Enforce gimmick compatibility families:
  // - Family A: Vines + Bricks (Overgrown Ruins)
  // - Family B: Lily Pads (standalone)
  // - Family C: Currents + Boulder (River Quarry)
  // - Family D: Crowded Hive + optional Vines (Tangled Hive, 4x4-5x5)
  // All families combine freely with Classic, Lunar, and Ice.
  if (boulder || currents) {
    pads = false;
    vines = false;
    cracked = false;
    crowded = false;
  } else if (pads) {
    vines = false;
    cracked = false;
    crowded = false;
  }

  const maxTotal = maxTotalPawnsForParams({ size, vines, cracked, pads, currents, boulder, crowded });
  const minPawns = vines ? 2 : 1;
  const numPawns = Math.max(minPawns, Math.min(Math.min(5, maxTotal), Math.round(raw.numPawns)));
  const numColors = Math.max(1, Math.min(Math.min(5, numPawns), Math.round(raw.numColors)));
  const maxNeutral = crowded ? 0 : Math.min(2, Math.max(0, maxTotal - numPawns));
  const numNeutral = Math.max(0, Math.min(maxNeutral, Math.round(raw.numNeutral)));
  const lengthPreset =
    raw.lengthPreset === 'short' ||
    raw.lengthPreset === 'medium' ||
    raw.lengthPreset === 'long' ||
    raw.lengthPreset === 'exact'
      ? raw.lengthPreset
      : 'medium';
  const exactLength = Math.max(3, Math.min(24, Math.round(raw.exactLength || 10)));
  return {
    mode,
    size,
    numPawns,
    numColors,
    numNeutral,
    lengthPreset,
    exactLength,
    vines,
    cracked,
    pads,
    currents,
    boulder,
    crowded,
  };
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
  if (mode === 'ice' || mode === 'lunar') {
    const stepCap = mode === 'lunar' ? 2 : size;
    for (let k = 0; k < nPawns; k++) {
      const i = order[k];
      let r = Math.floor(arr[i] / size);
      let c = arr[i] % size;
      for (let step = 0; step < stepCap; step++) {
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
 * Exact-optimal random level generator for gimmick modes (Vines, Bricks, Pads,
 * Currents, Boulder, and their supported hybrids + Ice + Neutral ○).
 */
function generateGimmickLevel(
  params: CustomGenParams,
  options?: { seed?: number; timeBudgetMs?: number; minAcceptableOpt?: number }
): CustomGenResult {
  const t0 = performance.now();
  const [targetMin, targetMax] = getTargetLengthRange(params);
  const minAcceptableOpt = options?.minAcceptableOpt ?? 3;
  const { mode, size, numPawns, numColors, numNeutral } = params;
  const useVines = Boolean(params.vines);
  const useCracked = Boolean(params.cracked);
  const usePads = Boolean(params.pads);
  const useCurrents = Boolean(params.currents);
  const useBoulder = Boolean(params.boulder);

  const totalPawns = numPawns + numNeutral;
  const nCells = size * size;
  const bits = size <= 5 ? 5 : 6;
  const cellMask = (1 << bits) - 1;
  const coloredMask = (1 << (bits * numPawns)) - 1;

  const { colors, coloredGroups, allGroups } = buildPawnColorLayout(numPawns, numColors, numNeutral);
  // For vines, unit 0 is linked pair [0, 1]; units 1..nUnits-1 are singletons 2..totalPawns-1.
  const nUnits = useVines ? totalPawns - 1 : totalPawns;
  const unlinkedGroups: [number, number][] = [];
  if (useVines) {
    for (const [l, r] of allGroups) {
      const nl = Math.max(l, 2);
      if (r - nl >= 2) unlinkedGroups.push([nl - 1, r - 1]);
    }
  }
  const extraShift = bits * nUnits;

  const seed = options?.seed ?? ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
  const rng = createRng(seed);
  const timeBudgetMs = options?.timeBudgetMs ?? 1000;
  const maxStatesPerBoard = mode === 'ice' ? 24000 : totalPawns <= 3 ? 24000 : 18000;
  const bfsMaxDepth = Math.min(24, Math.max(targetMax, params.lengthPreset === 'exact' ? targetMax : targetMax + 1));

  const walls = new Uint8Array(nCells);
  const blockedStart = new Uint8Array(nCells);
  const forbiddenGoal = new Uint8Array(nCells);
  const crackedIdxAt = new Int8Array(nCells);
  const padIdxAt = new Int8Array(nCells);
  const hasCurr = new Uint8Array(nCells);
  const currDr = new Int8Array(nCells);
  const currDc = new Int8Array(nCells);

  const occ = new Uint8Array(nCells);
  const statOcc = new Uint8Array(nCells);
  const tCount = new Uint8Array(nCells);
  const order = new Array<number>(totalPawns);
  const tmp = new Array<number>(totalPawns);
  const goalTmp = new Array<number>(numPawns);
  const coloredBuf = new Array<number>(numPawns);
  const uSlots = new Array<number>(nUnits);
  const nxtSlots = new Array<number>(nUnits);
  const posBuf = new Int16Array(totalPawns);
  const canMoveUnit = new Uint8Array(nUnits);
  const totalEnt = totalPawns + (useBoulder ? 1 : 0);
  const midEnt = new Array<number>(totalEnt);
  const targetEnt = new Array<number>(totalEnt);
  const canDrift = new Uint8Array(totalEnt);
  const openCells: number[] = [];

  interface BestGimmickCandidate {
    level: LevelData;
    score: number;
    inRange: boolean;
    distFromRange: number;
  }

  let best: BestGimmickCandidate | null = null;
  let attempts = 0;
  const greatScoreThreshold = 78 + (numNeutral > 0 ? 12 : 0);
  const goodScoreThreshold = greatScoreThreshold - 18;

  const packNonLinked = (arr: number[], extra: number): number => {
    return packArr(arr, allGroups, bits, tmp) | (extra << extraShift);
  };

  const packLinked = (anchors: number[], cmask: number): number => {
    for (let i = 0; i < nUnits; i++) tmp[i] = anchors[i];
    for (let g = 0; g < unlinkedGroups.length; g++) {
      const [l, r] = unlinkedGroups[g];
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
    let key = cmask << extraShift;
    for (let i = 0; i < nUnits; i++) key |= tmp[i] << (bits * i);
    return key;
  };

  const unpackSlots = (key: number, out: number[]): void => {
    for (let i = 0; i < nUnits; i++) out[i] = (key >>> (bits * i)) & cellMask;
  };

  while (attempts < 200) {
    const elapsed = performance.now() - t0;
    if (attempts >= 3 && elapsed >= timeBudgetMs) break;
    if (best && best.inRange && best.score >= greatScoreThreshold && attempts >= 3) break;
    if (best && best.inRange && best.score >= goodScoreThreshold && elapsed >= 260) break;
    attempts++;

    // 1. Place random connected walls (slightly sparser when terrain gimmicks share the board).
    walls.fill(0);
    const minWallFrac = useCracked || usePads || useBoulder ? 0.08 : mode === 'ice' ? 0.1 : 0.14;
    const maxWallFrac = useCracked || usePads || useBoulder ? 0.22 : mode === 'ice' ? 0.26 : 0.28;
    const minWalls = Math.max(1, Math.floor(nCells * minWallFrac));
    const maxWallsCap = Math.max(minWalls, Math.min(nCells - totalPawns - 5, Math.floor(nCells * maxWallFrac)));
    const nWalls = randInt(rng, minWalls, maxWallsCap);

    let placedWalls = 0;
    let wallTries = 0;
    while (placedWalls < nWalls && wallTries < nCells * 4) {
      wallTries++;
      const cell = randInt(rng, 0, nCells - 1);
      if (walls[cell]) continue;
      walls[cell] = 1;
      placedWalls++;
    }

    const openCount = nCells - placedWalls;
    if (openCount < totalPawns + 4) continue;
    if (!isConnectedOpen(walls, size, openCount)) continue;

    // 2. Place board gimmick features.
    blockedStart.fill(0);
    forbiddenGoal.fill(0);
    crackedIdxAt.fill(-1);
    padIdxAt.fill(-1);
    hasCurr.fill(0);

    openCells.length = 0;
    for (let i = 0; i < nCells; i++) {
      if (!walls[i]) openCells.push(i);
    }
    const shuffleOpen = () => {
      for (let i = openCells.length - 1; i > 0; i--) {
        const j = randInt(rng, 0, i);
        const t = openCells[i];
        openCells[i] = openCells[j];
        openCells[j] = t;
      }
    };
    shuffleOpen();

    const crackedList: number[] = [];
    if (useCracked) {
      const kCracked = size >= 5 ? randInt(rng, 2, 3) : 2;
      for (let i = 0; i < openCells.length && crackedList.length < kCracked; i++) {
        const cell = openCells[i];
        const r = Math.floor(cell / size);
        const c = cell % size;
        let openNbrs = 0;
        for (let d = 0; d < 4; d++) {
          const nr = r + DIR_DELTA[d][0];
          const nc = c + DIR_DELTA[d][1];
          if (nr >= 0 && nr < size && nc >= 0 && nc < size && !walls[nr * size + nc]) openNbrs++;
        }
        if (openNbrs < 2) continue;
        crackedIdxAt[cell] = crackedList.length;
        crackedList.push(cell);
        blockedStart[cell] = 1;
        forbiddenGoal[cell] = 1;
      }
      if (crackedList.length < 2) continue;
    }

    const padsList: number[] = [];
    if (usePads) {
      const kPads = size >= 5 ? randInt(rng, 2, 3) : 2;
      for (let i = 0; i < openCells.length && padsList.length < kPads; i++) {
        const cell = openCells[i];
        if (blockedStart[cell]) continue;
        padIdxAt[cell] = padsList.length;
        padsList.push(cell);
        blockedStart[cell] = 1;
        forbiddenGoal[cell] = 1;
      }
      if (padsList.length < 2) continue;
    }

    const currentsList: [number, Direction][] = [];
    if (useCurrents) {
      const kCurr = size >= 6 ? randInt(rng, 3, 5) : size === 5 ? randInt(rng, 2, 4) : randInt(rng, 2, 3);
      for (let i = 0; i < openCells.length && currentsList.length < kCurr; i++) {
        const cell = openCells[i];
        if (blockedStart[cell]) continue;
        const r = Math.floor(cell / size);
        const c = cell % size;
        const validDirs: number[] = [];
        for (let d = 0; d < 4; d++) {
          const nr = r + DIR_DELTA[d][0];
          const nc = c + DIR_DELTA[d][1];
          if (nr < 0 || nr >= size || nc < 0 || nc >= size || walls[nr * size + nc]) continue;
          // Enforce acyclic currents (DAG): reject any direction that forms a directed cycle
          let createsCycle = false;
          let walk = nr * size + nc;
          for (let steps = 0; steps < nCells && hasCurr[walk]; steps++) {
            const wr = Math.floor(walk / size) + currDr[walk];
            const wc = (walk % size) + currDc[walk];
            if (wr < 0 || wr >= size || wc < 0 || wc >= size) break;
            walk = wr * size + wc;
            if (walk === cell) {
              createsCycle = true;
              break;
            }
          }
          if (!createsCycle) validDirs.push(d);
        }
        if (validDirs.length === 0) continue;
        const dPick = validDirs[randInt(rng, 0, validDirs.length - 1)];
        hasCurr[cell] = 1;
        currDr[cell] = DIR_DELTA[dPick][0];
        currDc[cell] = DIR_DELTA[dPick][1];
        currentsList.push([cell, DIR_CHAR[dPick]]);
        blockedStart[cell] = 1;
        forbiddenGoal[cell] = 1;
      }
      if (currentsList.length < 2) continue;
    }

    let startBoulder = -1;
    if (useBoulder) {
      for (let i = 0; i < openCells.length; i++) {
        const cell = openCells[i];
        if (blockedStart[cell]) continue;
        const r = Math.floor(cell / size);
        const c = cell % size;
        const hFree =
          c > 0 && c < size - 1 && !walls[r * size + (c - 1)] && !walls[r * size + (c + 1)];
        const vFree =
          r > 0 && r < size - 1 && !walls[(r - 1) * size + c] && !walls[(r + 1) * size + c];
        if (!hFree && !vFree) continue;
        startBoulder = cell;
        blockedStart[cell] = 1;
        break;
      }
      if (startBoulder < 0) continue;
    }

    // 3. Place starting dots on valid open cells.
    const freeStart: number[] = [];
    for (let i = 0; i < openCells.length; i++) {
      const cell = openCells[i];
      if (!blockedStart[cell]) freeStart.push(cell);
    }
    if (freeStart.length < totalPawns) continue;

    const startPawns = new Array<number>(totalPawns);
    let linkDr = 0;
    let linkDc = 0;
    if (useVines) {
      const freeSet = new Uint8Array(nCells);
      for (let i = 0; i < freeStart.length; i++) freeSet[freeStart[i]] = 1;
      const adjPairs: [number, number, number, number][] = [];
      for (let i = 0; i < freeStart.length; i++) {
        const a = freeStart[i];
        const r = Math.floor(a / size);
        const c = a % size;
        if (c + 1 < size && freeSet[a + 1]) adjPairs.push([a, a + 1, 0, 1]);
        if (r + 1 < size && freeSet[a + size]) adjPairs.push([a, a + size, 1, 0]);
      }
      if (adjPairs.length === 0) continue;
      const [p0, p1, dr, dc] = adjPairs[randInt(rng, 0, adjPairs.length - 1)];
      startPawns[0] = p0;
      startPawns[1] = p1;
      linkDr = dr;
      linkDc = dc;
      let idx = 2;
      for (let i = 0; i < freeStart.length && idx < totalPawns; i++) {
        const c = freeStart[i];
        if (c === p0 || c === p1) continue;
        startPawns[idx++] = c;
      }
      if (idx < totalPawns) continue;
    } else {
      for (let i = 0; i < totalPawns; i++) startPawns[i] = freeStart[i];
    }

    // Helper: compute canonical goal key (colored dots only) from a packed state key.
    const goalKeyFromState = (key: number): number => {
      if (!useVines) return key & coloredMask;
      unpackSlots(key, uSlots);
      const a0 = uSlots[0];
      posBuf[0] = a0;
      posBuf[1] = (Math.floor(a0 / size) + linkDr) * size + (a0 % size) + linkDc;
      for (let u = 1; u < nUnits; u++) posBuf[u + 1] = uSlots[u];
      for (let i = 0; i < numPawns; i++) coloredBuf[i] = posBuf[i];
      return packArr(coloredBuf, coloredGroups, bits, goalTmp);
    };

    // Exact transition matching stepLevel.
    const stepPacked = (key: number, dirIdx: number): number => {
      const [dr, dc] = DIR_DELTA[dirIdx];
      unpackSlots(key, uSlots);

      if (useVines) {
        const stepOffset = dr * size + dc;
        const cmask = useCracked ? key >>> extraShift : 0;
        let brokenBits = 0;
        const a0 = uSlots[0];
        posBuf[0] = a0;
        posBuf[1] = (Math.floor(a0 / size) + linkDr) * size + (a0 % size) + linkDc;
        for (let u = 1; u < nUnits; u++) posBuf[u + 1] = uSlots[u];
        for (let u = 0; u < nUnits; u++) nxtSlots[u] = uSlots[u];

        const maxTicks = mode === 'ice' ? size - 1 : mode === 'lunar' ? 2 : 1;
        for (let tick = 0; tick < maxTicks; tick++) {
          canMoveUnit.fill(1);
          // Unit 0: linked pair [0, 1]
          for (let k = 0; k < 2; k++) {
            const p = posBuf[k];
            const nr = Math.floor(p / size) + dr;
            const nc = (p % size) + dc;
            if (nr < 0 || nr >= size || nc < 0 || nc >= size) {
              canMoveUnit[0] = 0;
              break;
            }
            const np = nr * size + nc;
            const ci = useCracked ? crackedIdxAt[np] : -1;
            if (ci >= 0 && ((cmask >>> ci) & 1)) {
              brokenBits |= 1 << ci;
              canMoveUnit[0] = 0;
            } else if (walls[np]) {
              canMoveUnit[0] = 0;
            }
          }
          // Singletons: units 1..nUnits-1
          for (let u = 1; u < nUnits; u++) {
            const p = posBuf[u + 1];
            const nr = Math.floor(p / size) + dr;
            const nc = (p % size) + dc;
            if (nr < 0 || nr >= size || nc < 0 || nc >= size) {
              canMoveUnit[u] = 0;
              continue;
            }
            const np = nr * size + nc;
            const ci = useCracked ? crackedIdxAt[np] : -1;
            if (ci >= 0 && ((cmask >>> ci) & 1)) {
              brokenBits |= 1 << ci;
              canMoveUnit[u] = 0;
            } else if (walls[np]) {
              canMoveUnit[u] = 0;
            }
          }

          let changed = true;
          while (changed) {
            changed = false;
            statOcc.fill(0);
            if (!canMoveUnit[0]) {
              statOcc[posBuf[0]] = 1;
              statOcc[posBuf[1]] = 1;
            }
            for (let u = 1; u < nUnits; u++) {
              if (!canMoveUnit[u]) statOcc[posBuf[u + 1]] = 1;
            }
            if (canMoveUnit[0]) {
              if (statOcc[posBuf[0] + stepOffset] || statOcc[posBuf[1] + stepOffset]) {
                canMoveUnit[0] = 0;
                changed = true;
              }
            }
            for (let u = 1; u < nUnits; u++) {
              if (canMoveUnit[u] && statOcc[posBuf[u + 1] + stepOffset]) {
                canMoveUnit[u] = 0;
                changed = true;
              }
            }
          }

          let anyMoved = false;
          if (canMoveUnit[0]) {
            anyMoved = true;
            posBuf[0] += stepOffset;
            posBuf[1] += stepOffset;
            nxtSlots[0] += stepOffset;
          }
          for (let u = 1; u < nUnits; u++) {
            if (!canMoveUnit[u]) continue;
            anyMoved = true;
            posBuf[u + 1] += stepOffset;
            nxtSlots[u] += stepOffset;
          }
          if (!anyMoved) break;
        }
        return packLinked(nxtSlots, cmask & ~brokenBits);
      }

      if (useCracked) {
        const cmask = key >>> extraShift;
        sortOrderInPlace(order, uSlots, size, dr, dc);
        occ.fill(0);
        let brokenBits = 0;
        for (let k = 0; k < totalPawns; k++) {
          const i = order[k];
          let r = Math.floor(uSlots[i] / size);
          let c = uSlots[i] % size;
          if (mode === 'ice' || mode === 'lunar') {
            const stepCap = mode === 'lunar' ? 2 : size;
            for (let step = 0; step < stepCap; step++) {
              const nr = r + dr;
              const nc = c + dc;
              if (nr < 0 || nr >= size || nc < 0 || nc >= size) break;
              const np = nr * size + nc;
              const ci = crackedIdxAt[np];
              if (ci >= 0 && ((cmask >>> ci) & 1)) {
                brokenBits |= 1 << ci;
                break;
              }
              if (walls[np] || occ[np]) break;
              r = nr;
              c = nc;
            }
          } else {
            const nr = r + dr;
            const nc = c + dc;
            if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
              const np = nr * size + nc;
              const ci = crackedIdxAt[np];
              if (ci >= 0 && ((cmask >>> ci) & 1)) {
                brokenBits |= 1 << ci;
              } else if (!walls[np] && !occ[np]) {
                r = nr;
                c = nc;
              }
            }
          }
          const fp = r * size + c;
          occ[fp] = 1;
          nxtSlots[i] = fp;
        }
        return packNonLinked(nxtSlots, cmask & ~brokenBits);
      }

      if (usePads) {
        const pmask = key >>> extraShift;
        sortOrderInPlace(order, uSlots, size, dr, dc);
        occ.fill(0);
        let touchedBits = 0;
        for (let k = 0; k < totalPawns; k++) {
          const i = order[k];
          let r = Math.floor(uSlots[i] / size);
          let c = uSlots[i] % size;
          if (mode === 'ice' || mode === 'lunar') {
            const stepCap = mode === 'lunar' ? 2 : size;
            for (let step = 0; step < stepCap; step++) {
              const nr = r + dr;
              const nc = c + dc;
              if (nr < 0 || nr >= size || nc < 0 || nc >= size) break;
              const np = nr * size + nc;
              const pi = padIdxAt[np];
              const sunk = pi >= 0 && ((pmask >>> pi) & 1) === 0;
              if (walls[np] || sunk || occ[np]) break;
              const cur = r * size + c;
              const cpi = padIdxAt[cur];
              if (cpi >= 0 && ((pmask >>> cpi) & 1) === 1) touchedBits |= 1 << cpi;
              r = nr;
              c = nc;
            }
          } else {
            const nr = r + dr;
            const nc = c + dc;
            if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
              const np = nr * size + nc;
              const pi = padIdxAt[np];
              const sunk = pi >= 0 && ((pmask >>> pi) & 1) === 0;
              if (!walls[np] && !sunk && !occ[np]) {
                const cur = r * size + c;
                const cpi = padIdxAt[cur];
                if (cpi >= 0 && ((pmask >>> cpi) & 1) === 1) touchedBits |= 1 << cpi;
                r = nr;
                c = nc;
              }
            }
          }
          const fp = r * size + c;
          occ[fp] = 1;
          nxtSlots[i] = fp;
        }
        for (let j = 0; j < padsList.length; j++) {
          if (occ[padsList[j]]) touchedBits &= ~(1 << j);
        }
        return packNonLinked(nxtSlots, pmask & ~touchedBits);
      }

      // Currents, Boulder, or Boulder + Currents
      let bpos = useBoulder ? (key >>> extraShift) & cellMask : -1;
      let bMoved = false;
      sortOrderInPlace(order, uSlots, size, dr, dc);
      occ.fill(0);
      for (let k = 0; k < totalPawns; k++) {
        const i = order[k];
        let r = Math.floor(uSlots[i] / size);
        let c = uSlots[i] % size;
        if (mode === 'ice' || mode === 'lunar') {
          const stepCap = mode === 'lunar' ? 2 : size;
          for (let step = 0; step < stepCap; step++) {
            const nr = r + dr;
            const nc = c + dc;
            if (nr < 0 || nr >= size || nc < 0 || nc >= size) break;
            const np = nr * size + nc;
            if (walls[np] || occ[np]) break;
            if (useBoulder && np === bpos) {
              const br = nr + dr;
              const bc = nc + dc;
              if (!bMoved && br >= 0 && br < size && bc >= 0 && bc < size) {
                const bnp = br * size + bc;
                if (!walls[bnp] && !occ[bnp]) {
                  bpos = bnp;
                  bMoved = true;
                  r = nr;
                  c = nc;
                }
              }
              break;
            }
            r = nr;
            c = nc;
          }
        } else {
          const nr = r + dr;
          const nc = c + dc;
          if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
            const np = nr * size + nc;
            if (!walls[np] && !occ[np]) {
              if (useBoulder && np === bpos) {
                const br = nr + dr;
                const bc = nc + dc;
                if (!bMoved && br >= 0 && br < size && bc >= 0 && bc < size) {
                  const bnp = br * size + bc;
                  if (!walls[bnp] && !occ[bnp]) {
                    bpos = bnp;
                    bMoved = true;
                    r = nr;
                    c = nc;
                  }
                }
              } else {
                r = nr;
                c = nc;
              }
            }
          }
        }
        const fp = r * size + c;
        occ[fp] = 1;
        midEnt[i] = fp;
      }
      if (useBoulder) midEnt[totalPawns] = bpos;

      if (useCurrents) {
        for (let tick = 0; tick < nCells; tick++) {
          for (let i = 0; i < totalEnt; i++) {
            const mp = midEnt[i];
            if (!hasCurr[mp]) {
              targetEnt[i] = mp;
              canDrift[i] = 0;
            } else {
              const nr = Math.floor(mp / size) + currDr[mp];
              const nc = (mp % size) + currDc[mp];
              if (nr < 0 || nr >= size || nc < 0 || nc >= size || walls[nr * size + nc]) {
                targetEnt[i] = mp;
                canDrift[i] = 0;
              } else {
                targetEnt[i] = nr * size + nc;
                canDrift[i] = 1;
              }
            }
          }
          let changed = true;
          while (changed) {
            changed = false;
            statOcc.fill(0);
            tCount.fill(0);
            for (let i = 0; i < totalEnt; i++) {
              if (!canDrift[i]) statOcc[midEnt[i]] = 1;
              else tCount[targetEnt[i]]++;
            }
            for (let i = 0; i < totalEnt; i++) {
              if (!canDrift[i]) continue;
              for (let j = i + 1; j < totalEnt; j++) {
                if (canDrift[j] && targetEnt[i] === midEnt[j] && targetEnt[j] === midEnt[i]) {
                  canDrift[i] = 0;
                  canDrift[j] = 0;
                  changed = true;
                }
              }
            }
            if (changed) continue;
            for (let i = 0; i < totalEnt; i++) {
              if (!canDrift[i]) continue;
              if (statOcc[targetEnt[i]] || tCount[targetEnt[i]] > 1) {
                canDrift[i] = 0;
                changed = true;
              }
            }
          }
          let anyMoved = false;
          for (let i = 0; i < totalEnt; i++) {
            if (canDrift[i]) {
              midEnt[i] = targetEnt[i];
              anyMoved = true;
            }
          }
          if (!anyMoved) break;
        }
        for (let i = 0; i < totalPawns; i++) nxtSlots[i] = midEnt[i];
        if (useBoulder) bpos = midEnt[totalPawns];
      } else {
        for (let i = 0; i < totalPawns; i++) nxtSlots[i] = midEnt[i];
      }

      return packNonLinked(nxtSlots, useBoulder ? bpos : 0);
    };

    // Build initial state key.
    let startKey = 0;
    if (useVines) {
      const startAnchors = new Array<number>(nUnits);
      startAnchors[0] = startPawns[0];
      for (let u = 1; u < nUnits; u++) startAnchors[u] = startPawns[u + 1];
      const startCmask = useCracked ? (1 << crackedList.length) - 1 : 0;
      startKey = packLinked(startAnchors, startCmask);
    } else {
      const startExtra = useCracked
        ? (1 << crackedList.length) - 1
        : usePads
          ? (1 << padsList.length) - 1
          : useBoulder
            ? startBoulder
            : 0;
      startKey = packNonLinked(startPawns, startExtra);
      unpackSlots(startKey, startPawns);
    }

    const startGKey = goalKeyFromState(startKey);

    // 4. Exact layer-by-layer forward BFS.
    const dist = new Map<number, number>([[startKey, 0]]);
    const optPaths = new Map<number, number>([[startKey, 1]]);
    const parentKey = new Map<number, number>([[startKey, -1]]);
    const parentDir = new Map<number, number>([[startKey, -1]]);

    const goalBestDepth = new Map<number, number>([[startGKey, 0]]);
    const goalOptPaths = new Map<number, number>([[startGKey, 1]]);
    const goalRepState = new Map<number, number>([[startGKey, startKey]]);

    let frontier: number[] = [startKey];
    let completedDepth = 0;
    let capped = false;

    for (let d = 0; d < bfsMaxDepth && frontier.length > 0; d++) {
      const nextFrontier: number[] = [];
      for (let fi = 0; fi < frontier.length; fi++) {
        const u = frontier[fi];
        const uPaths = optPaths.get(u)!;
        for (let dirIdx = 0; dirIdx < 4; dirIdx++) {
          const v = stepPacked(u, dirIdx);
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
        const gKey = goalKeyFromState(v);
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

    // 5. Score candidate goals and verify exact gimmick usage with stepLevel.
    const boardCandidates: {
      gKey: number;
      opt: number;
      paths: number;
      rep: number;
      inRange: boolean;
      distFromRange: number;
      quickScore: number;
      goalArr: number[];
    }[] = [];

    for (const [gKey, opt] of goalBestDepth.entries()) {
      if (opt < minAcceptableOpt || opt > completedDepth) continue;
      const inRange = opt >= targetMin && opt <= targetMax;
      const distFromRange = inRange ? 0 : opt < targetMin ? targetMin - opt : opt - targetMax;
      if (best?.inRange && !inRange) continue;
      if (best && !best.inRange && distFromRange > best.distFromRange) continue;

      const rep = goalRepState.get(gKey)!;
      const goalArr = new Array<number>(numPawns);
      for (let i = 0; i < numPawns; i++) {
        goalArr[i] = (gKey >>> (bits * i)) & cellMask;
      }

      // Goals must sit on clean floor (never on bricks, lily pads, or water currents).
      let badGoal = false;
      for (let i = 0; i < numPawns; i++) {
        if (forbiddenGoal[goalArr[i]]) {
          badGoal = true;
          break;
        }
      }
      if (badGoal) continue;

      let onGoalAtStart = 0;
      for (const [l, r] of coloredGroups) {
        for (let i = l; i < r; i++) {
          for (let j = l; j < r; j++) {
            if (startPawns[i] === goalArr[j]) {
              onGoalAtStart++;
              break;
            }
          }
        }
      }
      if (numPawns >= 2 && onGoalAtStart > Math.floor((numPawns - 1) / 2)) continue;

      const paths = goalOptPaths.get(gKey)!;
      let quickScore = paths === 1 ? 45 : paths === 2 ? 32 : paths <= 4 ? 18 : 5;
      quickScore += (numPawns - onGoalAtStart) * 5;
      if (inRange) quickScore += 12;

      let maxManh = 0;
      for (const [l, r] of coloredGroups) {
        for (let i = l; i < r; i++) {
          let bestM = 99;
          const sr = Math.floor(startPawns[i] / size);
          const sc = startPawns[i] % size;
          for (let j = l; j < r; j++) {
            const m = Math.abs(sr - Math.floor(goalArr[j] / size)) + Math.abs(sc - (goalArr[j] % size));
            if (m < bestM) bestM = m;
          }
          if (bestM > maxManh) maxManh = bestM;
        }
      }
      if (opt > maxManh) quickScore += Math.min(20, (opt - maxManh) * 4);
      quickScore += rng() * 3;

      boardCandidates.push({ gKey, opt, paths, rep, inRange, distFromRange, quickScore, goalArr });
    }

    if (boardCandidates.length === 0) continue;
    boardCandidates.sort((a, b) => a.distFromRange - b.distFromRange || b.quickScore - a.quickScore);

    const wallList: number[] = [];
    for (let i = 0; i < nCells; i++) {
      if (walls[i]) wallList.push(i);
    }

    const evalLimit = Math.min(8, boardCandidates.length);
    for (let ci = 0; ci < evalLimit; ci++) {
      const cand = boardCandidates[ci];
      const dirs: Direction[] = [];
      let cur = cand.rep;
      while (cur !== startKey) {
        const dIdx = parentDir.get(cur)!;
        dirs.push(DIR_CHAR[dIdx]);
        cur = parentKey.get(cur)!;
      }
      dirs.reverse();
      if (dirs.length !== cand.opt) continue;

      const candLevel: LevelData = {
        id: 1,
        size,
        opt: cand.opt,
        solution: dirs.join(''),
        walls: wallList,
        pawns: startPawns.map((pos, idx) => [colors[idx], pos] as [number, number]),
        goals: cand.goalArr.map((pos, idx) => [colors[idx], pos] as [number, number]),
      };
      if (useVines) candLevel.links = [[0, 1]];
      if (useCracked) candLevel.cracked = crackedList.slice();
      if (usePads) candLevel.pads = padsList.slice();
      if (useCurrents) candLevel.currents = currentsList.slice();
      if (useBoulder) candLevel.boulders = [startBoulder];

      // Replay through the canonical stepLevel engine to confirm exact solve & gimmick engagement.
      let pawns = createInitialPawns(candLevel);
      let curCracked = candLevel.cracked ? candLevel.cracked.slice() : undefined;
      let curPads = candLevel.pads ? candLevel.pads.slice() : undefined;
      let curBoulders = candLevel.boulders ? candLevel.boulders.slice() : undefined;
      let brokenCount = 0;
      let sunkCount = 0;
      let driftCount = 0;
      let pushCount = 0;
      let linkMoved = false;
      let neutralMoved = false;
      let validReplay = true;

      for (let step = 0; step < dirs.length; step++) {
        const prev0 = pawns[0].pos;
        const out = stepLevel(candLevel, pawns, dirs[step], mode, curCracked, curPads, curBoulders);
        if (!out.changed) {
          validReplay = false;
          break;
        }
        if (out.brokenCracked) brokenCount += out.brokenCracked.length;
        if (out.sunkPads) sunkCount += out.sunkPads.length;
        if (out.driftedIds && out.driftedIds.length > 0) driftCount++;
        if (out.pushedBoulders) pushCount += out.pushedBoulders.length;
        if (out.nextPawns[0].pos !== prev0) linkMoved = true;
        if (numNeutral > 0) {
          for (let ni = numPawns; ni < totalPawns; ni++) {
            if (out.nextPawns[ni].pos !== pawns[ni].pos) neutralMoved = true;
          }
        }
        pawns = out.nextPawns;
        if (out.nextCracked) curCracked = out.nextCracked;
        if (out.nextPads) curPads = out.nextPads;
        if (out.nextBoulders) curBoulders = out.nextBoulders;
        if (step < dirs.length - 1 && out.solved) {
          validReplay = false;
          break;
        }
        if (step === dirs.length - 1 && !out.solved) {
          validReplay = false;
          break;
        }
      }
      if (!validReplay) continue;

      // Require every selected gimmick to actually participate in the optimal solution.
      if (useVines && !linkMoved) continue;
      if (useCracked && brokenCount === 0) continue;
      if (usePads && sunkCount === 0) continue;
      if (useCurrents && driftCount === 0) continue;
      if (useBoulder && pushCount === 0) continue;

      let score = cand.quickScore;
      score += Math.min(15, brokenCount * 6 + sunkCount * 6 + driftCount * 4 + pushCount * 5);
      if (numNeutral > 0) score += neutralMoved ? 16 : -25;

      const isBetter =
        !best ||
        (cand.inRange && !best.inRange) ||
        (cand.inRange === best.inRange && cand.distFromRange < best.distFromRange) ||
        (cand.inRange === best.inRange && cand.distFromRange === best.distFromRange && score > best.score);

      if (isBetter) {
        best = { level: candLevel, score, inRange: cand.inRange, distFromRange: cand.distFromRange };
      }
    }
  }

  if (!best) {
    if (minAcceptableOpt > 1) {
      return generateGimmickLevel(params, {
        seed: (seed + 1337) >>> 0,
        timeBudgetMs: 500,
        minAcceptableOpt: 1,
      });
    }
    throw new Error('Could not generate a solvable puzzle for these settings.');
  }

  return {
    level: best.level,
    mode,
    biomes: customBiomesForParams(params),
    exactMatch: best.inRange,
    attempts,
    elapsedMs: Math.round(performance.now() - t0),
  };
}

function isCrankySolution(sol: string): boolean {
  const n = sol.length;
  for (let p = 2; p <= 6; p++) {
    for (let i = 0; i + 2 * p <= n; i++) {
      if (sol.slice(i, i + p) === sol.slice(i + p, i + 2 * p)) return true;
    }
  }
  return false;
}

/**
 * Complement-packing BFS generator for crowded Hive boards (4x4-5x5, 1-2 colored
 * dots, 1-3 empty gaps, remaining non-wall cells packed with neutral ○ dots).
 * Supports Classic, Ice, and Lunar movement modes.
 */
function generateCrowdedLevel(
  params: CustomGenParams,
  options?: { seed?: number; timeBudgetMs?: number; minAcceptableOpt?: number }
): CustomGenResult {
  const t0 = performance.now();
  const [targetMin, targetMax] = getTargetLengthRange(params);
  const minAcceptableOpt = options?.minAcceptableOpt ?? 3;
  const { mode, size, numPawns, numColors } = params;
  const nCells = size * size;
  const bits = 5;
  const cellMask = 31;
  const colorMask = (1 << (bits * numPawns)) - 1;
  const { colors, coloredGroups } = buildPawnColorLayout(numPawns, numColors, 0);
  const seed = options?.seed ?? ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
  const rng = createRng(seed);
  const timeBudgetMs = options?.timeBudgetMs ?? 900;
  const maxStep = mode === 'ice' ? size : mode === 'lunar' ? 2 : 1;

  const packState = (cArr: number[], eArr: number[], nEmpty: number): number => {
    const ct = cArr.slice();
    for (const [l, r] of coloredGroups) {
      for (let i = l + 1; i < r; i++) {
        const v = ct[i];
        let j = i - 1;
        while (j >= l && ct[j] > v) {
          ct[j + 1] = ct[j];
          j--;
        }
        ct[j + 1] = v;
      }
    }
    const et = eArr.slice(0, nEmpty);
    for (let i = 1; i < nEmpty; i++) {
      const v = et[i];
      let j = i - 1;
      while (j >= 0 && et[j] > v) {
        et[j + 1] = et[j];
        j--;
      }
      et[j + 1] = v;
    }
    let key = 0;
    for (let i = 0; i < numPawns; i++) key |= ct[i] << (bits * i);
    for (let i = 0; i < nEmpty; i++) key |= et[i] << (bits * (numPawns + i));
    return key;
  };

  let best: {
    level: LevelData;
    opt: number;
    inRange: boolean;
    distFromRange: number;
    score: number;
  } | null = null;
  let attempts = 0;
  const cellBuf = new Int8Array(nCells);
  const lineBuf = new Int8Array(size);
  const nextC = new Array<number>(numPawns);
  const nextE = new Array<number>(4);

  const cellsOrder = Array.from({ length: nCells }, (_, i) => i);

  while (attempts < 400 && (attempts < 8 || performance.now() - t0 < timeBudgetMs)) {
    if (best && best.inRange && best.score >= 25 && attempts >= 18) break;
    attempts++;

    for (let i = nCells - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = cellsOrder[i];
      cellsOrder[i] = cellsOrder[j];
      cellsOrder[j] = tmp;
    }

    const nEmpty =
      mode === 'lunar'
        ? 3
        : mode === 'ice'
          ? rng() < 0.55
            ? 2
            : 3
          : size === 4
            ? randInt(rng, 1, 3)
            : 2;
    const nWalls =
      size === 4
        ? mode === 'classic' && nEmpty === 2 && rng() < 0.35
          ? 0
          : 2
        : 4;

    const walls = new Uint8Array(nCells);
    for (let i = 0; i < nWalls; i++) walls[cellsOrder[i]] = 1;
    const cpos = cellsOrder.slice(nWalls, nWalls + numPawns);
    const epos = cellsOrder.slice(nWalls + numPawns, nWalls + numPawns + nEmpty);

    const processLine = (r0: number, c0: number, sr: number, sc: number) => {
      let len = 0;
      let r = r0;
      let c = c0;
      while (r >= 0 && r < size && c >= 0 && c < size) {
        lineBuf[len++] = r * size + c;
        r += sr;
        c += sc;
      }
      let i = 0;
      while (i < len) {
        if (cellBuf[lineBuf[i]] === -2) {
          i++;
          continue;
        }
        const s = i;
        while (i < len && cellBuf[lineBuf[i]] !== -2) i++;
        const e = i;
        if (maxStep >= size) {
          let w = s;
          for (let k = s; k < e; k++) {
            const tok = cellBuf[lineBuf[k]];
            if (tok !== -1) {
              cellBuf[lineBuf[k]] = -1;
              cellBuf[lineBuf[w++]] = tok;
            }
          }
        } else {
          for (let step = 0; step < maxStep; step++) {
            for (let k = s + 1; k < e; k++) {
              if (cellBuf[lineBuf[k]] !== -1 && cellBuf[lineBuf[k - 1]] === -1) {
                cellBuf[lineBuf[k - 1]] = cellBuf[lineBuf[k]];
                cellBuf[lineBuf[k]] = -1;
              }
            }
          }
        }
      }
    };

    const stepKey = (key: number, dirIdx: number): number => {
      for (let i = 0; i < nCells; i++) cellBuf[i] = walls[i] ? -2 : 99;
      for (let i = 0; i < nEmpty; i++) cellBuf[(key >>> (bits * (numPawns + i))) & cellMask] = -1;
      for (let i = 0; i < numPawns; i++) cellBuf[(key >>> (bits * i)) & cellMask] = i;

      if (dirIdx === 0) for (let c = 0; c < size; c++) processLine(0, c, 1, 0);
      else if (dirIdx === 1) for (let c = 0; c < size; c++) processLine(size - 1, c, -1, 0);
      else if (dirIdx === 2) for (let r = 0; r < size; r++) processLine(r, 0, 0, 1);
      else for (let r = 0; r < size; r++) processLine(r, size - 1, 0, -1);

      let ek = 0;
      for (let i = 0; i < nCells; i++) {
        const tok = cellBuf[i];
        if (tok === -1) nextE[ek++] = i;
        else if (tok >= 0 && tok < numPawns) nextC[tok] = i;
      }
      return packState(nextC, nextE, nEmpty);
    };

    const startKey = packState(cpos, epos, nEmpty);
    const dist = new Map<number, number>([[startKey, 0]]);
    const ways = new Map<number, number>([[startKey, 1]]);
    const parent = new Map<number, number>();
    const pdir = new Map<number, number>();
    const q: number[] = [startKey];
    let qh = 0;
    const maxDepth = Math.min(24, targetMax + 3);
    const maxNodes = 22000;
    let completedDepth = -1;
    let hitCap = false;

    while (qh < q.length) {
      const u = q[qh++];
      const d = dist.get(u)!;
      if (d >= maxDepth) {
        completedDepth = maxDepth;
        break;
      }
      if (dist.size >= maxNodes) {
        hitCap = true;
        break;
      }
      const wu = ways.get(u)!;
      for (let dirIdx = 0; dirIdx < 4; dirIdx++) {
        const v = stepKey(u, dirIdx);
        if (v === u) continue;
        const prev = dist.get(v);
        if (prev === undefined) {
          dist.set(v, d + 1);
          ways.set(v, wu);
          parent.set(v, u);
          pdir.set(v, dirIdx);
          q.push(v);
        } else if (prev === d + 1) {
          ways.set(v, Math.min(999, ways.get(v)! + wu));
        }
      }
      if (qh === q.length || dist.get(q[qh])! > d) completedDepth = d;
    }
    if (!hitCap && completedDepth < maxDepth) {
      completedDepth = q.length > 0 ? dist.get(q[q.length - 1])! : 0;
    }

    const minD = new Map<number, number>();
    const totW = new Map<number, number>();
    const repByColor = new Map<number, number>();
    for (const [k, d] of dist.entries()) {
      if (d > completedDepth) continue;
      const ck = k & colorMask;
      const prev = minD.get(ck);
      if (prev === undefined || d < prev) {
        minD.set(ck, d);
        totW.set(ck, ways.get(k)!);
        repByColor.set(ck, k);
      } else if (d === prev) {
        totW.set(ck, Math.min(999, totW.get(ck)! + ways.get(k)!));
      }
    }

    const wallList: number[] = [];
    for (let i = 0; i < nCells; i++) if (walls[i]) wallList.push(i);
    const emptySet = new Set(epos);
    const coloredSet = new Set(cpos);
    const pawnsList: [number, number][] = [];
    for (let i = 0; i < numPawns; i++) pawnsList.push([colors[i], cpos[i]]);
    for (let i = 0; i < nCells; i++) {
      if (!walls[i] && !emptySet.has(i) && !coloredSet.has(i)) pawnsList.push([-1, i]);
    }

    for (const [ck, opt] of minD.entries()) {
      if (opt < minAcceptableOpt) continue;
      const w = totW.get(ck)!;
      const inRange = opt >= targetMin && opt <= targetMax;
      const distFromRange = opt < targetMin ? targetMin - opt : opt > targetMax ? opt - targetMax : 0;
      if (best && !inRange && best.inRange) continue;
      if (best && inRange === best.inRange && distFromRange > best.distFromRange) continue;

      const goalsList: [number, number][] = [];
      let allSeated = true;
      for (let i = 0; i < numPawns; i++) {
        const gp = (ck >>> (bits * i)) & cellMask;
        goalsList.push([colors[i], gp]);
        if (gp !== cpos[i]) allSeated = false;
      }
      if (allSeated) continue;

      const dirs: Direction[] = [];
      let cur = repByColor.get(ck)!;
      while (cur !== startKey) {
        dirs.push(DIR_CHAR[pdir.get(cur)!]);
        cur = parent.get(cur)!;
      }
      dirs.reverse();
      const sol = dirs.join('');
      const cranky = isCrankySolution(sol);
      let score = (w === 1 ? 30 : w === 2 ? 18 : 6) - (cranky ? 35 : 0);

      const isBetter =
        !best ||
        (inRange && !best.inRange) ||
        (inRange === best.inRange && distFromRange < best.distFromRange) ||
        (inRange === best.inRange && distFromRange === best.distFromRange && score > best.score);

      if (isBetter) {
        const lv: LevelData = {
          id: 1,
          size,
          opt,
          solution: sol,
          walls: wallList,
          pawns: pawnsList,
          goals: goalsList,
        };
        best = { level: lv, opt, inRange, distFromRange, score };
      }
    }
  }

  if (!best) {
    if (minAcceptableOpt > 1) {
      return generateCrowdedLevel(params, {
        seed: (seed + 1337) >>> 0,
        timeBudgetMs: 400,
        minAcceptableOpt: 1,
      });
    }
    throw new Error('Could not generate a solvable crowded puzzle for these settings.');
  }

  return {
    level: best.level,
    mode,
    biomes: customBiomesForParams(params),
    exactMatch: best.inRange,
    attempts,
    elapsedMs: Math.round(performance.now() - t0),
  };
}

/**
 * Complement-packing BFS generator for crowded Hive + Forest (vine-linked pair)
 * boards (4x4-5x5, 2-3 colored dots with pawn 0 & 1 linked, 2-3 empty gaps).
 */
function generateCrowdedLinkedLevel(
  params: CustomGenParams,
  options?: { seed?: number; timeBudgetMs?: number; minAcceptableOpt?: number }
): CustomGenResult {
  const t0 = performance.now();
  const [targetMin, targetMax] = getTargetLengthRange(params);
  const minAcceptableOpt = options?.minAcceptableOpt ?? 3;
  const { mode, size, numPawns, numColors } = params;
  const nCells = size * size;
  const bits = 5;
  const cellMask = 31;
  const nFree = numPawns - 2;
  const { colors } = buildPawnColorLayout(numPawns, numColors, 0);
  const seed = options?.seed ?? ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
  const rng = createRng(seed);
  const timeBudgetMs = options?.timeBudgetMs ?? 900;
  const maxTicks = mode === 'ice' ? size - 1 : mode === 'lunar' ? 2 : 1;

  const packHF = (anchor: number, freeArr: number[], eArr: number[], nEmpty: number): number => {
    const et = eArr.slice(0, nEmpty);
    for (let i = 1; i < nEmpty; i++) {
      const v = et[i];
      let j = i - 1;
      while (j >= 0 && et[j] > v) {
        et[j + 1] = et[j];
        j--;
      }
      et[j + 1] = v;
    }
    let key = anchor;
    for (let i = 0; i < nFree; i++) key |= freeArr[i] << (bits * (1 + i));
    for (let i = 0; i < nEmpty; i++) key |= et[i] << (bits * (1 + nFree + i));
    return key;
  };

  let best: { level: LevelData; opt: number; inRange: boolean; distFromRange: number; score: number } | null = null;
  let attempts = 0;
  const cellType = new Int8Array(nCells);
  const unitA = new Int16Array(nCells);
  const unitB = new Int16Array(nCells);
  const unitTag = new Int8Array(nCells);
  const canMove = new Uint8Array(nCells);
  const statOcc = new Uint8Array(nCells);
  const occOut = new Uint8Array(nCells);
  const nextFree = new Array<number>(nFree);
  const nextE = new Array<number>(4);
  const cellsOrder = Array.from({ length: nCells }, (_, i) => i);
  const colorMask = (1 << (bits * (1 + nFree))) - 1;

  while (attempts < 400 && (attempts < 8 || performance.now() - t0 < timeBudgetMs)) {
    if (best && best.inRange && best.score >= 25 && attempts >= 18) break;
    attempts++;

    for (let i = nCells - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = cellsOrder[i];
      cellsOrder[i] = cellsOrder[j];
      cellsOrder[j] = tmp;
    }

    const nEmpty = mode === 'lunar' ? 3 : rng() < 0.5 ? 2 : 3;
    const nWalls = size === 4 ? (mode === 'classic' && nEmpty === 2 && numPawns === 2 && rng() < 0.4 ? 0 : 2) : 4;
    const walls = new Uint8Array(nCells);
    for (let i = 0; i < nWalls; i++) walls[cellsOrder[i]] = 1;

    const adjPairs: [number, number, number][] = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const p = r * size + c;
        if (walls[p]) continue;
        if (c + 1 < size && !walls[p + 1]) adjPairs.push([p, 0, 1]);
        if (r + 1 < size && !walls[p + size]) adjPairs.push([p, 1, 0]);
      }
    }
    if (adjPairs.length === 0) continue;
    const [startAnchor, linkDr, linkDc] = adjPairs[Math.floor(rng() * adjPairs.length)];
    const linkOff = linkDr * size + linkDc;
    const p1 = startAnchor + linkOff;

    const freeStart: number[] = [];
    const epos: number[] = [];
    for (let i = nWalls; i < nCells; i++) {
      const cell = cellsOrder[i];
      if (cell === startAnchor || cell === p1) continue;
      if (freeStart.length < nFree) freeStart.push(cell);
      else if (epos.length < nEmpty) epos.push(cell);
    }
    if (freeStart.length < nFree || epos.length < nEmpty) continue;

    const stepKey = (key: number, dirIdx: number): number => {
      const [dr, dc] = DIR_DELTA[dirIdx];
      const stepOff = dr * size + dc;
      const anchor = key & cellMask;
      const bpos = anchor + linkOff;

      for (let i = 0; i < nCells; i++) cellType[i] = walls[i] ? -2 : 99;
      for (let i = 0; i < nEmpty; i++) cellType[(key >>> (bits * (1 + nFree + i))) & cellMask] = -1;
      cellType[anchor] = 0;
      cellType[bpos] = 1;
      for (let i = 0; i < nFree; i++) cellType[(key >>> (bits * (1 + i))) & cellMask] = 2 + i;

      let nUnits = 1;
      unitA[0] = anchor;
      unitB[0] = bpos;
      unitTag[0] = 0;
      for (let i = 0; i < nCells; i++) {
        if (cellType[i] >= 2) {
          unitA[nUnits] = i;
          unitB[nUnits] = -1;
          unitTag[nUnits] = cellType[i];
          nUnits++;
        }
      }

      for (let tick = 0; tick < maxTicks; tick++) {
        for (let u = 0; u < nUnits; u++) canMove[u] = 1;
        for (let u = 0; u < nUnits; u++) {
          const a = unitA[u];
          const nr = Math.floor(a / size) + dr;
          const nc = (a % size) + dc;
          if (nr < 0 || nr >= size || nc < 0 || nc >= size || walls[nr * size + nc]) {
            canMove[u] = 0;
            continue;
          }
          const b = unitB[u];
          if (b >= 0) {
            const br = Math.floor(b / size) + dr;
            const bc = (b % size) + dc;
            if (br < 0 || br >= size || bc < 0 || bc >= size || walls[br * size + bc]) canMove[u] = 0;
          }
        }
        let ch = true;
        while (ch) {
          ch = false;
          statOcc.fill(0);
          for (let u = 0; u < nUnits; u++) {
            if (!canMove[u]) {
              statOcc[unitA[u]] = 1;
              if (unitB[u] >= 0) statOcc[unitB[u]] = 1;
            }
          }
          for (let u = 0; u < nUnits; u++) {
            if (!canMove[u]) continue;
            if (statOcc[unitA[u] + stepOff] || (unitB[u] >= 0 && statOcc[unitB[u] + stepOff])) {
              canMove[u] = 0;
              ch = true;
            }
          }
        }
        let any = false;
        for (let u = 0; u < nUnits; u++) {
          if (!canMove[u]) continue;
          any = true;
          unitA[u] += stepOff;
          if (unitB[u] >= 0) unitB[u] += stepOff;
        }
        if (!any) break;
      }

      occOut.fill(0);
      const nxtAnchor = unitA[0];
      occOut[unitA[0]] = 1;
      occOut[unitB[0]] = 1;
      for (let u = 1; u < nUnits; u++) {
        const p = unitA[u];
        occOut[p] = 1;
        const tag = unitTag[u];
        if (tag >= 2 && tag < 99) nextFree[tag - 2] = p;
      }
      let ek = 0;
      for (let i = 0; i < nCells; i++) if (!walls[i] && !occOut[i]) nextE[ek++] = i;
      return packHF(nxtAnchor, nextFree, nextE, nEmpty);
    };

    const startKey = packHF(startAnchor, freeStart, epos, nEmpty);
    const dist = new Map<number, number>([[startKey, 0]]);
    const ways = new Map<number, number>([[startKey, 1]]);
    const parent = new Map<number, number>();
    const pdir = new Map<number, number>();
    const q: number[] = [startKey];
    let qh = 0;
    const maxDepth = Math.min(24, targetMax + 3);
    const maxNodes = 20000;
    let completedDepth = -1;
    let hitCap = false;

    while (qh < q.length) {
      const u = q[qh++];
      const d = dist.get(u)!;
      if (d >= maxDepth) {
        completedDepth = maxDepth;
        break;
      }
      if (dist.size >= maxNodes) {
        hitCap = true;
        break;
      }
      const wu = ways.get(u)!;
      for (let dirIdx = 0; dirIdx < 4; dirIdx++) {
        const v = stepKey(u, dirIdx);
        if (v === u) continue;
        const prev = dist.get(v);
        if (prev === undefined) {
          dist.set(v, d + 1);
          ways.set(v, wu);
          parent.set(v, u);
          pdir.set(v, dirIdx);
          q.push(v);
        } else if (prev === d + 1) {
          ways.set(v, Math.min(999, ways.get(v)! + wu));
        }
      }
      if (qh === q.length || dist.get(q[qh])! > d) completedDepth = d;
    }
    if (!hitCap && completedDepth < maxDepth) {
      completedDepth = q.length > 0 ? dist.get(q[q.length - 1])! : 0;
    }

    // Build canonical goal key considering identical colors if numColors < numPawns
    const goalKeyForState = (stateKey: number): string => {
      const a = stateKey & cellMask;
      const b = a + linkOff;
      const pairs: [number, number][] = [
        [colors[0], a],
        [colors[1], b],
      ];
      for (let i = 0; i < nFree; i++) pairs.push([colors[2 + i], (stateKey >>> (bits * (1 + i))) & cellMask]);
      pairs.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
      return pairs.map(([c, p]) => `${c}:${p}`).join(',');
    };

    const minD = new Map<string, number>();
    const totW = new Map<string, number>();
    const repByGoal = new Map<string, number>();
    for (const [k, d] of dist.entries()) {
      if (d > completedDepth) continue;
      const gk = numColors === numPawns ? String(k & colorMask) : goalKeyForState(k);
      const prev = minD.get(gk);
      if (prev === undefined || d < prev) {
        minD.set(gk, d);
        totW.set(gk, ways.get(k)!);
        repByGoal.set(gk, k);
      } else if (d === prev) {
        totW.set(gk, Math.min(999, totW.get(gk)! + ways.get(k)!));
      }
    }

    const wallList: number[] = [];
    for (let i = 0; i < nCells; i++) if (walls[i]) wallList.push(i);
    const emptySet = new Set(epos);
    const coloredSet = new Set([startAnchor, p1, ...freeStart]);
    const pawnsList: [number, number][] = [
      [colors[0], startAnchor],
      [colors[1], p1],
      ...freeStart.map((pos, i) => [colors[2 + i], pos] as [number, number]),
    ];
    for (let i = 0; i < nCells; i++) {
      if (!walls[i] && !emptySet.has(i) && !coloredSet.has(i)) pawnsList.push([-1, i]);
    }
    const startRow = Math.floor(startAnchor / size);
    const startCol = startAnchor % size;

    for (const [gk, opt] of minD.entries()) {
      if (opt < minAcceptableOpt) continue;
      const w = totW.get(gk)!;
      const inRange = opt >= targetMin && opt <= targetMax;
      const distFromRange = opt < targetMin ? targetMin - opt : opt > targetMax ? opt - targetMax : 0;
      if (best && !inRange && best.inRange) continue;
      if (best && inRange === best.inRange && distFromRange > best.distFromRange) continue;

      const rep = repByGoal.get(gk)!;
      const ga = rep & cellMask;
      const gb = ga + linkOff;
      const goalsList: [number, number][] = [
        [colors[0], ga],
        [colors[1], gb],
      ];
      for (let i = 0; i < nFree; i++) {
        goalsList.push([colors[2 + i], (rep >>> (bits * (1 + i))) & cellMask]);
      }

      const dirs: Direction[] = [];
      let cur = rep;
      while (cur !== startKey) {
        dirs.push(DIR_CHAR[pdir.get(cur)!]);
        cur = parent.get(cur)!;
      }
      dirs.reverse();
      const sol = dirs.join('');
      const perpMoved = linkDr === 0 ? Math.floor(ga / size) !== startRow : ga % size !== startCol;
      const score = (w === 1 ? 30 : w === 2 ? 18 : 6) + (perpMoved ? 18 : -20) - (isCrankySolution(sol) ? 35 : 0);

      const isBetter =
        !best ||
        (inRange && !best.inRange) ||
        (inRange === best.inRange && distFromRange < best.distFromRange) ||
        (inRange === best.inRange && distFromRange === best.distFromRange && score > best.score);

      if (isBetter) {
        best = {
          level: {
            id: 1,
            size,
            opt,
            solution: sol,
            walls: wallList,
            links: [[0, 1]],
            pawns: pawnsList,
            goals: goalsList,
          },
          opt,
          inRange,
          distFromRange,
          score,
        };
      }
    }
  }

  if (!best) {
    if (minAcceptableOpt > 1) {
      return generateCrowdedLinkedLevel(params, {
        seed: (seed + 1337) >>> 0,
        timeBudgetMs: 400,
        minAcceptableOpt: 1,
      });
    }
    throw new Error('Could not generate a solvable Tangled Hive puzzle for these settings.');
  }

  return {
    level: best.level,
    mode,
    biomes: customBiomesForParams(params),
    exactMatch: best.inRange,
    attempts,
    elapsedMs: Math.round(performance.now() - t0),
  };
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
  if (params.crowded) {
    if (params.vines) return generateCrowdedLinkedLevel(params, options);
    return generateCrowdedLevel(params, options);
  }
  if (params.vines || params.cracked || params.pads || params.currents || params.boulder) {
    return generateGimmickLevel(params, options);
  }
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
    biomes: customBiomesForParams(params),
    exactMatch: best.inRange,
    attempts,
    elapsedMs: Math.round(performance.now() - t0),
  };
}
