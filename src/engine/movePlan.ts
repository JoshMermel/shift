import type { PawnState, StepOutcome } from './types';

export interface BoardRenderSnapshot {
  pawns: PawnState[];
  boulders?: number[];
}

export interface MoveRenderPlan {
  /** Synchronous flush required before applying the new move when a previous drift timer was interrupted */
  flushBeforeMove?: BoardRenderSnapshot;
  /** Render immediately after the player's swipe */
  immediate: {
    pawns: PawnState[];
    boulders?: number[];
  };
  /** Final deferred post-drift render (Tide Pool / River Quarry currents) */
  deferred?: {
    pawns: PawnState[];
    boulders?: number[];
  };
  /** Step-by-step deferred drift frames (length >= 1 whenever deferred is defined) */
  deferredFrames?: BoardRenderSnapshot[];
}

/**
 * Pure render planner for `applyMove`, ensuring interrupted current-drift timers
 * flush their committed state and boulder-bearing boards always resync visuals
 * to engine state even on moves that do not push a boulder.
 */
export function planMoveRender(params: {
  hadPendingDrift: boolean;
  prevPawns: PawnState[];
  prevBoulders: number[];
  hasBoulders: boolean;
  outcome: StepOutcome;
}): MoveRenderPlan {
  const { hadPendingDrift, prevPawns, prevBoulders, hasBoulders, outcome } = params;
  const flushBeforeMove: BoardRenderSnapshot | undefined = hadPendingDrift
    ? {
        pawns: prevPawns,
        boulders: hasBoulders ? prevBoulders : undefined,
      }
    : undefined;

  const hasDriftBeat = Boolean(
    outcome.midPawns &&
      ((outcome.driftedIds && outcome.driftedIds.length > 0) ||
        (outcome.driftFrames && outcome.driftFrames.length > 0))
  );
  const nextBoulders = outcome.nextBoulders ?? prevBoulders;

  if (!outcome.changed) {
    if (hasDriftBeat) {
      const frames: BoardRenderSnapshot[] =
        outcome.driftFrames && outcome.driftFrames.length > 0
          ? outcome.driftFrames.map((f) => ({
              pawns: f.pawns,
              boulders: outcome.midBoulders ? f.boulders : undefined,
            }))
          : [
              {
                pawns: prevPawns,
                boulders: outcome.midBoulders ? prevBoulders : undefined,
              },
            ];
      const last = frames[frames.length - 1];
      return {
        flushBeforeMove,
        immediate: {
          pawns: outcome.midPawns!,
          boulders: outcome.midBoulders,
        },
        deferred: last,
        deferredFrames: frames,
      };
    }
    return {
      flushBeforeMove,
      immediate: {
        pawns: prevPawns,
      },
    };
  }

  if (hasDriftBeat) {
    const frames: BoardRenderSnapshot[] =
      outcome.driftFrames && outcome.driftFrames.length > 0
        ? outcome.driftFrames.map((f) => ({
            pawns: f.pawns,
            boulders: hasBoulders ? (f.boulders ?? nextBoulders) : f.boulders,
          }))
        : [
            {
              pawns: outcome.nextPawns,
              boulders: hasBoulders ? nextBoulders : outcome.nextBoulders,
            },
          ];
    const last = frames[frames.length - 1];
    return {
      flushBeforeMove,
      immediate: {
        pawns: outcome.midPawns!,
        boulders: outcome.midBoulders,
      },
      deferred: last,
      deferredFrames: frames,
    };
  }

  return {
    flushBeforeMove,
    immediate: {
      pawns: outcome.nextPawns,
      boulders: hasBoulders ? nextBoulders : undefined,
    },
  };
}
