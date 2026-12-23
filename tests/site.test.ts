import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { allBooks } from '../src/data/biomes';
import { getLevelProgress, migrateProgressToHashes, puzzleHash, type ProgressMap } from '../src/engine/storage';
import { COLORBLIND_PALETTE, PALETTE, getPalette } from '../src/ui/colors';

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
      icons: { src: string; sizes: string }[];
    };
    expect(manifest.name).toBe('SHIFT');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.some((i) => i.sizes === '192x192')).toBe(true);
    expect(manifest.icons.some((i) => i.sizes === '512x512')).toBe(true);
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
  it('all 3,600 campaign levels produce 3,600 distinct content hashes', () => {
    const hashes = new Set<string>();
    for (const book of allBooks) {
      for (const lv of book.levels) {
        const h = puzzleHash(lv, book.mode);
        expect(h).toMatch(/^h:[0-9a-f]{16}$/);
        expect(hashes.has(h), `duplicate hash in book ${book.id} level ${lv.id}`).toBe(false);
        hashes.add(h);
      }
    }
    expect(hashes.size).toBe(3600);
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
});
