import { generateCustomLevel } from './generator';
import type { CustomGenParams, CustomGenResult } from './types';

export interface GeneratorRequest {
  requestId: number;
  params: CustomGenParams;
}

export interface GeneratorResponse {
  requestId: number;
  result?: CustomGenResult;
  error?: string;
}

self.addEventListener('message', (event: MessageEvent<GeneratorRequest>) => {
  const { requestId, params } = event.data;
  try {
    const result = generateCustomLevel(params);
    const msg: GeneratorResponse = { requestId, result };
    self.postMessage(msg);
  } catch (err) {
    const msg: GeneratorResponse = {
      requestId,
      error: err instanceof Error ? err.message : 'Generation failed',
    };
    self.postMessage(msg);
  }
});
