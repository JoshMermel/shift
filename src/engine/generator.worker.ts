import { computeOptimalHintDetailed, type HintResult } from './game';
import { generateCustomLevel } from './generator';
import type { CustomGenParams, CustomGenResult, GameMode, LevelData, PawnState } from './types';

export type WorkerRequest =
  | {
      kind: 'generate';
      requestId: number;
      params: CustomGenParams;
    }
  | {
      kind: 'hint';
      requestId: number;
      level: LevelData;
      pawns: PawnState[];
      mode: GameMode;
      maxNodes: number;
      cracked?: number[];
      pads?: number[];
      boulders?: number[];
    };

export type WorkerResponse =
  | {
      kind: 'generate';
      requestId: number;
      result?: CustomGenResult;
      error?: string;
    }
  | {
      kind: 'hint';
      requestId: number;
      hint: HintResult;
    };

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  if (req.kind === 'hint') {
    try {
      const hint = computeOptimalHintDetailed(
        req.level,
        req.pawns,
        req.mode,
        req.maxNodes,
        req.cracked,
        req.pads,
        req.boulders
      );
      const msg: WorkerResponse = { kind: 'hint', requestId: req.requestId, hint };
      self.postMessage(msg);
    } catch {
      const msg: WorkerResponse = { kind: 'hint', requestId: req.requestId, hint: { status: 'unknown' } };
      self.postMessage(msg);
    }
    return;
  }

  try {
    const result = generateCustomLevel(req.params);
    const msg: WorkerResponse = { kind: 'generate', requestId: req.requestId, result };
    self.postMessage(msg);
  } catch (err) {
    const msg: WorkerResponse = {
      kind: 'generate',
      requestId: req.requestId,
      error: err instanceof Error ? err.message : 'Generation failed',
    };
    self.postMessage(msg);
  }
});
