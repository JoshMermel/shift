import { describe, expect, it } from 'vitest';
import rawAmber from '../data/amber_books.json';
import rawCaves from '../data/books.json';
import rawCrystal from '../data/crystal_books.json';
import rawDesert from '../data/desert_books.json';
import rawForest from '../data/forest_books.json';
import rawHive from '../data/hive_books.json';
import rawIce from '../data/ice_books.json';
import rawLunar from '../data/lunar_books.json';
import rawMeadow from '../data/meadow_books.json';
import rawMines from '../data/mines_books.json';
import rawSwamp from '../data/swamp_books.json';
import rawTemple from '../data/temple_books.json';
import rawTidePool from '../data/tidepool_books.json';
import { compareDifficulty, computeDifficulty } from './difficulty';
import {
  computeOptimalHint,
  computeOptimalHintDetailed,
  createInitialPawns,
  hasCurrentCycle,
  hasMirrorLoop,
  isSolved,
  stepLevel,
} from './game';
import { planMoveRender } from './movePlan';
import { generateCustomLevel, normalizeCustomParams } from './generator';
import { evaluateTier, getThresholds, nextTierPrompt } from './scoring';
import type { BookData, CampaignData, CustomGenParams, Direction } from './types';

const cavesCampaign = rawCaves as unknown as CampaignData;
const iceCampaign = rawIce as unknown as CampaignData;
const forestCampaign = rawForest as unknown as CampaignData;
const templeCampaign = rawTemple as unknown as CampaignData;
const desertCampaign = rawDesert as unknown as CampaignData;
const swampCampaign = rawSwamp as unknown as CampaignData;
const tidePoolCampaign = rawTidePool as unknown as CampaignData;
const minesCampaign = rawMines as unknown as CampaignData;
const lunarCampaign = rawLunar as unknown as CampaignData;
const hiveCampaign = rawHive as unknown as CampaignData;
const amberCampaign = rawAmber as unknown as CampaignData;
const crystalCampaign = rawCrystal as unknown as CampaignData;
const meadowCampaign = rawMeadow as unknown as CampaignData;

const allBooks: BookData[] = [
  ...cavesCampaign.books,
  ...iceCampaign.books,
  ...forestCampaign.books,
  ...templeCampaign.books,
  ...desertCampaign.books,
  ...swampCampaign.books,
  ...tidePoolCampaign.books,
  ...minesCampaign.books,
  ...lunarCampaign.books,
  ...hiveCampaign.books,
  ...amberCampaign.books,
  ...crystalCampaign.books,
  ...meadowCampaign.books,
];

describe('SHIFT 37-book streamlined campaign integrity (5,925 levels)', () => {
  it('contains 37 unique-ID packs across 3 movement modes with uniform 225-level Classic biomes and full pure chapters (5,925 total)', () => {
    expect(cavesCampaign.books).toHaveLength(3);
    expect(iceCampaign.books).toHaveLength(5);
    expect(forestCampaign.books).toHaveLength(2);
    expect(templeCampaign.books).toHaveLength(2);
    expect(desertCampaign.books).toHaveLength(2);
    expect(swampCampaign.books).toHaveLength(2);
    expect(tidePoolCampaign.books).toHaveLength(1);
    expect(minesCampaign.books).toHaveLength(2);
    expect(lunarCampaign.books).toHaveLength(3);
    expect(hiveCampaign.books).toHaveLength(4);
    expect(amberCampaign.books).toHaveLength(5);
    expect(crystalCampaign.books).toHaveLength(4);
    expect(meadowCampaign.books).toHaveLength(2);
    expect(allBooks).toHaveLength(37);

    const expectedCounts: Record<number, number> = {
      1: 325,
      2: 200,
      3: 200,
      101: 225,
      103: 200,
      104: 200,
      1001: 225,
      1003: 200,
      201: 225,
      401: 225,
      301: 225,
      601: 225,
      701: 225,
      801: 225,
      1101: 225,
      1202: 225,
      1302: 225,
      1402: 225,
    };

    const seenIds = new Set<number>();
    let total = 0;
    for (const book of allBooks) {
      expect(seenIds.has(book.id)).toBe(false);
      seenIds.add(book.id);
      expect(book.levels).toHaveLength(expectedCounts[book.id] ?? 100);
      expect(book.size, `book ${book.id} size`).toBe(book.levels[0].size);
      const inferredColors = new Set(book.levels[0].goals.map((g) => g[0])).size;
      expect(book.colors, `book ${book.id} colors`).toBe(inferredColors);
      if (book.chapters) {
        let cursor = 1;
        for (const ch of book.chapters) {
          expect(ch.start, `book ${book.id} chapter ${ch.name} start`).toBe(cursor);
          expect(ch.end, `book ${book.id} chapter ${ch.name} end`).toBeGreaterThanOrEqual(ch.start);
          cursor = ch.end + 1;
        }
        expect(cursor - 1, `book ${book.id} chapter coverage`).toBe(book.levels.length);
      }
      total += book.levels.length;
    }
    expect(total).toBe(5925);
  });

  it('live optimal hint solver matches stored `opt` across all 37 books', () => {
    for (const book of allBooks) {
      for (const lv of book.levels) {
        let pawns = createInitialPawns(lv);
        let cracked = lv.cracked ? lv.cracked.slice() : [];
        let pads = lv.pads ? lv.pads.slice() : [];
        let boulders = lv.boulders ? lv.boulders.slice() : [];
        let steps = 0;
        while (!isSolved(lv, pawns) && steps <= lv.opt + 1) {
          const dir = computeOptimalHint(lv, pawns, book.mode, 120000, cracked, pads, boulders);
          expect(dir, `book ${book.id} lv ${lv.id} step ${steps}`).not.toBeNull();
          const out = stepLevel(lv, pawns, dir!, book.mode, cracked, pads, boulders);
          expect(out.changed).toBe(true);
          pawns = out.nextPawns;
          cracked = out.nextCracked ?? cracked;
          pads = out.nextPads ?? pads;
          boulders = out.nextBoulders ?? boulders;
          steps++;
        }
        expect(isSolved(lv, pawns), `book ${book.id} lv ${lv.id}`).toBe(true);
        expect(steps, `book ${book.id} lv ${lv.id} stored opt=${lv.opt}`).toBe(lv.opt);
      }
    }
  }, 60000);

  it('every single level across all 37 books solves in exact `opt` moves', () => {
    for (const book of allBooks) {
      for (const lv of book.levels) {
        let pawns = createInitialPawns(lv);
        let cracked = lv.cracked ? lv.cracked.slice() : [];
        let pads = lv.pads ? lv.pads.slice() : [];
        let boulders = lv.boulders ? lv.boulders.slice() : [];
        expect(isSolved(lv, pawns)).toBe(false);
        expect(lv.solution.length).toBe(lv.opt);

        for (let i = 0; i < lv.solution.length; i++) {
          const dir = lv.solution[i] as Direction;
          const out = stepLevel(lv, pawns, dir, book.mode, cracked, pads, boulders);
          expect(out.changed).toBe(true);
          pawns = out.nextPawns;
          cracked = out.nextCracked ?? cracked;
          pads = out.nextPads ?? pads;
          boulders = out.nextBoulders ?? boulders;
          if (i < lv.solution.length - 1) {
            expect(out.solved).toBe(false);
          } else {
            expect(out.solved).toBe(true);
          }
        }
        if (lv.cracked && lv.cracked.length > 0) {
          expect(cracked.length).toBeLessThan(lv.cracked.length);
        }
        if (lv.pads && lv.pads.length > 0) {
          expect(pads.length).toBeLessThan(lv.pads.length);
          // No dot ever starts on top of a lily pad so every pad is uncovered at start
          const padSet = new Set(lv.pads);
          for (const [, pos] of lv.pawns) {
            expect(padSet.has(pos)).toBe(false);
          }
        }
      }
    }
  });

  it('live optimal hint solver solves off-path states across all 37 books (including Lunar, Hive & all hybrids)', () => {
    for (const book of allBooks) {
      const lv = book.levels[20];
      let pawns = createInitialPawns(lv);
      let cracked = lv.cracked ? lv.cracked.slice() : [];
      let pads = lv.pads ? lv.pads.slice() : [];
      let boulders = lv.boulders ? lv.boulders.slice() : [];
      const optFirst = lv.solution[0] as Direction;
      const altDirs = (['U', 'D', 'L', 'R'] as Direction[]).filter((d) => d !== optFirst);
      let movedOffPath = false;
      for (const alt of altDirs) {
        const res = stepLevel(lv, pawns, alt, book.mode, cracked, pads, boulders);
        if (!res.changed) continue;
        const candCracked = res.nextCracked ?? cracked;
        const candPads = res.nextPads ?? pads;
        const candBoulders = res.nextBoulders ?? boulders;
        if (computeOptimalHint(lv, res.nextPawns, book.mode, 120000, candCracked, candPads, candBoulders) !== null) {
          pawns = res.nextPawns;
          cracked = candCracked;
          pads = candPads;
          boulders = candBoulders;
          movedOffPath = true;
          break;
        }
      }
      if (!movedOffPath) {
        const res = stepLevel(lv, pawns, optFirst, book.mode, cracked, pads, boulders);
        pawns = res.nextPawns;
        cracked = res.nextCracked ?? cracked;
        pads = res.nextPads ?? pads;
        boulders = res.nextBoulders ?? boulders;
      }
      let steps = 0;
      const limit = lv.opt + 24;
      while (!isSolved(lv, pawns) && steps < limit) {
        const hint = computeOptimalHint(lv, pawns, book.mode, 120000, cracked, pads, boulders);
        expect(hint, `book ${book.id} (${book.name}) step ${steps}`).not.toBeNull();
        const res = stepLevel(lv, pawns, hint!, book.mode, cracked, pads, boulders);
        expect(res.changed).toBe(true);
        pawns = res.nextPawns;
        cracked = res.nextCracked ?? cracked;
        pads = res.nextPads ?? pads;
        boulders = res.nextBoulders ?? boulders;
        steps++;
      }
      expect(isSolved(lv, pawns), `book ${book.id} (${book.name})`).toBe(true);
    }
  });

  it('resolves pawn-blocking-pawn chains simultaneously without overlap', () => {
    const lv = cavesCampaign.books[0].levels[0];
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

  it('Tide Pool enforces acyclic currents, chains until blocked or off arrows, and returns driftFrames', () => {
    // 1. Wash-back no-op: stepping left onto a right-pointing arrow washes dot back
    const washLv = {
      id: 1,
      size: 4,
      opt: 1,
      solution: 'R',
      walls: [],
      currents: [[5, 'R']] as [number, Direction][],
      pawns: [[0, 6]] as [number, number][],
      goals: [[0, 7]] as [number, number][],
    };
    const wash = stepLevel(washLv, createInitialPawns(washLv), 'L', 'classic');
    expect(wash.changed).toBe(false);
    expect(wash.midPawns![0].pos).toBe(5);
    expect(wash.nextPawns[0].pos).toBe(6);
    expect(wash.driftedIds).toEqual([0]);
    expect(wash.driftFrames).toHaveLength(1);

    // 2. Multi-cell corner chain: stepping onto cell 1 (R) -> cell 2 (D) -> cell 6 (off arrows)
    const chainLv = {
      id: 2,
      size: 4,
      opt: 1,
      solution: 'R',
      walls: [],
      currents: [
        [1, 'R'],
        [2, 'D'],
      ] as [number, Direction][],
      pawns: [[0, 0]] as [number, number][],
      goals: [[0, 6]] as [number, number][],
    };
    const chain = stepLevel(chainLv, createInitialPawns(chainLv), 'R', 'classic');
    expect(chain.changed).toBe(true);
    expect(chain.solved).toBe(true);
    expect(chain.midPawns![0].pos).toBe(1);
    expect(chain.driftFrames).toHaveLength(2);
    expect(chain.driftFrames![0].pawns[0].pos).toBe(2);
    expect(chain.driftFrames![1].pawns[0].pos).toBe(6);
    expect(chain.nextPawns[0].pos).toBe(6);

    // 3. Blocking on an arrow: dot stops on cell 1 (R) ONLY because another dot blocks cell 2
    const blockLv = {
      id: 3,
      size: 4,
      opt: 2,
      solution: 'RD',
      walls: [3],
      currents: [[1, 'R']] as [number, Direction][],
      pawns: [
        [0, 0],
        [1, 2],
      ] as [number, number][],
      goals: [
        [0, 5],
        [1, 6],
      ] as [number, number][],
    };
    const blocked = stepLevel(blockLv, createInitialPawns(blockLv), 'R', 'classic');
    expect(blocked.changed).toBe(true);
    expect(blocked.nextPawns[0].pos).toBe(1); // blocked by pawn 1 at cell 2
    expect(blocked.nextPawns[1].pos).toBe(2);

    // 4. Campaign-wide invariant: ZERO current cycles & NO entity ever rests on an unblocked arrow
    const tideBookIds = [701, 804];
    const dirDelta: Record<Direction, [number, number]> = { U: [-1, 0], D: [1, 0], L: [0, -1], R: [0, 1] };
    for (const bid of tideBookIds) {
      const book = allBooks.find((b) => b.id === bid)!;
      expect(book).toBeDefined();
      for (const lv of book.levels) {
        expect(hasCurrentCycle(lv), `book ${bid} lv ${lv.id} must have acyclic currents`).toBe(false);
        const currMap = new Map<number, Direction>(lv.currents ?? []);
        const wallSet = new Set(lv.walls);
        let pawns = createInitialPawns(lv);
        let boulders = lv.boulders ? lv.boulders.slice() : [];
        for (let i = 0; i < lv.solution.length; i++) {
          const out = stepLevel(lv, pawns, lv.solution[i] as Direction, book.mode, [], [], boulders);
          pawns = out.nextPawns;
          boulders = out.nextBoulders ?? boulders;
          // Verify no entity rests on an unblocked arrow after the move settles
          // (only valid stops on an arrow: wall/edge ahead, occupied cell ahead, or two arrows colliding on the same target)
          const entPos = [...pawns.map((p) => p.pos), ...boulders];
          const occ = new Set(entPos);
          const targetCounts = new Map<number, number>();
          for (const pos of entPos) {
            const cd = currMap.get(pos);
            if (!cd) continue;
            const [dr, dc] = dirDelta[cd];
            const nr = Math.floor(pos / lv.size) + dr;
            const nc = (pos % lv.size) + dc;
            if (nr >= 0 && nr < lv.size && nc >= 0 && nc < lv.size) {
              const nextPos = nr * lv.size + nc;
              if (!wallSet.has(nextPos)) {
                targetCounts.set(nextPos, (targetCounts.get(nextPos) ?? 0) + 1);
              }
            }
          }
          for (const pos of entPos) {
            const cd = currMap.get(pos);
            if (!cd) continue;
            const [dr, dc] = dirDelta[cd];
            const nr = Math.floor(pos / lv.size) + dr;
            const nc = (pos % lv.size) + dc;
            const nextPos = nr * lv.size + nc;
            const blockedAhead =
              nr < 0 ||
              nr >= lv.size ||
              nc < 0 ||
              nc >= lv.size ||
              wallSet.has(nextPos) ||
              occ.has(nextPos) ||
              (targetCounts.get(nextPos) ?? 0) > 1;
            expect(blockedAhead, `book ${bid} lv ${lv.id} step ${i}: entity at ${pos} rests on unblocked ${cd}`).toBe(
              true
            );
          }
        }
      }
    }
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

describe('Desert & Neutral Dot double-ablation quality gate (3 books · 425 levels)', () => {
  it('every Neutral Dot level (Desert 401, Ice Neutral Dot 107 & Dusty Ruins 402) fails both removal and static-wall freeze ablations', () => {
    const checkRoving = (book: BookData) => {
      for (const lv of book.levels) {
        const coloredOnly = lv.pawns.filter(([c]) => c >= 0);
        const neutralPos = lv.pawns.filter(([c]) => c < 0).map(([, p]) => p);
        expect(neutralPos.length).toBeGreaterThan(0);

        const solvableWithinOpt = (walls: number[]): boolean => {
          const testLv = { ...lv, walls, pawns: coloredOnly };
          const startPawns = createInitialPawns(testLv);
          if (isSolved(testLv, startPawns)) return true;
          const allCracked = testLv.cracked ?? [];
          const pack = (ps: typeof startPawns, intactCracked: number[]) => {
            let key = 0;
            for (let i = 0; i < ps.length; i++) key |= ps[i].pos << (i * 6);
            if (allCracked.length > 0) {
              let cmask = 0;
              for (let j = 0; j < allCracked.length; j++) {
                if (intactCracked.includes(allCracked[j])) cmask |= 1 << j;
              }
              key |= cmask << (ps.length * 6);
            }
            return key;
          };
          const startCracked = allCracked.slice();
          const startKey = pack(startPawns, startCracked);
          const dist = new Map<number, number>([[startKey, 0]]);
          const q: { pawns: typeof startPawns; cracked: number[] }[] = [{ pawns: startPawns, cracked: startCracked }];
          let qh = 0;
          while (qh < q.length) {
            const cur = q[qh++];
            const d = dist.get(pack(cur.pawns, cur.cracked))!;
            if (d >= lv.opt) continue;
            for (const dir of ['U', 'D', 'L', 'R'] as Direction[]) {
              const out = stepLevel(testLv, cur.pawns, dir, book.mode, cur.cracked);
              if (!out.changed) continue;
              if (out.solved) return true;
              const nextCracked = out.nextCracked ?? cur.cracked;
              const k = pack(out.nextPawns, nextCracked);
              if (!dist.has(k)) {
                dist.set(k, d + 1);
                q.push({ pawns: out.nextPawns, cracked: nextCracked });
              }
            }
          }
          return false;
        };

        // 1. Removing neutral dot must not allow solving in <= opt moves
        expect(solvableWithinOpt(lv.walls), `book ${book.id} lv ${lv.id} removal`).toBe(false);
        // 2. Freezing neutral dot as a static wall must not allow solving in <= opt moves
        expect(solvableWithinOpt([...lv.walls, ...neutralPos]), `book ${book.id} lv ${lv.id} freeze`).toBe(false);
      }
    };

    for (const id of [401, 107, 402]) {
      const book = allBooks.find((b) => b.id === id)!;
      expect(book).toBeDefined();
      checkRoving(book);
    }
  }, 45000);
});

describe('Engine invariants, tri-state hints & stepLevel-only BFS differential verification', () => {
  const stepLevelBfsDistance = (
    lv: BookData['levels'][number],
    startPawns: ReturnType<typeof createInitialPawns>,
    mode: BookData['mode'],
    startCracked?: number[],
    startPads?: number[],
    startBoulders?: number[],
    maxStates = 60000
  ): number => {
    if (isSolved(lv, startPawns)) return 0;
    const stateKey = (
      ps: typeof startPawns,
      cr: number[],
      pd: number[],
      bl: number[]
    ) => `${ps.map((p) => p.pos).join(',')}|${cr.join(',')}|${pd.join(',')}|${bl.join(',')}`;

    const cr0 = startCracked ? startCracked.slice() : lv.cracked ? lv.cracked.slice() : [];
    const pd0 = startPads ? startPads.slice() : lv.pads ? lv.pads.slice() : [];
    const bl0 = startBoulders ? startBoulders.slice() : lv.boulders ? lv.boulders.slice() : [];
    const k0 = stateKey(startPawns, cr0, pd0, bl0);
    const seen = new Set<string>([k0]);
    const q: { pawns: typeof startPawns; cr: number[]; pd: number[]; bl: number[]; d: number }[] = [
      { pawns: startPawns, cr: cr0, pd: pd0, bl: bl0, d: 0 },
    ];
    let qh = 0;
    while (qh < q.length && seen.size < maxStates) {
      const u = q[qh++];
      for (const dir of ['U', 'D', 'L', 'R'] as Direction[]) {
        const out = stepLevel(lv, u.pawns, dir, mode, u.cr, u.pd, u.bl);
        if (!out.changed) continue;
        if (out.solved) return u.d + 1;
        const ncr = out.nextCracked ?? u.cr;
        const npd = out.nextPads ?? u.pd;
        const nbl = out.nextBoulders ?? u.bl;
        const k = stateKey(out.nextPawns, ncr, npd, nbl);
        if (!seen.has(k)) {
          seen.add(k);
          q.push({ pawns: out.nextPawns, cr: ncr, pd: npd, bl: nbl, d: u.d + 1 });
        }
      }
    }
    return qh < q.length ? -2 : -1;
  };

  it('solves multi-boulder levels exactly (including >30-bit fallback) and guards unsupported gimmick combos', () => {
    // Two boulders in 30-bit codec: dot at 4 pushes boulder 5->6->7 to reach goal at 6 in 2 moves
    const twoBoulderLv = {
      id: 1,
      size: 4,
      opt: 2,
      solution: 'RR',
      walls: [],
      boulders: [5, 10],
      pawns: [[0, 4]] as [number, number][],
      goals: [[0, 6]] as [number, number][],
    };
    const res = computeOptimalHintDetailed(twoBoulderLv, createInitialPawns(twoBoulderLv), 'classic');
    expect(res).toEqual({ status: 'move', dir: 'R', dist: 2 });

    // Two adjacent boulders block each other: dot at 4 must go around boulders at 5 & 6
    const blockedPairLv = {
      id: 2,
      size: 4,
      opt: 4,
      solution: 'DRRU',
      walls: [0, 1, 2, 3],
      boulders: [5, 6],
      pawns: [[0, 4]] as [number, number][],
      goals: [[0, 10]] as [number, number][],
    };
    const res2 = computeOptimalHintDetailed(blockedPairLv, createInitialPawns(blockedPairLv), 'classic');
    expect(res2.status).toBe('move');
    if (res2.status === 'move') {
      expect(res2.dist).toBe(stepLevelBfsDistance(blockedPairLv, createInitialPawns(blockedPairLv), 'classic'));
    }

    // >30-bit state (6x6 -> 6 bits/slot × 6 entities = 36 bits) uses string fallback cleanly
    const wideBoulderLv = {
      id: 3,
      size: 6,
      opt: 2,
      solution: 'RR',
      walls: [],
      boulders: [7, 20],
      pawns: [
        [0, 6],
        [1, 12],
        [2, 24],
        [3, 30],
      ] as [number, number][],
      goals: [
        [0, 8],
        [1, 14],
        [2, 26],
        [3, 32],
      ] as [number, number][],
    };
    expect(computeOptimalHintDetailed(wideBoulderLv, createInitialPawns(wideBoulderLv), 'classic')).toEqual({
      status: 'move',
      dir: 'R',
      dist: 2,
    });

    const illegalCombo = {
      id: 1,
      size: 4,
      opt: 1,
      solution: 'R',
      walls: [],
      pads: [5],
      currents: [[6, 'R']] as [number, Direction][],
      pawns: [[0, 0]] as [number, number][],
      goals: [[0, 1]] as [number, number][],
    };
    expect(() => stepLevel(illegalCombo, createInitialPawns(illegalCombo), 'R', 'classic')).toThrow(
      /Unsupported gimmick combination/
    );
  });

  it('distinguishes true dead-ends (unsolvable) from search-cap hits (unknown)', () => {
    // True dead-end: dot trapped on cell 0 with permanent wall/sunk water sealing off goal at cell 15
    const deadEndLv = {
      id: 1,
      size: 4,
      opt: 1,
      solution: 'R',
      walls: [1, 4],
      pads: [5],
      pawns: [[0, 0]] as [number, number][],
      goals: [[0, 15]] as [number, number][],
    };
    expect(computeOptimalHintDetailed(deadEndLv, createInitialPawns(deadEndLv), 'classic', 5000, [], [])).toEqual({
      status: 'unsolvable',
    });

    // Solvable level with tiny maxNodes=3 cap must return 'unknown', never 'unsolvable'
    const book804 = minesCampaign.books.find((b) => b.id === 804)!;
    const lv = book804.levels[50];
    expect(computeOptimalHintDetailed(lv, createInitialPawns(lv), book804.mode, 3)).toEqual({
      status: 'unknown',
    });
  });

  it('hint solver agrees with independent stepLevel-only BFS across all 8 gimmick families & custom generator', () => {
    const sampleBookIds = [1, 101, 201, 301, 304, 601, 603, 701, 801, 804, 402, 1202, 1302, 1402];
    for (const id of sampleBookIds) {
      const book = allBooks.find((b) => b.id === id)!;
      const lv = book.levels[5];
      let pawns = createInitialPawns(lv);
      let cr = lv.cracked ? lv.cracked.slice() : [];
      let pd = lv.pads ? lv.pads.slice() : [];
      let bl = lv.boulders ? lv.boulders.slice() : [];
      // Take 2 deterministic off-path / mid-path moves
      for (const dir of ['U', 'R'] as Direction[]) {
        const out = stepLevel(lv, pawns, dir, book.mode, cr, pd, bl);
        if (out.changed && !out.solved) {
          pawns = out.nextPawns;
          cr = out.nextCracked ?? cr;
          pd = out.nextPads ?? pd;
          bl = out.nextBoulders ?? bl;
        }
      }
      const trueDist = stepLevelBfsDistance(lv, pawns, book.mode, cr, pd, bl);
      if (trueDist === -2) {
        // Independent BFS hit its cap; solver must either find a move or honestly report unknown/unsolvable
        const r = computeOptimalHintDetailed(lv, pawns, book.mode, 120000, cr, pd, bl);
        expect(['move', 'unknown', 'unsolvable']).toContain(r.status);
      } else if (trueDist === -1) {
        expect(computeOptimalHintDetailed(lv, pawns, book.mode, 120000, cr, pd, bl).status).toBe('unsolvable');
      } else {
        let hp = pawns;
        let hcr = cr;
        let hpd = pd;
        let hbl = bl;
        let steps = 0;
        while (!isSolved(lv, hp) && steps < trueDist + 2) {
          const r = computeOptimalHintDetailed(lv, hp, book.mode, 120000, hcr, hpd, hbl);
          expect(r.status, `book ${id} step ${steps}`).toBe('move');
          if (r.status !== 'move') break;
          const out = stepLevel(lv, hp, r.dir, book.mode, hcr, hpd, hbl);
          hp = out.nextPawns;
          hcr = out.nextCracked ?? hcr;
          hpd = out.nextPads ?? hpd;
          hbl = out.nextBoulders ?? hbl;
          steps++;
        }
        expect(steps, `book ${id} hint length vs stepLevel-BFS`).toBe(trueDist);
      }
    }

    // Verify custom-generator minimality independently via stepLevel-only BFS across all gimmick combos
    const customRecipes: CustomGenParams[] = [
      { mode: 'classic', size: 4, numPawns: 3, numColors: 3, numNeutral: 0, lengthPreset: 'short', exactLength: 5 },
      { mode: 'ice', size: 4, numPawns: 3, numColors: 3, numNeutral: 0, lengthPreset: 'short', exactLength: 5 },
      { mode: 'classic', size: 4, numPawns: 3, numColors: 3, numNeutral: 0, lengthPreset: 'short', exactLength: 5, vines: true },
      { mode: 'classic', size: 4, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'short', exactLength: 5, cracked: true },
      { mode: 'classic', size: 4, numPawns: 3, numColors: 3, numNeutral: 0, lengthPreset: 'short', exactLength: 5, vines: true, cracked: true },
      { mode: 'classic', size: 4, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'short', exactLength: 5, pads: true },
      { mode: 'classic', size: 4, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'short', exactLength: 5, currents: true },
      { mode: 'classic', size: 4, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'short', exactLength: 5, boulder: true },
      { mode: 'classic', size: 4, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'short', exactLength: 5, boulder: true, currents: true },
      { mode: 'ice', size: 4, numPawns: 2, numColors: 2, numNeutral: 1, lengthPreset: 'short', exactLength: 5, cracked: true },
      { mode: 'lunar', size: 4, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'short', exactLength: 5 },
      { mode: 'lunar', size: 5, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'short', exactLength: 5, currents: true },
      { mode: 'lunar', size: 5, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'short', exactLength: 5, cracked: true },
      { mode: 'classic', size: 4, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'short', exactLength: 5, crowded: true },
      { mode: 'ice', size: 4, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'short', exactLength: 5, crowded: true },
      { mode: 'lunar', size: 4, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'short', exactLength: 5, crowded: true },
      { mode: 'classic', size: 4, numPawns: 3, numColors: 3, numNeutral: 0, lengthPreset: 'short', exactLength: 5, crowded: true, vines: true },
    ];
    for (let i = 0; i < customRecipes.length; i++) {
      const res = generateCustomLevel(customRecipes[i], { seed: 9900 + i, timeBudgetMs: 600 });
      const trueOpt = stepLevelBfsDistance(res.level, createInitialPawns(res.level), res.mode);
      expect(trueOpt, `custom recipe #${i} true stepLevel-BFS opt`).toBe(res.level.opt);
    }
  }, 30000);
});

describe('Temple & Crumbling Bricks optimal hints after shattering a brick', () => {
  it('live exact hints solve partially shattered states across all 5 Crumbling Bricks books (301, 303, 304, 402, 1204)', () => {
    for (const id of [301, 303, 304, 402, 1204]) {
      const book = allBooks.find((b) => b.id === id)!;
      expect(book).toBeDefined();
      const lv = book.levels[15];
      let pawns = createInitialPawns(lv);
      let cracked = lv.cracked!.slice();
      const first = stepLevel(lv, pawns, lv.solution[0] as Direction, book.mode, cracked);
      pawns = first.nextPawns;
      cracked = first.nextCracked ?? cracked;

      let steps = 0;
      while (!isSolved(lv, pawns) && steps < lv.opt + 4) {
        const hint = computeOptimalHint(lv, pawns, book.mode, 120000, cracked);
        expect(hint, `book ${book.id} (${book.name}) step ${steps} cracked=${JSON.stringify(cracked)}`).not.toBeNull();
        const out = stepLevel(lv, pawns, hint!, book.mode, cracked);
        expect(out.changed).toBe(true);
        pawns = out.nextPawns;
        cracked = out.nextCracked ?? cracked;
        steps++;
      }
      expect(isSolved(lv, pawns)).toBe(true);
      expect(steps).toBe(lv.opt - 1);
    }
  });

  it('River Quarry rapid D then U flushes interrupted chained boulder drift and keeps boulder synced', () => {
    // Move 1 (D): pawn 0 at cell 6 shoves boulder 11 -> 16 (R) -> drifts 16 -> 17 (R) -> 18.
    // Move 2 (U): arrives while Move 1's drift timer is still pending; does NOT push the boulder.
    const lv = {
      id: 9,
      size: 5,
      opt: 2,
      solution: 'DU',
      walls: [],
      boulders: [11],
      currents: [
        [16, 'R'],
        [17, 'R'],
      ] as [number, Direction][],
      pawns: [[0, 6]] as [number, number][],
      goals: [[0, 6]] as [number, number][],
    };
    const p0 = createInitialPawns(lv);
    const b0 = lv.boulders.slice();

    // Move 1 (D): schedules a multi-frame currents drift timer landing the boulder at cell 18
    const out1 = stepLevel(lv, p0, 'D', 'classic', [], [], b0);
    expect(out1.changed).toBe(true);
    expect(out1.midBoulders).toEqual([16]);
    expect(out1.nextBoulders).toEqual([18]);
    const plan1 = planMoveRender({
      hadPendingDrift: false,
      prevPawns: p0,
      prevBoulders: b0,
      hasBoulders: true,
      outcome: out1,
    });
    expect(plan1.deferred).toBeDefined();
    expect(plan1.deferredFrames).toHaveLength(2);
    expect(plan1.immediate.boulders).toEqual([16]);
    expect(plan1.deferred!.boulders).toEqual([18]);

    // Move 2 (U) arrives 30ms later while Move 1's drift timer is still pending (hadPendingDrift = true).
    // Even though Move 2 does not push the boulder, the render plan must flush Move 1's final boulder
    // cell AND explicitly sync immediate.boulders to cell 18.
    const out2 = stepLevel(lv, out1.nextPawns, 'U', 'classic', [], [], out1.nextBoulders!);
    expect(out2.changed).toBe(true);
    expect(out2.pushedBoulders).toBeUndefined();
    expect(out2.nextBoulders).toEqual([18]);

    const plan2 = planMoveRender({
      hadPendingDrift: true,
      prevPawns: out1.nextPawns,
      prevBoulders: out1.nextBoulders!,
      hasBoulders: true,
      outcome: out2,
    });
    expect(plan2.flushBeforeMove?.boulders).toEqual([18]);
    expect(plan2.immediate.boulders).toEqual([18]);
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
    expect(p.vines).toBe(false);
    expect(p.cracked).toBe(false);
    expect(p.pads).toBe(false);
    expect(p.currents).toBe(false);
    expect(p.boulder).toBe(false);

    // Gimmicks auto-disable on 3x3
    const p3 = normalizeCustomParams({
      mode: 'classic',
      size: 3,
      numPawns: 2,
      numColors: 2,
      numNeutral: 0,
      lengthPreset: 'short',
      exactLength: 5,
      vines: true,
      cracked: true,
    });
    expect(p3.vines).toBe(false);
    expect(p3.cracked).toBe(false);

    // Vines requires >= 2 colored dots and stays compatible with Bricks
    const pVines = normalizeCustomParams({
      mode: 'classic',
      size: 4,
      numPawns: 1,
      numColors: 1,
      numNeutral: 0,
      lengthPreset: 'medium',
      exactLength: 8,
      vines: true,
      cracked: true,
    });
    expect(pVines.vines).toBe(true);
    expect(pVines.cracked).toBe(true);
    expect(pVines.numPawns).toBe(2);

    // 6x6 + Boulder clamps total pawns to 4 so 5 entities fit cleanly in 30 bits
    const p6Boulder = normalizeCustomParams({
      mode: 'ice',
      size: 6,
      numPawns: 5,
      numColors: 5,
      numNeutral: 2,
      lengthPreset: 'medium',
      exactLength: 8,
      boulder: true,
      currents: true,
      pads: true, // incompatible with boulder/currents
    });
    expect(p6Boulder.boulder).toBe(true);
    expect(p6Boulder.currents).toBe(true);
    expect(p6Boulder.pads).toBe(false);
    expect(p6Boulder.numPawns + p6Boulder.numNeutral).toBeLessThanOrEqual(4);
  });

  const gimmickCases: { name: string; params: CustomGenParams }[] = [
    {
      name: 'Classic 4x4 Vines (Forest)',
      params: { mode: 'classic', size: 4, numPawns: 3, numColors: 3, numNeutral: 0, lengthPreset: 'medium', exactLength: 8, vines: true },
    },
    {
      name: 'Classic 4x4 Bricks 1-Color (Temple)',
      params: { mode: 'classic', size: 4, numPawns: 3, numColors: 1, numNeutral: 0, lengthPreset: 'medium', exactLength: 8, cracked: true },
    },
    {
      name: 'Classic 4x4 Lily Pads (Swamp)',
      params: { mode: 'classic', size: 4, numPawns: 3, numColors: 3, numNeutral: 0, lengthPreset: 'medium', exactLength: 8, pads: true },
    },
    {
      name: 'Classic 4x4 Currents (Tide Pool)',
      params: { mode: 'classic', size: 4, numPawns: 3, numColors: 3, numNeutral: 0, lengthPreset: 'medium', exactLength: 8, currents: true },
    },
    {
      name: 'Classic 4x4 Boulder (Mines)',
      params: { mode: 'classic', size: 4, numPawns: 3, numColors: 3, numNeutral: 0, lengthPreset: 'medium', exactLength: 8, boulder: true },
    },
    {
      name: 'Hybrid Vines + Bricks (Overgrown Ruins)',
      params: { mode: 'classic', size: 4, numPawns: 3, numColors: 3, numNeutral: 0, lengthPreset: 'medium', exactLength: 8, vines: true, cracked: true },
    },
    {
      name: 'Hybrid Boulder + Currents (River Quarry)',
      params: { mode: 'classic', size: 4, numPawns: 3, numColors: 3, numNeutral: 0, lengthPreset: 'medium', exactLength: 8, boulder: true, currents: true },
    },
    {
      name: 'Hybrid Neutral ○ + Bricks (Dusty Ruins)',
      params: { mode: 'classic', size: 4, numPawns: 2, numColors: 2, numNeutral: 1, lengthPreset: 'medium', exactLength: 8, cracked: true },
    },
    {
      name: 'Ice 5x5 Lily Pads (Frozen Marsh)',
      params: { mode: 'ice', size: 5, numPawns: 3, numColors: 3, numNeutral: 0, lengthPreset: 'medium', exactLength: 8, pads: true },
    },
    {
      name: 'Ice 5x5 Boulder (Ice Quarry)',
      params: { mode: 'ice', size: 5, numPawns: 3, numColors: 3, numNeutral: 0, lengthPreset: 'medium', exactLength: 8, boulder: true },
    },
    {
      name: 'Ice 6x6 Currents + Neutral ○ (6-bit packing)',
      params: { mode: 'ice', size: 6, numPawns: 3, numColors: 2, numNeutral: 1, lengthPreset: 'short', exactLength: 5, currents: true },
    },
    {
      name: 'Lunar 5x5 Currents (Lunar Tides)',
      params: { mode: 'lunar', size: 5, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'medium', exactLength: 8, currents: true },
    },
    {
      name: 'Lunar 5x5 Bricks (Crater Ruins)',
      params: { mode: 'lunar', size: 5, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'medium', exactLength: 8, cracked: true },
    },
    {
      name: 'Lunar 5x5 Boulder (Meteor Quarry)',
      params: { mode: 'lunar', size: 5, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'medium', exactLength: 8, boulder: true },
    },
    {
      name: 'Classic 4x4 Crowded Hive',
      params: { mode: 'classic', size: 4, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'medium', exactLength: 8, crowded: true },
    },
    {
      name: 'Ice 4x4 Crowded Frozen Hive',
      params: { mode: 'ice', size: 4, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'medium', exactLength: 8, crowded: true },
    },
    {
      name: 'Lunar 4x4 Crowded Lunar Hive',
      params: { mode: 'lunar', size: 4, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'medium', exactLength: 8, crowded: true },
    },
    {
      name: 'Classic 4x4 Tangled Hive (Hive + Vines)',
      params: { mode: 'classic', size: 4, numPawns: 3, numColors: 3, numNeutral: 0, lengthPreset: 'medium', exactLength: 8, crowded: true, vines: true },
    },
  ];

  for (const tc of gimmickCases) {
    it(`generates valid exact-optimal gimmick puzzle: ${tc.name}`, () => {
      const res = generateCustomLevel(tc.params, { seed: 777123, timeBudgetMs: 1000 });
      const lv = res.level;
      expect(lv.size).toBe(tc.params.size);
      if (tc.params.crowded) {
        expect(lv.pawns.filter((p) => p[0] >= 0)).toHaveLength(tc.params.numPawns);
        expect(lv.pawns.filter((p) => p[0] < 0).length).toBeGreaterThanOrEqual(7);
      } else {
        expect(lv.pawns).toHaveLength(tc.params.numPawns + tc.params.numNeutral);
      }
      expect(lv.goals).toHaveLength(tc.params.numPawns);
      expect(lv.solution.length).toBe(lv.opt);
      expect(res.biomes.length).toBeGreaterThan(0);

      if (tc.params.pads) {
        const padSet = new Set(lv.pads ?? []);
        for (const [, pos] of lv.pawns) expect(padSet.has(pos)).toBe(false);
      }

      let pawns = createInitialPawns(lv);
      let cracked = lv.cracked ? lv.cracked.slice() : [];
      let pads = lv.pads ? lv.pads.slice() : [];
      let boulders = lv.boulders ? lv.boulders.slice() : [];
      let broke = 0;
      let sunk = 0;
      let drifted = 0;
      let pushed = 0;
      expect(isSolved(lv, pawns)).toBe(false);

      for (let i = 0; i < lv.solution.length; i++) {
        const out = stepLevel(lv, pawns, lv.solution[i] as Direction, res.mode, cracked, pads, boulders);
        expect(out.changed).toBe(true);
        if (out.brokenCracked) broke += out.brokenCracked.length;
        if (out.sunkPads) sunk += out.sunkPads.length;
        if (out.driftedIds && out.driftedIds.length > 0) drifted++;
        if (out.pushedBoulders) pushed += out.pushedBoulders.length;
        pawns = out.nextPawns;
        cracked = out.nextCracked ?? cracked;
        pads = out.nextPads ?? pads;
        boulders = out.nextBoulders ?? boulders;
        if (i < lv.solution.length - 1) expect(out.solved).toBe(false);
        else expect(out.solved).toBe(true);
      }

      if (tc.params.cracked) expect(broke).toBeGreaterThan(0);
      if (tc.params.pads) expect(sunk).toBeGreaterThan(0);
      if (tc.params.currents) {
        expect(drifted).toBeGreaterThan(0);
        expect(hasCurrentCycle(lv)).toBe(false);
      }
      if (tc.params.boulder) expect(pushed).toBeGreaterThan(0);

      // Live optimal hint solver must solve from start in exact `opt` moves!
      let hPawns = createInitialPawns(lv);
      let hCracked = lv.cracked ? lv.cracked.slice() : [];
      let hPads = lv.pads ? lv.pads.slice() : [];
      let hBoulders = lv.boulders ? lv.boulders.slice() : [];
      let hSteps = 0;
      while (!isSolved(lv, hPawns) && hSteps < lv.opt + 2) {
        const dir = computeOptimalHint(lv, hPawns, res.mode, 120000, hCracked, hPads, hBoulders);
        expect(dir, `${tc.name} step ${hSteps}`).not.toBeNull();
        const out = stepLevel(lv, hPawns, dir!, res.mode, hCracked, hPads, hBoulders);
        hPawns = out.nextPawns;
        hCracked = out.nextCracked ?? hCracked;
        hPads = out.nextPads ?? hPads;
        hBoulders = out.nextBoulders ?? hBoulders;
        hSteps++;
      }
      expect(isSolved(lv, hPawns)).toBe(true);
      expect(hSteps).toBe(lv.opt);
    });
  }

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

describe('Composite human-difficulty scorer & Intro friendliness invariants', () => {
  it('ranks silent-setup / high-penalty puzzles harder than friendly puzzles of the same opt', () => {
    // Friendly opt=4 Hive puzzle: colored dots move immediately, mild wrong-move penalties
    const friendly = {
      id: 1,
      size: 4,
      opt: 4,
      solution: 'ULDR',
      walls: [2, 10],
      pawns: [
        [0, 8],
        [1, 4],
        [-1, 1],
        [-1, 3],
        [-1, 5],
        [-1, 6],
        [-1, 7],
        [-1, 9],
        [-1, 11],
        [-1, 12],
        [-1, 13],
        [-1, 15],
      ] as [number, number][],
      goals: [
        [0, 4],
        [1, 1],
      ] as [number, number][],
    };
    // Opaque opt=4 Hive puzzle (old Hive Intro Lv 2): 3 silent moves before colored dots move + huge wrong-move cliff
    const opaque = {
      id: 2,
      size: 4,
      opt: 4,
      solution: 'DLUR',
      walls: [11, 14],
      pawns: [
        [0, 9],
        [1, 5],
        [-1, 0],
        [-1, 1],
        [-1, 2],
        [-1, 4],
        [-1, 6],
        [-1, 7],
        [-1, 8],
        [-1, 10],
        [-1, 13],
        [-1, 15],
      ] as [number, number][],
      goals: [
        [0, 10],
        [1, 6],
      ] as [number, number][],
    };

    const dFriendly = computeDifficulty(friendly, 'classic');
    const dOpaque = computeDifficulty(opaque, 'classic');
    expect(dFriendly.silentPrefix).toBe(0);
    expect(dOpaque.silentPrefix).toBe(3);
    expect(dOpaque.maxPen1).toBeGreaterThanOrEqual(10);
    expect(dOpaque.score).toBeGreaterThan(dFriendly.score + 10);
    expect(compareDifficulty(dFriendly, dOpaque)).toBeLessThan(0);
  });

  it('all 13 gentle opening sets (levels 1–25 of Starter & Classic Biome books) have zero Turn-1 soft-locks, gentle cliffs, and monotonic composite ranking', () => {
    const onboardingIds = [1, 101, 1001, 201, 401, 301, 601, 701, 801, 1101, 1202, 1302, 1402];
    const onboarding = onboardingIds.map((id) => allBooks.find((b) => b.id === id)!);
    expect(onboarding).toHaveLength(13);
    for (const book of onboarding) {
      let prev = null as ReturnType<typeof computeDifficulty> | null;
      for (const lv of book.levels.slice(0, 25)) {
        const diff = computeDifficulty(lv, book.mode, 30000);
        expect(diff.dead1, `Book ${book.id} lv ${lv.id} must have 0 Turn-1 soft-locks`).toBe(0);
        expect(diff.maxPen1, `Book ${book.id} lv ${lv.id} Turn-1 penalty`).toBeLessThanOrEqual(4);
        if (prev) {
          expect(
            compareDifficulty(prev, diff),
            `Book ${book.id} lv ${lv.id - 1} (${prev.score}) -> lv ${lv.id} (${diff.score}) monotonic order`
          ).toBeLessThanOrEqual(0);
        }
        prev = diff;
      }
    }
  }, 25000);

  it('Amber, Crystal, and Meadow prototype mechanics & loop-free invariants hold', () => {
    // 1. Amber: seated dot locks as a wall and stops an Ice sliding dot
    const amberLv = {
      id: 1,
      size: 4,
      opt: 2,
      solution: 'DR',
      walls: [],
      amber: true,
      pawns: [
        [0, 1],
        [1, 4],
      ] as [number, number][],
      goals: [
        [0, 5],
        [1, 6],
      ] as [number, number][],
    };
    // Move 1: R seats dot 0? No, D on Classic seats dot 0 at 5 (locked!) and dot 1 at 8;
    // Test Ice stopper: start dot 0 already at goal 5 (locked), dot 1 at 4 slides R -> stops at 4? No, dot 1 at 7 slides L -> stops at 6!
    const amberIce = {
      id: 2,
      size: 4,
      opt: 1,
      solution: 'L',
      walls: [],
      amber: true,
      pawns: [
        [0, 5], // already on goal 5 -> frozen as a wall!
        [1, 7],
      ] as [number, number][],
      goals: [
        [0, 5],
        [1, 6],
      ] as [number, number][],
    };
    const outAmber = stepLevel(amberIce, createInitialPawns(amberIce), 'L', 'ice');
    expect(outAmber.changed).toBe(true);
    expect(outAmber.nextPawns[0].pos).toBe(5); // stayed frozen!
    expect(outAmber.nextPawns[1].pos).toBe(6); // stopped against locked dot 0!
    expect(outAmber.solved).toBe(true);
    expect(outAmber.lockedIds).toEqual([1]);

    // 2. Crystal: Classic passes through '/' mirror (5->6->2), blocked exit is a no-op, Ice bank-shots 2 mirrors
    const crystalClassic = {
      id: 3,
      size: 4,
      opt: 1,
      solution: 'R',
      walls: [],
      mirrors: [[6, '/']] as [number, '/' | '\\'][],
      pawns: [[0, 5]] as [number, number][],
      goals: [[0, 2]] as [number, number][],
    };
    const outCr = stepLevel(crystalClassic, createInitialPawns(crystalClassic), 'R', 'classic');
    expect(outCr.changed).toBe(true);
    expect(outCr.midPawns![0].pos).toBe(6);
    expect(outCr.nextPawns[0].pos).toBe(2);
    expect(outCr.mirrorBounces).toBe(1);
    expect(outCr.solved).toBe(true);

    const crystalBlocked = { ...crystalClassic, walls: [2] };
    const outCrBlk = stepLevel(crystalBlocked, createInitialPawns(crystalBlocked), 'R', 'classic');
    expect(outCrBlk.changed).toBe(false);
    expect(outCrBlk.nextPawns[0].pos).toBe(5);

    // Regression (Crystal Intro 2): a 1-cell straight step beats a mirror deflection
    // targeting the same square (the mirror dot treats the exit as blocked instead of cancelling both)
    const crystalRace = {
      id: 30,
      size: 4,
      opt: 3,
      solution: 'ULU',
      walls: [0, 8],
      mirrors: [
        [10, '/'],
        [12, '/'],
      ] as [number, '/' | '\\'][],
      pawns: [
        [0, 11], // Blue deflects L -> /10 -> 14
        [1, 15], // Red steps L -> 14 directly
      ] as [number, number][],
      goals: [
        [0, 2],
        [1, 11],
      ] as [number, number][],
    };
    const outCrRace = stepLevel(crystalRace, createInitialPawns(crystalRace), 'L', 'classic');
    expect(outCrRace.changed).toBe(true);
    expect(outCrRace.nextPawns[1].pos).toBe(14); // Red steps cleanly into 14!
    expect(outCrRace.nextPawns[0].pos).toBe(11); // Blue's mirror exit is blocked -> stays at 11!

    // Every Crystal campaign level has zero mirror loops
    for (const book of crystalCampaign.books) {
      for (const lv of book.levels) {
        expect(hasMirrorLoop(lv), `Crystal book ${book.id} lv ${lv.id} loop`).toBe(false);
      }
    }

    // 3. Meadow: spring vaults 2 cells over a wall; if landing cell is blocked, stops on spring
    const meadowVault = {
      id: 4,
      size: 4,
      opt: 1,
      solution: 'R',
      walls: [2],
      springs: [1],
      pawns: [[0, 0]] as [number, number][],
      goals: [[0, 3]] as [number, number][],
    };
    const outMd = stepLevel(meadowVault, createInitialPawns(meadowVault), 'R', 'classic');
    expect(outMd.changed).toBe(true);
    expect(outMd.midPawns![0].pos).toBe(1);
    expect(outMd.nextPawns[0].pos).toBe(3);
    expect(outMd.sprungIds).toEqual([0]);
    expect(outMd.solved).toBe(true);

    const meadowBlocked = { ...meadowVault, walls: [2, 3] };
    const outMdBlk = stepLevel(meadowBlocked, createInitialPawns(meadowBlocked), 'R', 'classic');
    expect(outMdBlk.changed).toBe(true);
    expect(outMdBlk.nextPawns[0].pos).toBe(1); // stopped on the spring!
    expect(outMdBlk.sprungIds).toBeUndefined();

    // Regression (Meadow Intro 4): a spring vault targeting the same cell as a normal step
    // must fall back onto the spring rather than cancelling the normal step!
    const meadowVaultVsStep = {
      id: 5,
      size: 4,
      opt: 3,
      solution: 'RDR',
      walls: [4, 6, 10],
      springs: [2, 7, 8],
      pawns: [
        [0, 3], // Blue steps L onto spring 2 and tries to vault to 0
        [1, 1], // Red steps L from 1 into top-left 0
      ] as [number, number][],
      goals: [
        [0, 15],
        [1, 3],
      ] as [number, number][],
    };
    const outVs = stepLevel(meadowVaultVsStep, createInitialPawns(meadowVaultVsStep), 'L', 'classic');
    expect(outVs.changed).toBe(true);
    expect(outVs.nextPawns[1].pos).toBe(0); // Red enters top-left cell 0!
    expect(outVs.nextPawns[0].pos).toBe(2); // Blue stops on spring 2!
    expect(outVs.sprungIds).toBeUndefined();

    // Suppress unused variable warning on amberLv sanity check
    expect(amberLv.amber).toBe(true);
  });

  it('cross-biome dual-gimmick physics: Lily Springs vault over water, Amber Prism mirror block, Sunken Ruins dual state, Gilded Quarry boulder vs locked dot', () => {
    // 1. Meadow + Swamp: spring vaults over sunk water (cell 2) without blocking, and stops on spring if landing cell is sunk water
    const lilySpringsLv = {
      id: 10,
      size: 4,
      opt: 1,
      solution: 'R',
      walls: [],
      springs: [1],
      pads: [2], // already sunk (intactPads = []) -> cell 2 is open water!
      pawns: [[0, 0]] as [number, number][],
      goals: [[0, 3]] as [number, number][],
    };
    const outVaultWater = stepLevel(lilySpringsLv, createInitialPawns(lilySpringsLv), 'R', 'classic', [], []);
    expect(outVaultWater.changed).toBe(true);
    expect(outVaultWater.nextPawns[0].pos).toBe(3);
    expect(outVaultWater.sprungIds).toEqual([0]);
    expect(outVaultWater.solved).toBe(true);

    // Intact pad in the middle cell is NOT touched/sunk when vaulted over!
    const outOverIntact = stepLevel(lilySpringsLv, createInitialPawns(lilySpringsLv), 'R', 'classic', [], [2]);
    expect(outOverIntact.nextPads).toEqual([2]);
    expect(outOverIntact.sunkPads).toBeUndefined();

    // Sunk water on the landing cell (3) makes the dot stop safely on the spring (1)
    const lilyLandWater = { ...lilySpringsLv, pads: [3] };
    const outStopOnSpring = stepLevel(lilyLandWater, createInitialPawns(lilyLandWater), 'R', 'classic', [], []);
    expect(outStopOnSpring.nextPawns[0].pos).toBe(1);
    expect(outStopOnSpring.sprungIds).toBeUndefined();

    // 2. Amber + Crystal: locked seated dot sitting on a mirror exit blocks deflection (no-op)
    const amberPrismLv = {
      id: 11,
      size: 4,
      opt: 1,
      solution: 'R',
      walls: [],
      amber: true,
      mirrors: [[6, '/']] as [number, '/' | '\\'][],
      pawns: [
        [0, 2], // already on goal 2 -> locked solid on mirror exit!
        [1, 5], // tries to bounce 5 -> 6 ('/') -> 2 (blocked!)
      ] as [number, number][],
      goals: [
        [0, 2],
        [1, 1],
      ] as [number, number][],
    };
    const outAmberMir = stepLevel(amberPrismLv, createInitialPawns(amberPrismLv), 'R', 'classic');
    expect(outAmberMir.changed).toBe(false);
    expect(outAmberMir.nextPawns[0].pos).toBe(2);
    expect(outAmberMir.nextPawns[1].pos).toBe(5);

    // 3. Amber + Mines: boulder cannot be shoved into a locked Amber dot
    const gildedLv = {
      id: 12,
      size: 4,
      opt: 1,
      solution: 'R',
      walls: [],
      amber: true,
      boulders: [1],
      pawns: [
        [0, 2], // locked on goal 2
        [1, 0], // tries to shove boulder 1 -> 2 (blocked by locked dot!)
      ] as [number, number][],
      goals: [
        [0, 2],
        [1, 1],
      ] as [number, number][],
    };
    const outGilded = stepLevel(gildedLv, createInitialPawns(gildedLv), 'R', 'classic', [], [], [1]);
    expect(outGilded.changed).toBe(false);
    expect(outGilded.nextBoulders).toEqual([1]);

    // 4. Swamp + Temple: one move simultaneously shatters a brick and sinks a vacated lily pad
    const sunkenLv = {
      id: 13,
      size: 4,
      opt: 1,
      solution: 'R',
      walls: [],
      cracked: [1],
      pads: [4],
      pawns: [
        [0, 0], // bumps brick at 1 -> shatters it
        [1, 4], // leaves pad at 4 -> sinks it!
      ] as [number, number][],
      goals: [
        [0, 0],
        [1, 5],
      ] as [number, number][],
    };
    const outSunken = stepLevel(sunkenLv, createInitialPawns(sunkenLv), 'R', 'classic', [1], [4]);
    expect(outSunken.changed).toBe(true);
    expect(outSunken.brokenCracked).toEqual([1]);
    expect(outSunken.nextCracked).toEqual([]);
    expect(outSunken.sunkPads).toEqual([4]);
    expect(outSunken.nextPads).toEqual([]);
    expect(outSunken.solved).toBe(true);
  });
});
