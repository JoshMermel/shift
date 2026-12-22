import { isBetterTier } from './scoring';
import type { LevelProgress, RewardTier, SettingsState, ThemeMode } from './types';

const PROGRESS_KEY = 'shift-move-progress-v1';
const SETTINGS_KEY = 'shift-move-settings-v1';

export type ProgressMap = Record<string, LevelProgress>;

export function levelKey(bookId: number, levelId: number): string {
  return `${bookId}:${levelId}`;
}

export function loadProgress(): ProgressMap {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as ProgressMap;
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
  bookId: number,
  levelId: number,
  moves: number,
  tier: RewardTier
): { updated: ProgressMap; isNewBest: boolean } {
  const key = levelKey(bookId, levelId);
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
