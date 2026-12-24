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
  // Every colored pawn (color >= 0) must stand on a matching goal; neutral bumpers (-1) have no goal.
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

function stepLevelLinked(
  level: LevelData,
  pawns: PawnState[],
  dir: Direction,
  mode: GameMode,
  intactCracked?: number[]
): StepOutcome {
  const size = level.size;
  const nCells = size * size;
  const [dr, dc] = DIR_DELTA[dir];
  const stepOffset = dr * size + dc;
  const walls = new Uint8Array(nCells);
  for (const w of level.walls) walls[w] = 1;

  const activeCracked = intactCracked ?? level.cracked ?? [];
  const crackedSet = activeCracked.length > 0 ? new Set(activeCracked) : null;
  const brokenSet = crackedSet ? new Set<number>() : null;

  const units = buildPawnUnits(pawns.length, level.links);
  const pos = pawns.map((p) => p.pos);
  const slid = new Int16Array(pawns.length);
  const canMove = new Uint8Array(units.length);
  const stationaryOcc = new Uint8Array(nCells);

  const maxTicks = mode === 'ice' ? size - 1 : mode === 'lunar' ? 2 : 1;
  for (let tick = 0; tick < maxTicks; tick++) {
    canMove.fill(1);
    for (let u = 0; u < units.length; u++) {
      const unit = units[u];
      for (let k = 0; k < unit.length; k++) {
        const p = pos[unit[k]];
        const nr = Math.floor(p / size) + dr;
        const nc = (p % size) + dc;
        if (nr < 0 || nr >= size || nc < 0 || nc >= size) {
          canMove[u] = 0;
          break;
        }
        const np = nr * size + nc;
        if (crackedSet?.has(np)) {
          brokenSet!.add(np);
          canMove[u] = 0;
        } else if (walls[np]) {
          canMove[u] = 0;
        }
      }
    }

    let changed = true;
    while (changed) {
      changed = false;
      stationaryOcc.fill(0);
      for (let u = 0; u < units.length; u++) {
        if (!canMove[u]) {
          const unit = units[u];
          for (let k = 0; k < unit.length; k++) stationaryOcc[pos[unit[k]]] = 1;
        }
      }
      for (let u = 0; u < units.length; u++) {
        if (!canMove[u]) continue;
        const unit = units[u];
        for (let k = 0; k < unit.length; k++) {
          if (stationaryOcc[pos[unit[k]] + stepOffset]) {
            canMove[u] = 0;
            changed = true;
            break;
          }
        }
      }
    }

    let anyMoved = false;
    for (let u = 0; u < units.length; u++) {
      if (!canMove[u]) continue;
      anyMoved = true;
      const unit = units[u];
      for (let k = 0; k < unit.length; k++) {
        pos[unit[k]] += stepOffset;
        slid[unit[k]]++;
      }
    }
    if (!anyMoved) break;
  }

  const nextPawns: PawnState[] = pawns.map((p, i) => ({ ...p, pos: pos[i] }));
  const movedIds: number[] = [];
  const blockedIds: number[] = [];
  const newlySeatedIds: number[] = [];
  let maxSlideCells = 0;

  for (let i = 0; i < pawns.length; i++) {
    if (slid[i] > 0) {
      movedIds.push(pawns[i].id);
      if (slid[i] > maxSlideCells) maxSlideCells = slid[i];
      if (isGoalCellForColor(level, pos[i], pawns[i].color)) {
        newlySeatedIds.push(pawns[i].id);
      }
    } else {
      blockedIds.push(pawns[i].id);
    }
  }

  const brokenCracked = brokenSet && brokenSet.size > 0 ? Array.from(brokenSet) : undefined;
  const nextCracked =
    crackedSet && activeCracked.length > 0
      ? brokenSet && brokenSet.size > 0
        ? activeCracked.filter((c) => !brokenSet.has(c))
        : activeCracked
      : undefined;

  return {
    changed: movedIds.length > 0 || (brokenCracked !== undefined && brokenCracked.length > 0),
    nextPawns,
    movedIds,
    blockedIds,
    newlySeatedIds,
    maxSlideCells,
    solved: isSolved(level, nextPawns),
    brokenCracked,
    nextCracked,
  };
}

export function stepLevel(
  level: LevelData,
  pawns: PawnState[],
  dir: Direction,
  mode: GameMode = 'classic',
  intactCracked?: number[],
  intactPads?: number[],
  boulders?: number[]
): StepOutcome {
  const hasLinks = Boolean(level.links && level.links.length > 0);
  const hasCracked = Boolean(level.cracked && level.cracked.length > 0);
  const hasPads = Boolean(level.pads && level.pads.length > 0);
  const hasCurrents = Boolean(level.currents && level.currents.length > 0);
  const hasBoulders = Boolean(level.boulders && level.boulders.length > 0);
  if (
    (hasLinks && (hasPads || hasCurrents || hasBoulders)) ||
    (hasCurrents && (hasPads || hasCracked)) ||
    (hasPads && (hasCracked || hasBoulders)) ||
    (hasCracked && hasBoulders)
  ) {
    throw new Error('Unsupported gimmick combination in stepLevel');
  }
  if (hasLinks) {
    return stepLevelLinked(level, pawns, dir, mode, intactCracked);
  }
  const size = level.size;
  const [dr, dc] = DIR_DELTA[dir];
  const wallSet = new Set(level.walls);
  const activeCracked = intactCracked ?? level.cracked ?? [];
  const crackedSet = activeCracked.length > 0 ? new Set(activeCracked) : null;
  const brokenSet = crackedSet ? new Set<number>() : null;

  const activePads = hasPads ? (intactPads ?? level.pads ?? []) : [];
  const intactPadSet = hasPads ? new Set(activePads) : null;
  if (hasPads && level.pads) {
    for (const p of level.pads) {
      if (!intactPadSet!.has(p)) wallSet.add(p); // sunk pad = impassable water
    }
  }
  const touchedPadSet = hasPads ? new Set<number>() : null;

  const curBoulders = hasBoulders ? (boulders ?? level.boulders ?? []).slice() : [];
  const boulderMoved = hasBoulders ? new Array<boolean>(curBoulders.length).fill(false) : [];

  // Process pawns front-to-back along movement direction so chains resolve simultaneously.
  const order = pawns
    .map((p, idx) => ({ idx, p }))
    .sort((a, b) => {
      const pa = Math.floor(a.p.pos / size) * dr + (a.p.pos % size) * dc;
      const pb = Math.floor(b.p.pos / size) * dr + (b.p.pos % size) * dc;
      return pb - pa;
    });

  const occupied = new Set<number>();
  const swipePawns: PawnState[] = new Array(pawns.length);
  const movedIds: number[] = [];
  const blockedIds: number[] = [];
  const newlySeatedIds: number[] = [];
  let maxSlideCells = 0;

  const findBoulder = (cell: number): number => {
    for (let i = 0; i < curBoulders.length; i++) {
      if (curBoulders[i] === cell) return i;
    }
    return -1;
  };

  for (const { idx, p } of order) {
    let r = Math.floor(p.pos / size);
    let c = p.pos % size;
    let slid = 0;

    if (mode === 'ice' || mode === 'lunar') {
      const stepCap = mode === 'lunar' ? 2 : size;
      while (slid < stepCap) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 0 || nr >= size || nc < 0 || nc >= size) break;
        const npos = nr * size + nc;
        if (crackedSet?.has(npos)) {
          brokenSet!.add(npos);
          break;
        }
        if (wallSet.has(npos) || occupied.has(npos)) break;
        if (hasBoulders) {
          const bi = findBoulder(npos);
          if (bi >= 0) {
            const br = nr + dr;
            const bc = nc + dc;
            if (!boulderMoved[bi] && br >= 0 && br < size && bc >= 0 && bc < size) {
              const bnp = br * size + bc;
              if (!wallSet.has(bnp) && !occupied.has(bnp) && findBoulder(bnp) < 0) {
                curBoulders[bi] = bnp;
                boulderMoved[bi] = true;
                r = nr;
                c = nc;
                slid++;
              }
            }
            break;
          }
        }
        const curPos = r * size + c;
        if (intactPadSet?.has(curPos)) touchedPadSet!.add(curPos);
        r = nr;
        c = nc;
        slid++;
      }
    } else {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
        const npos = nr * size + nc;
        if (crackedSet?.has(npos)) {
          brokenSet!.add(npos);
        } else if (!wallSet.has(npos) && !occupied.has(npos)) {
          const bi = hasBoulders ? findBoulder(npos) : -1;
          if (bi >= 0) {
            const br = nr + dr;
            const bc = nc + dc;
            if (!boulderMoved[bi] && br >= 0 && br < size && bc >= 0 && bc < size) {
              const bnp = br * size + bc;
              if (!wallSet.has(bnp) && !occupied.has(bnp) && findBoulder(bnp) < 0) {
                curBoulders[bi] = bnp;
                boulderMoved[bi] = true;
                r = nr;
                c = nc;
                slid = 1;
              }
            }
          } else {
            const curPos = r * size + c;
            if (intactPadSet?.has(curPos)) touchedPadSet!.add(curPos);
            r = nr;
            c = nc;
            slid = 1;
          }
        }
      }
    }

    const finalPos = r * size + c;
    occupied.add(finalPos);
    swipePawns[idx] = { ...p, pos: finalPos };

    if (slid > 0) {
      movedIds.push(p.id);
      if (slid > maxSlideCells) maxSlideCells = slid;
      if (isGoalCellForColor(level, finalPos, p.color)) {
        newlySeatedIds.push(p.id);
      }
    } else {
      blockedIds.push(p.id);
    }
  }

  // Tide Pool (and Mines + Tide Pool River Quarry): Phase 2 simultaneous chained water current drift
  // for dots AND boulders, repeating until no entity rests on an unblocked current arrow.
  if (level.currents && level.currents.length > 0) {
    const currMap = new Map<number, Direction>(level.currents);
    const nPawns = swipePawns.length;
    const nBoulders = hasBoulders ? curBoulders.length : 0;
    const totalEnt = nPawns + nBoulders;
    const curPos = [...swipePawns.map((p) => p.pos), ...curBoulders];
    const target = new Array<number>(totalEnt);
    const canDrift = new Array<boolean>(totalEnt).fill(false);
    const driftedIdSet = new Set<number>();
    let boulderDrifted = false;
    const driftFrames: DriftFrame[] = [];
    const maxDriftTicks = size * size;

    for (let tick = 0; tick < maxDriftTicks; tick++) {
      for (let i = 0; i < totalEnt; i++) {
        const cd = currMap.get(curPos[i]);
        if (!cd) {
          target[i] = curPos[i];
          canDrift[i] = false;
        } else {
          const [cdr, cdc] = DIR_DELTA[cd];
          const nr = Math.floor(curPos[i] / size) + cdr;
          const nc = (curPos[i] % size) + cdc;
          if (nr < 0 || nr >= size || nc < 0 || nc >= size || wallSet.has(nr * size + nc)) {
            target[i] = curPos[i];
            canDrift[i] = false;
          } else {
            target[i] = nr * size + nc;
            canDrift[i] = true;
          }
        }
      }

      let loopChanged = true;
      while (loopChanged) {
        loopChanged = false;
        const statOcc = new Set<number>();
        const tCount = new Map<number, number>();
        for (let i = 0; i < totalEnt; i++) {
          if (!canDrift[i]) statOcc.add(curPos[i]);
          else tCount.set(target[i], (tCount.get(target[i]) ?? 0) + 1);
        }
        for (let i = 0; i < totalEnt; i++) {
          if (!canDrift[i]) continue;
          for (let j = i + 1; j < totalEnt; j++) {
            if (canDrift[j] && target[i] === curPos[j] && target[j] === curPos[i]) {
              canDrift[i] = false;
              canDrift[j] = false;
              loopChanged = true;
            }
          }
        }
        if (loopChanged) continue;
        for (let i = 0; i < totalEnt; i++) {
          if (!canDrift[i]) continue;
          if (statOcc.has(target[i]) || (tCount.get(target[i]) ?? 0) > 1) {
            canDrift[i] = false;
            loopChanged = true;
          }
        }
      }

      let anyMovedThisTick = false;
      for (let i = 0; i < totalEnt; i++) {
        if (!canDrift[i]) continue;
        anyMovedThisTick = true;
        curPos[i] = target[i];
        if (i < nPawns) driftedIdSet.add(swipePawns[i].id);
        else boulderDrifted = true;
      }
      if (!anyMovedThisTick) break;

      driftFrames.push({
        pawns: swipePawns.map((p, i) => ({ ...p, pos: curPos[i] })),
        boulders: hasBoulders ? curPos.slice(nPawns, totalEnt) : undefined,
      });
    }

    const driftedIds = Array.from(driftedIdSet);
    const finalPawns: PawnState[] =
      driftFrames.length > 0 ? driftFrames[driftFrames.length - 1].pawns : swipePawns;
    const finalBoulders = hasBoulders
      ? driftFrames.length > 0
        ? driftFrames[driftFrames.length - 1].boulders
        : curBoulders
      : undefined;

    const origBoulders = hasBoulders ? (boulders ?? level.boulders ?? []) : [];
    const netChanged =
      finalPawns.some((p, i) => p.pos !== pawns[i].pos) ||
      (finalBoulders !== undefined && finalBoulders.some((b, i) => b !== origBoulders[i]));
    const finalSeated: number[] = [];
    for (let i = 0; i < nPawns; i++) {
      if (finalPawns[i].pos !== pawns[i].pos && isGoalCellForColor(level, finalPawns[i].pos, finalPawns[i].color)) {
        finalSeated.push(finalPawns[i].id);
      }
    }
    const pushedBoulders = hasBoulders
      ? boulderMoved.reduce<number[]>((acc, moved, i) => {
          if (moved) acc.push(i);
          return acc;
        }, [])
      : undefined;
    const anyDrifted = driftedIds.length > 0 || boulderDrifted;

    return {
      changed: netChanged,
      nextPawns: finalPawns,
      midPawns: anyDrifted ? swipePawns : undefined,
      midBoulders: anyDrifted && hasBoulders ? curBoulders : undefined,
      driftFrames: anyDrifted ? driftFrames : undefined,
      driftedIds: anyDrifted ? (driftedIds.length > 0 ? driftedIds : [-1]) : undefined,
      nextBoulders: finalBoulders,
      pushedBoulders: pushedBoulders && pushedBoulders.length > 0 ? pushedBoulders : undefined,
      movedIds,
      blockedIds,
      newlySeatedIds: finalSeated,
      maxSlideCells,
      solved: isSolved(level, finalPawns),
    };
  }

  // Swamp: pads that were vacated and left unoccupied sink into water
  let sunkPads: number[] | undefined;
  let nextPads: number[] | undefined;
  if (hasPads && touchedPadSet) {
    for (const occPos of occupied) touchedPadSet.delete(occPos);
    if (touchedPadSet.size > 0) {
      sunkPads = Array.from(touchedPadSet);
      nextPads = activePads.filter((p) => !touchedPadSet.has(p));
    } else {
      nextPads = activePads;
    }
  }

  const pushedBoulders = hasBoulders
    ? boulderMoved.reduce<number[]>((acc, moved, i) => {
        if (moved) acc.push(i);
        return acc;
      }, [])
    : undefined;

  const brokenCracked = brokenSet && brokenSet.size > 0 ? Array.from(brokenSet) : undefined;
  const nextCracked =
    crackedSet && activeCracked.length > 0
      ? brokenSet && brokenSet.size > 0
        ? activeCracked.filter((c) => !brokenSet.has(c))
        : activeCracked
      : undefined;

  return {
    changed:
      movedIds.length > 0 ||
      (brokenCracked !== undefined && brokenCracked.length > 0) ||
      (sunkPads !== undefined && sunkPads.length > 0),
    nextPawns: swipePawns,
    movedIds,
    blockedIds,
    newlySeatedIds,
    maxSlideCells,
    solved: isSolved(level, swipePawns),
    brokenCracked,
    nextCracked,
    sunkPads,
    nextPads,
    nextBoulders: hasBoulders ? curBoulders : undefined,
    pushedBoulders: pushedBoulders && pushedBoulders.length > 0 ? pushedBoulders : undefined,
  };
}

const gridDistCache = new WeakMap<LevelData, Int8Array>();

function getGridDist(level: LevelData): Int8Array {
  const cached = gridDistCache.get(level);
  if (cached) return cached;

  const size = level.size;
  const nCells = size * size;
  const walls = new Uint8Array(nCells);
  for (const w of level.walls) walls[w] = 1;

  const gridDist = new Int8Array(nCells * nCells).fill(99);
  const qCell = new Int16Array(nCells);
  for (let s = 0; s < nCells; s++) {
    if (walls[s]) continue;
    gridDist[s * nCells + s] = 0;
    let qh = 0;
    let qt = 0;
    qCell[qt++] = s;
    while (qh < qt) {
      const u = qCell[qh++];
      const r = Math.floor(u / size);
      const c = u % size;
      const du = gridDist[s * nCells + u];
      for (const d of ALL_DIRECTIONS) {
        const [dr, dc] = DIR_DELTA[d];
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
          const v = nr * size + nc;
          if (!walls[v] && gridDist[s * nCells + v] === 99) {
            gridDist[s * nCells + v] = du + 1;
            qCell[qt++] = v;
          }
        }
      }
    }
  }
  gridDistCache.set(level, gridDist);
  return gridDist;
}

interface SolverContext {
  size: number;
  nCells: number;
  nPawns: number;
  nColored: number;
  coloredMask: number;
  coloredGroups: [number, number][];
  allGroups: [number, number][];
  startArr: number[];
  goalArr: number[];
  walls: Uint8Array;
  pack: (arr: number[]) => number;
  unpack: (key: number, out: number[]) => void;
}

function prepareSolverContext(level: LevelData, currentPawns: PawnState[], bitsPerPawn: number): SolverContext {
  const size = level.size;
  const nCells = size * size;
  const nPawns = currentPawns.length;
  const walls = new Uint8Array(nCells);
  for (const w of level.walls) walls[w] = 1;

  const colorList = Array.from(new Set(currentPawns.filter((p) => p.color >= 0).map((p) => p.color))).sort(
    (a, b) => a - b
  );
  const coloredGroups: [number, number][] = [];
  const allGroups: [number, number][] = [];
  const startArr: number[] = [];
  const goalArr: number[] = [];

  for (const col of colorList) {
    const l = startArr.length;
    const sp = currentPawns
      .filter((p) => p.color === col)
      .map((p) => p.pos)
      .sort((a, b) => a - b);
    const gp = level.goals
      .filter(([gc]) => gc === col)
      .map(([, gpos]) => gpos)
      .sort((a, b) => a - b);
    startArr.push(...sp);
    goalArr.push(...gp);
    coloredGroups.push([l, startArr.length]);
    allGroups.push([l, startArr.length]);
  }

  const nColored = startArr.length;
  const neutrals = currentPawns
    .filter((p) => p.color < 0)
    .map((p) => p.pos)
    .sort((a, b) => a - b);
  if (neutrals.length > 0) {
    const l = startArr.length;
    startArr.push(...neutrals);
    allGroups.push([l, startArr.length]);
  }

  const mask = (1 << bitsPerPawn) - 1;
  const coloredMask = nColored * bitsPerPawn >= 31 ? -1 : (1 << (bitsPerPawn * nColored)) - 1;
  const sortTmp = new Array<number>(nPawns);

  const pack = (arr: number[]): number => {
    for (let i = 0; i < nPawns; i++) sortTmp[i] = arr[i];
    for (const [l, r] of allGroups) {
      for (let i = l + 1; i < r; i++) {
        const val = sortTmp[i];
        let j = i - 1;
        while (j >= l && sortTmp[j] > val) {
          sortTmp[j + 1] = sortTmp[j];
          j--;
        }
        sortTmp[j + 1] = val;
      }
    }
    let key = 0;
    for (let i = 0; i < nPawns; i++) key |= sortTmp[i] << (bitsPerPawn * i);
    return key;
  };

  const unpack = (key: number, out: number[]): void => {
    for (let i = 0; i < nPawns; i++) out[i] = (key >>> (bitsPerPawn * i)) & mask;
  };

  return { size, nCells, nPawns, nColored, coloredMask, coloredGroups, allGroups, startArr, goalArr, walls, pack, unpack };
}

export function sortOrderInPlace(order: number[], arr: number[], size: number, dr: number, dc: number): void {
  const n = order.length;
  for (let i = 0; i < n; i++) order[i] = i;
  for (let i = 1; i < n; i++) {
    const idx = order[i];
    const pi = Math.floor(arr[idx] / size) * dr + (arr[idx] % size) * dc;
    let j = i - 1;
    while (j >= 0) {
      const pj = Math.floor(arr[order[j]] / size) * dr + (arr[order[j]] % size) * dc;
      if (pj >= pi) break;
      order[j + 1] = order[j];
      j--;
    }
    order[j + 1] = idx;
  }
}

/**
 * Exact BFS solver for Ice mode (supports up to 7x7 = 49 cells & <=5 pawns via 6-bit packing).
 */
function computeIceHint(level: LevelData, currentPawns: PawnState[], maxNodes: number): HintResult {
  const bits = level.size <= 5 ? 5 : 6;
  const ctx = prepareSolverContext(level, currentPawns, bits);
  const { size, nCells, nPawns, nColored, coloredMask, walls, startArr, goalArr, pack, unpack } = ctx;

  const occ = new Uint8Array(nCells);
  const order = new Array<number>(nPawns);
  const nxt = new Array<number>(nPawns);
  const uArr = new Array<number>(nPawns);

  const stepIcePacked = (arr: number[], dir: Direction): number => {
    const [dr, dc] = DIR_DELTA[dir];
    sortOrderInPlace(order, arr, size, dr, dc);
    occ.fill(0);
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
      nxt[i] = fp;
    }
    return pack(nxt);
  };

  const startKey = pack(startArr);
  let goalKey = 0;
  for (let i = 0; i < nColored; i++) goalKey |= goalArr[i] << (bits * i);
  if ((startKey & coloredMask) === goalKey) return { status: 'solved' };

  const firstDir = new Map<number, Direction>();
  const visited = new Set<number>([startKey]);
  const queue: number[] = [startKey];
  const depth: number[] = [0];
  let qh = 0;

  while (qh < queue.length && visited.size < maxNodes) {
    const u = queue[qh];
    const ud = depth[qh];
    qh++;
    unpack(u, uArr);
    const parentFirst = firstDir.get(u);
    for (const dir of ALL_DIRECTIONS) {
      const v = stepIcePacked(uArr, dir);
      if (v === u || visited.has(v)) continue;
      const fd = parentFirst ?? dir;
      if ((v & coloredMask) === goalKey) return { status: 'move', dir: fd, dist: ud + 1 };
      visited.add(v);
      firstDir.set(v, fd);
      queue.push(v);
      depth.push(ud + 1);
    }
  }
  return qh < queue.length ? { status: 'unknown' } : { status: 'unsolvable' };
}

/**
 * Exact solver (BFS for Ice, admissible A* for Classic) when rigid linked pairs exist
 * (supports Forest Vines, Ice Frozen Dots, and Forest+Temple Overgrown Ruins with crumbling bricks!).
 */
function computeLinkedHint(
  level: LevelData,
  currentPawns: PawnState[],
  mode: GameMode,
  maxNodes: number,
  intactCracked?: number[]
): HintResult {
  const size = level.size;
  const nCells = size * size;
  const nPawns = currentPawns.length;
  const walls = new Uint8Array(nCells);
  for (const w of level.walls) walls[w] = 1;

  const allCracked = level.cracked ?? [];
  const kCracked = allCracked.length;
  const crackedIdxAt = new Int8Array(nCells).fill(-1);
  for (let i = 0; i < kCracked; i++) crackedIdxAt[allCracked[i]] = i;
  const intactSet = new Set(intactCracked ?? allCracked);
  let startCmask = 0;
  for (let i = 0; i < kCracked; i++) {
    if (intactSet.has(allCracked[i])) startCmask |= 1 << i;
  }

  const units = buildPawnUnits(nPawns, level.links);
  const nUnits = units.length;
  const bits = size <= 5 ? 5 : 6;
  const cellMask = (1 << bits) - 1;
  const shiftC = bits * nUnits;

  // Store relative [dr, dc] offset of each member pawn relative to its unit's anchor pawn units[u][0].
  const unitOffsets: [number, number][][] = units.map((unit) => {
    const aPos = currentPawns[unit[0]].pos;
    const ar = Math.floor(aPos / size);
    const ac = aPos % size;
    return unit.map((pi) => [Math.floor(currentPawns[pi].pos / size) - ar, (currentPawns[pi].pos % size) - ac]);
  });

  // Goal lookup by color for solved checks & admissible A* heuristic.
  const goalsByColor = new Map<number, number[]>();
  for (const [col, gpos] of level.goals) {
    const arr = goalsByColor.get(col);
    if (arr) arr.push(gpos);
    else goalsByColor.set(col, [gpos]);
  }
  const goalCellColor = new Int8Array(nCells).fill(-2);
  for (const [col, gpos] of level.goals) goalCellColor[gpos] = col;

  const packUnits = (anchors: number[], cmask = 0): number => {
    let key = cmask << shiftC;
    for (let u = 0; u < nUnits; u++) key |= anchors[u] << (bits * u);
    return key;
  };
  const unpackUnits = (key: number, out: number[]): void => {
    for (let u = 0; u < nUnits; u++) out[u] = (key >>> (bits * u)) & cellMask;
  };

  const posBuf = new Int16Array(nPawns);
  const canMove = new Uint8Array(nUnits);
  const stationaryOcc = new Uint8Array(nCells);
  const nextAnchors = new Array<number>(nUnits);
  const uAnchors = new Array<number>(nUnits);
  const vAnchors = new Array<number>(nUnits);

  const expandAnchorsToPos = (anchors: number[]): void => {
    for (let u = 0; u < nUnits; u++) {
      const a = anchors[u];
      const ar = Math.floor(a / size);
      const ac = a % size;
      const unit = units[u];
      const offs = unitOffsets[u];
      for (let k = 0; k < unit.length; k++) {
        posBuf[unit[k]] = (ar + offs[k][0]) * size + (ac + offs[k][1]);
      }
    }
  };

  const isSolvedAnchors = (anchors: number[]): boolean => {
    expandAnchorsToPos(anchors);
    for (let i = 0; i < nPawns; i++) {
      const col = currentPawns[i].color;
      if (col < 0) continue;
      if (goalCellColor[posBuf[i]] !== col) return false;
    }
    return true;
  };

  const stepAnchors = (key: number, anchors: number[], dir: Direction): number => {
    const [dr, dc] = DIR_DELTA[dir];
    const stepOffset = dr * size + dc;
    const cmask = kCracked > 0 ? key >>> shiftC : 0;
    let brokenBits = 0;
    expandAnchorsToPos(anchors);
    for (let u = 0; u < nUnits; u++) nextAnchors[u] = anchors[u];

    const maxTicks = mode === 'ice' ? size - 1 : mode === 'lunar' ? 2 : 1;
    for (let tick = 0; tick < maxTicks; tick++) {
      canMove.fill(1);
      for (let u = 0; u < nUnits; u++) {
        const unit = units[u];
        for (let k = 0; k < unit.length; k++) {
          const p = posBuf[unit[k]];
          const nr = Math.floor(p / size) + dr;
          const nc = (p % size) + dc;
          if (nr < 0 || nr >= size || nc < 0 || nc >= size) {
            canMove[u] = 0;
            break;
          }
          const np = nr * size + nc;
          const ci = kCracked > 0 ? crackedIdxAt[np] : -1;
          if (ci >= 0 && ((cmask >>> ci) & 1)) {
            brokenBits |= 1 << ci;
            canMove[u] = 0;
          } else if (walls[np]) {
            canMove[u] = 0;
          }
        }
      }

      let changed = true;
      while (changed) {
        changed = false;
        stationaryOcc.fill(0);
        for (let u = 0; u < nUnits; u++) {
          if (!canMove[u]) {
            const unit = units[u];
            for (let k = 0; k < unit.length; k++) stationaryOcc[posBuf[unit[k]]] = 1;
          }
        }
        for (let u = 0; u < nUnits; u++) {
          if (!canMove[u]) continue;
          const unit = units[u];
          for (let k = 0; k < unit.length; k++) {
            if (stationaryOcc[posBuf[unit[k]] + stepOffset]) {
              canMove[u] = 0;
              changed = true;
              break;
            }
          }
        }
      }

      let anyMoved = false;
      for (let u = 0; u < nUnits; u++) {
        if (!canMove[u]) continue;
        anyMoved = true;
        const unit = units[u];
        for (let k = 0; k < unit.length; k++) posBuf[unit[k]] += stepOffset;
        nextAnchors[u] += stepOffset;
      }
      if (!anyMoved) break;
    }
    return packUnits(nextAnchors, cmask & ~brokenBits);
  };

  const startAnchors = units.map((u) => currentPawns[u[0]].pos);
  const startKey = packUnits(startAnchors, startCmask);
  if (isSolvedAnchors(startAnchors)) return { status: 'solved' };

  if (mode === 'ice' || mode === 'lunar') {
    const firstDir = new Map<number, Direction>();
    const visited = new Set<number>([startKey]);
    const queue: number[] = [startKey];
    const depth: number[] = [0];
    let qh = 0;
    while (qh < queue.length && visited.size < maxNodes) {
      const u = queue[qh];
      const ud = depth[qh];
      qh++;
      unpackUnits(u, uAnchors);
      const pFirst = firstDir.get(u);
      for (const dir of ALL_DIRECTIONS) {
        const v = stepAnchors(u, uAnchors, dir);
        if (v === u || visited.has(v)) continue;
        const fd = pFirst ?? dir;
        unpackUnits(v, vAnchors);
        if (isSolvedAnchors(vAnchors)) return { status: 'move', dir: fd, dist: ud + 1 };
        visited.add(v);
        firstDir.set(v, fd);
        queue.push(v);
        depth.push(ud + 1);
      }
    }
    return qh < queue.length ? { status: 'unknown' } : { status: 'unsolvable' };
  }

  // Classic exact A* with admissible gridDist heuristic.
  const gridDist = getGridDist(level);
  const heuristic = (anchors: number[]): number => {
    expandAnchorsToPos(anchors);
    let h = 0;
    for (let i = 0; i < nPawns; i++) {
      const col = currentPawns[i].color;
      if (col < 0) continue;
      const gList = goalsByColor.get(col);
      if (!gList || gList.length === 0) continue;
      let best = 99;
      const p = posBuf[i];
      for (let j = 0; j < gList.length; j++) {
        const d = gridDist[p * nCells + gList[j]];
        if (d < best) best = d;
      }
      if (best > h) h = best;
    }
    return h;
  };

  const maxF = 48;
  const buckets: number[][] = Array.from({ length: maxF + 1 }, () => []);
  const gDist = new Map<number, number>();
  const firstDir = new Map<number, Direction>();
  const h0 = heuristic(startAnchors);
  if (h0 > maxF) return h0 >= 99 ? { status: 'unsolvable' } : { status: 'unknown' };
  gDist.set(startKey, 0);
  buckets[h0].push(startKey);

  let expanded = 0;
  let hitCap = false;
  for (let f = h0; f <= maxF; f++) {
    const bucket = buckets[f];
    for (let bi = 0; bi < bucket.length; bi++) {
      const u = bucket[bi];
      const g = gDist.get(u)!;
      unpackUnits(u, uAnchors);
      if (g + heuristic(uAnchors) > f) continue;
      if (isSolvedAnchors(uAnchors)) {
        const dir = firstDir.get(u);
        return dir ? { status: 'move', dir, dist: g } : { status: 'solved' };
      }
      if (++expanded > maxNodes) return { status: 'unknown' };
      for (const dir of ALL_DIRECTIONS) {
        const v = stepAnchors(u, uAnchors, dir);
        if (v === u) continue;
        const ng = g + 1;
        const prev = gDist.get(v);
        if (prev === undefined || ng < prev) {
          unpackUnits(v, vAnchors);
          const hv = heuristic(vAnchors);
          const nf = ng + hv;
          if (nf <= maxF) {
            gDist.set(v, ng);
            firstDir.set(v, g === 0 ? dir : firstDir.get(u)!);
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

/**
 * Shared goal lookup helper for generalized hint solvers (supports neutral ○ dots
 * and multiple dots sharing the same color, e.g. 1-Color Custom gimmick levels).
 */
function buildGoalMatcher(level: LevelData, currentPawns: PawnState[], nCells: number) {
  const goalCellColor = new Int8Array(nCells).fill(-2);
  const goalsByColor = new Map<number, number[]>();
  for (const [col, gpos] of level.goals) {
    goalCellColor[gpos] = col;
    const arr = goalsByColor.get(col);
    if (arr) arr.push(gpos);
    else goalsByColor.set(col, [gpos]);
  }
  const pawnColors = currentPawns.map((p) => p.color);
  const isSolvedArr = (arr: number[]): boolean => {
    for (let i = 0; i < pawnColors.length; i++) {
      const col = pawnColors[i];
      if (col >= 0 && goalCellColor[arr[i]] !== col) return false;
    }
    return true;
  };
  const gridDist = getGridDist(level);
  const heuristic = (arr: number[]): number => {
    let h = 0;
    for (let i = 0; i < pawnColors.length; i++) {
      const col = pawnColors[i];
      if (col < 0) continue;
      const gList = goalsByColor.get(col);
      if (!gList || gList.length === 0) continue;
      let best = 99;
      const p = arr[i];
      for (let j = 0; j < gList.length; j++) {
        const d = gridDist[p * nCells + gList[j]];
        if (d < best) best = d;
      }
      if (best > h) h = best;
    }
    return h;
  };
  return { isSolvedArr, heuristic };
}

/**
 * Exact solver for Temple, Ice+Temple, Desert+Temple (Dusty Ruins), and Custom brick levels.
 * Supports neutral ○ dots, multi-dot same-color groups, and 4x4..7x7 boards.
 */
function computeCrackedHint(
  level: LevelData,
  currentPawns: PawnState[],
  mode: GameMode,
  intactCracked: number[],
  maxNodes: number
): HintResult {
  const size = level.size;
  const nCells = size * size;
  const nPawns = currentPawns.length;
  const allCracked = level.cracked ?? [];
  const kCracked = allCracked.length;
  const bits = size <= 5 ? 5 : 6;
  const cellMask = (1 << bits) - 1;
  const shiftC = bits * nPawns;

  const permWalls = new Uint8Array(nCells);
  for (const w of level.walls) permWalls[w] = 1;

  const crackedIdxAt = new Int8Array(nCells).fill(-1);
  for (let i = 0; i < kCracked; i++) crackedIdxAt[allCracked[i]] = i;

  const intactSet = new Set(intactCracked);
  let startCmask = 0;
  for (let i = 0; i < kCracked; i++) {
    if (intactSet.has(allCracked[i])) startCmask |= 1 << i;
  }

  const startArr = currentPawns.map((p) => p.pos);
  const { isSolvedArr, heuristic } = buildGoalMatcher(level, currentPawns, nCells);

  let startKey = startCmask << shiftC;
  for (let i = 0; i < nPawns; i++) {
    startKey |= startArr[i] << (bits * i);
  }
  if (isSolvedArr(startArr)) return { status: 'solved' };

  const occ = new Uint8Array(nCells);
  const order = new Array<number>(nPawns);
  const uArr = new Array<number>(nPawns);
  const vArr = new Array<number>(nPawns);
  const nxt = new Array<number>(nPawns);

  const unpackPos = (key: number, out: number[]): void => {
    for (let i = 0; i < nPawns; i++) out[i] = (key >>> (bits * i)) & cellMask;
  };

  const stepPacked = (key: number, arr: number[], dir: Direction): number => {
    const [dr, dc] = DIR_DELTA[dir];
    const cmask = key >>> shiftC;
    sortOrderInPlace(order, arr, size, dr, dc);
    occ.fill(0);
    let brokenBits = 0;
    for (let k = 0; k < nPawns; k++) {
      const i = order[k];
      let r = Math.floor(arr[i] / size);
      let c = arr[i] % size;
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
          if (permWalls[np] || occ[np]) break;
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
          } else if (!permWalls[np] && !occ[np]) {
            r = nr;
            c = nc;
          }
        }
      }
      const fp = r * size + c;
      occ[fp] = 1;
      nxt[i] = fp;
    }
    let res = (cmask & ~brokenBits) << shiftC;
    for (let i = 0; i < nPawns; i++) res |= nxt[i] << (bits * i);
    return res;
  };

  if (mode === 'ice' || mode === 'lunar') {
    const firstDir = new Map<number, Direction>();
    const visited = new Set<number>([startKey]);
    const queue: number[] = [startKey];
    const depth: number[] = [0];
    let qh = 0;
    while (qh < queue.length && visited.size < maxNodes) {
      const u = queue[qh];
      const ud = depth[qh];
      qh++;
      unpackPos(u, uArr);
      const pFirst = firstDir.get(u);
      for (const dir of ALL_DIRECTIONS) {
        const v = stepPacked(u, uArr, dir);
        if (v === u || visited.has(v)) continue;
        const fd = pFirst ?? dir;
        unpackPos(v, vArr);
        if (isSolvedArr(vArr)) return { status: 'move', dir: fd, dist: ud + 1 };
        visited.add(v);
        firstDir.set(v, fd);
        queue.push(v);
        depth.push(ud + 1);
      }
    }
    return qh < queue.length ? { status: 'unknown' } : { status: 'unsolvable' };
  }

  const maxF = 48;
  const buckets: number[][] = Array.from({ length: maxF + 1 }, () => []);
  const gDist = new Map<number, number>([[startKey, 0]]);
  const firstDir = new Map<number, Direction>();

  const h0 = heuristic(startArr);
  if (h0 > maxF) return h0 >= 99 ? { status: 'unsolvable' } : { status: 'unknown' };
  buckets[h0].push(startKey);

  let expanded = 0;
  let hitCap = false;
  for (let f = h0; f <= maxF; f++) {
    const bucket = buckets[f];
    for (let bi = 0; bi < bucket.length; bi++) {
      const u = bucket[bi];
      const g = gDist.get(u)!;
      unpackPos(u, uArr);
      if (g + heuristic(uArr) > f) continue;
      if (isSolvedArr(uArr)) {
        const dir = firstDir.get(u);
        return dir ? { status: 'move', dir, dist: g } : { status: 'solved' };
      }
      if (++expanded > maxNodes) return { status: 'unknown' };
      for (const dir of ALL_DIRECTIONS) {
        const v = stepPacked(u, uArr, dir);
        if (v === u) continue;
        const ng = g + 1;
        const prev = gDist.get(v);
        if (prev === undefined || ng < prev) {
          unpackPos(v, vArr);
          const hv = heuristic(vArr);
          const nf = ng + hv;
          if (nf <= maxF) {
            gDist.set(v, ng);
            firstDir.set(v, g === 0 ? dir : firstDir.get(u)!);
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

/**
 * Exact solver for Swamp, Ice+Swamp, and Custom sinking lily pad levels.
 */
function computePadsHint(
  level: LevelData,
  currentPawns: PawnState[],
  mode: GameMode,
  intactPads: number[],
  maxNodes: number
): HintResult {
  const size = level.size;
  const nCells = size * size;
  const nPawns = currentPawns.length;
  const allPads = level.pads ?? [];
  const kPads = allPads.length;
  const bits = size <= 5 ? 5 : 6;
  const cellMask = (1 << bits) - 1;
  const shiftP = bits * nPawns;

  const permWalls = new Uint8Array(nCells);
  for (const w of level.walls) permWalls[w] = 1;

  const padIdxAt = new Int8Array(nCells).fill(-1);
  for (let i = 0; i < kPads; i++) padIdxAt[allPads[i]] = i;

  const intactSet = new Set(intactPads);
  let startPmask = 0;
  for (let i = 0; i < kPads; i++) {
    if (intactSet.has(allPads[i])) startPmask |= 1 << i;
  }

  const startArr = currentPawns.map((p) => p.pos);
  const { isSolvedArr, heuristic } = buildGoalMatcher(level, currentPawns, nCells);

  let startKey = startPmask << shiftP;
  for (let i = 0; i < nPawns; i++) {
    startKey |= startArr[i] << (bits * i);
  }
  if (isSolvedArr(startArr)) return { status: 'solved' };

  const occ = new Uint8Array(nCells);
  const order = new Array<number>(nPawns);
  const uArr = new Array<number>(nPawns);
  const vArr = new Array<number>(nPawns);
  const nxt = new Array<number>(nPawns);

  const unpackPos = (key: number, out: number[]): void => {
    for (let i = 0; i < nPawns; i++) out[i] = (key >>> (bits * i)) & cellMask;
  };

  const stepPacked = (key: number, arr: number[], dir: Direction): number => {
    const [dr, dc] = DIR_DELTA[dir];
    const pmask = key >>> shiftP;
    sortOrderInPlace(order, arr, size, dr, dc);
    occ.fill(0);
    let touchedBits = 0;
    for (let k = 0; k < nPawns; k++) {
      const i = order[k];
      let r = Math.floor(arr[i] / size);
      let c = arr[i] % size;
      if (mode === 'ice' || mode === 'lunar') {
        const stepCap = mode === 'lunar' ? 2 : size;
        for (let step = 0; step < stepCap; step++) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr >= size || nc < 0 || nc >= size) break;
          const np = nr * size + nc;
          const pi = padIdxAt[np];
          const sunk = pi >= 0 && ((pmask >>> pi) & 1) === 0;
          if (permWalls[np] || sunk || occ[np]) break;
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
          if (!permWalls[np] && !sunk && !occ[np]) {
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
      nxt[i] = fp;
    }
    for (let j = 0; j < kPads; j++) {
      if (occ[allPads[j]]) touchedBits &= ~(1 << j);
    }
    let res = (pmask & ~touchedBits) << shiftP;
    for (let i = 0; i < nPawns; i++) res |= nxt[i] << (bits * i);
    return res;
  };

  if (mode === 'ice' || mode === 'lunar') {
    const firstDir = new Map<number, Direction>();
    const visited = new Set<number>([startKey]);
    const queue: number[] = [startKey];
    const depth: number[] = [0];
    let qh = 0;
    while (qh < queue.length && visited.size < maxNodes) {
      const u = queue[qh];
      const ud = depth[qh];
      qh++;
      unpackPos(u, uArr);
      const pFirst = firstDir.get(u);
      for (const dir of ALL_DIRECTIONS) {
        const v = stepPacked(u, uArr, dir);
        if (v === u || visited.has(v)) continue;
        const fd = pFirst ?? dir;
        unpackPos(v, vArr);
        if (isSolvedArr(vArr)) return { status: 'move', dir: fd, dist: ud + 1 };
        visited.add(v);
        firstDir.set(v, fd);
        queue.push(v);
        depth.push(ud + 1);
      }
    }
    return qh < queue.length ? { status: 'unknown' } : { status: 'unsolvable' };
  }

  const maxF = 48;
  const buckets: number[][] = Array.from({ length: maxF + 1 }, () => []);
  const gDist = new Map<number, number>([[startKey, 0]]);
  const firstDir = new Map<number, Direction>();

  const h0 = heuristic(startArr);
  if (h0 > maxF) return h0 >= 99 ? { status: 'unsolvable' } : { status: 'unknown' };
  buckets[h0].push(startKey);

  let expanded = 0;
  let hitCap = false;
  for (let f = h0; f <= maxF; f++) {
    const bucket = buckets[f];
    for (let bi = 0; bi < bucket.length; bi++) {
      const u = bucket[bi];
      const g = gDist.get(u)!;
      unpackPos(u, uArr);
      if (g + heuristic(uArr) > f) continue;
      if (isSolvedArr(uArr)) {
        const dir = firstDir.get(u);
        return dir ? { status: 'move', dir, dist: g } : { status: 'solved' };
      }
      if (++expanded > maxNodes) return { status: 'unknown' };
      for (const dir of ALL_DIRECTIONS) {
        const v = stepPacked(u, uArr, dir);
        if (v === u) continue;
        const ng = g + 1;
        const prev = gDist.get(v);
        if (prev === undefined || ng < prev) {
          unpackPos(v, vArr);
          const hv = heuristic(vArr);
          const nf = ng + hv;
          if (nf <= maxF) {
            gDist.set(v, ng);
            firstDir.set(v, g === 0 ? dir : firstDir.get(u)!);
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

/**
 * Exact BFS solver for Tide Pool, Ice+Tide Pool, Mines+Tide Pool (River Quarry), and Custom current levels.
 */
function computeCurrentsHint(
  level: LevelData,
  currentPawns: PawnState[],
  mode: GameMode,
  maxNodes: number,
  boulders?: number[]
): HintResult {
  const size = level.size;
  const nCells = size * size;
  const nPawns = currentPawns.length;
  const hasBoulder = Boolean(level.boulders && level.boulders.length > 0);
  const totalEnt = nPawns + (hasBoulder ? 1 : 0);
  const bits = size <= 5 ? 5 : 6;
  const cellMask = (1 << bits) - 1;

  const walls = new Uint8Array(nCells);
  for (const w of level.walls) walls[w] = 1;

  const currDr = new Int8Array(nCells);
  const currDc = new Int8Array(nCells);
  const hasCurr = new Uint8Array(nCells);
  for (const [cell, cdir] of level.currents ?? []) {
    hasCurr[cell] = 1;
    currDr[cell] = DIR_DELTA[cdir][0];
    currDc[cell] = DIR_DELTA[cdir][1];
  }

  const startArr = currentPawns.map((p) => p.pos);
  const { isSolvedArr } = buildGoalMatcher(level, currentPawns, nCells);

  let startKey = hasBoulder ? ((boulders ?? level.boulders)![0] << (bits * nPawns)) : 0;
  for (let i = 0; i < nPawns; i++) {
    startKey |= startArr[i] << (bits * i);
  }
  if (isSolvedArr(startArr)) return { status: 'solved' };

  const occ = new Uint8Array(nCells);
  const statOcc = new Uint8Array(nCells);
  const tCount = new Uint8Array(nCells);
  const order = new Array<number>(nPawns);
  const uArr = new Array<number>(totalEnt);
  const vArr = new Array<number>(totalEnt);
  const mid = new Array<number>(totalEnt);
  const target = new Array<number>(totalEnt);
  const canDrift = new Uint8Array(totalEnt);

  const unpackPos = (key: number, out: number[]): void => {
    for (let i = 0; i < totalEnt; i++) out[i] = (key >>> (bits * i)) & cellMask;
  };

  const stepPacked = (arr: number[], dir: Direction): number => {
    const [dr, dc] = DIR_DELTA[dir];
    let bpos = hasBoulder ? arr[nPawns] : -1;
    let bMoved = false;
    sortOrderInPlace(order, arr, size, dr, dc);
    occ.fill(0);
    for (let k = 0; k < nPawns; k++) {
      const i = order[k];
      let r = Math.floor(arr[i] / size);
      let c = arr[i] % size;
      if (mode === 'ice' || mode === 'lunar') {
        const stepCap = mode === 'lunar' ? 2 : size;
        for (let step = 0; step < stepCap; step++) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr >= size || nc < 0 || nc >= size) break;
          const np = nr * size + nc;
          if (walls[np] || occ[np]) break;
          if (hasBoulder && np === bpos) {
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
            if (hasBoulder && np === bpos) {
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
      mid[i] = fp;
    }
    if (hasBoulder) mid[nPawns] = bpos;

    for (let tick = 0; tick < nCells; tick++) {
      for (let i = 0; i < totalEnt; i++) {
        const mp = mid[i];
        if (!hasCurr[mp]) {
          target[i] = mp;
          canDrift[i] = 0;
        } else {
          const nr = Math.floor(mp / size) + currDr[mp];
          const nc = (mp % size) + currDc[mp];
          if (nr < 0 || nr >= size || nc < 0 || nc >= size || walls[nr * size + nc]) {
            target[i] = mp;
            canDrift[i] = 0;
          } else {
            target[i] = nr * size + nc;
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
          if (!canDrift[i]) statOcc[mid[i]] = 1;
          else tCount[target[i]]++;
        }
        for (let i = 0; i < totalEnt; i++) {
          if (!canDrift[i]) continue;
          for (let j = i + 1; j < totalEnt; j++) {
            if (canDrift[j] && target[i] === mid[j] && target[j] === mid[i]) {
              canDrift[i] = 0;
              canDrift[j] = 0;
              changed = true;
            }
          }
        }
        if (changed) continue;
        for (let i = 0; i < totalEnt; i++) {
          if (!canDrift[i]) continue;
          if (statOcc[target[i]] || tCount[target[i]] > 1) {
            canDrift[i] = 0;
            changed = true;
          }
        }
      }

      let anyMoved = false;
      for (let i = 0; i < totalEnt; i++) {
        if (canDrift[i]) {
          mid[i] = target[i];
          anyMoved = true;
        }
      }
      if (!anyMoved) break;
    }

    let res = 0;
    for (let i = 0; i < totalEnt; i++) {
      res |= mid[i] << (bits * i);
    }
    return res;
  };

  const firstDir = new Map<number, Direction>();
  const visited = new Set<number>([startKey]);
  const queue: number[] = [startKey];
  const depth: number[] = [0];
  let qh = 0;
  while (qh < queue.length && visited.size < maxNodes) {
    const u = queue[qh];
    const ud = depth[qh];
    qh++;
    unpackPos(u, uArr);
    const pFirst = firstDir.get(u);
    for (const dir of ALL_DIRECTIONS) {
      const v = stepPacked(uArr, dir);
      if (v === u || visited.has(v)) continue;
      const fd = pFirst ?? dir;
      unpackPos(v, vArr);
      if (isSolvedArr(vArr)) return { status: 'move', dir: fd, dist: ud + 1 };
      visited.add(v);
      firstDir.set(v, fd);
      queue.push(v);
      depth.push(ud + 1);
    }
  }
  return qh < queue.length ? { status: 'unknown' } : { status: 'unsolvable' };
}

/**
 * Exact solver for Mines, Ice Quarry, and Custom pushable boulder levels.
 */
function computeBouldersHint(
  level: LevelData,
  currentPawns: PawnState[],
  mode: GameMode,
  curBoulders: number[],
  maxNodes: number
): HintResult {
  const size = level.size;
  const nCells = size * size;
  const nPawns = currentPawns.length;
  const bits = size <= 5 ? 5 : 6;
  const cellMask = (1 << bits) - 1;
  const shiftB = bits * nPawns;

  const walls = new Uint8Array(nCells);
  for (const w of level.walls) walls[w] = 1;

  const startArr = currentPawns.map((p) => p.pos);
  const { isSolvedArr, heuristic } = buildGoalMatcher(level, currentPawns, nCells);

  let startKey = (curBoulders[0] ?? 0) << shiftB;
  for (let i = 0; i < nPawns; i++) {
    startKey |= startArr[i] << (bits * i);
  }
  if (isSolvedArr(startArr)) return { status: 'solved' };

  const occ = new Uint8Array(nCells);
  const order = new Array<number>(nPawns);
  const uArr = new Array<number>(nPawns);
  const vArr = new Array<number>(nPawns);
  const nxt = new Array<number>(nPawns);

  const unpackPos = (key: number, out: number[]): void => {
    for (let i = 0; i < nPawns; i++) out[i] = (key >>> (bits * i)) & cellMask;
  };

  const stepPacked = (key: number, arr: number[], dir: Direction): number => {
    const [dr, dc] = DIR_DELTA[dir];
    let bpos = (key >>> shiftB) & cellMask;
    let bMoved = false;
    sortOrderInPlace(order, arr, size, dr, dc);
    occ.fill(0);
    for (let k = 0; k < nPawns; k++) {
      const i = order[k];
      let r = Math.floor(arr[i] / size);
      let c = arr[i] % size;
      if (mode === 'ice' || mode === 'lunar') {
        const stepCap = mode === 'lunar' ? 2 : size;
        for (let step = 0; step < stepCap; step++) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr >= size || nc < 0 || nc >= size) break;
          const np = nr * size + nc;
          if (walls[np] || occ[np]) break;
          if (np === bpos) {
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
            if (np === bpos) {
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
      nxt[i] = fp;
    }
    let res = bpos << shiftB;
    for (let i = 0; i < nPawns; i++) res |= nxt[i] << (bits * i);
    return res;
  };

  if (mode === 'ice' || mode === 'lunar') {
    const firstDir = new Map<number, Direction>();
    const visited = new Set<number>([startKey]);
    const queue: number[] = [startKey];
    const depth: number[] = [0];
    let qh = 0;
    while (qh < queue.length && visited.size < maxNodes) {
      const u = queue[qh];
      const ud = depth[qh];
      qh++;
      unpackPos(u, uArr);
      const pFirst = firstDir.get(u);
      for (const dir of ALL_DIRECTIONS) {
        const v = stepPacked(u, uArr, dir);
        if (v === u || visited.has(v)) continue;
        const fd = pFirst ?? dir;
        unpackPos(v, vArr);
        if (isSolvedArr(vArr)) return { status: 'move', dir: fd, dist: ud + 1 };
        visited.add(v);
        firstDir.set(v, fd);
        queue.push(v);
        depth.push(ud + 1);
      }
    }
    return qh < queue.length ? { status: 'unknown' } : { status: 'unsolvable' };
  }

  const maxF = 48;
  const buckets: number[][] = Array.from({ length: maxF + 1 }, () => []);
  const gDist = new Map<number, number>([[startKey, 0]]);
  const firstDir = new Map<number, Direction>();

  const h0 = heuristic(startArr);
  if (h0 > maxF) return h0 >= 99 ? { status: 'unsolvable' } : { status: 'unknown' };
  buckets[h0].push(startKey);

  let expanded = 0;
  let hitCap = false;
  for (let f = h0; f <= maxF; f++) {
    const bucket = buckets[f];
    for (let bi = 0; bi < bucket.length; bi++) {
      const u = bucket[bi];
      const g = gDist.get(u)!;
      unpackPos(u, uArr);
      if (g + heuristic(uArr) > f) continue;
      if (isSolvedArr(uArr)) {
        const dir = firstDir.get(u);
        return dir ? { status: 'move', dir, dist: g } : { status: 'solved' };
      }
      if (++expanded > maxNodes) return { status: 'unknown' };
      for (const dir of ALL_DIRECTIONS) {
        const v = stepPacked(u, uArr, dir);
        if (v === u) continue;
        const ng = g + 1;
        const prev = gDist.get(v);
        if (prev === undefined || ng < prev) {
          unpackPos(v, vArr);
          const hv = heuristic(vArr);
          const nf = ng + hv;
          if (nf <= maxF) {
            gDist.set(v, ng);
            firstDir.set(v, g === 0 ? dir : firstDir.get(u)!);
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

/**
 * Fast exact solver from ANY live board state with explicit tri-state outcome:
 * - 'move':       verified optimal next direction
 * - 'solved':     board is already solved
 * - 'unsolvable': state space exhausted with no winning path (true dead end)
 * - 'unknown':    hit search cap or unsupported multi-boulder state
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
  const activeBoulders = boulders ?? level.boulders;
  if (activeBoulders && activeBoulders.length > 1) {
    return { status: 'unknown' };
  }
  const nCellsCheck = level.size * level.size;
  const numNeutralCheck = currentPawns.filter((p) => p.color < 0).length;
  const numEmptyCheck = nCellsCheck - level.walls.length - currentPawns.length;
  const hasBoardGimmicks = Boolean(
    (level.cracked && level.cracked.length > 0) ||
      (level.pads && level.pads.length > 0) ||
      (level.currents && level.currents.length > 0) ||
      (level.boulders && level.boulders.length > 0)
  );
  if (!hasBoardGimmicks && numNeutralCheck > numEmptyCheck && numEmptyCheck >= 1) {
    if (level.links && level.links.length > 0) {
      return computeCrowdedLinkedHint(level, currentPawns, mode, maxNodes);
    }
    return computeCrowdedHint(level, currentPawns, mode, maxNodes);
  }
  if (level.links && level.links.length > 0) {
    return computeLinkedHint(level, currentPawns, mode, maxNodes, intactCracked);
  }
  if (level.cracked && level.cracked.length > 0) {
    const remaining = intactCracked ?? level.cracked;
    if (remaining.length > 0) {
      return computeCrackedHint(level, currentPawns, mode, remaining, maxNodes);
    }
  }
  if (level.pads && level.pads.length > 0) {
    const remaining = intactPads ?? level.pads;
    return computePadsHint(level, currentPawns, mode, remaining, maxNodes);
  }
  if (level.currents && level.currents.length > 0) {
    return computeCurrentsHint(level, currentPawns, mode, maxNodes, boulders);
  }
  if (level.boulders && level.boulders.length > 0) {
    const cur = boulders ?? level.boulders;
    return computeBouldersHint(level, currentPawns, mode, cur, maxNodes);
  }
  if (mode === 'ice') {
    return computeIceHint(level, currentPawns, maxNodes);
  }
  if (mode === 'lunar') {
    return computeLunarHint(level, currentPawns, maxNodes);
  }

  const bits = level.size <= 5 ? 5 : 6;
  const ctx = prepareSolverContext(level, currentPawns, bits);
  const { size, nCells, nPawns, nColored, coloredMask, coloredGroups, walls, startArr, goalArr, pack, unpack } = ctx;
  const gridDist = getGridDist(level);

  const heuristic = (arr: number[]): number => {
    let h = 0;
    for (const [l, r] of coloredGroups) {
      if (r - l === 1) {
        const d = gridDist[arr[l] * nCells + goalArr[l]];
        if (d > h) h = d;
      } else {
        for (let i = l; i < r; i++) {
          let best = 99;
          for (let j = l; j < r; j++) {
            const d = gridDist[arr[i] * nCells + goalArr[j]];
            if (d < best) best = d;
          }
          if (best > h) h = best;
        }
        for (let j = l; j < r; j++) {
          let best = 99;
          for (let i = l; i < r; i++) {
            const d = gridDist[arr[i] * nCells + goalArr[j]];
            if (d < best) best = d;
          }
          if (best > h) h = best;
        }
      }
    }
    return h;
  };

  const occ = new Uint8Array(nCells);
  const order = new Array<number>(nPawns);
  const nxt = new Array<number>(nPawns);
  const uArr = new Array<number>(nPawns);
  const vArr = new Array<number>(nPawns);

  const stepPacked = (arr: number[], dir: Direction): number => {
    const [dr, dc] = DIR_DELTA[dir];
    sortOrderInPlace(order, arr, size, dr, dc);
    occ.fill(0);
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
          nxt[i] = np;
          continue;
        }
      }
      occ[arr[i]] = 1;
      nxt[i] = arr[i];
    }
    return pack(nxt);
  };

  const startKey = pack(startArr);
  let goalKey = 0;
  for (let i = 0; i < nColored; i++) goalKey |= goalArr[i] << (bits * i);
  if ((startKey & coloredMask) === goalKey) return { status: 'solved' };

  const maxF = 48;
  const buckets: number[][] = Array.from({ length: maxF + 1 }, () => []);
  const gDist = new Map<number, number>();
  const firstDir = new Map<number, Direction>();

  const h0 = heuristic(startArr);
  if (h0 > maxF) return h0 >= 99 ? { status: 'unsolvable' } : { status: 'unknown' };
  gDist.set(startKey, 0);
  buckets[h0].push(startKey);

  let expanded = 0;
  let hitCap = false;
  for (let f = h0; f <= maxF; f++) {
    const bucket = buckets[f];
    for (let bi = 0; bi < bucket.length; bi++) {
      const u = bucket[bi];
      const g = gDist.get(u)!;
      unpack(u, uArr);
      if (g + heuristic(uArr) > f) continue;
      if ((u & coloredMask) === goalKey) {
        const dir = firstDir.get(u);
        return dir ? { status: 'move', dir, dist: g } : { status: 'solved' };
      }
      if (++expanded > maxNodes) return { status: 'unknown' };
      for (const dir of ALL_DIRECTIONS) {
        const v = stepPacked(uArr, dir);
        if (v === u) continue;
        const ng = g + 1;
        const prev = gDist.get(v);
        if (prev === undefined || ng < prev) {
          unpack(v, vArr);
          const hv = heuristic(vArr);
          const nf = ng + hv;
          if (nf <= maxF) {
            gDist.set(v, ng);
            firstDir.set(v, g === 0 ? dir : firstDir.get(u)!);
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

/**
 * Complement-packing exact BFS for crowded Hive boards where neutral ○ dots
 * outnumber empty cells: encodes `(coloredPawnPositions, sortedEmptyCellPositions)`
 * in <= 30 bits. Supports Classic, Lunar (2-step), and Ice modes.
 */
function computeCrowdedHint(
  level: LevelData,
  currentPawns: PawnState[],
  mode: GameMode,
  maxNodes: number
): HintResult {
  const size = level.size;
  const nCells = size * size;
  const bits = size <= 5 ? 5 : 6;
  const cellMask = (1 << bits) - 1;

  const walls = new Uint8Array(nCells);
  for (const w of level.walls) walls[w] = 1;

  const colored = currentPawns.filter((p) => p.color >= 0).sort((a, b) => a.color - b.color || a.id - b.id);
  const nColored = colored.length;
  const occInit = new Uint8Array(nCells);
  for (const p of currentPawns) occInit[p.pos] = 1;
  const startEmpty: number[] = [];
  for (let i = 0; i < nCells; i++) {
    if (!walls[i] && !occInit[i]) startEmpty.push(i);
  }
  const nEmpty = startEmpty.length;
  if ((nColored + nEmpty) * bits > 30) return { status: 'unknown' };

  const coloredGroups: [number, number][] = [];
  let gi = 0;
  while (gi < nColored) {
    let gj = gi + 1;
    while (gj < nColored && colored[gj].color === colored[gi].color) gj++;
    coloredGroups.push([gi, gj]);
    gi = gj;
  }

  const goalsSorted = level.goals.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const goalArr = goalsSorted.map((g) => g[1]);
  for (const [l, r] of coloredGroups) {
    for (let i = l + 1; i < r; i++) {
      const v = goalArr[i];
      let j = i - 1;
      while (j >= l && goalArr[j] > v) {
        goalArr[j + 1] = goalArr[j];
        j--;
      }
      goalArr[j + 1] = v;
    }
  }
  let goalKey = 0;
  for (let i = 0; i < nColored; i++) goalKey |= goalArr[i] << (bits * i);
  const coloredMask = (1 << (bits * nColored)) - 1;

  const pack = (cArr: number[], eArr: number[]): number => {
    for (const [l, r] of coloredGroups) {
      for (let i = l + 1; i < r; i++) {
        const v = cArr[i];
        let j = i - 1;
        while (j >= l && cArr[j] > v) {
          cArr[j + 1] = cArr[j];
          j--;
        }
        cArr[j + 1] = v;
      }
    }
    for (let i = 1; i < nEmpty; i++) {
      const v = eArr[i];
      let j = i - 1;
      while (j >= 0 && eArr[j] > v) {
        eArr[j + 1] = eArr[j];
        j--;
      }
      eArr[j + 1] = v;
    }
    let key = 0;
    for (let i = 0; i < nColored; i++) key |= cArr[i] << (bits * i);
    for (let i = 0; i < nEmpty; i++) key |= eArr[i] << (bits * (nColored + i));
    return key;
  };

  const cBuf = colored.map((p) => p.pos);
  const eBuf = startEmpty.slice();
  const startKey = pack(cBuf, eBuf);
  if ((startKey & coloredMask) === goalKey) return { status: 'solved' };

  const cell = new Int8Array(nCells);
  const line = new Int8Array(size);
  const nextC = new Array<number>(nColored);
  const nextE = new Array<number>(nEmpty);
  const maxStep = mode === 'ice' ? size : mode === 'lunar' ? 2 : 1;

  const processLine = (r0: number, c0: number, sr: number, sc: number) => {
    let len = 0;
    let r = r0;
    let c = c0;
    while (r >= 0 && r < size && c >= 0 && c < size) {
      line[len++] = r * size + c;
      r += sr;
      c += sc;
    }
    let i = 0;
    while (i < len) {
      if (cell[line[i]] === -2) {
        i++;
        continue;
      }
      const s = i;
      while (i < len && cell[line[i]] !== -2) i++;
      const e = i;
      if (maxStep >= size) {
        let w = s;
        for (let k = s; k < e; k++) {
          const tok = cell[line[k]];
          if (tok !== -1) {
            cell[line[k]] = -1;
            cell[line[w++]] = tok;
          }
        }
      } else {
        for (let step = 0; step < maxStep; step++) {
          for (let k = s + 1; k < e; k++) {
            if (cell[line[k]] !== -1 && cell[line[k - 1]] === -1) {
              cell[line[k - 1]] = cell[line[k]];
              cell[line[k]] = -1;
            }
          }
        }
      }
    }
  };

  const stepPacked = (key: number, dir: Direction): number => {
    for (let i = 0; i < nCells; i++) cell[i] = walls[i] ? -2 : 99;
    for (let i = 0; i < nEmpty; i++) cell[(key >>> (bits * (nColored + i))) & cellMask] = -1;
    for (let i = 0; i < nColored; i++) cell[(key >>> (bits * i)) & cellMask] = i;

    if (dir === 'U') for (let c = 0; c < size; c++) processLine(0, c, 1, 0);
    else if (dir === 'D') for (let c = 0; c < size; c++) processLine(size - 1, c, -1, 0);
    else if (dir === 'L') for (let r = 0; r < size; r++) processLine(r, 0, 0, 1);
    else for (let r = 0; r < size; r++) processLine(r, size - 1, 0, -1);

    let ek = 0;
    for (let i = 0; i < nCells; i++) {
      const tok = cell[i];
      if (tok === -1) nextE[ek++] = i;
      else if (tok >= 0 && tok < nColored) nextC[tok] = i;
    }
    return pack(nextC, nextE);
  };

  const visited = new Set<number>([startKey]);
  const q: number[] = [startKey];
  const firstDir: (Direction | null)[] = [null];
  const depth: number[] = [0];
  let qh = 0;

  while (qh < q.length) {
    const u = q[qh];
    const fd = firstDir[qh];
    const ud = depth[qh];
    qh++;
    if (visited.size >= maxNodes) return { status: 'unknown' };
    for (const dir of ALL_DIRECTIONS) {
      const v = stepPacked(u, dir);
      if (v === u || visited.has(v)) continue;
      const nextFd = fd ?? dir;
      if ((v & coloredMask) === goalKey) return { status: 'move', dir: nextFd, dist: ud + 1 };
      visited.add(v);
      q.push(v);
      firstDir.push(nextFd);
      depth.push(ud + 1);
    }
  }
  return { status: 'unsolvable' };
}

/**
 * Complement-packing exact BFS for Hive + Forest (crowded board + rigid vine-linked
 * pair): packs `(linkAnchor, freeColoredPositions..., sortedEmptyCells...)` in <= 30 bits.
 */
function computeCrowdedLinkedHint(
  level: LevelData,
  currentPawns: PawnState[],
  mode: GameMode,
  maxNodes: number
): HintResult {
  const links = level.links;
  if (!links || links.length !== 1) return { status: 'unknown' };
  const size = level.size;
  const nCells = size * size;
  const bits = size <= 5 ? 5 : 6;
  const cellMask = (1 << bits) - 1;

  const walls = new Uint8Array(nCells);
  for (const w of level.walls) walls[w] = 1;

  const [aIdx, bIdx] = links[0];
  const pawnA = currentPawns[aIdx];
  const pawnB = currentPawns[bIdx];
  if (!pawnA || !pawnB) return { status: 'unknown' };
  const linkOffset = pawnB.pos - pawnA.pos;

  const freeColored = currentPawns.filter((_, idx) => idx !== aIdx && idx !== bIdx && currentPawns[idx].color >= 0);
  const nFree = freeColored.length;
  const occInit = new Uint8Array(nCells);
  for (const p of currentPawns) occInit[p.pos] = 1;
  const startEmpty: number[] = [];
  for (let i = 0; i < nCells; i++) {
    if (!walls[i] && !occInit[i]) startEmpty.push(i);
  }
  const nEmpty = startEmpty.length;
  if ((1 + nFree + nEmpty) * bits > 30) return { status: 'unknown' };

  const goalsByColor = new Map<number, Set<number>>();
  for (const [col, pos] of level.goals) {
    let set = goalsByColor.get(col);
    if (!set) {
      set = new Set<number>();
      goalsByColor.set(col, set);
    }
    set.add(pos);
  }

  const isSolvedState = (anchor: number, freeArr: number[]): boolean => {
    if (pawnA.color >= 0 && !goalsByColor.get(pawnA.color)?.has(anchor)) return false;
    if (pawnB.color >= 0 && !goalsByColor.get(pawnB.color)?.has(anchor + linkOffset)) return false;
    for (let i = 0; i < nFree; i++) {
      if (!goalsByColor.get(freeColored[i].color)?.has(freeArr[i])) return false;
    }
    return true;
  };

  const pack = (anchor: number, freeArr: number[], eArr: number[]): number => {
    for (let i = 1; i < nEmpty; i++) {
      const v = eArr[i];
      let j = i - 1;
      while (j >= 0 && eArr[j] > v) {
        eArr[j + 1] = eArr[j];
        j--;
      }
      eArr[j + 1] = v;
    }
    let key = anchor;
    for (let i = 0; i < nFree; i++) key |= freeArr[i] << (bits * (1 + i));
    for (let i = 0; i < nEmpty; i++) key |= eArr[i] << (bits * (1 + nFree + i));
    return key;
  };

  const startFree = freeColored.map((p) => p.pos);
  if (isSolvedState(pawnA.pos, startFree)) return { status: 'solved' };
  const startKey = pack(pawnA.pos, startFree, startEmpty.slice());

  const cellType = new Int8Array(nCells);
  const unitA = new Int16Array(nCells);
  const unitB = new Int16Array(nCells);
  const unitTag = new Int8Array(nCells);
  const canMove = new Uint8Array(nCells);
  const statOcc = new Uint8Array(nCells);
  const occOut = new Uint8Array(nCells);
  const nextFree = new Array<number>(nFree);
  const nextE = new Array<number>(nEmpty);
  const maxTicks = mode === 'ice' ? size - 1 : mode === 'lunar' ? 2 : 1;

  const stepPacked = (key: number, dir: Direction): number => {
    const [dr, dc] = DIR_DELTA[dir];
    const stepOff = dr * size + dc;
    const anchor = key & cellMask;
    const p1 = anchor + linkOffset;

    for (let i = 0; i < nCells; i++) cellType[i] = walls[i] ? -2 : 99;
    for (let i = 0; i < nEmpty; i++) cellType[(key >>> (bits * (1 + nFree + i))) & cellMask] = -1;
    cellType[anchor] = 0;
    cellType[p1] = 1;
    for (let i = 0; i < nFree; i++) cellType[(key >>> (bits * (1 + i))) & cellMask] = 2 + i;

    let nUnits = 1;
    unitA[0] = anchor;
    unitB[0] = p1;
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
          if (br < 0 || br >= size || bc < 0 || bc >= size || walls[br * size + bc]) {
            canMove[u] = 0;
          }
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
    for (let i = 0; i < nCells; i++) {
      if (!walls[i] && !occOut[i]) nextE[ek++] = i;
    }
    return pack(nxtAnchor, nextFree, nextE);
  };

  const visited = new Set<number>([startKey]);
  const q: number[] = [startKey];
  const firstDir: (Direction | null)[] = [null];
  const depth: number[] = [0];
  let qh = 0;

  while (qh < q.length) {
    const u = q[qh];
    const fd = firstDir[qh];
    const ud = depth[qh];
    qh++;
    if (visited.size >= maxNodes) return { status: 'unknown' };
    for (const dir of ALL_DIRECTIONS) {
      const v = stepPacked(u, dir);
      if (v === u || visited.has(v)) continue;
      const nextFd = fd ?? dir;
      const va = v & cellMask;
      for (let i = 0; i < nFree; i++) nextFree[i] = (v >>> (bits * (1 + i))) & cellMask;
      if (isSolvedState(va, nextFree)) return { status: 'move', dir: nextFd, dist: ud + 1 };
      visited.add(v);
      q.push(v);
      firstDir.push(nextFd);
      depth.push(ud + 1);
    }
  }
  return { status: 'unsolvable' };
}

/**
 * Exact BFS for Lunar Gravity (2-step) mode on plain/neutral boards.
 */
function computeLunarHint(level: LevelData, currentPawns: PawnState[], maxNodes: number): HintResult {
  const bits = level.size <= 5 ? 5 : 6;
  const ctx = prepareSolverContext(level, currentPawns, bits);
  const { size, nCells, nPawns, nColored, coloredMask, walls, startArr, goalArr, pack, unpack } = ctx;

  const startKey = pack(startArr);
  let goalKey = 0;
  for (let i = 0; i < nColored; i++) goalKey |= goalArr[i] << (bits * i);
  if ((startKey & coloredMask) === goalKey) return { status: 'solved' };

  const occ = new Uint8Array(nCells);
  const order = new Array<number>(nPawns);
  const nxt = new Array<number>(nPawns);
  const uArr = new Array<number>(nPawns);

  const stepPacked = (arr: number[], dir: Direction): number => {
    const [dr, dc] = DIR_DELTA[dir];
    sortOrderInPlace(order, arr, size, dr, dc);
    occ.fill(0);
    for (let k = 0; k < nPawns; k++) {
      const i = order[k];
      let r = Math.floor(arr[i] / size);
      let c = arr[i] % size;
      for (let s = 0; s < 2; s++) {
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
      nxt[i] = fp;
    }
    return pack(nxt);
  };

  const visited = new Set<number>([startKey]);
  const q: number[] = [startKey];
  const firstDir: (Direction | null)[] = [null];
  const depth: number[] = [0];
  let qh = 0;

  while (qh < q.length) {
    const u = q[qh];
    const fd = firstDir[qh];
    const ud = depth[qh];
    qh++;
    if (visited.size >= maxNodes) return { status: 'unknown' };
    unpack(u, uArr);
    for (const dir of ALL_DIRECTIONS) {
      const v = stepPacked(uArr, dir);
      if (v === u || visited.has(v)) continue;
      const nextFd = fd ?? dir;
      if ((v & coloredMask) === goalKey) return { status: 'move', dir: nextFd, dist: ud + 1 };
      visited.add(v);
      q.push(v);
      firstDir.push(nextFd);
      depth.push(ud + 1);
    }
  }
  return { status: 'unsolvable' };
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
