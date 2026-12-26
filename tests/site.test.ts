import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  allBooks,
  bookDisplayTitle,
  booksForMode,
  categoryForBook,
  isHybridBook,
  isPureBaseBook,
} from '../src/data/biomes';
import {
  getLevelProgress,
  migrateProgressToHashes,
  parseCustomSession,
  puzzleHash,
  type ProgressMap,
} from '../src/engine/storage';
import type { Direction, GameMode, LevelData } from '../src/engine/types';
import { COLORBLIND_PALETTE, PALETTE, getPalette } from '../src/ui/colors';

const DIR_TRANSFORM: Record<Direction, Direction[]> = {
  U: ['U', 'R', 'D', 'L', 'U', 'D', 'L', 'R'],
  D: ['D', 'L', 'U', 'R', 'D', 'U', 'R', 'L'],
  L: ['L', 'U', 'R', 'D', 'R', 'L', 'U', 'D'],
  R: ['R', 'D', 'L', 'U', 'L', 'R', 'D', 'U'],
};

const MIRROR_FLIP_SYM = [false, true, false, true, true, true, false, false];

function transformCell(pos: number, n: number, sym: number): number {
  const r = Math.floor(pos / n);
  const c = pos % n;
  switch (sym) {
    case 0: return r * n + c;
    case 1: return c * n + (n - 1 - r);
    case 2: return (n - 1 - r) * n + (n - 1 - c);
    case 3: return (n - 1 - c) * n + r;
    case 4: return r * n + (n - 1 - c);
    case 5: return (n - 1 - r) * n + c;
    case 6: return c * n + r;
    default: return (n - 1 - c) * n + (n - 1 - r);
  }
}

function dihedralCanonicalKey(level: LevelData, mode: GameMode): string {
  const n = level.size;
  let best = '';
  for (let sym = 0; sym < 8; sym++) {
    const mapCell = (p: number) => transformCell(p, n, sym);
    const numSort = (arr?: number[]) =>
      arr && arr.length > 0 ? arr.map(mapCell).sort((a, b) => a - b).join(',') : '';

    const currents =
      level.currents && level.currents.length > 0
        ? level.currents
            .map(([cell, d]) => [mapCell(cell), DIR_TRANSFORM[d][sym]] as [number, Direction])
            .sort((a, b) => a[0] - b[0])
            .map(([cell, d]) => `${cell}${d}`)
            .join(',')
        : '';

    const tPawns = level.pawns.map(([col, pos]) => [col, mapCell(pos)] as [number, number]);
    const tGoals = level.goals.map(([col, pos]) => [col, mapCell(pos)] as [number, number]);

    const colorSigs = new Map<number, string>();
    const colorIds = Array.from(new Set(tPawns.filter(([c]) => c >= 0).map(([c]) => c)));
    for (const cid of colorIds) {
      const sp = tPawns.filter(([c]) => c === cid).map(([, p]) => p).sort((a, b) => a - b).join('.');
      const gp = tGoals.filter(([c]) => c === cid).map(([, p]) => p).sort((a, b) => a - b).join('.');
      colorSigs.set(cid, `${sp}/${gp}`);
    }
    colorIds.sort((a, b) => colorSigs.get(a)!.localeCompare(colorSigs.get(b)!));
    const remap = new Map<number, number>();
    colorIds.forEach((cid, idx) => remap.set(cid, idx));

    const links =
      level.links && level.links.length > 0
        ? level.links
            .map(([a, b]) => {
              const pa = tPawns[a][1];
              const pb = tPawns[b][1];
              return pa < pb ? `${pa}-${pb}` : `${pb}-${pa}`;
            })
            .sort()
            .join(',')
        : '';

    const mirrors =
      level.mirrors && level.mirrors.length > 0
        ? level.mirrors
            .map(([cell, mk]) => {
              const flipped = MIRROR_FLIP_SYM[sym] ? (mk === '/' ? '\\' : '/') : mk;
              return [mapCell(cell), flipped] as [number, string];
            })
            .sort((a, b) => a[0] - b[0])
            .map(([cell, mk]) => `${cell}${mk}`)
            .join(',')
        : '';

    const pawnsStr = tPawns
      .map(([c, p]) => `${c < 0 ? -1 : remap.get(c)!}:${p}`)
      .sort()
      .join(',');
    const goalsStr = tGoals
      .map(([c, p]) => `${remap.get(c)!}:${p}`)
      .sort()
      .join(',');

    const key = [
      mode,
      n,
      numSort(level.walls),
      numSort(level.cracked),
      numSort(level.pads),
      currents,
      numSort(level.boulders),
      links,
      level.amber ? '1' : '',
      mirrors,
      numSort(level.springs),
      pawnsStr,
      goalsStr,
    ].join('|');

    if (sym === 0 || key < best) best = key;
  }
  return best;
}

const root = new URL('../', import.meta.url);
const read = (rel: string) => readFileSync(new URL(rel, root), 'utf8');
const SITE_URL = 'https://joshmermelstein.com/shift/';

function pngSize(rel: string): [number, number] {
  const buf = readFileSync(new URL(rel, root));
  expect(buf.toString('latin1', 1, 4), `${rel} is a valid PNG`).toBe('PNG');
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

describe('Site assets, metadata, accessibility & zero-external-network checks', () => {
  const html = read('index.html');
  const css = read('src/styles.css');
  const mainSrc = read('src/main.ts');
  const modalsSrc = read('src/ui/modals.ts');

  it('index.html has zero external stylesheet/font network requests and every local asset exists', () => {
    const linkHrefs = [...html.matchAll(/<link [^>]*href="([^"]+)"[^>]*>/g)].map((m) => m[1]);
    expect(linkHrefs.length).toBeGreaterThanOrEqual(3);
    for (const href of linkHrefs) {
      expect(href).not.toMatch(/^https?:\/\//);
      const localPath = href.replace(/^\.\//, 'public/');
      expect(existsSync(new URL(localPath, root)), `${localPath} exists`).toBe(true);
    }
    expect(html).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
  });

  it('Open Graph preview image is a 1200x630 PNG at the published site URL', () => {
    const ogImage = /<meta property="og:image" content="([^"]+)"/.exec(html)?.[1];
    expect(ogImage).toBe(`${SITE_URL}icons/og-image.png`);
    expect(pngSize('public/icons/og-image.png')).toEqual([1200, 630]);
    expect(html).toContain('<meta property="og:image:width" content="1200" />');
    expect(html).toContain('<meta property="og:image:height" content="630" />');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
  });

  it('Home Screen and manifest icons exist at their declared PNG dimensions', () => {
    expect(pngSize('public/icons/apple-touch-icon.png')).toEqual([180, 180]);
    const manifest = JSON.parse(read('public/manifest.webmanifest')) as {
      name: string;
      short_name: string;
      start_url: string;
      display: string;
      orientation?: string;
      icons: { src: string; sizes: string; purpose?: string }[];
    };
    expect(manifest.name).toBe('SHIFT');
    expect(manifest.display).toBe('standalone');
    expect(manifest.orientation).toBe('any');
    expect(manifest.icons.some((i) => i.sizes === '192x192')).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'any')).toBe(true);
    expect(manifest.icons.some((i) => i.src.includes('maskable') && i.purpose === 'maskable')).toBe(true);
    for (const icon of manifest.icons) {
      const dims = icon.sizes.split('x').map(Number);
      expect(pngSize(icon.src.replace(/^\.\//, 'public/'))).toEqual(dims);
    }
  });

  it('theme-color matches CSS --bg in both light and dark themes before and after hydration', () => {
    const lightBg = /:root\s*\{[^}]*--bg:\s*(#[0-9a-f]+)/i.exec(css)?.[1];
    const darkBg = /:root\[data-theme='dark'\]\s*\{[^}]*--bg:\s*(#[0-9a-f]+)/i.exec(css)?.[1];
    expect(lightBg).toBe('#f6f5f1');
    expect(darkBg).toBe('#121214');
    expect(html).toContain(`'${darkBg}' : '${lightBg}'`);
    expect(mainSrc).toContain(`'${darkBg}' : '${lightBg}'`);
  });

  it('every modal uses .inert for keyboard focus containment when closed and marks .shell-play inert when open', () => {
    expect(modalsSrc).toContain("open ? '' : 'inert'");
    expect(mainSrc).toContain('el.inert = !open');
    expect(mainSrc).toContain('shell.inert = this.anyModalOpen()');
  });

  it('Color-blind mode swaps to the 5-color Okabe-Ito palette with matching shapes', () => {
    expect(getPalette(false)).toBe(PALETTE);
    expect(getPalette(true)).toBe(COLORBLIND_PALETTE);
    expect(COLORBLIND_PALETTE).toHaveLength(5);
    expect(new Set(COLORBLIND_PALETTE.map((c) => c.pawn)).size).toBe(5);
    expect(new Set(COLORBLIND_PALETTE.map((c) => c.symbol)).size).toBe(5);
  });
});

describe('Content-hashed progress storage & legacy migration', () => {
  it('every campaign book has a unique lowercase URL slug', () => {
    const slugs = new Set<string>();
    for (const book of allBooks) {
      expect(book.slug, `book ${book.id} slug`).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(slugs.has(book.slug), `duplicate slug: ${book.slug}`).toBe(false);
      slugs.add(book.slug);
    }
    expect(slugs.size).toBe(49);
  });

  it('7-card gallery partitions all 49 books cleanly across pure modes, biomes, and hybrids', () => {
    const classic = booksForMode('classic');
    const ice = booksForMode('ice');
    const lunar = booksForMode('lunar');
    expect(classic.pure).toHaveLength(8);
    expect(classic.pure[0].levels).toHaveLength(25);
    expect(classic.biomes).toHaveLength(10);
    expect(classic.hybrids).toHaveLength(7);
    expect(ice.pure).toHaveLength(7);
    expect(ice.pure[0].levels).toHaveLength(25);
    expect(ice.biomes).toHaveLength(7);
    expect(ice.hybrids).toHaveLength(1);
    expect(ice.hybrids[0].slug).toBe('glacial-prism');
    expect(lunar.pure).toHaveLength(6);
    expect(lunar.pure[0].levels).toHaveLength(25);
    expect(lunar.biomes).toHaveLength(3);
    expect(lunar.hybrids).toHaveLength(0);
    const total =
      classic.pure.length +
      classic.biomes.length +
      classic.hybrids.length +
      ice.pure.length +
      ice.biomes.length +
      ice.hybrids.length +
      lunar.pure.length +
      lunar.biomes.length +
      lunar.hybrids.length;
    expect(total).toBe(49);
    expect(allBooks.filter(isPureBaseBook)).toHaveLength(21);
    expect(allBooks.filter(isHybridBook)).toHaveLength(8);
    expect(bookDisplayTitle(classic.pure[0])).toBe('Classic · Intro');
    expect(bookDisplayTitle(ice.pure[0])).toBe('Ice · Intro');
    expect(bookDisplayTitle(lunar.pure[0])).toBe('Lunar · Intro');
    expect(categoryForBook(classic.pure[0])).toBe('classic');
    expect(categoryForBook(classic.hybrids[0])).toBe('classic-biomes');
    expect(categoryForBook(ice.hybrids[0])).toBe('ice-biomes');
    expect(categoryForBook(lunar.biomes[0])).toBe('lunar-biomes');
  });

  it('all 5,925 campaign levels produce 5,925 distinct content hashes', () => {
    const hashes = new Set<string>();
    for (const book of allBooks) {
      for (const lv of book.levels) {
        const h = puzzleHash(lv, book.mode);
        expect(h).toMatch(/^h:[0-9a-f]{16}$/);
        expect(hashes.has(h), `duplicate hash in book ${book.id} level ${lv.id}`).toBe(false);
        hashes.add(h);
      }
    }
    expect(hashes.size).toBe(5925);
  });

  it('all 5,925 campaign levels are unique up to rotation, reflection, and color relabeling', () => {
    const seen = new Map<string, string>();
    for (const book of allBooks) {
      for (const lv of book.levels) {
        const key = dihedralCanonicalKey(lv, book.mode);
        const label = `book ${book.id} lv ${lv.id}`;
        const prev = seen.get(key);
        expect(prev, `symmetric duplicate: ${label} matches ${prev}`).toBeUndefined();
        seen.set(key, label);
      }
    }
    expect(seen.size).toBe(5925);
  });

  it('migrates legacy bookId:levelId save keys to content hashes while preserving best moves & tier', () => {
    const book = allBooks[0];
    const lv1 = book.levels[0];
    const lv2 = book.levels[1];
    const h1 = puzzleHash(lv1, book.mode);
    const legacy: ProgressMap = {
      [`${book.id}:${lv1.id}`]: { bestMoves: lv1.opt, tier: 'trophies' },
      [h1]: { bestMoves: lv1.opt + 4, tier: 'stars2' },
      [`${book.id}:${lv2.id}`]: { bestMoves: lv2.opt + 2, tier: 'stars3' },
    };

    const { map, migrated } = migrateProgressToHashes(legacy, allBooks);
    expect(migrated).toBe(true);
    expect(map[`${book.id}:${lv1.id}`]).toBeUndefined();
    expect(map[`${book.id}:${lv2.id}`]).toBeUndefined();
    expect(getLevelProgress(map, lv1, book.mode)).toEqual({ bestMoves: lv1.opt, tier: 'trophies' });
    expect(getLevelProgress(map, lv2, book.mode)).toEqual({ bestMoves: lv2.opt + 2, tier: 'stars3' });
  });

  it('sanitizes corrupt progress tiers/counts and validates custom sessionStorage schemas strictly', () => {
    const book = allBooks[0];
    const lv1 = book.levels[0];
    const validKey = puzzleHash(lv1, book.mode);
    // Repeated puzzleHash calls (memoized) return identical results for both modes
    expect(puzzleHash(lv1, 'classic')).toBe(validKey);
    expect(puzzleHash(lv1, 'ice')).not.toBe(validKey);

    const corruptRaw = {
      [validKey]: { bestMoves: lv1.opt, tier: 'trophies' },
      'h:badtier000000000': { bestMoves: 5, tier: 'platinum' },
      'h:badmoves00000000': { bestMoves: -3, tier: 'stars2' },
      'h:nanmoves00000000': { bestMoves: Number.NaN, tier: 'stars1' },
    } as unknown as ProgressMap;
    const { map } = migrateProgressToHashes(corruptRaw, allBooks);
    expect(Object.keys(map)).toEqual([validKey]);

    // Valid custom session parses cleanly; corrupt `best` is dropped to null without rejecting the puzzle
    const goodSession = {
      params: { mode: 'classic', size: 4, numPawns: 2, numColors: 2, numNeutral: 0, lengthPreset: 'short', exactLength: 5 },
      puzzle: {
        level: { id: 1, size: 4, opt: 4, solution: 'URDL', walls: [0], pawns: [[0, 1], [1, 2]], goals: [[0, 14], [1, 15]] },
        mode: 'classic',
        biomes: ['caves'],
        exactMatch: true,
        attempts: 1,
        elapsedMs: 2,
      },
      counter: 3,
      best: { bestMoves: 'corrupt', tier: 'bogus' },
    };
    const revived = parseCustomSession(JSON.stringify(goodSession));
    expect(revived).not.toBeNull();
    expect(revived!.best).toBeNull();
    expect(revived!.counter).toBe(3);

    // Out-of-bounds cell or bad mode is rejected cleanly
    expect(
      parseCustomSession(
        JSON.stringify({ ...goodSession, puzzle: { ...goodSession.puzzle, mode: 'warp' } })
      )
    ).toBeNull();
    expect(
      parseCustomSession(
        JSON.stringify({
          ...goodSession,
          puzzle: { ...goodSession.puzzle, level: { ...goodSession.puzzle.level, walls: [99] } },
        })
      )
    ).toBeNull();
    expect(
      parseCustomSession(
        JSON.stringify({
          ...goodSession,
          puzzle: { ...goodSession.puzzle, level: { ...goodSession.puzzle.level, goals: [[-1, 5]] } },
        })
      )
    ).toBeNull();
  });
});
