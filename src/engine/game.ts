import type { Direction, DriftFrame, GameMode, LevelData, PawnState, StepOutcome } from './types';

const DIR_DELTA: Record<Direction, [number, number]> = {
  U: [-1, 0],
  D: [1, 0],
  L: [0, -1],
  R: [0, 1],
};

export type HintResult =
  | { status: 'move'; dir: Direction; dist: number }
  | { status: 'solved' }
  | { status: 'unsolvable' }
  | { status: 'unknown' };

export const ALL_DIRECTIONS: Direction[] = ['U', 'D', 'L', 'R'];

export function createInitialPawns(level: LevelData): PawnState[] {
  return level.pawns.map(([color, pos], idx) => ({
    id: idx,
    color,
    pos,
  }));
}

export function isGoalCellForColor(level: LevelData, pos: number, color: number): boolean {
  if (color < 0) return false;
  for (let i = 0; i < level.goals.length; i++) {
    if (level.goals[i][1] === pos && level.goals[i][0] === color) return true;
  }
  return false;
}

export function isSolved(level: LevelData, pawns: PawnState[]): boolean {
  // Every colored pawn (color >= 0) must stand on a matching goal; neutral dots (-1) have no goal.
  for (let i = 0; i < pawns.length; i++) {
    if (pawns[i].color < 0) continue;
    if (!isGoalCellForColor(level, pawns[i].pos, pawns[i].color)) {
      return false;
    }
  }
  return true;
}

/**
 * Returns true if a level's water current tiles contain any directed cycle
 * (including 2-cell opposing arrows like → ← or larger loops).
 */
export function hasCurrentCycle(level: LevelData): boolean {
  if (!level.currents || level.currents.length === 0) return false;
  const size = level.size;
  const nCells = size * size;
  const wallSet = new Set(level.walls);
  const nextCell = new Int16Array(nCells).fill(-1);
  for (const [pos, dir] of level.currents) {
    const [dr, dc] = DIR_DELTA[dir];
    const nr = Math.floor(pos / size) + dr;
    const nc = (pos % size) + dc;
    if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
      const np = nr * size + nc;
      if (!wallSet.has(np)) nextCell[pos] = np;
    }
  }
  // 0 = unvisited, 1 = visiting, 2 = done
  const state = new Uint8Array(nCells);
  for (const [start] of level.currents) {
    if (state[start] !== 0) continue;
    let cur = start;
    while (cur >= 0 && state[cur] === 0) {
      state[cur] = 1;
      cur = nextCell[cur];
    }
    if (cur >= 0 && state[cur] === 1) return true;
    cur = start;
    while (cur >= 0 && state[cur] === 1) {
      state[cur] = 2;
      cur = nextCell[cur];
    }
  }
  return false;
}

export function buildPawnUnits(nPawns: number, links?: [number, number][]): number[][] {
  if (!links || links.length === 0) {
    return Array.from({ length: nPawns }, (_, i) => [i]);
  }
  const used = new Uint8Array(nPawns);
  const units: number[][] = [];
  for (const [a, b] of links) {
    if (a >= 0 && a < nPawns && b >= 0 && b < nPawns && a !== b && !used[a] && !used[b]) {
      used[a] = 1;
      used[b] = 1;
      units.push([a, b]);
    }
  }
  for (let i = 0; i < nPawns; i++) {
    if (!used[i]) units.push([i]);
  }
  return units;
}

/**
 * Insertion-sorts `order` in-place so pawns furthest along `(dr, dc)` are processed first.
 */
export function sortOrderInPlace(order: number[], arr: ArrayLike<number>, size: number, dr: number, dc: number): void {
  const n = order.length;
  for (let i = 0; i < n; i++) order[i] = i;
  for (let i = 1; i < n; i++) {
    const id = order[i];
    const pi = Math.floor(arr[id] / size) * dr + (arr[id] % size) * dc;
    let j = i - 1;
    while (j >= 0) {
      const pj = Math.floor(arr[order[j]] / size) * dr + (arr[order[j]] % size) * dc;
      if (pj >= pi) break;
      order[j + 1] = order[j];
      j--;
    }
    order[j + 1] = id;
  }
}

// ============================================================================
// SINGLE SOURCE OF TRUTH: CompiledBoard + Zero-Alloc Shared Physics Core
// Used by BOTH `stepLevel()` (UI) and `computeOptimalHintDetailed()` (solvers).
// ============================================================================

interface CompiledBoard {
  size: number;
  nCells: number;
  walls: Uint8Array;
  hasLinks: boolean;
  hasCracked: boolean;
  hasPads: boolean;
  hasCurrents: boolean;
  hasBoulders: boolean;
  crackedCells: number[];
  crackedIdxAt: Int8Array;
  padCells: number[];
  padIdxAt: Int8Array;
  hasCurr: Uint8Array;
  currDr: Int8Array;
  currDc: Int8Array;
  gridDist: Int8Array | null;
}

const compiledCache = new WeakMap<LevelData, CompiledBoard>();

function getCompiledBoard(level: LevelData): CompiledBoard {
  const cached = compiledCache.get(level);
  if (cached) return cached;

  const size = level.size;
  const nCells = size * size;
  const walls = new Uint8Array(nCells);
  for (let i = 0; i < level.walls.length; i++) walls[level.walls[i]] = 1;

  const hasLinks = Boolean(level.links && level.links.length > 0);
  const crackedCells = level.cracked ? level.cracked.slice() : [];
  const hasCracked = crackedCells.length > 0;
  const crackedIdxAt = new Int8Array(nCells).fill(-1);
  for (let i = 0; i < crackedCells.length; i++) crackedIdxAt[crackedCells[i]] = i;

  const padCells = level.pads ? level.pads.slice() : [];
  const hasPads = padCells.length > 0;
  const padIdxAt = new Int8Array(nCells).fill(-1);
  for (let i = 0; i < padCells.length; i++) padIdxAt[padCells[i]] = i;

  const hasCurrents = Boolean(level.currents && level.currents.length > 0);
  const hasCurr = new Uint8Array(nCells);
  const currDr = new Int8Array(nCells);
  const currDc = new Int8Array(nCells);
  if (level.currents) {
    for (const [cell, d] of level.currents) {
      hasCurr[cell] = 1;
      currDr[cell] = DIR_DELTA[d][0];
      currDc[cell] = DIR_DELTA[d][1];
    }
  }

  const hasBoulders = Boolean(level.boulders && level.boulders.length > 0);

  const board: CompiledBoard = {
    size,
    nCells,
    walls,
    hasLinks,
    hasCracked,
    hasPads,
    hasCurrents,
    hasBoulders,
    crackedCells,
    crackedIdxAt,
    padCells,
    padIdxAt,
    hasCurr,
    currDr,
    currDc,
    gridDist: null,
  };
  compiledCache.set(level, board);
  return board;
}

function getGridDist(level: LevelData): Int8Array {
  const board = getCompiledBoard(level);
  if (board.gridDist) return board.gridDist;

  const { size, nCells, walls } = board;
  const dist = new Int8Array(nCells * nCells).fill(99);
  const queue = new Int16Array(nCells);

  for (let src = 0; src < nCells; src++) {
    if (walls[src]) continue;
    const base = src * nCells;
    dist[base + src] = 0;
    let qh = 0;
    let qt = 0;
    queue[qt++] = src;
    while (qh < qt) {
      const u = queue[qh++];
      const du = dist[base + u];
      const r = Math.floor(u / size);
      const c = u % size;
      if (r > 0) {
        const v = u - size;
        if (!walls[v] && dist[base + v] === 99) {
          dist[base + v] = du + 1;
          queue[qt++] = v;
        }
      }
      if (r + 1 < size) {
        const v = u + size;
        if (!walls[v] && dist[base + v] === 99) {
          dist[base + v] = du + 1;
          queue[qt++] = v;
        }
      }
      if (c > 0) {
        const v = u - 1;
        if (!walls[v] && dist[base + v] === 99) {
          dist[base + v] = du + 1;
          queue[qt++] = v;
        }
      }
      if (c + 1 < size) {
        const v = u + 1;
        if (!walls[v] && dist[base + v] === 99) {
          dist[base + v] = du + 1;
          queue[qt++] = v;
        }
      }
    }
  }
  board.gridDist = dist;
  return dist;
}

function assertSupportedCombos(board: CompiledBoard): void {
  const { hasLinks, hasCracked, hasPads, hasCurrents, hasBoulders } = board;
  if (
    (hasLinks && (hasPads || hasCurrents || hasBoulders)) ||
    (hasCurrents && (hasPads || hasCracked)) ||
    (hasPads && (hasCracked || hasBoulders)) ||
    (hasCracked && hasBoulders)
  ) {
    throw new Error('Unsupported gimmick combination in stepLevel');
  }
}

interface StepScratch {
  occ: Uint8Array;
  order: number[];
  slid: Uint8Array;
  canMoveUnit: Uint8Array;
  boulderMoved: Uint8Array;
  entPos: Int16Array;
  entTarget: Int16Array;
  entCanDrift: Uint8Array;
  statOcc: Uint8Array;
  tCount: Uint8Array;
}

function createStepScratch(nCells: number, nPawns: number, nUnits: number, nBoulders: number): StepScratch {
  const totalEnt = nPawns + nBoulders;
  return {
    occ: new Uint8Array(nCells),
    order: new Array<number>(nPawns),
    slid: new Uint8Array(nPawns),
    canMoveUnit: new Uint8Array(Math.max(1, nUnits)),
    boulderMoved: new Uint8Array(Math.max(1, nBoulders)),
    entPos: new Int16Array(Math.max(1, totalEnt)),
    entTarget: new Int16Array(Math.max(1, totalEnt)),
    entCanDrift: new Uint8Array(Math.max(1, totalEnt)),
    statOcc: new Uint8Array(nCells),
    tCount: new Uint8Array(nCells),
  };
}

interface StepTrace {
  pawns: PawnState[];
  maxSlideCells: number;
  slid: Uint8Array;
  brokenMask: number;
  sunkMask: number;
  boulderMoved: Uint8Array;
  midPos?: number[];
  midBoulders?: number[];
  driftFrames?: { pos: number[]; boulders?: number[] }[];
  driftedPawnFlags?: Uint8Array;
  boulderDrifted: boolean;
}

interface CoreStepResult {
  crackedMask: number;
  padsMask: number;
}

/**
 * Shared linked-unit physics (Forest Vines, Ice Frozen Dots, Overgrown Ruins, Tangled Hive).
 * Writes updated positions directly into `outPos` (zero allocations when `trace === null`).
 */
function stepLinkedCore(
  board: CompiledBoard,
  units: number[][],
  inPos: ArrayLike<number>,
  inCrackedMask: number,
  dir: Direction,
  mode: GameMode,
  outPos: Int16Array,
  scratch: StepScratch,
  trace: StepTrace | null
): CoreStepResult {
  const { size, walls, hasCracked, crackedIdxAt } = board;
  const [dr, dc] = DIR_DELTA[dir];
  const stepOffset = dr * size + dc;
  const nPawns = outPos.length;
  const nUnits = units.length;
  const { canMoveUnit, statOcc, slid } = scratch;

  for (let i = 0; i < nPawns; i++) {
    outPos[i] = inPos[i];
    if (trace) slid[i] = 0;
  }

  let brokenMask = 0;
  const maxTicks = mode === 'ice' ? size - 1 : mode === 'lunar' ? 2 : 1;

  for (let tick = 0; tick < maxTicks; tick++) {
    canMoveUnit.fill(1, 0, nUnits);
    for (let u = 0; u < nUnits; u++) {
      const unit = units[u];
      for (let k = 0; k < unit.length; k++) {
        const p = outPos[unit[k]];
        const nr = Math.floor(p / size) + dr;
        const nc = (p % size) + dc;
        if (nr < 0 || nr >= size || nc < 0 || nc >= size) {
          canMoveUnit[u] = 0;
          break;
        }
        const np = nr * size + nc;
        if (hasCracked) {
          const ci = crackedIdxAt[np];
          if (ci >= 0 && ((inCrackedMask >>> ci) & 1)) {
            brokenMask |= 1 << ci;
            canMoveUnit[u] = 0;
            continue;
          }
        }
        if (walls[np]) {
          canMoveUnit[u] = 0;
        }
      }
    }

    let changed = true;
    while (changed) {
      changed = false;
      statOcc.fill(0);
      for (let u = 0; u < nUnits; u++) {
        if (!canMoveUnit[u]) {
          const unit = units[u];
          for (let k = 0; k < unit.length; k++) statOcc[outPos[unit[k]]] = 1;
        }
      }
      for (let u = 0; u < nUnits; u++) {
        if (!canMoveUnit[u]) continue;
        const unit = units[u];
        for (let k = 0; k < unit.length; k++) {
          if (statOcc[outPos[unit[k]] + stepOffset]) {
            canMoveUnit[u] = 0;
            changed = true;
            break;
          }
        }
      }
    }

    let anyMoved = false;
    for (let u = 0; u < nUnits; u++) {
      if (!canMoveUnit[u]) continue;
      anyMoved = true;
      const unit = units[u];
      for (let k = 0; k < unit.length; k++) {
        const pi = unit[k];
        outPos[pi] += stepOffset;
        if (trace) slid[pi]++;
      }
    }
    if (!anyMoved) break;
  }

  if (trace) {
    trace.brokenMask = inCrackedMask & brokenMask;
    let maxS = 0;
    for (let i = 0; i < nPawns; i++) if (slid[i] > maxS) maxS = slid[i];
    trace.maxSlideCells = maxS;
  }

  return {
    crackedMask: hasCracked ? inCrackedMask & ~brokenMask : 0,
    padsMask: 0,
  };
}

/**
 * Shared unlinked physics (Classic / Ice / Lunar + Cracked + Pads + N Boulders + Chained Currents).
 * Single source of truth for both `stepLevel()` and all exact hint solvers.
 */
function stepUnlinkedCore(
  board: CompiledBoard,
  inPos: ArrayLike<number>,
  inCrackedMask: number,
  inPadsMask: number,
  inBoulders: ArrayLike<number>,
  nBoulders: number,
  dir: Direction,
  mode: GameMode,
  outPos: Int16Array,
  outBoulders: Int16Array,
  scratch: StepScratch,
  trace: StepTrace | null
): CoreStepResult {
  const { size, nCells, walls, hasCracked, crackedIdxAt, hasPads, padIdxAt, hasCurrents, hasCurr, currDr, currDc } =
    board;
  const [dr, dc] = DIR_DELTA[dir];
  const nPawns = outPos.length;
  const { occ, order, slid, boulderMoved, entPos, entTarget, entCanDrift, statOcc, tCount } = scratch;

  for (let i = 0; i < nBoulders; i++) {
    outBoulders[i] = inBoulders[i];
    boulderMoved[i] = 0;
  }

  const findBoulder = (cell: number): number => {
    for (let i = 0; i < nBoulders; i++) {
      if (outBoulders[i] === cell) return i;
    }
    return -1;
  };

  sortOrderInPlace(order, inPos, size, dr, dc);
  occ.fill(0);

  let brokenMask = 0;
  let touchedPads = 0;
  let maxSlideCells = 0;
  const stepCap = mode === 'ice' ? size : mode === 'lunar' ? 2 : 1;

  for (let k = 0; k < nPawns; k++) {
    const idx = order[k];
    const startCell = inPos[idx];
    let r = Math.floor(startCell / size);
    let c = startCell % size;
    let sCount = 0;

    if (hasPads) {
      const pi = padIdxAt[startCell];
      if (pi >= 0 && ((inPadsMask >>> pi) & 1)) touchedPads |= 1 << pi;
    }

    for (let st = 0; st < stepCap; st++) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) break;
      const npos = nr * size + nc;
      if (hasCracked) {
        const ci = crackedIdxAt[npos];
        if (ci >= 0 && ((inCrackedMask >>> ci) & 1)) {
          brokenMask |= 1 << ci;
          break;
        }
      }
      if (hasPads) {
        const pi = padIdxAt[npos];
        if (pi >= 0 && !((inPadsMask >>> pi) & 1)) break; // sunk pad = impassable water
      }
      if (walls[npos] || occ[npos]) break;
      if (nBoulders > 0) {
        const bi = findBoulder(npos);
        if (bi >= 0) {
          const br = nr + dr;
          const bc = nc + dc;
          if (!boulderMoved[bi] && br >= 0 && br < size && bc >= 0 && bc < size) {
            const bnp = br * size + bc;
            if (!walls[bnp] && !occ[bnp] && findBoulder(bnp) < 0) {
              outBoulders[bi] = bnp;
              boulderMoved[bi] = 1;
              r = nr;
              c = nc;
              sCount++;
            }
          }
          break;
        }
      }
      r = nr;
      c = nc;
      sCount++;
      if (hasPads) {
        const pi = padIdxAt[npos];
        if (pi >= 0) touchedPads |= 1 << pi;
      }
    }

    const finalPos = r * size + c;
    occ[finalPos] = 1;
    outPos[idx] = finalPos;
    if (trace) {
      slid[idx] = sCount;
      if (sCount > maxSlideCells) maxSlideCells = sCount;
    }
  }

  // Phase 2: Tide Pool chained water-current drift (dots + boulders) until fixed point
  if (hasCurrents) {
    const totalEnt = nPawns + nBoulders;
    for (let i = 0; i < nPawns; i++) entPos[i] = outPos[i];
    for (let i = 0; i < nBoulders; i++) entPos[nPawns + i] = outBoulders[i];

    let anyDrifted = false;
    let driftFrames: { pos: number[]; boulders?: number[] }[] | undefined;
    let driftedFlags: Uint8Array | undefined;
    let boulderDrifted = false;
    if (trace) {
      driftedFlags = new Uint8Array(nPawns);
    }

    for (let tick = 0; tick < nCells; tick++) {
      for (let i = 0; i < totalEnt; i++) {
        const mp = entPos[i];
        if (!hasCurr[mp]) {
          entTarget[i] = mp;
          entCanDrift[i] = 0;
        } else {
          const nr = Math.floor(mp / size) + currDr[mp];
          const nc = (mp % size) + currDc[mp];
          if (nr < 0 || nr >= size || nc < 0 || nc >= size || walls[nr * size + nc]) {
            entTarget[i] = mp;
            entCanDrift[i] = 0;
          } else {
            entTarget[i] = nr * size + nc;
            entCanDrift[i] = 1;
          }
        }
      }

      let loopChanged = true;
      while (loopChanged) {
        loopChanged = false;
        statOcc.fill(0);
        tCount.fill(0);
        for (let i = 0; i < totalEnt; i++) {
          if (!entCanDrift[i]) statOcc[entPos[i]] = 1;
          else tCount[entTarget[i]]++;
        }
        for (let i = 0; i < totalEnt; i++) {
          if (!entCanDrift[i]) continue;
          for (let j = i + 1; j < totalEnt; j++) {
            if (entCanDrift[j] && entTarget[i] === entPos[j] && entTarget[j] === entPos[i]) {
              entCanDrift[i] = 0;
              entCanDrift[j] = 0;
              loopChanged = true;
            }
          }
        }
        if (loopChanged) continue;
        for (let i = 0; i < totalEnt; i++) {
          if (!entCanDrift[i]) continue;
          if (statOcc[entTarget[i]] || tCount[entTarget[i]] > 1) {
            entCanDrift[i] = 0;
            loopChanged = true;
          }
        }
      }

      let movedThisTick = false;
      for (let i = 0; i < totalEnt; i++) {
        if (!entCanDrift[i]) continue;
        movedThisTick = true;
        entPos[i] = entTarget[i];
        if (trace) {
          if (i < nPawns) driftedFlags![i] = 1;
          else boulderDrifted = true;
        }
      }
      if (!movedThisTick) break;
      anyDrifted = true;
      if (trace) {
        if (!driftFrames) driftFrames = [];
        const fp: number[] = new Array(nPawns);
        for (let i = 0; i < nPawns; i++) fp[i] = entPos[i];
        let fb: number[] | undefined;
        if (nBoulders > 0) {
          fb = new Array(nBoulders);
          for (let i = 0; i < nBoulders; i++) fb[i] = entPos[nPawns + i];
        }
        driftFrames.push({ pos: fp, boulders: fb });
      }
    }

    if (anyDrifted) {
      if (trace) {
        trace.midPos = Array.from(outPos);
        if (nBoulders > 0) trace.midBoulders = Array.from(outBoulders.subarray(0, nBoulders));
        trace.driftFrames = driftFrames;
        trace.driftedPawnFlags = driftedFlags;
        trace.boulderDrifted = boulderDrifted;
      }
      for (let i = 0; i < nPawns; i++) outPos[i] = entPos[i];
      for (let i = 0; i < nBoulders; i++) outBoulders[i] = entPos[nPawns + i];
    }
  }

  // Phase 3: Swamp lily pads vacated & left unoccupied sink into water
  let nextPadsMask = inPadsMask;
  let sunkMask = 0;
  if (hasPads && touchedPads) {
    for (let i = 0; i < nPawns; i++) {
      const pi = padIdxAt[outPos[i]];
      if (pi >= 0) touchedPads &= ~(1 << pi);
    }
    sunkMask = inPadsMask & touchedPads;
    nextPadsMask = inPadsMask & ~touchedPads;
  }

  if (trace) {
    trace.maxSlideCells = maxSlideCells;
    trace.brokenMask = inCrackedMask & brokenMask;
    trace.sunkMask = sunkMask;
  }

  return {
    crackedMask: hasCracked ? inCrackedMask & ~brokenMask : 0,
    padsMask: hasPads ? nextPadsMask : 0,
  };
}

// ============================================================================
// PUBLIC UI ENTRY POINT: stepLevel() (thin wrapper around shared physics core)
// ============================================================================

export function stepLevel(
  level: LevelData,
  pawns: PawnState[],
  dir: Direction,
  mode: GameMode = 'classic',
  intactCracked?: number[],
  intactPads?: number[],
  boulders?: number[]
): StepOutcome {
  const board = getCompiledBoard(level);
  assertSupportedCombos(board);

  const nPawns = pawns.length;
  const inPos = new Int16Array(nPawns);
  for (let i = 0; i < nPawns; i++) inPos[i] = pawns[i].pos;
  const outPos = new Int16Array(nPawns);

  let inCrackedMask = 0;
  if (board.hasCracked) {
    const active = intactCracked ?? level.cracked ?? [];
    for (let i = 0; i < active.length; i++) {
      const ci = board.crackedIdxAt[active[i]];
      if (ci >= 0) inCrackedMask |= 1 << ci;
    }
  }

  let inPadsMask = 0;
  if (board.hasPads) {
    const active = intactPads ?? level.pads ?? [];
    for (let i = 0; i < active.length; i++) {
      const pi = board.padIdxAt[active[i]];
      if (pi >= 0) inPadsMask |= 1 << pi;
    }
  }

  const origBoulders = board.hasBoulders ? (boulders ?? level.boulders ?? []) : [];
  const nBoulders = origBoulders.length;
  const inBoulders = new Int16Array(nBoulders);
  for (let i = 0; i < nBoulders; i++) inBoulders[i] = origBoulders[i];
  const outBoulders = new Int16Array(nBoulders);

  const units = board.hasLinks ? buildPawnUnits(nPawns, level.links) : [];
  const scratch = createStepScratch(board.nCells, nPawns, units.length, nBoulders);
  const trace: StepTrace = {
    pawns,
    maxSlideCells: 0,
    slid: scratch.slid,
    brokenMask: 0,
    sunkMask: 0,
    boulderMoved: scratch.boulderMoved,
    boulderDrifted: false,
  };

  const res = board.hasLinks
    ? stepLinkedCore(board, units, inPos, inCrackedMask, dir, mode, outPos, scratch, trace)
    : stepUnlinkedCore(
        board,
        inPos,
        inCrackedMask,
        inPadsMask,
        inBoulders,
        nBoulders,
        dir,
        mode,
        outPos,
        outBoulders,
        scratch,
        trace
      );

  const nextPawns: PawnState[] = pawns.map((p, i) => ({ ...p, pos: outPos[i] }));
  const movedIds: number[] = [];
  const blockedIds: number[] = [];
  const newlySeatedIds: number[] = [];
  for (let i = 0; i < nPawns; i++) {
    if (trace.slid[i] > 0) {
      movedIds.push(pawns[i].id);
    } else {
      blockedIds.push(pawns[i].id);
    }
    if (outPos[i] !== inPos[i] && isGoalCellForColor(level, outPos[i], pawns[i].color)) {
      newlySeatedIds.push(pawns[i].id);
    }
  }

  let brokenCracked: number[] | undefined;
  let nextCracked: number[] | undefined;
  if (board.hasCracked) {
    if (trace.brokenMask !== 0) {
      brokenCracked = [];
      for (let i = 0; i < board.crackedCells.length; i++) {
        if ((trace.brokenMask >>> i) & 1) brokenCracked.push(board.crackedCells[i]);
      }
    }
    nextCracked = [];
    for (let i = 0; i < board.crackedCells.length; i++) {
      if ((res.crackedMask >>> i) & 1) nextCracked.push(board.crackedCells[i]);
    }
  }

  let sunkPads: number[] | undefined;
  let nextPads: number[] | undefined;
  if (board.hasPads) {
    if (trace.sunkMask !== 0) {
      sunkPads = [];
      for (let i = 0; i < board.padCells.length; i++) {
        if ((trace.sunkMask >>> i) & 1) sunkPads.push(board.padCells[i]);
      }
    }
    nextPads = [];
    for (let i = 0; i < board.padCells.length; i++) {
      if ((res.padsMask >>> i) & 1) nextPads.push(board.padCells[i]);
    }
  }

  let nextBoulders: number[] | undefined;
  let pushedBoulders: number[] | undefined;
  if (nBoulders > 0) {
    nextBoulders = Array.from(outBoulders);
    const pushed: number[] = [];
    for (let i = 0; i < nBoulders; i++) if (trace.boulderMoved[i]) pushed.push(i);
    if (pushed.length > 0) pushedBoulders = pushed;
  }

  let midPawns: PawnState[] | undefined;
  let driftFrames: DriftFrame[] | undefined;
  let driftedIds: number[] | undefined;
  if (trace.midPos && trace.driftFrames) {
    midPawns = pawns.map((p, i) => ({ ...p, pos: trace.midPos![i] }));
    driftFrames = trace.driftFrames.map((f) => ({
      pawns: pawns.map((p, i) => ({ ...p, pos: f.pos[i] })),
      boulders: f.boulders,
    }));
    const dIds: number[] = [];
    if (trace.driftedPawnFlags) {
      for (let i = 0; i < nPawns; i++) if (trace.driftedPawnFlags[i]) dIds.push(pawns[i].id);
    }
    driftedIds = dIds.length > 0 ? dIds : [-1];
  }

  const netPosChanged =
    nextPawns.some((p, i) => p.pos !== inPos[i]) ||
    (nextBoulders !== undefined && nextBoulders.some((b, i) => b !== origBoulders[i]));

  return {
    changed:
      netPosChanged ||
      (brokenCracked !== undefined && brokenCracked.length > 0) ||
      (sunkPads !== undefined && sunkPads.length > 0),
    nextPawns,
    midPawns,
    midBoulders: trace.midBoulders,
    driftFrames,
    driftedIds,
    movedIds,
    blockedIds,
    newlySeatedIds,
    maxSlideCells: trace.maxSlideCells,
    solved: isSolved(level, nextPawns),
    brokenCracked,
    nextCracked,
    sunkPads,
    nextPads,
    nextBoulders,
    pushedBoulders,
  };
}

// ============================================================================
// GENERIC EXACT SOLVERS: runBfsHint<K>() & runAStarHint<K>()
// Zero duplicated search loops; works with 30-bit integer keys OR string fallback.
// ============================================================================

interface SearchProblem<K> {
  startKey: K;
  isSolvedKey: (key: K) => boolean;
  stepKey: (key: K, dir: Direction) => K;
  heuristic?: (key: K) => number;
  maxNodes: number;
}

function runBfsHint<K>(problem: SearchProblem<K>): HintResult {
  const { startKey, isSolvedKey, stepKey, maxNodes } = problem;
  if (isSolvedKey(startKey)) return { status: 'solved' };

  const visited = new Set<K>([startKey]);
  const queue: K[] = [startKey];
  const firstDir: (Direction | null)[] = [null];
  const depth: number[] = [0];
  let qh = 0;

  while (qh < queue.length && visited.size < maxNodes) {
    const u = queue[qh];
    const fd = firstDir[qh];
    const ud = depth[qh];
    qh++;

    for (let di = 0; di < 4; di++) {
      const dir = ALL_DIRECTIONS[di];
      const v = stepKey(u, dir);
      if (v === u || visited.has(v)) continue;
      const nextFd = fd ?? dir;
      if (isSolvedKey(v)) return { status: 'move', dir: nextFd, dist: ud + 1 };
      visited.add(v);
      queue.push(v);
      firstDir.push(nextFd);
      depth.push(ud + 1);
    }
  }
  return qh < queue.length ? { status: 'unknown' } : { status: 'unsolvable' };
}

function runAStarHint<K>(problem: SearchProblem<K>): HintResult {
  const { startKey, isSolvedKey, stepKey, heuristic, maxNodes } = problem;
  if (isSolvedKey(startKey)) return { status: 'solved' };
  if (!heuristic) return runBfsHint(problem);

  const maxF = 48;
  const h0 = heuristic(startKey);
  if (h0 > maxF) return h0 >= 99 ? { status: 'unsolvable' } : { status: 'unknown' };

  const buckets: K[][] = Array.from({ length: maxF + 1 }, () => []);
  const gDist = new Map<K, number>([[startKey, 0]]);
  const firstDir = new Map<K, Direction>();
  buckets[h0].push(startKey);

  let expanded = 0;
  let hitCap = false;

  for (let f = h0; f <= maxF; f++) {
    const bucket = buckets[f];
    for (let bi = 0; bi < bucket.length; bi++) {
      const u = bucket[bi];
      const g = gDist.get(u)!;
      if (g + heuristic(u) > f) continue;
      if (isSolvedKey(u)) {
        const dir = firstDir.get(u);
        return dir ? { status: 'move', dir, dist: g } : { status: 'solved' };
      }
      if (++expanded > maxNodes) return { status: 'unknown' };

      const uFirst = firstDir.get(u);
      for (let di = 0; di < 4; di++) {
        const dir = ALL_DIRECTIONS[di];
        const v = stepKey(u, dir);
        if (v === u) continue;
        const ng = g + 1;
        const prev = gDist.get(v);
        if (prev === undefined || ng < prev) {
          const hv = heuristic(v);
          const nf = ng + hv;
          if (nf <= maxF) {
            gDist.set(v, ng);
            firstDir.set(v, uFirst ?? dir);
            buckets[nf].push(v);
          } else if (hv < 99) {
            hitCap = true;
          }
        }
      }
    }
  }
  return hitCap ? { status: 'unknown' } : { status: 'unsolvable' };
}

// ============================================================================
// UNIFIED SOLVER DISPATCHER: computeOptimalHintDetailed()
// Chooses the tightest key codec (30-bit packed / complement Hive / string fallback)
// and delegates ALL transitions to the single shared physics core above.
// ============================================================================

function buildGoalChecker(level: LevelData, pawnColors: number[], nCells: number) {
  const nPawns = pawnColors.length;
  const goalsByColor = new Map<number, number[]>();
  for (const [col, pos] of level.goals) {
    const list = goalsByColor.get(col) ?? [];
    list.push(pos);
    goalsByColor.set(col, list);
  }
  const goalMask = new Int8Array(nCells).fill(-1);
  for (const [col, pos] of level.goals) goalMask[pos] = col;

  const isSolvedPos = (pos: ArrayLike<number>): boolean => {
    for (let i = 0; i < nPawns; i++) {
      const col = pawnColors[i];
      if (col >= 0 && goalMask[pos[i]] !== col) return false;
    }
    return true;
  };

  const gridDist = getGridDist(level);
  const heuristicPos = (pos: ArrayLike<number>): number => {
    let h = 0;
    for (let i = 0; i < nPawns; i++) {
      const col = pawnColors[i];
      if (col < 0) continue;
      const gList = goalsByColor.get(col);
      if (!gList || gList.length === 0) continue;
      let best = 99;
      const base = pos[i] * nCells;
      for (let j = 0; j < gList.length; j++) {
        const d = gridDist[base + gList[j]];
        if (d < best) best = d;
      }
      if (best > h) h = best;
    }
    return h;
  };

  return { isSolvedPos, heuristicPos };
}

function sortGroupInPlace(arr: Int16Array, l: number, r: number): void {
  for (let i = l + 1; i < r; i++) {
    const val = arr[i];
    let j = i - 1;
    while (j >= l && arr[j] > val) {
      arr[j + 1] = arr[j];
      j--;
    }
    arr[j + 1] = val;
  }
}

/**
 * Fast exact solver from ANY live board state with explicit tri-state outcome:
 * - 'move':       verified optimal next direction + exact shortest distance `dist`
 * - 'solved':     board is already solved
 * - 'unsolvable': state space exhausted with no winning path (true dead end)
 * - 'unknown':    hit search cap
 */
export function computeOptimalHintDetailed(
  level: LevelData,
  currentPawns: PawnState[],
  mode: GameMode = 'classic',
  maxNodes = 80000,
  intactCracked?: number[],
  intactPads?: number[],
  boulders?: number[]
): HintResult {
  if (isSolved(level, currentPawns)) return { status: 'solved' };

  const board = getCompiledBoard(level);
  assertSupportedCombos(board);

  const { size, nCells, walls, hasLinks, hasCracked, hasPads, hasCurrents, hasBoulders } = board;
  const bits = size <= 5 ? 5 : 6;
  const cellMask = (1 << bits) - 1;
  const nPawns = currentPawns.length;

  let startCrackedMask = 0;
  if (hasCracked) {
    const active = intactCracked ?? level.cracked ?? [];
    for (let i = 0; i < active.length; i++) {
      const ci = board.crackedIdxAt[active[i]];
      if (ci >= 0) startCrackedMask |= 1 << ci;
    }
  }
  const activeCracked = hasCracked && startCrackedMask !== 0;

  let startPadsMask = 0;
  if (hasPads) {
    const active = intactPads ?? level.pads ?? [];
    for (let i = 0; i < active.length; i++) {
      const pi = board.padIdxAt[active[i]];
      if (pi >= 0) startPadsMask |= 1 << pi;
    }
  }

  const activeBoulders = hasBoulders ? (boulders ?? level.boulders ?? []).slice() : [];
  const nBoulders = activeBoulders.length;
  const useAStar = mode === 'classic' && !hasCurrents;

  // --------------------------------------------------------------------------
  // CODEC 1: Crowded / Hive complement packing (colored dots + sorted empty gaps)
  // --------------------------------------------------------------------------
  const numNeutral = currentPawns.filter((p) => p.color < 0).length;
  const numEmpty = nCells - level.walls.length - nPawns;
  const hasStatefulOrMoveGimmicks = hasCracked || hasPads || hasCurrents || hasBoulders;

  if (!hasStatefulOrMoveGimmicks && numNeutral > numEmpty && numEmpty >= 1) {
    // Reorder pawns: colored first (keeping linked pairs at [0, 1] if linked), then neutral
    const units = hasLinks ? buildPawnUnits(nPawns, level.links) : [];
    const coloredIdx: number[] = [];
    const neutralIdx: number[] = [];
    for (let i = 0; i < nPawns; i++) {
      if (currentPawns[i].color >= 0) coloredIdx.push(i);
      else neutralIdx.push(i);
    }
    const nColored = coloredIdx.length;
    const nLinkPairs = hasLinks ? units.filter((u) => u.length === 2).length : 0;
    const totalSlots = nColored - nLinkPairs + numEmpty;

    if (totalSlots * bits <= 30) {
      const pawnColors = currentPawns.map((p) => p.color);
      const { isSolvedPos } = buildGoalChecker(level, pawnColors, nCells);
      const scratch = createStepScratch(nCells, nPawns, units.length, 0);
      const inPos = new Int16Array(nPawns);
      const outPos = new Int16Array(nPawns);
      const dummyBld = new Int16Array(0);
      const occBuf = new Uint8Array(nCells);
      const emptyBuf = new Int16Array(numEmpty);

      // Determine which colored slots are packed (anchors for linked pairs + unlinked colored dots)
      const isSecondOfLink = new Uint8Array(nPawns);
      const linkOffsets: { a: number; b: number; dr: number; dc: number }[] = [];
      if (hasLinks) {
        for (const u of units) {
          if (u.length === 2) {
            const a = u[0];
            const b = u[1];
            isSecondOfLink[b] = 1;
            linkOffsets.push({
              a,
              b,
              dr: Math.floor(currentPawns[b].pos / size) - Math.floor(currentPawns[a].pos / size),
              dc: (currentPawns[b].pos % size) - (currentPawns[a].pos % size),
            });
          }
        }
      }
      const packedColoredIdx = coloredIdx.filter((i) => !isSecondOfLink[i]);
      const nPackedCol = packedColoredIdx.length;

      // Group unlinked same-color slots if no links exist
      const colorGroups: [number, number][] = [];
      if (!hasLinks) {
        const byColor = new Map<number, number[]>();
        for (const i of packedColoredIdx) {
          const c = currentPawns[i].color;
          const arr = byColor.get(c) ?? [];
          arr.push(i);
          byColor.set(c, arr);
        }
        packedColoredIdx.length = 0;
        for (const arr of byColor.values()) {
          const l = packedColoredIdx.length;
          for (const idx of arr) packedColoredIdx.push(idx);
          colorGroups.push([l, packedColoredIdx.length]);
        }
      }
      const colSlotTmp = new Int16Array(nPackedCol);

      const packFromPos = (pos: Int16Array): number => {
        occBuf.fill(0);
        for (let i = 0; i < nPawns; i++) occBuf[pos[i]] = 1;
        for (let i = 0; i < nPackedCol; i++) colSlotTmp[i] = pos[packedColoredIdx[i]];
        for (let g = 0; g < colorGroups.length; g++) {
          const [l, r] = colorGroups[g];
          if (r - l > 1) sortGroupInPlace(colSlotTmp, l, r);
        }
        let ek = 0;
        for (let cell = 0; cell < nCells; cell++) {
          if (!walls[cell] && !occBuf[cell]) emptyBuf[ek++] = cell;
        }
        let key = 0;
        for (let i = 0; i < nPackedCol; i++) key |= colSlotTmp[i] << (bits * i);
        for (let i = 0; i < numEmpty; i++) key |= emptyBuf[i] << (bits * (nPackedCol + i));
        return key;
      };

      const unpackToPos = (key: number, dst: Int16Array): void => {
        occBuf.fill(0);
        for (let i = 0; i < nPackedCol; i++) {
          const p = (key >>> (bits * i)) & cellMask;
          dst[packedColoredIdx[i]] = p;
          occBuf[p] = 1;
        }
        for (let i = 0; i < linkOffsets.length; i++) {
          const lo = linkOffsets[i];
          const ap = dst[lo.a];
          const bp = (Math.floor(ap / size) + lo.dr) * size + (ap % size) + lo.dc;
          dst[lo.b] = bp;
          occBuf[bp] = 1;
        }
        for (let i = 0; i < numEmpty; i++) {
          const ep = (key >>> (bits * (nPackedCol + i))) & cellMask;
          occBuf[ep] = 2; // empty gap marker
        }
        let nk = 0;
        for (let cell = 0; cell < nCells; cell++) {
          if (!walls[cell] && occBuf[cell] === 0) {
            dst[neutralIdx[nk++]] = cell;
          }
        }
      };

      for (let i = 0; i < nPawns; i++) inPos[i] = currentPawns[i].pos;
      const startKey = packFromPos(inPos);

      return runBfsHint<number>({
        startKey,
        maxNodes,
        isSolvedKey: (key) => {
          unpackToPos(key, inPos);
          return isSolvedPos(inPos);
        },
        stepKey: (key, dir) => {
          unpackToPos(key, inPos);
          if (hasLinks) {
            stepLinkedCore(board, units, inPos, 0, dir, mode, outPos, scratch, null);
          } else {
            stepUnlinkedCore(board, inPos, 0, 0, dummyBld, 0, dir, mode, outPos, dummyBld, scratch, null);
          }
          return packFromPos(outPos);
        },
      });
    }
  }

  // --------------------------------------------------------------------------
  // CODEC 2: Standard 30-bit integer packing (fast path for all <= 30-bit boards)
  // --------------------------------------------------------------------------
  const units = hasLinks ? buildPawnUnits(nPawns, level.links) : [];
  const pawnColors = currentPawns.map((p) => p.color);
  const { isSolvedPos, heuristicPos } = buildGoalChecker(level, pawnColors, nCells);
  const scratch = createStepScratch(nCells, nPawns, units.length, nBoulders);
  const inPos = new Int16Array(nPawns);
  const outPos = new Int16Array(nPawns);
  const inBld = new Int16Array(nBoulders);
  const outBld = new Int16Array(nBoulders);

  const extraBits = activeCracked
    ? board.crackedCells.length
    : hasPads
      ? board.padCells.length
      : nBoulders * bits;
  const posSlots = hasLinks ? units.length : nPawns;
  const fitsIn30Bits = posSlots * bits + extraBits <= 30;

  if (fitsIn30Bits) {
    const extraShift = posSlots * bits;

    if (hasLinks) {
      const unitOffsets: { dr: number; dc: number }[][] = units.map((u) => {
        const ar = Math.floor(currentPawns[u[0]].pos / size);
        const ac = currentPawns[u[0]].pos % size;
        return u.map((pi) => ({
          dr: Math.floor(currentPawns[pi].pos / size) - ar,
          dc: (currentPawns[pi].pos % size) - ac,
        }));
      });

      const packLinked = (pos: Int16Array, cmask: number): number => {
        let key = activeCracked ? cmask << extraShift : 0;
        for (let u = 0; u < units.length; u++) key |= pos[units[u][0]] << (bits * u);
        return key;
      };

      const unpackLinked = (key: number, dst: Int16Array): number => {
        for (let u = 0; u < units.length; u++) {
          const anchor = (key >>> (bits * u)) & cellMask;
          const ar = Math.floor(anchor / size);
          const ac = anchor % size;
          const unit = units[u];
          const offs = unitOffsets[u];
          for (let k = 0; k < unit.length; k++) {
            dst[unit[k]] = (ar + offs[k].dr) * size + (ac + offs[k].dc);
          }
        }
        return activeCracked ? key >>> extraShift : 0;
      };

      for (let i = 0; i < nPawns; i++) inPos[i] = currentPawns[i].pos;
      const startKey = packLinked(inPos, startCrackedMask);
      const problem: SearchProblem<number> = {
        startKey,
        maxNodes,
        isSolvedKey: (key) => {
          unpackLinked(key, inPos);
          return isSolvedPos(inPos);
        },
        stepKey: (key, dir) => {
          const cm = unpackLinked(key, inPos);
          const res = stepLinkedCore(board, units, inPos, cm, dir, mode, outPos, scratch, null);
          return packLinked(outPos, res.crackedMask);
        },
        heuristic: useAStar
          ? (key) => {
              unpackLinked(key, inPos);
              return heuristicPos(inPos);
            }
          : undefined,
      };
      return useAStar ? runAStarHint(problem) : runBfsHint(problem);
    }

    // Unlinked 30-bit codec: canonicalize pawns within each color group (and neutral group)
    const groupsByColor = new Map<number, number[]>();
    for (let i = 0; i < nPawns; i++) {
      const col = pawnColors[i];
      const arr = groupsByColor.get(col) ?? [];
      arr.push(i);
      groupsByColor.set(col, arr);
    }
    const perm: number[] = [];
    const groups: [number, number][] = [];
    for (const [col, arr] of groupsByColor.entries()) {
      if (col < 0) continue;
      const l = perm.length;
      for (const idx of arr) perm.push(idx);
      groups.push([l, perm.length]);
    }
    const neutralGroup = groupsByColor.get(-1);
    if (neutralGroup) {
      const l = perm.length;
      for (const idx of neutralGroup) perm.push(idx);
      groups.push([l, perm.length]);
    }
    const tmpSlots = new Int16Array(nPawns);
    const tmpBld = new Int16Array(nBoulders);

    const packUnlinked = (pos: Int16Array, cmask: number, pmask: number, blds: Int16Array): number => {
      for (let i = 0; i < nPawns; i++) tmpSlots[i] = pos[perm[i]];
      for (let g = 0; g < groups.length; g++) {
        const [l, r] = groups[g];
        if (r - l > 1) sortGroupInPlace(tmpSlots, l, r);
      }
      let key = 0;
      for (let i = 0; i < nPawns; i++) key |= tmpSlots[i] << (bits * i);
      if (activeCracked) key |= cmask << extraShift;
      else if (hasPads) key |= pmask << extraShift;
      else if (nBoulders > 0) {
        for (let i = 0; i < nBoulders; i++) tmpBld[i] = blds[i];
        if (nBoulders > 1) sortGroupInPlace(tmpBld, 0, nBoulders);
        for (let i = 0; i < nBoulders; i++) key |= tmpBld[i] << (extraShift + bits * i);
      }
      return key;
    };

    const unpackUnlinked = (key: number, dstPos: Int16Array, dstBld: Int16Array): [number, number] => {
      for (let i = 0; i < nPawns; i++) dstPos[perm[i]] = (key >>> (bits * i)) & cellMask;
      let cm = 0;
      let pm = 0;
      if (activeCracked) cm = key >>> extraShift;
      else if (hasPads) pm = key >>> extraShift;
      else if (nBoulders > 0) {
        for (let i = 0; i < nBoulders; i++) dstBld[i] = (key >>> (extraShift + bits * i)) & cellMask;
      }
      return [cm, pm];
    };

    for (let i = 0; i < nPawns; i++) inPos[i] = currentPawns[i].pos;
    for (let i = 0; i < nBoulders; i++) inBld[i] = activeBoulders[i];
    const startKey = packUnlinked(inPos, startCrackedMask, startPadsMask, inBld);

    const problem: SearchProblem<number> = {
      startKey,
      maxNodes,
      isSolvedKey: (key) => {
        unpackUnlinked(key, inPos, inBld);
        return isSolvedPos(inPos);
      },
      stepKey: (key, dir) => {
        const [cm, pm] = unpackUnlinked(key, inPos, inBld);
        const res = stepUnlinkedCore(
          board,
          inPos,
          cm,
          pm,
          inBld,
          nBoulders,
          dir,
          mode,
          outPos,
          outBld,
          scratch,
          null
        );
        return packUnlinked(outPos, res.crackedMask, res.padsMask, outBld);
      },
      heuristic: useAStar
        ? (key) => {
            unpackUnlinked(key, inPos, inBld);
            return heuristicPos(inPos);
          }
        : undefined,
    };
    return useAStar ? runAStarHint(problem) : runBfsHint(problem);
  }

  // --------------------------------------------------------------------------
  // CODEC 3: Generic string-key fallback (handles >= 2 boulders & >30-bit states)
  // --------------------------------------------------------------------------
  const packString = (pos: Int16Array, cmask: number, pmask: number, blds: Int16Array): string => {
    const bArr = nBoulders > 0 ? Array.from(blds).sort((a, b) => a - b) : [];
    return `${Array.from(pos).join(',')}|${cmask}|${pmask}|${bArr.join(',')}`;
  };

  const unpackString = (key: string, dstPos: Int16Array, dstBld: Int16Array): [number, number] => {
    const parts = key.split('|');
    const ps = parts[0].split(',');
    for (let i = 0; i < nPawns; i++) dstPos[i] = Number(ps[i]);
    const cm = Number(parts[1]);
    const pm = Number(parts[2]);
    if (nBoulders > 0 && parts[3]) {
      const bs = parts[3].split(',');
      for (let i = 0; i < nBoulders; i++) dstBld[i] = Number(bs[i]);
    }
    return [cm, pm];
  };

  for (let i = 0; i < nPawns; i++) inPos[i] = currentPawns[i].pos;
  for (let i = 0; i < nBoulders; i++) inBld[i] = activeBoulders[i];
  const startStr = packString(inPos, startCrackedMask, startPadsMask, inBld);

  const problem: SearchProblem<string> = {
    startKey: startStr,
    maxNodes,
    isSolvedKey: (key) => {
      unpackString(key, inPos, inBld);
      return isSolvedPos(inPos);
    },
    stepKey: (key, dir) => {
      const [cm, pm] = unpackString(key, inPos, inBld);
      const res = hasLinks
        ? stepLinkedCore(board, units, inPos, cm, dir, mode, outPos, scratch, null)
        : stepUnlinkedCore(board, inPos, cm, pm, inBld, nBoulders, dir, mode, outPos, outBld, scratch, null);
      return packString(outPos, res.crackedMask, res.padsMask, outBld);
    },
    heuristic: useAStar
      ? (key) => {
          unpackString(key, inPos, inBld);
          return heuristicPos(inPos);
        }
      : undefined,
  };
  return useAStar ? runAStarHint(problem) : runBfsHint(problem);
}

export function computeOptimalHint(
  level: LevelData,
  currentPawns: PawnState[],
  mode: GameMode = 'classic',
  maxNodes = 80000,
  intactCracked?: number[],
  intactPads?: number[],
  boulders?: number[]
): Direction | null {
  const res = computeOptimalHintDetailed(level, currentPawns, mode, maxNodes, intactCracked, intactPads, boulders);
  return res.status === 'move' ? res.dir : null;
}
