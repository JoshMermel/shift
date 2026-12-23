export type Direction = 'U' | 'D' | 'L' | 'R';
export type GameMode = 'classic' | 'ice';
export type Biome =
  | 'caves'
  | 'ice'
  | 'forest'
  | 'temple'
  | 'desert'
  | 'space'
  | 'swamp'
  | 'tidepool'
  | 'mines'
  | 'factory';

export interface LevelData {
  id: number;
  size: number;
  opt: number;
  solution: string;
  walls: number[];
  /** Optional one-use crumbling brick blocks (stop a dot once, then shatter into open floor) */
  cracked?: number[];
  /** Optional sinking lily pads (walkable floor that sinks into impassable water once left unoccupied) */
  pads?: number[];
  /** Optional water current tiles [cellIndex, dir] that drift any resting dot 1 cell after each move */
  currents?: [number, Direction][];
  /** Optional pushable stone boulders (Mines: act as walls unless shoved 1 cell by a dot) */
  boulders?: number[];
  /** Optional toggle switch tiles (Factory: landing on one flips all gates if no dot is inside a gate) */
  switches?: number[];
  /** Optional mechanical gate tiles (Factory: start closed as walls, toggle open/closed via switches) */
  gates?: number[];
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
  /** Cracked brick cells shattered during this move */
  brokenCracked?: number[];
  /** Remaining intact cracked brick cells after this move */
  nextCracked?: number[];
  /** Lily pad cells that sank into water during this move */
  sunkPads?: number[];
  /** Remaining intact lily pad cells after this move */
  nextPads?: number[];
  /** Intermediate pawn positions after swipe and before Tide Pool current drift */
  midPawns?: PawnState[];
  /** Pawn IDs that drifted along a water current during this move */
  driftedIds?: number[];
  /** Updated boulder positions after a Mines move */
  nextBoulders?: number[];
  /** Indices of boulders shoved during this move */
  pushedBoulders?: number[];
  /** Updated Factory gate state (true = open, false = closed) */
  nextGateOpen?: boolean;
  /** Whether Factory gates flipped on this move */
  gateToggled?: boolean;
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
