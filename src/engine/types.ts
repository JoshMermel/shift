export type Direction = 'U' | 'D' | 'L' | 'R';
export type GameMode = 'classic' | 'ice';
export type Biome = 'caves' | 'ice' | 'forest' | 'temple' | 'desert' | 'space';

export interface LevelData {
  id: number;
  size: number;
  opt: number;
  solution: string;
  walls: number[];
  /** Optional one-use cracked obsidian blocks (stop a dot once, then shatter into open floor) */
  cracked?: number[];
  /** Each entry is [colorIndex, cellIndex]; colorIndex -1 = neutral dot */
  pawns: [number, number][];
  /** Each entry is [colorIndex, cellIndex] */
  goals: [number, number][];
  /** Optional rigid linked dot pairs [pawnIdxA, pawnIdxB] moving as a 1x2 unit */
  links?: [number, number][];
}

export interface BookData {
  id: number;
  mode: GameMode;
  biome?: Biome;
  /** Additional biomes where this hybrid book should also appear */
  alsoIn?: Biome[];
  slug: string;
  name: string;
  subtitle: string;
  size: number;
  colors: number;
  levels: LevelData[];
}

export interface CampaignData {
  books: BookData[];
}

export interface PawnState {
  id: number;
  color: number; // -1 for neutral bumper
  pos: number;
}

export interface StepOutcome {
  changed: boolean;
  nextPawns: PawnState[];
  movedIds: number[];
  blockedIds: number[];
  newlySeatedIds: number[];
  maxSlideCells: number;
  solved: boolean;
  /** Cracked obsidian cells shattered during this move */
  brokenCracked?: number[];
  /** Remaining intact cracked obsidian cells after this move */
  nextCracked?: number[];
}

/**
 * Reward tiers (Looping-Dice style):
 * - 'trophies': 3 Trophies (exact perfect solve: moves === opt)
 * - 'stars3':   3 Stars (near-perfect solve)
 * - 'stars2':   2 Stars (OK solve)
 * - 'stars1':   1 Star (any completion regardless of move count)
 * - 'none':     Not yet solved
 */
export type RewardTier = 'none' | 'stars1' | 'stars2' | 'stars3' | 'trophies';

export interface LevelProgress {
  bestMoves: number;
  tier: RewardTier;
}

export type ThemeMode = 'system' | 'light' | 'dark';

export interface SettingsState {
  muted: boolean;
  haptics: boolean;
  colorBlind: boolean;
  vimMode: boolean;
  theme: ThemeMode;
}

export type LengthPreset = 'short' | 'medium' | 'long' | 'exact';

export interface CustomGenParams {
  mode: GameMode;
  size: number;
  numPawns: number;
  numColors: number;
  numNeutral: number;
  lengthPreset: LengthPreset;
  exactLength: number;
}

export interface CustomGenResult {
  level: LevelData;
  mode: GameMode;
  exactMatch: boolean;
  attempts: number;
  elapsedMs: number;
}
