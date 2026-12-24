import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { allBooks, bookBiomes } from '../src/data/biomes';
import {
  ARCH_CONTOUR,
  BIOME_OCTAVE_SCALES,
  moveDegree,
  resolvePrimaryAudioBiome,
  scaleNote,
} from '../src/engine/audio';
import type { Biome } from '../src/engine/types';

function pitchClassMod12(hz: number): number {
  const midi = 69 + 12 * Math.log2(hz / 440);
  return ((Math.round(midi) % 12) + 12) % 12;
}

describe('Audio synthesis music theory & routing invariants', () => {
  const allBiomeIds = Object.keys(BIOME_OCTAVE_SCALES) as Biome[];

  it('arch contour moves smoothly by exactly 1 scale step with zero octave cliff wraps', () => {
    expect(ARCH_CONTOUR.slice(0, 8)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    for (let i = 0; i < 60; i++) {
      const a = moveDegree(i);
      const b = moveDegree(i + 1);
      expect(Math.abs(b - a), `move ${i} -> ${i + 1} (${a} -> ${b})`).toBe(1);
    }
  });

  it('every biome melody note and diatonic harmony (+2 / -2) stays strictly inside its scale', () => {
    for (const biome of allBiomeIds) {
      const allowedPCs = new Set(BIOME_OCTAVE_SCALES[biome].map(pitchClassMod12));
      for (let move = 0; move < ARCH_CONTOUR.length; move++) {
        const deg = moveDegree(move);
        const root = scaleNote(biome, deg);
        const upper = scaleNote(biome, deg + 2);
        const lower = scaleNote(biome, deg - 2);
        expect(allowedPCs.has(pitchClassMod12(root)), `${biome} deg ${deg} root`).toBe(true);
        expect(allowedPCs.has(pitchClassMod12(upper)), `${biome} deg ${deg} +2 harmony`).toBe(true);
        expect(allowedPCs.has(pitchClassMod12(lower)), `${biome} deg ${deg} -2 harmony`).toBe(true);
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

  it('routes all voices through the shared master limiter bus and handles iOS lifecycle', () => {
    const src = readFileSync(new URL('../src/engine/audio.ts', import.meta.url), 'utf8');
    expect(src).toContain('createDynamicsCompressor');
    expect(src).toContain("!== 'running'");
    expect(src).toContain('visibilitychange');
    expect(src).toContain('Math.random() * 0.12');
    // Only the master limiter connects to ctx.destination
    const directDestMatches = src.match(/\.connect\(ctx\.destination\)/g) ?? [];
    expect(directDestMatches).toHaveLength(0);
  });
});
