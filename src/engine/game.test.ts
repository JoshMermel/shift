import { describe, expect, it } from 'vitest';
import rawClassic from '../data/books.json';
import rawForest from '../data/forest_books.json';
import rawIce from '../data/ice_books.json';
import rawVolcano from '../data/volcano_books.json';
import { computeOptimalHint, createInitialPawns, isSolved, stepLevel } from './game';
import { generateCustomLevel, normalizeCustomParams } from './generator';
import { evaluateTier, getThresholds, nextTierPrompt } from './scoring';
import type { CampaignData, CustomGenParams, Direction } from './types';

const classicCampaign = rawClassic as unknown as CampaignData;
const iceCampaign = rawIce as unknown as CampaignData;
const forestCampaign = rawForest as unknown as CampaignData;
const volcanoCampaign = rawVolcano as unknown as CampaignData;

describe('SHIFT Classic campaign (8 books · 800 levels)', () => {
  it('contains 8 Classic books with 100 unique levels each (800 total)', () => {
    expect(classicCampaign.books).toHaveLength(8);
    let total = 0;
    for (const book of classicCampaign.books) {
      expect(book.levels).toHaveLength(100);
      total += book.levels.length;
    }
    expect(total).toBe(800);
  });

  it('every Classic level is solved in exact `opt` moves by its stored solution', () => {
    for (const book of classicCampaign.books) {
      for (const lv of book.levels) {
        let pawns = createInitialPawns(lv);
        expect(isSolved(lv, pawns)).toBe(false);
        expect(lv.solution.length).toBe(lv.opt);

        for (let i = 0; i < lv.solution.length; i++) {
          const dir = lv.solution[i] as Direction;
          const out = stepLevel(lv, pawns, dir, 'classic');
          expect(out.changed).toBe(true);
          pawns = out.nextPawns;
          if (i < lv.solution.length - 1) {
            expect(out.solved).toBe(false);
          } else {
            expect(out.solved).toBe(true);
          }
        }
      }
    }
  });

  it('live A* hint solver solves off-path states across all 8 Classic books (including Neutral Dot & 7x7 2 Dots)', () => {
    for (const book of classicCampaign.books) {
      const lv = book.levels[25];
      let pawns = createInitialPawns(lv);
      const optFirst = lv.solution[0] as Direction;
      const altDirs = (['U', 'D', 'L', 'R'] as Direction[]).filter((d) => d !== optFirst);
      for (const alt of altDirs) {
        const res = stepLevel(lv, pawns, alt, 'classic');
        if (res.changed) {
          pawns = res.nextPawns;
          break;
        }
      }
      let steps = 0;
      while (!isSolved(lv, pawns) && steps < lv.opt + 6) {
        const hint = computeOptimalHint(lv, pawns, 'classic');
        expect(hint).not.toBeNull();
        const res = stepLevel(lv, pawns, hint!, 'classic');
        expect(res.changed).toBe(true);
        pawns = res.nextPawns;
        steps++;
      }
      expect(isSolved(lv, pawns)).toBe(true);
    }
  });

  it('resolves pawn-blocking-pawn chains simultaneously without overlap', () => {
    const lv = classicCampaign.books[0].levels[0];
    const testLv = {
      ...lv,
      size: 3,
      walls: [6],
      pawns: [
        [0, 0],
        [0, 3],
      ] as [number, number][],
      goals: [
        [0, 1],
        [0, 4],
      ] as [number, number][],
    };
    const pawns = createInitialPawns(testLv);
    const down = stepLevel(testLv, pawns, 'D', 'classic');
    expect(down.changed).toBe(false);
    expect(down.blockedIds).toHaveLength(2);
    const right = stepLevel(testLv, pawns, 'R', 'classic');
    expect(right.changed).toBe(true);
    expect(right.solved).toBe(true);
  });

  it('resolves rigid linked pair blocking without splitting the domino', () => {
    const lv = {
      id: 1,
      size: 4,
      opt: 1,
      solution: 'R',
      walls: [4], // Wall directly below pawn 0 (cell 0), while pawn 1 (cell 1) has open cell 5 below it
      pawns: [
        [0, 0],
        [1, 1],
        [2, 2],
      ] as [number, number][],
      goals: [
        [0, 1],
        [1, 2],
        [2, 3],
      ] as [number, number][],
      links: [[0, 1]] as [number, number][],
    };
    const pawns = createInitialPawns(lv);
    // Moving Down: pawn 0 hits wall at 4, so the whole [0,1] domino stays put while free pawn 2 moves down to 6.
    const down = stepLevel(lv, pawns, 'D', 'classic');
    expect(down.changed).toBe(true);
    expect(down.nextPawns[0].pos).toBe(0);
    expect(down.nextPawns[1].pos).toBe(1);
    expect(down.nextPawns[2].pos).toBe(6);
    expect(down.blockedIds).toEqual([0, 1]);

    // Moving Right: all 3 shift right simultaneously and solve!
    const right = stepLevel(lv, pawns, 'R', 'classic');
    expect(right.changed).toBe(true);
    expect(right.solved).toBe(true);
  });

  it('reward tiers and one-tier-better prompts work cleanly', () => {
    const t6 = getThresholds(6);
    expect(evaluateTier(6, 6)).toBe('trophies');
    expect(evaluateTier(t6.nearMax, 6)).toBe('stars3');
    expect(evaluateTier(t6.okMax, 6)).toBe('stars2');
    expect(evaluateTier(99, 6)).toBe('stars1');

    expect(nextTierPrompt('stars1', 6)).toBe(`Solve in ≤${t6.okMax} moves for ★★`);
    expect(nextTierPrompt('stars2', 6)).toBe(`Solve in ≤${t6.nearMax} moves for ★★★`);
    expect(nextTierPrompt('stars3', 6)).toBe(`Solve in ${t6.perfect} moves for 🏆🏆🏆`);
    expect(nextTierPrompt('trophies', 6)).toBeNull();
  });
});

describe('SHIFT Ice campaign (8 books · 800 levels)', () => {
  it('contains 8 Ice books with 100 unique levels each (800 total)', () => {
    expect(iceCampaign.books).toHaveLength(8);
    let total = 0;
    for (const book of iceCampaign.books) {
      expect(book.levels).toHaveLength(100);
      total += book.levels.length;
    }
    expect(total).toBe(800);
  });

  it('every Ice level is solved in exact `opt` moves under slide-to-wall physics', () => {
    for (const book of iceCampaign.books) {
      for (const lv of book.levels) {
        let pawns = createInitialPawns(lv);
        expect(isSolved(lv, pawns)).toBe(false);
        expect(lv.solution.length).toBe(lv.opt);

        for (let i = 0; i < lv.solution.length; i++) {
          const dir = lv.solution[i] as Direction;
          const out = stepLevel(lv, pawns, dir, 'ice');
          expect(out.changed).toBe(true);
          pawns = out.nextPawns;
          if (i < lv.solution.length - 1) {
            expect(out.solved).toBe(false);
          } else {
            expect(out.solved).toBe(true);
          }
        }
      }
    }
  });

  it('live exact Ice BFS hint solver solves off-path states across all 8 Ice books (including Neutral Dot, 7x7 2 Dots & Frozen Dots)', () => {
    for (const book of iceCampaign.books) {
      const lv = book.levels[55];
      let pawns = createInitialPawns(lv);
      const optFirst = lv.solution[0] as Direction;
      const altDirs = (['U', 'D', 'L', 'R'] as Direction[]).filter((d) => d !== optFirst);
      for (const alt of altDirs) {
        const res = stepLevel(lv, pawns, alt, 'ice');
        if (res.changed) {
          pawns = res.nextPawns;
          break;
        }
      }
      let steps = 0;
      while (!isSolved(lv, pawns) && steps < lv.opt + 8) {
        const hint = computeOptimalHint(lv, pawns, 'ice');
        expect(hint).not.toBeNull();
        const res = stepLevel(lv, pawns, hint!, 'ice');
        expect(res.changed).toBe(true);
        pawns = res.nextPawns;
        steps++;
      }
      expect(isSolved(lv, pawns)).toBe(true);
    }
  });

  it('every Classic & Ice Neutral Bumper level fails both removal and static-wall freeze ablations', () => {
    const checkRoving = (book: (typeof classicCampaign.books)[number], mode: 'classic' | 'ice') => {
      for (const lv of book.levels) {
        const coloredOnly = lv.pawns.filter(([c]) => c >= 0);
        const neutralPos = lv.pawns.filter(([c]) => c < 0).map(([, p]) => p);
        expect(neutralPos.length).toBeGreaterThan(0);

        const solvableWithinOpt = (walls: number[]): boolean => {
          const testLv = { ...lv, walls, pawns: coloredOnly };
          const start = createInitialPawns(testLv);
          if (isSolved(testLv, start)) return true;
          const pack = (ps: typeof start) => ps[0].pos | (ps[1].pos << 5) | (ps[2].pos << 10);
          const dist = new Map<number, number>([[pack(start), 0]]);
          const q: (typeof start)[] = [start];
          let qh = 0;
          while (qh < q.length) {
            const cur = q[qh++];
            const d = dist.get(pack(cur))!;
            if (d >= lv.opt) continue;
            for (const dir of ['U', 'D', 'L', 'R'] as Direction[]) {
              const out = stepLevel(testLv, cur, dir, mode);
              if (!out.changed) continue;
              if (out.solved) return true;
              const k = pack(out.nextPawns);
              if (!dist.has(k)) {
                dist.set(k, d + 1);
                q.push(out.nextPawns);
              }
            }
          }
          return false;
        };

        // 1. Removing neutral bumper must not allow solving in <= opt moves
        expect(solvableWithinOpt(lv.walls)).toBe(false);
        // 2. Freezing neutral bumper as a static wall must not allow solving in <= opt moves
        expect(solvableWithinOpt([...lv.walls, ...neutralPos])).toBe(false);
      }
    };

    const classicNeutral = classicCampaign.books.find((b) => b.id === 9)!;
    const iceNeutral = iceCampaign.books.find((b) => b.id === 107)!;
    checkRoving(classicNeutral, 'classic');
    checkRoving(iceNeutral, 'ice');
  });
});

describe('SHIFT Forest campaign (3 books · 300 levels — Vines)', () => {
  it('contains 3 Forest books with 100 unique levels each (300 total)', () => {
    expect(forestCampaign.books).toHaveLength(3);
    let total = 0;
    for (const book of forestCampaign.books) {
      expect(book.levels).toHaveLength(100);
      total += book.levels.length;
    }
    expect(total).toBe(300);
  });

  it('every Forest Vines level is solved in exact `opt` moves by its stored solution', () => {
    for (const book of forestCampaign.books) {
      for (const lv of book.levels) {
        let pawns = createInitialPawns(lv);
        expect(isSolved(lv, pawns)).toBe(false);
        expect(lv.solution.length).toBe(lv.opt);
        expect(lv.links && lv.links.length > 0).toBe(true);

        for (let i = 0; i < lv.solution.length; i++) {
          const out = stepLevel(lv, pawns, lv.solution[i] as Direction, 'classic');
          expect(out.changed).toBe(true);
          pawns = out.nextPawns;
          if (i < lv.solution.length - 1) expect(out.solved).toBe(false);
          else expect(out.solved).toBe(true);
        }
      }
    }
  });

  it('live A* hint solver solves off-path states across all 3 Forest books (including Double Vines)', () => {
    for (const book of forestCampaign.books) {
      const lv = book.levels[20];
      let pawns = createInitialPawns(lv);
      const optFirst = lv.solution[0] as Direction;
      for (const alt of (['U', 'D', 'L', 'R'] as Direction[]).filter((d) => d !== optFirst)) {
        const res = stepLevel(lv, pawns, alt, 'classic');
        if (res.changed) {
          pawns = res.nextPawns;
          break;
        }
      }
      let steps = 0;
      while (!isSolved(lv, pawns) && steps < lv.opt + 6) {
        const hint = computeOptimalHint(lv, pawns, 'classic');
        expect(hint).not.toBeNull();
        pawns = stepLevel(lv, pawns, hint!, 'classic').nextPawns;
        steps++;
      }
      expect(isSolved(lv, pawns)).toBe(true);
    }
  });
});

describe('SHIFT Volcano campaign (2 books · 200 levels — Cracked Obsidian)', () => {
  it('contains 2 Volcano books with 100 unique levels each (200 total)', () => {
    expect(volcanoCampaign.books).toHaveLength(2);
    let total = 0;
    for (const book of volcanoCampaign.books) {
      expect(book.levels).toHaveLength(100);
      total += book.levels.length;
    }
    expect(total).toBe(200);
  });

  it('every Volcano level is solved in exact `opt` moves with one-use cracked obsidian physics', () => {
    for (const book of volcanoCampaign.books) {
      for (const lv of book.levels) {
        let pawns = createInitialPawns(lv);
        let cracked = lv.cracked ? lv.cracked.slice() : [];
        expect(cracked.length).toBeGreaterThan(0);
        expect(isSolved(lv, pawns)).toBe(false);
        expect(lv.solution.length).toBe(lv.opt);

        for (let i = 0; i < lv.solution.length; i++) {
          const out = stepLevel(lv, pawns, lv.solution[i] as Direction, 'classic', cracked);
          expect(out.changed).toBe(true);
          pawns = out.nextPawns;
          cracked = out.nextCracked ?? cracked;
          if (i < lv.solution.length - 1) expect(out.solved).toBe(false);
          else expect(out.solved).toBe(true);
        }
        // At least one cracked block must have shattered
        expect(cracked.length).toBeLessThan(lv.cracked!.length);
      }
    }
  });

  it('live A* hint solver solves off-path Volcano states with partially shattered blocks', () => {
    for (const book of volcanoCampaign.books) {
      const lv = book.levels[15];
      let pawns = createInitialPawns(lv);
      let cracked = lv.cracked!.slice();
      // Take the first move (potentially shattering a block) and verify live optimal hint finishes cleanly
      const first = stepLevel(lv, pawns, lv.solution[0] as Direction, 'classic', cracked);
      pawns = first.nextPawns;
      cracked = first.nextCracked ?? cracked;

      let steps = 0;
      while (!isSolved(lv, pawns) && steps < lv.opt + 4) {
        const hint = computeOptimalHint(lv, pawns, 'classic', 80000, cracked);
        expect(hint).not.toBeNull();
        const out = stepLevel(lv, pawns, hint!, 'classic', cracked);
        expect(out.changed).toBe(true);
        pawns = out.nextPawns;
        cracked = out.nextCracked ?? cracked;
        steps++;
      }
      expect(isSolved(lv, pawns)).toBe(true);
      expect(steps).toBe(lv.opt - 1);
    }
  });
});

describe('On-the-fly custom level generator', () => {
  it('normalizes out-of-range parameters safely', () => {
    const p = normalizeCustomParams({
      mode: 'classic',
      size: 3,
      numPawns: 5,
      numColors: 5,
      numNeutral: 2,
      lengthPreset: 'exact',
      exactLength: 99,
    });
    expect(p.size).toBe(3);
    expect(p.numPawns).toBe(4);
    expect(p.numColors).toBe(4);
    expect(p.numNeutral).toBe(0);
    expect(p.exactLength).toBe(24);
  });

  const cases: { name: string; params: CustomGenParams }[] = [
    {
      name: 'Classic 4x4 3-pawn 3-color medium',
      params: { mode: 'classic', size: 4, numPawns: 3, numColors: 3, numNeutral: 0, lengthPreset: 'medium', exactLength: 8 },
    },
    {
      name: 'Classic 5x5 4-pawn 1-color exact 8',
      params: { mode: 'classic', size: 5, numPawns: 4, numColors: 1, numNeutral: 0, lengthPreset: 'exact', exactLength: 8 },
    },
    {
      name: 'Classic 4x4 3-pawn + 1 neutral medium',
      params: { mode: 'classic', size: 4, numPawns: 3, numColors: 3, numNeutral: 1, lengthPreset: 'medium', exactLength: 9 },
    },
    {
      name: 'Classic 7x7 2-pawn 2-color long',
      params: { mode: 'classic', size: 7, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'long', exactLength: 12 },
    },
    {
      name: 'Ice 5x5 3-pawn 3-color + 1 neutral medium',
      params: { mode: 'ice', size: 5, numPawns: 3, numColors: 3, numNeutral: 1, lengthPreset: 'medium', exactLength: 9 },
    },
    {
      name: 'Ice 6x6 4-pawn 2-color short',
      params: { mode: 'ice', size: 6, numPawns: 4, numColors: 2, numNeutral: 0, lengthPreset: 'short', exactLength: 5 },
    },
    {
      name: 'Ice 7x7 2-pawn 2-color exact 10',
      params: { mode: 'ice', size: 7, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'exact', exactLength: 10 },
    },
    {
      name: 'Classic 7x7 5-pawn 5-color short (max 30-bit packing)',
      params: { mode: 'classic', size: 7, numPawns: 5, numColors: 5, numNeutral: 0, lengthPreset: 'short', exactLength: 5 },
    },
    {
      name: 'Classic 3x3 1-pawn short (small board edge case)',
      params: { mode: 'classic', size: 3, numPawns: 1, numColors: 1, numNeutral: 0, lengthPreset: 'short', exactLength: 4 },
    },
  ];

  for (const tc of cases) {
    it(`generates valid exact-optimal puzzle: ${tc.name}`, () => {
      const res = generateCustomLevel(tc.params, { seed: 424242, timeBudgetMs: 800 });
      const lv = res.level;
      expect(lv.size).toBe(tc.params.size);
      expect(lv.pawns).toHaveLength(tc.params.numPawns + tc.params.numNeutral);
      expect(lv.goals).toHaveLength(tc.params.numPawns);
      expect(lv.solution.length).toBe(lv.opt);
      expect(lv.opt).toBeGreaterThanOrEqual(3);

      let pawns = createInitialPawns(lv);
      expect(isSolved(lv, pawns)).toBe(false);
      for (let i = 0; i < lv.solution.length; i++) {
        const out = stepLevel(lv, pawns, lv.solution[i] as Direction, res.mode);
        expect(out.changed).toBe(true);
        pawns = out.nextPawns;
        if (i < lv.solution.length - 1) expect(out.solved).toBe(false);
        else expect(out.solved).toBe(true);
      }

      // Live hint solver should solve from start in exact `opt` moves too!
      let hintPawns = createInitialPawns(lv);
      let hintSteps = 0;
      while (!isSolved(lv, hintPawns) && hintSteps < lv.opt + 2) {
        const dir = computeOptimalHint(lv, hintPawns, res.mode);
        expect(dir).not.toBeNull();
        hintPawns = stepLevel(lv, hintPawns, dir!, res.mode).nextPawns;
        hintSteps++;
      }
      expect(isSolved(lv, hintPawns)).toBe(true);
      expect(hintSteps).toBe(lv.opt);
    });
  }
});
