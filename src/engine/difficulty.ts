import { ALL_DIRECTIONS, computeOptimalHintDetailed, createInitialPawns, isGoalCellForColor, stepLevel } from './game';
import type { Direction, GameMode, LevelData, PawnState } from './types';

export interface DifficultyBreakdown {
  /** Composite human-difficulty score (primary ranking metric; higher = harder) */
  score: number;
  /** Stored optimal move count */
  opt: number;
  /** Shannon decision bits along the optimal path: sum_t log2(legal_t / optimal_t) */
  pathBits: number;
  /** Consecutive opening moves where ZERO colored dots move */
  silentPrefix: number;
  /** Total moves in the optimal solution where zero colored dots move */
  silentMoves: number;
  /** Consecutive opening moves before total colored-dot Manhattan distance drops */
  blindPrefix: number;
  /** Average extra-move penalty of non-optimal Turn-1 moves (soft-locks count as 12) */
  avgPen1: number;
  /** Worst extra-move penalty among non-optimal Turn-1 moves (12 if any Turn-1 dead-end) */
  maxPen1: number;
  /** Average extra-move penalty across all non-optimal moves along the optimal path */
  avgPathPen: number;
  /** Number of Turn-1 moves that immediately soft-lock the level (unsolvable) */
  dead1: number;
  /** Total one-misstep soft-locks reachable from states along the optimal path */
  pathDeads: number;
  /** Longest streak of optimal moves without reaching a new peak count of seated dots */
  maxUnseatedStreak: number;
}

function totalColoredManhattan(level: LevelData, pawns: PawnState[]): number {
  const size = level.size;
  let total = 0;
  for (let i = 0; i < pawns.length; i++) {
    const p = pawns[i];
    if (p.color < 0) continue;
    let best = 999;
    const pr = Math.floor(p.pos / size);
    const pc = p.pos % size;
    for (let j = 0; j < level.goals.length; j++) {
      if (level.goals[j][0] !== p.color) continue;
      const gp = level.goals[j][1];
      const d = Math.abs(pr - Math.floor(gp / size)) + Math.abs(pc - (gp % size));
      if (d < best) best = d;
    }
    total += best;
  }
  return total;
}

function seatedColoredCount(level: LevelData, pawns: PawnState[]): number {
  let count = 0;
  for (let i = 0; i < pawns.length; i++) {
    const p = pawns[i];
    if (p.color >= 0 && isGoalCellForColor(level, p.pos, p.color)) count++;
  }
  return count;
}

/**
 * Computes a 5-factor composite human-difficulty score for any SHIFT level:
 *   1. Decision information (`pathBits` + baseline `opt`)
 *   2. Delayed feedback (`silentPrefix`, `silentMoves`, `blindPrefix`)
 *   3. Mistake penalty / first-move sensitivity (`avgPen1`, `maxPen1`, `avgPathPen`)
 *   4. Irreversible fragility (`dead1`, `pathDeads`)
 *   5. Coupled lookahead (`maxUnseatedStreak`)
 */
export function computeDifficulty(
  level: LevelData,
  mode: GameMode = 'classic',
  maxNodes = 40000
): DifficultyBreakdown {
  const opt = level.opt;
  let pawns = createInitialPawns(level);
  let cracked = level.cracked ? level.cracked.slice() : [];
  let pads = level.pads ? level.pads.slice() : [];
  let boulders = level.boulders ? level.boulders.slice() : [];

  let pathBits = 0;
  let silentPrefix = 0;
  let silentMoves = 0;
  let sawColoredMove = false;
  let blindPrefix = 0;
  let sawMdDrop = false;

  let pen1Sum = 0;
  let pen1Cnt = 0;
  let maxPen1 = 0;
  let dead1 = 0;

  let pathPenSum = 0;
  let pathPenCnt = 0;
  let pathDeads = 0;

  let peakSeated = seatedColoredCount(level, pawns);
  let curStreak = 0;
  let maxUnseatedStreak = 0;

  for (let t = 0; t < level.solution.length; t++) {
    const remTarget = opt - t;
    const solDir = level.solution[t] as Direction;
    const curMd = totalColoredManhattan(level, pawns);

    let legal = 0;
    let optCnt = 0;
    let solOutcome = null as ReturnType<typeof stepLevel> | null;

    for (const dir of ALL_DIRECTIONS) {
      const out = stepLevel(level, pawns, dir, mode, cracked, pads, boulders);
      if (!out.changed) continue;
      legal++;
      if (dir === solDir) {
        solOutcome = out;
        optCnt++;
        continue;
      }
      if (out.solved) {
        optCnt++;
        continue;
      }

      const ncr = out.nextCracked ?? cracked;
      const npd = out.nextPads ?? pads;
      const nbl = out.nextBoulders ?? boulders;
      const res = computeOptimalHintDetailed(level, out.nextPawns, mode, maxNodes, ncr, npd, nbl);
      if (res.status === 'move' && res.dist === remTarget - 1) {
        optCnt++;
      } else if (res.status === 'unsolvable') {
        pathDeads++;
        pathPenSum += 12;
        pathPenCnt++;
        if (t === 0) {
          dead1++;
          pen1Sum += 12;
          pen1Cnt++;
          maxPen1 = 12;
        }
      } else {
        const pen = res.status === 'move' ? Math.min(12, Math.max(1, res.dist + 1 - remTarget)) : 8;
        pathPenSum += pen;
        pathPenCnt++;
        if (t === 0) {
          pen1Sum += pen;
          pen1Cnt++;
          if (pen > maxPen1) maxPen1 = pen;
        }
      }
    }

    if (legal > 0 && optCnt > 0) {
      pathBits += Math.log2(legal / optCnt);
    }

    const chosen = solOutcome ?? stepLevel(level, pawns, solDir, mode, cracked, pads, boulders);
    let coloredMoved = false;
    for (let i = 0; i < pawns.length; i++) {
      if (pawns[i].color >= 0 && chosen.nextPawns[i].pos !== pawns[i].pos) {
        coloredMoved = true;
        break;
      }
    }
    if (!coloredMoved) {
      silentMoves++;
      if (!sawColoredMove) silentPrefix++;
    } else {
      sawColoredMove = true;
    }

    const nextMd = totalColoredManhattan(level, chosen.nextPawns);
    if (!sawMdDrop) {
      if (nextMd < curMd) sawMdDrop = true;
      else blindPrefix++;
    }

    const seated = seatedColoredCount(level, chosen.nextPawns);
    curStreak++;
    if (curStreak > maxUnseatedStreak) maxUnseatedStreak = curStreak;
    if (seated > peakSeated) {
      peakSeated = seated;
      curStreak = 0;
    }

    pawns = chosen.nextPawns;
    cracked = chosen.nextCracked ?? cracked;
    pads = chosen.nextPads ?? pads;
    boulders = chosen.nextBoulders ?? boulders;
  }

  const avgPen1 = pen1Cnt > 0 ? pen1Sum / pen1Cnt : 0;
  const avgPathPen = pathPenCnt > 0 ? pathPenSum / pathPenCnt : 0;
  const blindWeight = mode === 'classic' ? 0.85 : 0.35;

  const score =
    opt * 1.1 +
    pathBits * 1.0 +
    silentPrefix * 2.2 +
    Math.max(0, silentMoves - silentPrefix) * 0.45 +
    blindPrefix * blindWeight +
    avgPen1 * 0.75 +
    maxPen1 * 0.35 +
    avgPathPen * 0.5 +
    dead1 * 4.0 +
    Math.min(pathDeads, 8) * 1.1 +
    maxUnseatedStreak * 0.55;

  return {
    score: Math.round(score * 100) / 100,
    opt,
    pathBits: Math.round(pathBits * 100) / 100,
    silentPrefix,
    silentMoves,
    blindPrefix,
    avgPen1: Math.round(avgPen1 * 100) / 100,
    maxPen1,
    avgPathPen: Math.round(avgPathPen * 100) / 100,
    dead1,
    pathDeads,
    maxUnseatedStreak,
  };
}

/**
 * Primary sort comparator: composite human difficulty ascending,
 * with optimal path length (`opt`) as secondary tiebreaker.
 */
export function compareDifficulty(a: DifficultyBreakdown, b: DifficultyBreakdown): number {
  if (Math.abs(a.score - b.score) > 0.05) return a.score - b.score;
  if (a.opt !== b.opt) return a.opt - b.opt;
  return a.pathBits - b.pathBits;
}
