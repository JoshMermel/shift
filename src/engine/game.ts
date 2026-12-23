import type { Direction, GameMode, LevelData, PawnState, StepOutcome } from './types';

const DIR_DELTA: Record<Direction, [number, number]> = {
  U: [-1, 0],
  D: [1, 0],
  L: [0, -1],
  R: [0, 1],
};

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
  mode: GameMode
): StepOutcome {
  const size = level.size;
  const nCells = size * size;
  const [dr, dc] = DIR_DELTA[dir];
  const stepOffset = dr * size + dc;
  const walls = new Uint8Array(nCells);
  for (const w of level.walls) walls[w] = 1;

  const units = buildPawnUnits(pawns.length, level.links);
  const pos = pawns.map((p) => p.pos);
  const slid = new Int16Array(pawns.length);
  const canMove = new Uint8Array(units.length);
  const stationaryOcc = new Uint8Array(nCells);

  const maxTicks = mode === 'ice' ? size - 1 : 1;
  for (let tick = 0; tick < maxTicks; tick++) {
    canMove.fill(1);
    for (let u = 0; u < units.length; u++) {
      const unit = units[u];
      for (let k = 0; k < unit.length; k++) {
        const p = pos[unit[k]];
        const nr = Math.floor(p / size) + dr;
        const nc = (p % size) + dc;
        if (nr < 0 || nr >= size || nc < 0 || nc >= size || walls[nr * size + nc]) {
          canMove[u] = 0;
          break;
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

  return {
    changed: movedIds.length > 0,
    nextPawns,
    movedIds,
    blockedIds,
    newlySeatedIds,
    maxSlideCells,
    solved: isSolved(level, nextPawns),
  };
}

function stepLevelWarp(
  level: LevelData,
  pawns: PawnState[],
  dir: Direction,
  mode: GameMode
): StepOutcome {
  const size = level.size;
  const nCells = size * size;
  const [dr, dc] = DIR_DELTA[dir];
  const walls = new Uint8Array(nCells);
  for (const w of level.walls) walls[w] = 1;
  const wrapRowSet = new Set(level.wrapRows ?? []);
  const wrapColSet = new Set(level.wrapCols ?? []);

  const nPawns = pawns.length;
  const pos = pawns.map((p) => p.pos);
  const slid = new Int16Array(nPawns);
  const wrappedFlags = new Uint8Array(nPawns);
  const maxTicks = mode === 'ice' ? size * 2 : 1;

  for (let tick = 0; tick < maxTicks; tick++) {
    const target = new Array<number>(nPawns);
    const canMove = new Uint8Array(nPawns);
    const stepWrap = new Uint8Array(nPawns);

    for (let i = 0; i < nPawns; i++) {
      if (mode === 'ice' && slid[i] >= size) {
        target[i] = pos[i];
        continue;
      }
      const r = Math.floor(pos[i] / size);
      const c = pos[i] % size;
      let nr = r + dr;
      let nc = c + dc;
      let w = false;
      if (nc < 0 || nc >= size) {
        if (wrapRowSet.has(r)) {
          nc = (nc + size) % size;
          w = true;
        } else {
          target[i] = pos[i];
          continue;
        }
      }
      if (nr < 0 || nr >= size) {
        if (wrapColSet.has(c)) {
          nr = (nr + size) % size;
          w = true;
        } else {
          target[i] = pos[i];
          continue;
        }
      }
      const np = nr * size + nc;
      if (walls[np]) {
        target[i] = pos[i];
      } else {
        target[i] = np;
        canMove[i] = 1;
        stepWrap[i] = w ? 1 : 0;
      }
    }

    let loopChanged = true;
    while (loopChanged) {
      loopChanged = false;
      const statOcc = new Uint8Array(nCells);
      for (let i = 0; i < nPawns; i++) {
        if (!canMove[i]) statOcc[pos[i]] = 1;
      }
      for (let i = 0; i < nPawns; i++) {
        if (canMove[i] && statOcc[target[i]]) {
          canMove[i] = 0;
          loopChanged = true;
        }
      }
    }

    let anyMoved = false;
    for (let i = 0; i < nPawns; i++) {
      if (canMove[i]) {
        pos[i] = target[i];
        slid[i]++;
        anyMoved = true;
        if (stepWrap[i]) wrappedFlags[i] = 1;
      }
    }
    if (!anyMoved) break;
  }

  const nextPawns: PawnState[] = pawns.map((p, i) => ({ ...p, pos: pos[i] }));
  const movedIds: number[] = [];
  const blockedIds: number[] = [];
  const newlySeatedIds: number[] = [];
  const wrappedIds: number[] = [];
  let maxSlideCells = 0;

  for (let i = 0; i < nPawns; i++) {
    if (slid[i] > 0) {
      movedIds.push(pawns[i].id);
      if (slid[i] > maxSlideCells) maxSlideCells = slid[i];
      if (wrappedFlags[i]) wrappedIds.push(pawns[i].id);
      if (isGoalCellForColor(level, pos[i], pawns[i].color)) {
        newlySeatedIds.push(pawns[i].id);
      }
    } else {
      blockedIds.push(pawns[i].id);
    }
  }

  return {
    changed: movedIds.length > 0,
    nextPawns,
    movedIds,
    blockedIds,
    newlySeatedIds,
    maxSlideCells,
    solved: isSolved(level, nextPawns),
    wrappedIds: wrappedIds.length > 0 ? wrappedIds : undefined,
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
  if (level.links && level.links.length > 0) {
    return stepLevelLinked(level, pawns, dir, mode);
  }
  if ((level.wrapRows && level.wrapRows.length > 0) || (level.wrapCols && level.wrapCols.length > 0)) {
    return stepLevelWarp(level, pawns, dir, mode);
  }
  const size = level.size;
  const [dr, dc] = DIR_DELTA[dir];
  const wallSet = new Set(level.walls);
  const activeCracked = intactCracked ?? level.cracked ?? [];
  const crackedSet = activeCracked.length > 0 ? new Set(activeCracked) : null;
  const brokenSet = crackedSet ? new Set<number>() : null;

  const hasPads = Boolean(level.pads && level.pads.length > 0);
  const activePads = hasPads ? (intactPads ?? level.pads ?? []) : [];
  const intactPadSet = hasPads ? new Set(activePads) : null;
  if (hasPads && level.pads) {
    for (const p of level.pads) {
      if (!intactPadSet!.has(p)) wallSet.add(p); // sunk pad = impassable water
    }
  }
  const touchedPadSet = hasPads ? new Set<number>() : null;

  const hasBoulders = Boolean(level.boulders && level.boulders.length > 0);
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

    if (mode === 'ice') {
      while (true) {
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

  // Tide Pool: Phase 2 simultaneous 1-cell water current drift
  if (level.currents && level.currents.length > 0) {
    const currMap = new Map<number, Direction>(level.currents);
    const nPawns = swipePawns.length;
    const midPos = swipePawns.map((p) => p.pos);
    const target = new Array<number>(nPawns);
    const canDrift = new Array<boolean>(nPawns).fill(false);

    for (let i = 0; i < nPawns; i++) {
      const cd = currMap.get(midPos[i]);
      if (!cd) {
        target[i] = midPos[i];
      } else {
        const [cdr, cdc] = DIR_DELTA[cd];
        const nr = Math.floor(midPos[i] / size) + cdr;
        const nc = (midPos[i] % size) + cdc;
        if (nr < 0 || nr >= size || nc < 0 || nc >= size || wallSet.has(nr * size + nc)) {
          target[i] = midPos[i];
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
      for (let i = 0; i < nPawns; i++) {
        if (!canDrift[i]) statOcc.add(midPos[i]);
        else tCount.set(target[i], (tCount.get(target[i]) ?? 0) + 1);
      }
      for (let i = 0; i < nPawns; i++) {
        if (!canDrift[i]) continue;
        for (let j = i + 1; j < nPawns; j++) {
          if (canDrift[j] && target[i] === midPos[j] && target[j] === midPos[i]) {
            canDrift[i] = false;
            canDrift[j] = false;
            loopChanged = true;
          }
        }
      }
      if (loopChanged) continue;
      for (let i = 0; i < nPawns; i++) {
        if (!canDrift[i]) continue;
        if (statOcc.has(target[i]) || (tCount.get(target[i]) ?? 0) > 1) {
          canDrift[i] = false;
          loopChanged = true;
        }
      }
    }

    const driftedIds: number[] = [];
    const finalPawns: PawnState[] = swipePawns.map((p, i) => {
      if (canDrift[i]) {
        driftedIds.push(p.id);
        return { ...p, pos: target[i] };
      }
      return p;
    });

    const netChanged = finalPawns.some((p, i) => p.pos !== pawns[i].pos);
    const finalSeated: number[] = [];
    for (let i = 0; i < nPawns; i++) {
      if (finalPawns[i].pos !== pawns[i].pos && isGoalCellForColor(level, finalPawns[i].pos, finalPawns[i].color)) {
        finalSeated.push(finalPawns[i].id);
      }
    }

    return {
      changed: netChanged,
      nextPawns: finalPawns,
      midPawns: driftedIds.length > 0 ? swipePawns : undefined,
      driftedIds: driftedIds.length > 0 ? driftedIds : undefined,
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
function computeIceHint(level: LevelData, currentPawns: PawnState[], maxNodes: number): Direction | null {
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
  if ((startKey & coloredMask) === goalKey) return null;

  const firstDir = new Map<number, Direction>();
  const visited = new Set<number>([startKey]);
  const queue: number[] = [startKey];
  let qh = 0;

  while (qh < queue.length && visited.size < maxNodes) {
    const u = queue[qh++];
    unpack(u, uArr);
    const parentFirst = firstDir.get(u);
    for (const dir of ALL_DIRECTIONS) {
      const v = stepIcePacked(uArr, dir);
      if (v === u || visited.has(v)) continue;
      const fd = parentFirst ?? dir;
      if ((v & coloredMask) === goalKey) return fd;
      visited.add(v);
      firstDir.set(v, fd);
      queue.push(v);
    }
  }
  return null;
}

/**
 * Exact solver (BFS for Ice, admissible A* for Classic) when rigid linked pairs exist.
 * Packs only one anchor coordinate per rigid unit so 1 pair + 2 free dots fits in 18 bits.
 */
function computeLinkedHint(
  level: LevelData,
  currentPawns: PawnState[],
  mode: GameMode,
  maxNodes: number
): Direction | null {
  const size = level.size;
  const nCells = size * size;
  const nPawns = currentPawns.length;
  const walls = new Uint8Array(nCells);
  for (const w of level.walls) walls[w] = 1;

  const units = buildPawnUnits(nPawns, level.links);
  const nUnits = units.length;
  const bits = size <= 5 ? 5 : 6;
  const cellMask = (1 << bits) - 1;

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

  const packUnits = (anchors: number[]): number => {
    let key = 0;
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

  const stepAnchors = (anchors: number[], dir: Direction): number => {
    const [dr, dc] = DIR_DELTA[dir];
    const stepOffset = dr * size + dc;
    expandAnchorsToPos(anchors);
    for (let u = 0; u < nUnits; u++) nextAnchors[u] = anchors[u];

    const maxTicks = mode === 'ice' ? size - 1 : 1;
    for (let tick = 0; tick < maxTicks; tick++) {
      canMove.fill(1);
      for (let u = 0; u < nUnits; u++) {
        const unit = units[u];
        for (let k = 0; k < unit.length; k++) {
          const p = posBuf[unit[k]];
          const nr = Math.floor(p / size) + dr;
          const nc = (p % size) + dc;
          if (nr < 0 || nr >= size || nc < 0 || nc >= size || walls[nr * size + nc]) {
            canMove[u] = 0;
            break;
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
    return packUnits(nextAnchors);
  };

  const startAnchors = units.map((u) => currentPawns[u[0]].pos);
  const startKey = packUnits(startAnchors);
  if (isSolvedAnchors(startAnchors)) return null;

  if (mode === 'ice') {
    const firstDir = new Map<number, Direction>();
    const visited = new Set<number>([startKey]);
    const queue: number[] = [startKey];
    let qh = 0;
    while (qh < queue.length && visited.size < maxNodes) {
      const u = queue[qh++];
      unpackUnits(u, uAnchors);
      const pFirst = firstDir.get(u);
      for (const dir of ALL_DIRECTIONS) {
        const v = stepAnchors(uAnchors, dir);
        if (v === u || visited.has(v)) continue;
        const fd = pFirst ?? dir;
        unpackUnits(v, vAnchors);
        if (isSolvedAnchors(vAnchors)) return fd;
        visited.add(v);
        firstDir.set(v, fd);
        queue.push(v);
      }
    }
    return null;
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
  if (h0 > maxF) return null;
  gDist.set(startKey, 0);
  buckets[h0].push(startKey);

  let expanded = 0;
  for (let f = h0; f <= maxF; f++) {
    const bucket = buckets[f];
    for (let bi = 0; bi < bucket.length; bi++) {
      const u = bucket[bi];
      const g = gDist.get(u)!;
      unpackUnits(u, uAnchors);
      if (g + heuristic(uAnchors) > f) continue;
      if (isSolvedAnchors(uAnchors)) return firstDir.get(u) ?? null;
      if (++expanded > maxNodes) return null;
      for (const dir of ALL_DIRECTIONS) {
        const v = stepAnchors(uAnchors, dir);
        if (v === u) continue;
        const ng = g + 1;
        const prev = gDist.get(v);
        if (prev === undefined || ng < prev) {
          unpackUnits(v, vAnchors);
          const nf = ng + heuristic(vAnchors);
          if (nf <= maxF) {
            gDist.set(v, ng);
            firstDir.set(v, g === 0 ? dir : firstDir.get(u)!);
            buckets[nf].push(v);
          }
        }
      }
    }
  }
  return null;
}

/**
 * Exact solver for Temple / Ice+Temple levels with one-use crumbling brick blocks.
 * Supports both Classic (A*) and Ice (exact BFS) with 5-bit pawn packing + <=4-bit brick mask.
 */
function computeCrackedHint(
  level: LevelData,
  currentPawns: PawnState[],
  mode: GameMode,
  intactCracked: number[],
  maxNodes: number
): Direction | null {
  const size = level.size;
  const nCells = size * size;
  const nPawns = currentPawns.length;
  const allCracked = level.cracked ?? [];
  const kCracked = allCracked.length;
  const bits = 5;
  const cellMask = (1 << bits) - 1;
  const pawnMask = (1 << (bits * nPawns)) - 1;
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
  const goalByColor = new Map<number, number>();
  for (const [col, gpos] of level.goals) goalByColor.set(col, gpos);
  const goalArr = currentPawns.map((p) => goalByColor.get(p.color) ?? 0);

  let startKey = startCmask << shiftC;
  let goalPawnsKey = 0;
  for (let i = 0; i < nPawns; i++) {
    startKey |= startArr[i] << (bits * i);
    goalPawnsKey |= goalArr[i] << (bits * i);
  }
  if ((startKey & pawnMask) === goalPawnsKey) return null;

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
      if (mode === 'ice') {
        while (true) {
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

  if (mode === 'ice') {
    const firstDir = new Map<number, Direction>();
    const visited = new Set<number>([startKey]);
    const queue: number[] = [startKey];
    let qh = 0;
    while (qh < queue.length && visited.size < maxNodes) {
      const u = queue[qh++];
      unpackPos(u, uArr);
      const pFirst = firstDir.get(u);
      for (const dir of ALL_DIRECTIONS) {
        const v = stepPacked(u, uArr, dir);
        if (v === u || visited.has(v)) continue;
        const fd = pFirst ?? dir;
        if ((v & pawnMask) === goalPawnsKey) return fd;
        visited.add(v);
        firstDir.set(v, fd);
        queue.push(v);
      }
    }
    return null;
  }

  const gridDist = getGridDist(level);
  const heuristic = (arr: number[]): number => {
    let h = 0;
    for (let i = 0; i < nPawns; i++) {
      const d = gridDist[arr[i] * nCells + goalArr[i]];
      if (d > h) h = d;
    }
    return h;
  };

  const maxF = 48;
  const buckets: number[][] = Array.from({ length: maxF + 1 }, () => []);
  const gDist = new Map<number, number>([[startKey, 0]]);
  const firstDir = new Map<number, Direction>();

  const h0 = heuristic(startArr);
  if (h0 > maxF) return null;
  buckets[h0].push(startKey);

  let expanded = 0;
  for (let f = h0; f <= maxF; f++) {
    const bucket = buckets[f];
    for (let bi = 0; bi < bucket.length; bi++) {
      const u = bucket[bi];
      const g = gDist.get(u)!;
      unpackPos(u, uArr);
      if (g + heuristic(uArr) > f) continue;
      if ((u & pawnMask) === goalPawnsKey) return firstDir.get(u) ?? null;
      if (++expanded > maxNodes) return null;
      for (const dir of ALL_DIRECTIONS) {
        const v = stepPacked(u, uArr, dir);
        if (v === u) continue;
        const ng = g + 1;
        const prev = gDist.get(v);
        if (prev === undefined || ng < prev) {
          unpackPos(v, vArr);
          const nf = ng + heuristic(vArr);
          if (nf <= maxF) {
            gDist.set(v, ng);
            firstDir.set(v, g === 0 ? dir : firstDir.get(u)!);
            buckets[nf].push(v);
          }
        }
      }
    }
  }
  return null;
}

/**
 * Exact solver for Swamp / Ice+Swamp levels with sinking lily pads.
 * Supports both Classic (admissible A*) and Ice (exact BFS) with 5-bit pawn packing + <=4-bit pad mask.
 */
function computePadsHint(
  level: LevelData,
  currentPawns: PawnState[],
  mode: GameMode,
  intactPads: number[],
  maxNodes: number
): Direction | null {
  const size = level.size;
  const nCells = size * size;
  const nPawns = currentPawns.length;
  const allPads = level.pads ?? [];
  const kPads = allPads.length;
  const bits = 5;
  const cellMask = (1 << bits) - 1;
  const pawnMask = (1 << (bits * nPawns)) - 1;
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
  const goalByColor = new Map<number, number>();
  for (const [col, gpos] of level.goals) goalByColor.set(col, gpos);
  const goalArr = currentPawns.map((p) => goalByColor.get(p.color) ?? 0);

  let startKey = startPmask << shiftP;
  let goalPawnsKey = 0;
  for (let i = 0; i < nPawns; i++) {
    startKey |= startArr[i] << (bits * i);
    goalPawnsKey |= goalArr[i] << (bits * i);
  }
  if ((startKey & pawnMask) === goalPawnsKey) return null;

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
      if (mode === 'ice') {
        while (true) {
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

  if (mode === 'ice') {
    const firstDir = new Map<number, Direction>();
    const visited = new Set<number>([startKey]);
    const queue: number[] = [startKey];
    let qh = 0;
    while (qh < queue.length && visited.size < maxNodes) {
      const u = queue[qh++];
      unpackPos(u, uArr);
      const pFirst = firstDir.get(u);
      for (const dir of ALL_DIRECTIONS) {
        const v = stepPacked(u, uArr, dir);
        if (v === u || visited.has(v)) continue;
        const fd = pFirst ?? dir;
        if ((v & pawnMask) === goalPawnsKey) return fd;
        visited.add(v);
        firstDir.set(v, fd);
        queue.push(v);
      }
    }
    return null;
  }

  const gridDist = getGridDist(level);
  const heuristic = (arr: number[]): number => {
    let h = 0;
    for (let i = 0; i < nPawns; i++) {
      const d = gridDist[arr[i] * nCells + goalArr[i]];
      if (d > h) h = d;
    }
    return h;
  };

  const maxF = 48;
  const buckets: number[][] = Array.from({ length: maxF + 1 }, () => []);
  const gDist = new Map<number, number>([[startKey, 0]]);
  const firstDir = new Map<number, Direction>();

  const h0 = heuristic(startArr);
  if (h0 > maxF) return null;
  buckets[h0].push(startKey);

  let expanded = 0;
  for (let f = h0; f <= maxF; f++) {
    const bucket = buckets[f];
    for (let bi = 0; bi < bucket.length; bi++) {
      const u = bucket[bi];
      const g = gDist.get(u)!;
      unpackPos(u, uArr);
      if (g + heuristic(uArr) > f) continue;
      if ((u & pawnMask) === goalPawnsKey) return firstDir.get(u) ?? null;
      if (++expanded > maxNodes) return null;
      for (const dir of ALL_DIRECTIONS) {
        const v = stepPacked(u, uArr, dir);
        if (v === u) continue;
        const ng = g + 1;
        const prev = gDist.get(v);
        if (prev === undefined || ng < prev) {
          unpackPos(v, vArr);
          const nf = ng + heuristic(vArr);
          if (nf <= maxF) {
            gDist.set(v, ng);
            firstDir.set(v, g === 0 ? dir : firstDir.get(u)!);
            buckets[nf].push(v);
          }
        }
      }
    }
  }
  return null;
}

/**
 * Exact BFS solver for Tide Pool / Ice+Tide Pool levels with directional water currents.
 * Uses exact BFS (both Classic & Ice) since a current drift can move a dot 2 cells in 1 turn.
 */
function computeCurrentsHint(
  level: LevelData,
  currentPawns: PawnState[],
  mode: GameMode,
  maxNodes: number
): Direction | null {
  const size = level.size;
  const nCells = size * size;
  const nPawns = currentPawns.length;
  const bits = 5;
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
  const goalByColor = new Map<number, number>();
  for (const [col, gpos] of level.goals) goalByColor.set(col, gpos);
  const goalArr = currentPawns.map((p) => goalByColor.get(p.color) ?? 0);

  let startKey = 0;
  let goalKey = 0;
  for (let i = 0; i < nPawns; i++) {
    startKey |= startArr[i] << (bits * i);
    goalKey |= goalArr[i] << (bits * i);
  }
  if (startKey === goalKey) return null;

  const occ = new Uint8Array(nCells);
  const statOcc = new Uint8Array(nCells);
  const tCount = new Uint8Array(nCells);
  const order = new Array<number>(nPawns);
  const uArr = new Array<number>(nPawns);
  const mid = new Array<number>(nPawns);
  const target = new Array<number>(nPawns);
  const canDrift = new Uint8Array(nPawns);

  const unpackPos = (key: number, out: number[]): void => {
    for (let i = 0; i < nPawns; i++) out[i] = (key >>> (bits * i)) & cellMask;
  };

  const stepPacked = (arr: number[], dir: Direction): number => {
    const [dr, dc] = DIR_DELTA[dir];
    sortOrderInPlace(order, arr, size, dr, dc);
    occ.fill(0);
    for (let k = 0; k < nPawns; k++) {
      const i = order[k];
      let r = Math.floor(arr[i] / size);
      let c = arr[i] % size;
      if (mode === 'ice') {
        while (true) {
          const nr = r + dr;
          const nc = c + dc;
          if (nr < 0 || nr >= size || nc < 0 || nc >= size) break;
          const np = nr * size + nc;
          if (walls[np] || occ[np]) break;
          r = nr;
          c = nc;
        }
      } else {
        const nr = r + dr;
        const nc = c + dc;
        if (nr >= 0 && nr < size && nc >= 0 && nc < size) {
          const np = nr * size + nc;
          if (!walls[np] && !occ[np]) {
            r = nr;
            c = nc;
          }
        }
      }
      const fp = r * size + c;
      occ[fp] = 1;
      mid[i] = fp;
    }

    for (let i = 0; i < nPawns; i++) {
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
      for (let i = 0; i < nPawns; i++) {
        if (!canDrift[i]) statOcc[mid[i]] = 1;
        else tCount[target[i]]++;
      }
      for (let i = 0; i < nPawns; i++) {
        if (!canDrift[i]) continue;
        for (let j = i + 1; j < nPawns; j++) {
          if (canDrift[j] && target[i] === mid[j] && target[j] === mid[i]) {
            canDrift[i] = 0;
            canDrift[j] = 0;
            changed = true;
          }
        }
      }
      if (changed) continue;
      for (let i = 0; i < nPawns; i++) {
        if (!canDrift[i]) continue;
        if (statOcc[target[i]] || tCount[target[i]] > 1) {
          canDrift[i] = 0;
          changed = true;
        }
      }
    }

    let res = 0;
    for (let i = 0; i < nPawns; i++) {
      const fp = canDrift[i] ? target[i] : mid[i];
      res |= fp << (bits * i);
    }
    return res;
  };

  const firstDir = new Map<number, Direction>();
  const visited = new Set<number>([startKey]);
  const queue: number[] = [startKey];
  let qh = 0;
  while (qh < queue.length && visited.size < maxNodes) {
    const u = queue[qh++];
    unpackPos(u, uArr);
    const pFirst = firstDir.get(u);
    for (const dir of ALL_DIRECTIONS) {
      const v = stepPacked(uArr, dir);
      if (v === u || visited.has(v)) continue;
      const fd = pFirst ?? dir;
      if (v === goalKey) return fd;
      visited.add(v);
      firstDir.set(v, fd);
      queue.push(v);
    }
  }
  return null;
}

/**
 * Exact solver for Mines / Ice Quarry levels with pushable boulder(s).
 * Packs P pawns + 1 boulder at 5 bits each (20 bits for 3 pawns + 1 boulder).
 */
function computeBouldersHint(
  level: LevelData,
  currentPawns: PawnState[],
  mode: GameMode,
  curBoulders: number[],
  maxNodes: number
): Direction | null {
  const size = level.size;
  const nCells = size * size;
  const nPawns = currentPawns.length;
  const bits = 5;
  const cellMask = (1 << bits) - 1;
  const pawnMask = (1 << (bits * nPawns)) - 1;
  const shiftB = bits * nPawns;

  const walls = new Uint8Array(nCells);
  for (const w of level.walls) walls[w] = 1;

  const startArr = currentPawns.map((p) => p.pos);
  const goalByColor = new Map<number, number>();
  for (const [col, gpos] of level.goals) goalByColor.set(col, gpos);
  const goalArr = currentPawns.map((p) => goalByColor.get(p.color) ?? 0);

  let startKey = (curBoulders[0] ?? 0) << shiftB;
  let goalPawnsKey = 0;
  for (let i = 0; i < nPawns; i++) {
    startKey |= startArr[i] << (bits * i);
    goalPawnsKey |= goalArr[i] << (bits * i);
  }
  if ((startKey & pawnMask) === goalPawnsKey) return null;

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
      if (mode === 'ice') {
        while (true) {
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

  if (mode === 'ice') {
    const firstDir = new Map<number, Direction>();
    const visited = new Set<number>([startKey]);
    const queue: number[] = [startKey];
    let qh = 0;
    while (qh < queue.length && visited.size < maxNodes) {
      const u = queue[qh++];
      unpackPos(u, uArr);
      const pFirst = firstDir.get(u);
      for (const dir of ALL_DIRECTIONS) {
        const v = stepPacked(u, uArr, dir);
        if (v === u || visited.has(v)) continue;
        const fd = pFirst ?? dir;
        if ((v & pawnMask) === goalPawnsKey) return fd;
        visited.add(v);
        firstDir.set(v, fd);
        queue.push(v);
      }
    }
    return null;
  }

  const gridDist = getGridDist(level);
  const heuristic = (arr: number[]): number => {
    let h = 0;
    for (let i = 0; i < nPawns; i++) {
      const d = gridDist[arr[i] * nCells + goalArr[i]];
      if (d > h) h = d;
    }
    return h;
  };

  const maxF = 48;
  const buckets: number[][] = Array.from({ length: maxF + 1 }, () => []);
  const gDist = new Map<number, number>([[startKey, 0]]);
  const firstDir = new Map<number, Direction>();

  const h0 = heuristic(startArr);
  if (h0 > maxF) return null;
  buckets[h0].push(startKey);

  let expanded = 0;
  for (let f = h0; f <= maxF; f++) {
    const bucket = buckets[f];
    for (let bi = 0; bi < bucket.length; bi++) {
      const u = bucket[bi];
      const g = gDist.get(u)!;
      unpackPos(u, uArr);
      if (g + heuristic(uArr) > f) continue;
      if ((u & pawnMask) === goalPawnsKey) return firstDir.get(u) ?? null;
      if (++expanded > maxNodes) return null;
      for (const dir of ALL_DIRECTIONS) {
        const v = stepPacked(u, uArr, dir);
        if (v === u) continue;
        const ng = g + 1;
        const prev = gDist.get(v);
        if (prev === undefined || ng < prev) {
          unpackPos(v, vArr);
          const nf = ng + heuristic(vArr);
          if (nf <= maxF) {
            gDist.set(v, ng);
            firstDir.set(v, g === 0 ? dir : firstDir.get(u)!);
            buckets[nf].push(v);
          }
        }
      }
    }
  }
  return null;
}

/**
 * Exact BFS solver for Space Warp Lanes & Warp Ice (selective Pac-Man row/col wraparound).
 */
function computeWarpHint(
  level: LevelData,
  currentPawns: PawnState[],
  mode: GameMode,
  maxNodes: number
): Direction | null {
  const size = level.size;
  const nCells = size * size;
  const nPawns = currentPawns.length;
  const bits = 5;
  const cellMask = (1 << bits) - 1;

  const walls = new Uint8Array(nCells);
  for (const w of level.walls) walls[w] = 1;
  const wrapRow = new Uint8Array(size);
  for (const r of level.wrapRows ?? []) wrapRow[r] = 1;
  const wrapCol = new Uint8Array(size);
  for (const c of level.wrapCols ?? []) wrapCol[c] = 1;

  const startArr = currentPawns.map((p) => p.pos);
  const goalByColor = new Map<number, number>();
  for (const [col, gpos] of level.goals) goalByColor.set(col, gpos);
  const goalArr = currentPawns.map((p) => goalByColor.get(p.color) ?? 0);

  let startKey = 0;
  let goalKey = 0;
  for (let i = 0; i < nPawns; i++) {
    startKey |= startArr[i] << (bits * i);
    goalKey |= goalArr[i] << (bits * i);
  }
  if (startKey === goalKey) return null;

  const uArr = new Array<number>(nPawns);
  const pos = new Array<number>(nPawns);
  const target = new Array<number>(nPawns);
  const canMove = new Uint8Array(nPawns);
  const slid = new Int16Array(nPawns);
  const statOcc = new Uint8Array(nCells);
  const maxTicks = mode === 'ice' ? size * 2 : 1;

  const stepPacked = (arr: number[], dir: Direction): number => {
    const [dr, dc] = DIR_DELTA[dir];
    for (let i = 0; i < nPawns; i++) {
      pos[i] = arr[i];
      slid[i] = 0;
    }
    for (let tick = 0; tick < maxTicks; tick++) {
      canMove.fill(0);
      for (let i = 0; i < nPawns; i++) {
        if (mode === 'ice' && slid[i] >= size) {
          target[i] = pos[i];
          continue;
        }
        const r = Math.floor(pos[i] / size);
        const c = pos[i] % size;
        let nr = r + dr;
        let nc = c + dc;
        if (nc < 0 || nc >= size) {
          if (wrapRow[r]) nc = (nc + size) % size;
          else {
            target[i] = pos[i];
            continue;
          }
        }
        if (nr < 0 || nr >= size) {
          if (wrapCol[c]) nr = (nr + size) % size;
          else {
            target[i] = pos[i];
            continue;
          }
        }
        const np = nr * size + nc;
        if (walls[np]) {
          target[i] = pos[i];
        } else {
          target[i] = np;
          canMove[i] = 1;
        }
      }

      let changed = true;
      while (changed) {
        changed = false;
        statOcc.fill(0);
        for (let i = 0; i < nPawns; i++) if (!canMove[i]) statOcc[pos[i]] = 1;
        for (let i = 0; i < nPawns; i++) {
          if (canMove[i] && statOcc[target[i]]) {
            canMove[i] = 0;
            changed = true;
          }
        }
      }

      let anyMoved = false;
      for (let i = 0; i < nPawns; i++) {
        if (canMove[i]) {
          pos[i] = target[i];
          slid[i]++;
          anyMoved = true;
        }
      }
      if (!anyMoved) break;
    }

    let res = 0;
    for (let i = 0; i < nPawns; i++) res |= pos[i] << (bits * i);
    return res;
  };

  const firstDir = new Map<number, Direction>();
  const visited = new Set<number>([startKey]);
  const queue: number[] = [startKey];
  let qh = 0;
  while (qh < queue.length && visited.size < maxNodes) {
    const u = queue[qh++];
    for (let i = 0; i < nPawns; i++) uArr[i] = (u >>> (bits * i)) & cellMask;
    const pFirst = firstDir.get(u);
    for (const dir of ALL_DIRECTIONS) {
      const v = stepPacked(uArr, dir);
      if (v === u || visited.has(v)) continue;
      const fd = pFirst ?? dir;
      if (v === goalKey) return fd;
      visited.add(v);
      firstDir.set(v, fd);
      queue.push(v);
    }
  }
  return null;
}

/**
 * Fast exact solver from ANY live board state so the Hint button always gives
 * a genuinely optimal next move across all 9 biomes and crossovers.
 */
export function computeOptimalHint(
  level: LevelData,
  currentPawns: PawnState[],
  mode: GameMode = 'classic',
  maxNodes = 80000,
  intactCracked?: number[],
  intactPads?: number[],
  boulders?: number[]
): Direction | null {
  if (isSolved(level, currentPawns)) return null;
  if (level.links && level.links.length > 0) {
    return computeLinkedHint(level, currentPawns, mode, maxNodes);
  }
  if ((level.wrapRows && level.wrapRows.length > 0) || (level.wrapCols && level.wrapCols.length > 0)) {
    return computeWarpHint(level, currentPawns, mode, maxNodes);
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
    return computeCurrentsHint(level, currentPawns, mode, maxNodes);
  }
  if (level.boulders && level.boulders.length > 0) {
    const cur = boulders ?? level.boulders;
    return computeBouldersHint(level, currentPawns, mode, cur, maxNodes);
  }
  if (mode === 'ice') {
    return computeIceHint(level, currentPawns, maxNodes);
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
  if ((startKey & coloredMask) === goalKey) return null;

  const maxF = 48;
  const buckets: number[][] = Array.from({ length: maxF + 1 }, () => []);
  const gDist = new Map<number, number>();
  const firstDir = new Map<number, Direction>();

  const h0 = heuristic(startArr);
  if (h0 > maxF) return null;
  gDist.set(startKey, 0);
  buckets[h0].push(startKey);

  let expanded = 0;
  for (let f = h0; f <= maxF; f++) {
    const bucket = buckets[f];
    for (let bi = 0; bi < bucket.length; bi++) {
      const u = bucket[bi];
      const g = gDist.get(u)!;
      unpack(u, uArr);
      if (g + heuristic(uArr) > f) continue;
      if ((u & coloredMask) === goalKey) {
        return firstDir.get(u) ?? null;
      }
      if (++expanded > maxNodes) return null;
      for (const dir of ALL_DIRECTIONS) {
        const v = stepPacked(uArr, dir);
        if (v === u) continue;
        const ng = g + 1;
        const prev = gDist.get(v);
        if (prev === undefined || ng < prev) {
          unpack(v, vArr);
          const nf = ng + heuristic(vArr);
          if (nf <= maxF) {
            gDist.set(v, ng);
            firstDir.set(v, g === 0 ? dir : firstDir.get(u)!);
            buckets[nf].push(v);
          }
        }
      }
    }
  }
  return null;
}
