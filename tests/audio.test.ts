import { describe, expect, it } from 'vitest';
import { allBooks, bookBiomes } from '../src/data/biomes';
import {
  ARCH_CONTOUR,
  BIOME_OCTAVE_SCALES,
  moveDegree,
  resolvePrimaryAudioBiome,
  scaleNote,
  sound,
} from '../src/engine/audio';
import type { Biome } from '../src/engine/types';

function pitchClassMod12(hz: number): number {
  const midi = 69 + 12 * Math.log2(hz / 440);
  return ((Math.round(midi) % 12) + 12) % 12;
}

/**
 * Independently specified music-theory pitch-class sets (C=0, C#=1, ..., B=11)
 * so scale tests check actual musical keys rather than reading BIOME_OCTAVE_SCALES back.
 */
const EXPECTED_KEY_PCS: Record<Biome, number[]> = {
  caves: [9, 11, 0, 2, 4, 5, 7], // A natural minor: A B C D E F G
  ice: [0, 2, 4, 7, 9], // C major pentatonic: C D E G A
  forest: [7, 9, 11, 2, 4], // G major pentatonic: G A B D E
  temple: [4, 5, 7, 9, 11, 0, 2], // E Phrygian / E minor: E F G A B C D
  desert: [2, 4, 5, 7, 9, 11, 0], // D Dorian: D E F G A B C
  swamp: [4, 6, 7, 9, 11, 2], // E Dorian hexatonic: E F# G A B D
  tidepool: [5, 7, 9, 0, 2], // F major pentatonic: F G A C D
  mines: [7, 10, 0, 2, 5], // G minor pentatonic: G Bb C D F
  lunar: [0, 2, 4, 6, 7, 9, 11], // C Lydian: C D E F# G A B
  hive: [10, 0, 2, 5, 7], // Bb major pentatonic: Bb C D F G
  amber: [2, 4, 6, 9, 11], // D major pentatonic: D E F# A B
  crystal: [4, 6, 8, 11, 1], // E major pentatonic: E F# G# B C#
  meadow: [7, 9, 11, 2, 4], // G major pentatonic: G A B D E
};

interface MockParam {
  value: number;
  setValueAtTime: (v: number) => void;
  exponentialRampToValueAtTime: (v: number) => void;
}

function makeParam(initial = 0): MockParam {
  return {
    value: initial,
    setValueAtTime(v: number) {
      this.value = v;
    },
    exponentialRampToValueAtTime(_v: number) {},
  };
}

class MockAudioContext {
  state: string = 'running';
  currentTime = 0;
  sampleRate = 44100;
  destination = { kind: 'destination' };
  resumedCount = 0;
  compressors = 0;
  destConnections: string[] = [];
  oscFreqs: number[] = [];
  bufferOffsets: number[] = [];

  resume(): Promise<void> {
    this.resumedCount++;
    this.state = 'running';
    return Promise.resolve();
  }

  suspend(): Promise<void> {
    this.state = 'suspended';
    return Promise.resolve();
  }

  createGain() {
    const self = this;
    return {
      kind: 'gain',
      gain: makeParam(1),
      connect(target: { kind?: string }) {
        if (target === self.destination) self.destConnections.push('gain');
      },
    };
  }

  createDynamicsCompressor() {
    const self = this;
    this.compressors++;
    return {
      kind: 'compressor',
      threshold: makeParam(0),
      knee: makeParam(0),
      ratio: makeParam(1),
      attack: makeParam(0),
      release: makeParam(0),
      connect(target: { kind?: string }) {
        if (target === self.destination) self.destConnections.push('compressor');
      },
    };
  }

  createOscillator() {
    const self = this;
    const freq = makeParam(440);
    return {
      kind: 'osc',
      type: 'sine',
      frequency: freq,
      detune: makeParam(0),
      connect(target: { kind?: string }) {
        if (target === self.destination) self.destConnections.push('osc');
      },
      start() {
        self.oscFreqs.push(freq.value);
      },
      stop() {},
    };
  }

  createBiquadFilter() {
    const self = this;
    return {
      kind: 'filter',
      type: 'bandpass',
      frequency: makeParam(1000),
      Q: makeParam(1),
      connect(target: { kind?: string }) {
        if (target === self.destination) self.destConnections.push('filter');
      },
    };
  }

  createBuffer(_channels: number, length: number, _rate: number) {
    const arr = new Float32Array(length);
    return { sampleRate: this.sampleRate, getChannelData: () => arr };
  }

  createBufferSource() {
    const self = this;
    return {
      kind: 'bufferSource',
      buffer: null as unknown,
      connect(target: { kind?: string }) {
        if (target === self.destination) self.destConnections.push('bufferSource');
      },
      start(_when = 0, offset = 0) {
        self.bufferOffsets.push(offset);
      },
      stop() {},
    };
  }
}

describe('Audio synthesis music theory & behavioral routing', () => {
  const allBiomeIds = Object.keys(BIOME_OCTAVE_SCALES) as Biome[];

  it('arch contour moves smoothly by exactly 1 scale step with zero octave cliff wraps', () => {
    expect(ARCH_CONTOUR.slice(0, 8)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    for (let i = 0; i < 60; i++) {
      const a = moveDegree(i);
      const b = moveDegree(i + 1);
      expect(Math.abs(b - a), `move ${i} -> ${i + 1} (${a} -> ${b})`).toBe(1);
    }
  });

  it('every biome melody note and diatonic harmony (+2 / -2) belongs to its independent musical key', () => {
    for (const biome of allBiomeIds) {
      const expectedKey = new Set(EXPECTED_KEY_PCS[biome]);
      for (let move = 0; move < ARCH_CONTOUR.length; move++) {
        const deg = moveDegree(move);
        const root = scaleNote(biome, deg);
        const upper = scaleNote(biome, deg + 2);
        const lower = scaleNote(biome, deg - 2);
        expect(expectedKey.has(pitchClassMod12(root)), `${biome} deg ${deg} root (${root}Hz)`).toBe(true);
        expect(expectedKey.has(pitchClassMod12(upper)), `${biome} deg ${deg} +2 (${upper}Hz)`).toBe(true);
        expect(expectedKey.has(pitchClassMod12(lower)), `${biome} deg ${deg} -2 (${lower}Hz)`).toBe(true);
        expect(upper).toBeGreaterThan(root);
        expect(lower).toBeLessThan(root);
      }
    }
  });

  it('every campaign book resolves to one of its own biomes in audio routing', () => {
    for (const book of allBooks) {
      const biomes = bookBiomes(book);
      const primary = resolvePrimaryAudioBiome(biomes);
      expect(biomes, `book ${book.id} (${book.name})`).toContain(primary);
    }
  });

  it('routes every voice exclusively through the master limiter, recovers from iOS interrupted state, and scales win tiers', () => {
    let createdCtx: MockAudioContext | null = null;
    class CapturingMockAudioContext extends MockAudioContext {
      constructor() {
        super();
        createdCtx = this;
      }
    }

    const g = globalThis as unknown as { window?: { AudioContext?: unknown } };
    const prevWindow = g.window;
    g.window = { AudioContext: CapturingMockAudioContext };

    try {
      sound.setMuted(false);
      // Exercise moves across all 8 biomes + gimmick SFX
      for (const biome of allBiomeIds) {
        sound.playMove(1, true, biome);
      }
      sound.playShatter();
      sound.playBoulderPush();
      sound.playBlocked('caves');

      expect(createdCtx).not.toBeNull();
      const ctx = createdCtx!;

      // Only the single master compressor should connect to destination
      expect(ctx.compressors).toBe(1);
      expect(ctx.destConnections).toEqual(['compressor']);

      // Noise bursts should use non-identical randomized offsets
      expect(ctx.bufferOffsets.length).toBeGreaterThanOrEqual(4);
      expect(new Set(ctx.bufferOffsets).size).toBeGreaterThan(1);

      // iOS 'interrupted' state must trigger resume()
      ctx.state = 'interrupted';
      const beforeResumes = ctx.resumedCount;
      sound.playMove(0, false, 'caves');
      expect(ctx.resumedCount).toBe(beforeResumes + 1);
      expect(ctx.state).toBe('running');

      // River Quarry drift chime must resolve to G (pitch class 7), not hardcoded F5 (pitch class 5)
      ctx.oscFreqs = [];
      sound.playDrift(['mines', 'tidepool']);
      expect(ctx.oscFreqs.length).toBeGreaterThan(0);
      expect(pitchClassMod12(ctx.oscFreqs[0])).toBe(7);

      // Win tier ladder schedules strictly more notes from stars1 -> stars3 -> trophies
      // and trophies introduces the Picardy major 3rd (C# = pitch class 1 in A major) on Caves
      ctx.oscFreqs = [];
      sound.playWin('stars1', 'caves', 0);
      const stars1Count = ctx.oscFreqs.length;

      ctx.oscFreqs = [];
      sound.playWin('stars3', 'caves', 0);
      const stars3Count = ctx.oscFreqs.length;

      ctx.oscFreqs = [];
      sound.playWin('trophies', 'caves', 0);
      const trophiesCount = ctx.oscFreqs.length;
      const trophiesPCs = new Set(ctx.oscFreqs.map(pitchClassMod12));

      expect(stars3Count).toBeGreaterThan(stars1Count);
      expect(trophiesCount).toBeGreaterThan(stars3Count);
      expect(trophiesPCs.has(1)).toBe(true); // C# major 3rd lift in A major
    } finally {
      g.window = prevWindow;
    }
  });
});
