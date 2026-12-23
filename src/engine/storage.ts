import { isBetterTier } from './scoring';
import type { BookData, GameMode, LevelData, LevelProgress, RewardTier, SettingsState, ThemeMode } from './types';

const PROGRESS_KEY = 'shift-move-progress-v1';
const SETTINGS_KEY = 'shift-move-settings-v1';
const LAST_PLAYED_KEY = 'shift-last-played-v1';
const BOOK_LEVEL_KEY = 'shift-book-level-v1';

export type ProgressMap = Record<string, LevelProgress>;

function fnv1a32(str: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Stable 64-bit content hash for a puzzle (mode + board geometry + starting dots & goals).
 * Used as the save key so player progress survives book renumbering or reordering.
 */
export function puzzleHash(level: LevelData, mode: GameMode): string {
  const numSort = (arr?: number[]) => (arr && arr.length > 0 ? arr.slice().sort((a, b) => a - b).join(',') : '');
  const hasLinks = Boolean(level.links && level.links.length > 0);
  const pawnsStr = (hasLinks
    ? level.pawns
    : level.pawns.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1])
  )
    .map(([c, p]) => `${c}:${p}`)
    .join(',');
  const goalsStr = level.goals
    .slice()
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .map(([c, p]) => `${c}:${p}`)
    .join(',');
  const currentsStr =
    level.currents && level.currents.length > 0
      ? level.currents
          .slice()
          .sort((a, b) => a[0] - b[0])
          .map(([cell, dir]) => `${cell}${dir}`)
          .join(',')
      : '';
  const linksStr = hasLinks
    ? level.links!
        .map(([a, b]) => (a < b ? `${a}-${b}` : `${b}-${a}`))
        .sort()
        .join(',')
    : '';

  const canonical = [
    mode,
    level.size,
    numSort(level.walls),
    numSort(level.cracked),
    numSort(level.pads),
    currentsStr,
    numSort(level.boulders),
    linksStr,
    pawnsStr,
    goalsStr,
  ].join('|');

  const h1 = fnv1a32(canonical, 0x811c9dc5).toString(16).padStart(8, '0');
  const h2 = fnv1a32(canonical, 0x84222325).toString(16).padStart(8, '0');
  return `h:${h1}${h2}`;
}

export function getLevelProgress(map: ProgressMap, level: LevelData, mode: GameMode): LevelProgress | undefined {
  return map[puzzleHash(level, mode)];
}

function mergeProgressEntry(existing: LevelProgress | undefined, incoming: LevelProgress): LevelProgress {
  if (!existing) return incoming;
  return {
    bestMoves: Math.min(existing.bestMoves, incoming.bestMoves),
    tier: isBetterTier(incoming.tier, existing.tier) ? incoming.tier : existing.tier,
  };
}

/**
 * Migrates legacy `bookId:levelId` save keys to content-hashed keys (`h:...`)
 * without losing any solved levels, best move counts, or reward tiers.
 */
export function migrateProgressToHashes(raw: ProgressMap, books: readonly BookData[]): {
  map: ProgressMap;
  migrated: boolean;
} {
  const legacyRe = /^(\d+):(\d+)$/;
  let migrated = false;
  const out: ProgressMap = {};
  let bookLookup: Map<number, BookData> | null = null;

  for (const [key, entry] of Object.entries(raw)) {
    if (!entry || typeof entry.bestMoves !== 'number' || typeof entry.tier !== 'string') continue;
    const m = legacyRe.exec(key);
    if (!m) {
      out[key] = mergeProgressEntry(out[key], entry);
      continue;
    }
    if (!bookLookup) {
      bookLookup = new Map(books.map((b) => [b.id, b]));
    }
    const book = bookLookup.get(Number(m[1]));
    const level = book?.levels.find((l) => l.id === Number(m[2]));
    if (book && level) {
      const hKey = puzzleHash(level, book.mode);
      out[hKey] = mergeProgressEntry(out[hKey], entry);
      migrated = true;
    } else {
      // Preserve unrecognized legacy entries rather than silently discarding them
      out[key] = mergeProgressEntry(out[key], entry);
    }
  }
  return { map: out, migrated };
}

export function loadProgress(books?: readonly BookData[]): ProgressMap {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const map = parsed as ProgressMap;
    if (books && books.length > 0) {
      const res = migrateProgressToHashes(map, books);
      if (res.migrated) saveProgress(res.map);
      return res.map;
    }
    return map;
  } catch {
    return {};
  }
}

export function saveProgress(map: ProgressMap): void {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function recordSolve(
  map: ProgressMap,
  level: LevelData,
  mode: GameMode,
  moves: number,
  tier: RewardTier
): { updated: ProgressMap; isNewBest: boolean } {
  const key = puzzleHash(level, mode);
  const prev = map[key];
  if (!prev) {
    const updated = { ...map, [key]: { bestMoves: moves, tier } };
    saveProgress(updated);
    return { updated, isNewBest: true };
  }
  const betterMoves = moves < prev.bestMoves;
  const betterTier = isBetterTier(tier, prev.tier);
  if (betterMoves || betterTier) {
    const updated = {
      ...map,
      [key]: {
        bestMoves: Math.min(prev.bestMoves, moves),
        tier: betterTier ? tier : prev.tier,
      },
    };
    saveProgress(updated);
    return { updated, isNewBest: true };
  }
  return { updated: map, isNewBest: false };
}

export function loadSettings(): SettingsState {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { muted: false, haptics: true, colorBlind: false, vimMode: false, theme: 'system' };
    const parsed = JSON.parse(raw) as Partial<SettingsState>;
    const theme: ThemeMode =
      parsed.theme === 'light' || parsed.theme === 'dark' || parsed.theme === 'system'
        ? parsed.theme
        : 'system';
    return {
      muted: Boolean(parsed.muted),
      haptics: parsed.haptics === undefined ? true : Boolean(parsed.haptics),
      colorBlind: Boolean(parsed.colorBlind),
      vimMode: Boolean(parsed.vimMode),
      theme,
    };
  } catch {
    return { muted: false, haptics: true, colorBlind: false, vimMode: false, theme: 'system' };
  }
}

export function saveSettings(settings: SettingsState): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore
  }
}

export interface LastPlayedRef {
  bookId: number;
  levelId: number;
}

export function loadLastPlayed(): LastPlayedRef | null {
  try {
    const raw = localStorage.getItem(LAST_PLAYED_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastPlayedRef>;
    if (typeof parsed.bookId === 'number' && typeof parsed.levelId === 'number') {
      return { bookId: parsed.bookId, levelId: parsed.levelId };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveLastPlayed(bookId: number, levelId: number): void {
  try {
    localStorage.setItem(LAST_PLAYED_KEY, JSON.stringify({ bookId, levelId }));
  } catch {
    // Ignore
  }
}

export function loadBookLevelMap(): Record<number, number> {
  try {
    const raw = localStorage.getItem(BOOK_LEVEL_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<number, number>;
  } catch {
    return {};
  }
}

export function saveBookLevel(bookId: number, levelId: number): void {
  try {
    const map = loadBookLevelMap();
    map[bookId] = levelId;
    localStorage.setItem(BOOK_LEVEL_KEY, JSON.stringify(map));
  } catch {
    // Ignore
  }
}
