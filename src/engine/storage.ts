import { customBiomesForParams, normalizeCustomParams } from './generator';
import { isBetterTier } from './scoring';
import type {
  Biome,
  BookData,
  CustomGenParams,
  CustomGenResult,
  GameMode,
  LevelData,
  LevelProgress,
  RewardTier,
  SettingsState,
  ThemeMode,
} from './types';

const PROGRESS_KEY = 'shift-move-progress-v1';
const SETTINGS_KEY = 'shift-move-settings-v1';
const LAST_PLAYED_KEY = 'shift-last-played-v1';
const BOOK_LEVEL_KEY = 'shift-book-level-v1';

export type ProgressMap = Record<string, LevelProgress>;

const VALID_TIERS = new Set<string>(['none', 'stars1', 'stars2', 'stars3', 'trophies']);
const VALID_BIOMES = new Set<string>([
  'caves',
  'ice',
  'forest',
  'temple',
  'desert',
  'swamp',
  'tidepool',
  'mines',
  'lunar',
  'hive',
  'amber',
  'crystal',
  'meadow',
]);

export function isValidRewardTier(tier: unknown): tier is RewardTier {
  return typeof tier === 'string' && VALID_TIERS.has(tier);
}

function sanitizeLevelProgress(raw: unknown): LevelProgress | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Partial<LevelProgress>;
  if (
    typeof obj.bestMoves !== 'number' ||
    !Number.isInteger(obj.bestMoves) ||
    obj.bestMoves <= 0 ||
    !isValidRewardTier(obj.tier)
  ) {
    return null;
  }
  return { bestMoves: obj.bestMoves, tier: obj.tier };
}

const hashCache = new WeakMap<LevelData, Partial<Record<GameMode, string>>>();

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
  const cachedByMode = hashCache.get(level);
  const cached = cachedByMode?.[mode];
  if (cached) return cached;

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
  const mirrorsStr =
    level.mirrors && level.mirrors.length > 0
      ? level.mirrors
          .slice()
          .sort((a, b) => a[0] - b[0])
          .map(([cell, mk]) => `${cell}${mk}`)
          .join(',')
      : '';
  const springsStr = numSort(level.springs);
  const extraParts: string[] = [];
  if (level.amber) extraParts.push('amber');
  if (mirrorsStr) extraParts.push(`m:${mirrorsStr}`);
  if (springsStr) extraParts.push(`s:${springsStr}`);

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
    ...(extraParts.length > 0 ? [extraParts.join(';')] : []),
  ].join('|');

  const h1 = fnv1a32(canonical, 0x811c9dc5).toString(16).padStart(8, '0');
  const h2 = fnv1a32(canonical, 0x84222325).toString(16).padStart(8, '0');
  const result = `h:${h1}${h2}`;
  if (cachedByMode) {
    cachedByMode[mode] = result;
  } else {
    hashCache.set(level, { [mode]: result });
  }
  return result;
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

  for (const [key, rawEntry] of Object.entries(raw)) {
    const entry = sanitizeLevelProgress(rawEntry);
    if (!entry) continue;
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
    const sanitized: ProgressMap = {};
    for (const [key, rawEntry] of Object.entries(map)) {
      const entry = sanitizeLevelProgress(rawEntry);
      if (entry) sanitized[key] = entry;
    }
    return sanitized;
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
    const out: Record<number, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const bookId = Number(k);
      if (Number.isInteger(bookId) && bookId > 0 && typeof v === 'number' && Number.isInteger(v) && v > 0) {
        out[bookId] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export interface SavedCustomSession {
  params: CustomGenParams;
  puzzle: CustomGenResult;
  counter: number;
  best: LevelProgress | null;
}

/**
 * Strictly validates a serialized custom-puzzle session from `sessionStorage` so
 * schema drift or corrupt storage never throws during render.
 */
export function parseCustomSession(raw: string | null): SavedCustomSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SavedCustomSession>;
    const lv = parsed?.puzzle?.level as Partial<LevelData> | undefined;
    if (
      !parsed ||
      !parsed.puzzle ||
      !lv ||
      !parsed.params ||
      (parsed.puzzle.mode !== 'classic' && parsed.puzzle.mode !== 'ice' && parsed.puzzle.mode !== 'lunar') ||
      typeof lv.size !== 'number' ||
      !Number.isInteger(lv.size) ||
      lv.size < 3 ||
      lv.size > 7 ||
      typeof lv.opt !== 'number' ||
      !Number.isInteger(lv.opt) ||
      lv.opt < 1 ||
      typeof lv.solution !== 'string' ||
      !Array.isArray(lv.walls) ||
      !Array.isArray(lv.pawns) ||
      lv.pawns.length === 0 ||
      !Array.isArray(lv.goals) ||
      lv.goals.length === 0
    ) {
      return null;
    }
    const nCells = lv.size * lv.size;
    const validCell = (c: unknown): c is number => typeof c === 'number' && Number.isInteger(c) && c >= 0 && c < nCells;
    if (!lv.walls.every(validCell)) return null;
    const validPair = (pair: unknown, allowNeutral: boolean): pair is [number, number] =>
      Array.isArray(pair) &&
      pair.length === 2 &&
      typeof pair[0] === 'number' &&
      Number.isInteger(pair[0]) &&
      (allowNeutral ? pair[0] >= -1 : pair[0] >= 0) &&
      pair[0] <= 10 &&
      validCell(pair[1]);
    if (!lv.pawns.every((p) => validPair(p, true))) return null;
    if (!lv.goals.every((g) => validPair(g, false))) return null;

    const normParams = normalizeCustomParams(parsed.params);
    const validBiomes =
      Array.isArray(parsed.puzzle.biomes) &&
      parsed.puzzle.biomes.length > 0 &&
      parsed.puzzle.biomes.every((b) => typeof b === 'string' && VALID_BIOMES.has(b))
        ? (parsed.puzzle.biomes as Biome[])
        : customBiomesForParams(normParams);

    const puzzle: CustomGenResult = {
      ...parsed.puzzle,
      biomes: validBiomes,
      exactMatch: Boolean(parsed.puzzle.exactMatch),
    };
    return {
      params: normParams,
      puzzle,
      counter:
        typeof parsed.counter === 'number' && Number.isInteger(parsed.counter) && parsed.counter > 0
          ? parsed.counter
          : 1,
      best: sanitizeLevelProgress(parsed.best),
    };
  } catch {
    return null;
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
