import rawCavesCampaign from './data/books.json';
import rawDesertCampaign from './data/desert_books.json';
import rawForestCampaign from './data/forest_books.json';
import rawIceCampaign from './data/ice_books.json';
import rawMinesCampaign from './data/mines_books.json';
import rawSwampCampaign from './data/swamp_books.json';
import rawTempleCampaign from './data/temple_books.json';
import rawTidePoolCampaign from './data/tidepool_books.json';
import { sound } from './engine/audio';
import { computeOptimalHint, createInitialPawns, isSolved, stepLevel } from './engine/game';
import {
  customBiomesForParams,
  generateCustomLevel,
  maxTotalPawnsForParams,
  normalizeCustomParams,
} from './engine/generator';
import type { GeneratorRequest, GeneratorResponse } from './engine/generator.worker';
import { haptics } from './engine/haptics';
import { evaluateTier, isBetterTier, nextTierPrompt, tierBadgeText, tierLabel } from './engine/scoring';
import {
  levelKey,
  loadBookLevelMap,
  loadLastPlayed,
  loadProgress,
  loadSettings,
  recordSolve,
  saveBookLevel,
  saveLastPlayed,
  saveSettings,
  type ProgressMap,
} from './engine/storage';
import type {
  Biome,
  BookData,
  CampaignData,
  CustomGenParams,
  CustomGenResult,
  Direction,
  GameMode,
  LengthPreset,
  LevelData,
  LevelProgress,
  PawnState,
  RewardTier,
  SettingsState,
  ThemeMode,
} from './engine/types';
import { BoardView } from './ui/boardView';
import './styles.css';

const cavesBooks: BookData[] = (rawCavesCampaign as unknown as CampaignData).books;
const iceBooks: BookData[] = (rawIceCampaign as unknown as CampaignData).books;
const forestBooks: BookData[] = (rawForestCampaign as unknown as CampaignData).books;
const templeBooks: BookData[] = (rawTempleCampaign as unknown as CampaignData).books;
const desertBooks: BookData[] = (rawDesertCampaign as unknown as CampaignData).books;
const swampBooks: BookData[] = (rawSwampCampaign as unknown as CampaignData).books;
const tidePoolBooks: BookData[] = (rawTidePoolCampaign as unknown as CampaignData).books;
const minesBooks: BookData[] = (rawMinesCampaign as unknown as CampaignData).books;
const allBooks: BookData[] = [
  ...cavesBooks,
  ...iceBooks,
  ...forestBooks,
  ...templeBooks,
  ...desertBooks,
  ...swampBooks,
  ...tidePoolBooks,
  ...minesBooks,
];

interface BiomeMeta {
  id: Biome;
  name: string;
  blurb: string;
  rule: string;
}

const BIOMES: readonly BiomeMeta[] = [
  {
    id: 'caves',
    name: 'Caves',
    blurb: 'All dots shift 1 step together',
    rule: 'All dots move 1 step together unless blocked.',
  },
  {
    id: 'ice',
    name: 'Ice',
    blurb: 'Dots slide until blocked',
    rule: 'Dots slide until blocked by a wall, edge, or another dot.',
  },
  {
    id: 'forest',
    name: 'Forest',
    blurb: 'Vine-linked dots move as one',
    rule: 'Vine-linked dots move together as one rigid piece.',
  },
  {
    id: 'temple',
    name: 'Temple',
    blurb: 'Crumbling bricks shatter after one hit',
    rule: 'Crumbling bricks stop a dot once, then shatter.',
  },
  {
    id: 'desert',
    name: 'Desert',
    blurb: 'Neutral ○ dots act as roving brakes',
    rule: 'Neutral ○ dots move with colored dots, with no goal of their own.',
  },
  {
    id: 'swamp',
    name: 'Swamp',
    blurb: 'Lily pads sink into water once left',
    rule: 'Lily pads sink into impassable water once left unoccupied.',
  },
  {
    id: 'tidepool',
    name: 'Tide Pool',
    blurb: 'Currents drift resting dots 1 cell',
    rule: 'After each move, dots resting on a current drift 1 cell along its arrow.',
  },
  {
    id: 'mines',
    name: 'Mines',
    blurb: 'Shove heavy boulders 1 cell',
    rule: 'Heavy boulders stay put like walls until a dot shoves them 1 cell.',
  },
];

function modeToDefaultBiome(mode: GameMode): Biome {
  return mode === 'ice' ? 'ice' : 'caves';
}

function bookPrimaryBiome(book: BookData): Biome {
  return book.biome ?? modeToDefaultBiome(book.mode);
}

function bookBiomes(book: BookData): Biome[] {
  const list: Biome[] = [bookPrimaryBiome(book)];
  if (book.alsoIn) {
    for (const extra of book.alsoIn) {
      if (!list.includes(extra)) list.push(extra);
    }
  }
  return list;
}

function booksInBiome(biome: Biome): BookData[] {
  return allBooks.filter((b) => bookBiomes(b).includes(biome));
}

function biomeName(biome: Biome): string {
  return BIOMES.find((b) => b.id === biome)?.name ?? 'Caves';
}

type ActivePuzzle =
  | { kind: 'book'; bookId: number; levelId: number }
  | { kind: 'custom' };

type ActiveModal = null | 'settings' | 'books' | 'browse' | 'custom';

interface HistorySnapshot {
  pawns: PawnState[];
  cracked: number[];
  pads: number[];
  boulders: number[];
}

interface KeyBindingsDisplay {
  undo: string;
  redo: string;
  reset: string;
  hint: string;
  retry: string;
  next: string;
  moveDesc: string;
}

const CUSTOM_SESSION_KEY = 'shift-active-custom-v1';

interface SavedCustomSession {
  params: CustomGenParams;
  puzzle: CustomGenResult;
  counter: number;
  best: LevelProgress | null;
}

class ShiftApp {
  private root: HTMLElement;
  private active: ActivePuzzle = { kind: 'book', bookId: cavesBooks[0].id, levelId: 1 };
  private activeModal: ActiveModal = null;
  private pickerBiome: Biome | null = null;
  private browseNote: string | null = null;

  private progress: ProgressMap = loadProgress();
  private settings: SettingsState = loadSettings();
  private bookLevelMap: Record<number, number> = loadBookLevelMap();

  private history: HistorySnapshot[] = [];
  private historyIndex = 0;
  private solvedThisRun = false;
  private lastWinTier: RewardTier = 'none';
  private lastWinNewBest = false;
  private boardView: BoardView | null = null;
  private hintBusy = false;
  private winTimer: number | null = null;
  private driftTimer: number | null = null;

  // Custom generator state
  private customParams: CustomGenParams = {
    mode: 'classic',
    size: 4,
    numPawns: 3,
    numColors: 3,
    numNeutral: 0,
    lengthPreset: 'medium',
    exactLength: 10,
    vines: false,
    cracked: false,
    pads: false,
    currents: false,
    boulder: false,
  };
  private customPuzzle: CustomGenResult | null = null;
  private customCounter = 0;
  private customBest: LevelProgress | null = null;
  private customGenerating = false;
  private customError: string | null = null;
  private genWorker: Worker | null = null;
  private genRequestId = 0;

  private systemThemeQuery: MediaQueryList | null = null;

  constructor(root: HTMLElement) {
    this.root = root;
    sound.setMuted(this.settings.muted);
    haptics.setEnabled(this.settings.haptics);
    this.initTheme();
    this.bindKeyboard();
    this.bindGlobalSwipe();
    window.addEventListener('popstate', () => {
      this.cancelPendingGeneration();
      this.activeModal = null;
      this.pickerBiome = null;
      this.restoreFromHash();
    });
    this.restoreFromHash();
  }

  private anyModalOpen(): boolean {
    return this.activeModal !== null;
  }

  private syncInPlayClass(): void {
    document.documentElement.classList.toggle('in-play', !this.anyModalOpen());
  }

  private saveCustomSession(): void {
    if (!this.customPuzzle) return;
    try {
      const payload: SavedCustomSession = {
        params: this.customParams,
        puzzle: this.customPuzzle,
        counter: this.customCounter,
        best: this.customBest,
      };
      sessionStorage.setItem(CUSTOM_SESSION_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage errors
    }
  }

  private loadCustomSession(): SavedCustomSession | null {
    try {
      const raw = sessionStorage.getItem(CUSTOM_SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<SavedCustomSession>;
      if (!parsed || !parsed.puzzle || !parsed.puzzle.level || !parsed.params) return null;
      const normParams = normalizeCustomParams(parsed.params);
      const puzzle: CustomGenResult = {
        ...parsed.puzzle,
        biomes:
          Array.isArray(parsed.puzzle.biomes) && parsed.puzzle.biomes.length > 0
            ? parsed.puzzle.biomes
            : customBiomesForParams(normParams),
      };
      return {
        params: normParams,
        puzzle,
        counter: typeof parsed.counter === 'number' && parsed.counter > 0 ? parsed.counter : 1,
        best: parsed.best ?? null,
      };
    } catch {
      return null;
    }
  }

  private currentRouteHash(): string {
    if (this.active.kind === 'custom') {
      return '#/custom/play';
    }
    return `#/book/${this.active.bookId}/level/${this.active.levelId}`;
  }

  private syncUrl(mode: 'push' | 'replace' = 'replace'): void {
    const target = this.currentRouteHash();
    if (window.location.hash === target) return;
    try {
      if (mode === 'push') {
        window.history.pushState(null, '', target);
      } else {
        window.history.replaceState(null, '', target);
      }
    } catch {
      // Ignore history restrictions
    }
  }

  private defaultBookAndLevel(): { bookId: number; levelId: number } {
    const saved = loadLastPlayed();
    if (saved) {
      const book = allBooks.find((b) => b.id === saved.bookId);
      if (book && book.levels.some((l) => l.id === saved.levelId)) {
        return saved;
      }
    }
    return { bookId: cavesBooks[0].id, levelId: 1 };
  }

  private savedLevelForBook(bookId: number): number {
    const book = this.getBook(bookId);
    const saved = this.bookLevelMap[bookId];
    if (saved && book.levels.some((l) => l.id === saved)) return saved;
    return 1;
  }

  private restoreFromHash(): void {
    const hash = window.location.hash || '';

    const playMatch = /^#\/book\/(\d+)\/level\/(\d+)$/.exec(hash);
    if (playMatch) {
      const bookId = Number(playMatch[1]);
      const levelId = Number(playMatch[2]);
      const book = allBooks.find((b) => b.id === bookId);
      if (book && book.levels.some((l) => l.id === levelId)) {
        this.startLevel(bookId, levelId, 'none');
        return;
      }
    }

    const bookMatch = /^#\/book\/(\d+)$/.exec(hash);
    if (bookMatch) {
      const bookId = Number(bookMatch[1]);
      if (allBooks.some((b) => b.id === bookId)) {
        this.startLevel(bookId, this.savedLevelForBook(bookId), 'replace');
        return;
      }
    }

    if (hash === '#/custom/play') {
      const saved = this.loadCustomSession();
      if (saved) {
        this.customParams = saved.params;
        this.customPuzzle = saved.puzzle;
        this.customCounter = saved.counter;
        this.customBest = saved.best;
        this.active = { kind: 'custom' };
        this.history = [this.initialSnapshot(saved.puzzle.level)];
        this.historyIndex = 0;
        this.solvedThisRun = false;
        this.lastWinTier = 'none';
        this.lastWinNewBest = false;
        this.render();
        return;
      }
    }

    // Fallback: open last-played book & level directly (board-first!)
    const def = this.defaultBookAndLevel();
    this.startLevel(def.bookId, def.levelId, 'replace');

    // Legacy / direct biome & custom hashes open the matching modal right over the board
    const biomeHashMap: Record<string, Biome> = {
      '#/caves': 'caves',
      '#/classic': 'caves',
      '#/ice': 'ice',
      '#/forest': 'forest',
      '#/temple': 'temple',
      '#/volcano': 'temple',
      '#/desert': 'desert',
      '#/swamp': 'swamp',
      '#/tidepool': 'tidepool',
      '#/mines': 'mines',
    };
    if (hash === '#/custom') {
      this.openModal('custom');
    } else if (hash in biomeHashMap) {
      this.pickerBiome = biomeHashMap[hash];
      this.openModal('books');
    }
  }

  private bindGlobalSwipe(): void {
    let startX = 0;
    let startY = 0;
    let activeId: number | null = null;
    let fired = false;

    window.addEventListener('pointerdown', (e) => {
      if (this.anyModalOpen() || this.solvedThisRun) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (
        e.target instanceof Element &&
        e.target.closest('button, input, select, textarea, a, .modal-backdrop, [data-win-overlay]')
      ) {
        return;
      }
      activeId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      fired = false;
    });

    window.addEventListener('pointermove', (e) => {
      if (activeId !== e.pointerId || fired) return;
      if (this.anyModalOpen() || this.solvedThisRun) {
        activeId = null;
        return;
      }
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (Math.hypot(dx, dy) < 24) return;
      fired = true;
      if (Math.abs(dx) > Math.abs(dy)) {
        this.applyMove(dx > 0 ? 'R' : 'L');
      } else {
        this.applyMove(dy > 0 ? 'D' : 'U');
      }
    });

    const reset = (e: PointerEvent) => {
      if (activeId === e.pointerId) {
        activeId = null;
        fired = false;
      }
    };
    window.addEventListener('pointerup', reset);
    window.addEventListener('pointercancel', reset);
  }

  private initTheme(): void {
    if (typeof window.matchMedia === 'function') {
      this.systemThemeQuery = window.matchMedia('(prefers-color-scheme: dark)');
      this.systemThemeQuery.addEventListener('change', () => {
        if (this.settings.theme === 'system') {
          this.applyTheme();
        }
      });
    }
    this.applyTheme();
  }

  private resolveTheme(): 'light' | 'dark' {
    if (this.settings.theme === 'light' || this.settings.theme === 'dark') {
      return this.settings.theme;
    }
    return this.systemThemeQuery?.matches ? 'dark' : 'light';
  }

  private applyTheme(): void {
    const resolved = this.resolveTheme();
    document.documentElement.dataset.theme = resolved;
    const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.content = resolved === 'dark' ? '#121214' : '#f6f5f1';
    }
  }

  private setTheme(theme: ThemeMode): void {
    if (this.settings.theme === theme) return;
    this.settings.theme = theme;
    saveSettings(this.settings);
    this.applyTheme();
    this.syncSettingsModal();
  }

  private getKeyBindings(): KeyBindingsDisplay {
    if (this.settings.vimMode) {
      return {
        undo: 'u',
        redo: 'r',
        reset: 'x',
        hint: '/',
        retry: 'x',
        next: 'n',
        moveDesc: 'hjkl / Arrows',
      };
    }
    return {
      undo: 'U',
      redo: 'Y',
      reset: 'R',
      hint: 'H',
      retry: 'R',
      next: 'N',
      moveDesc: 'Arrows / WASD',
    };
  }

  private keyTag(key: string): string {
    return `<span class="kbd-tag">${key}</span>`;
  }

  private getBook(bookId: number): BookData {
    return allBooks.find((b) => b.id === bookId) ?? cavesBooks[0];
  }

  private getLevel(bookId: number, levelId: number): LevelData {
    const book = this.getBook(bookId);
    return book.levels.find((l) => l.id === levelId) ?? book.levels[0];
  }

  private initialSnapshot(level: LevelData): HistorySnapshot {
    return {
      pawns: createInitialPawns(level),
      cracked: level.cracked ? level.cracked.slice() : [],
      pads: level.pads ? level.pads.slice() : [],
      boulders: level.boulders ? level.boulders.slice() : [],
    };
  }

  private activePlayContext(): { level: LevelData; mode: GameMode; biomes: Biome[] } | null {
    if (this.active.kind === 'book') {
      const book = this.getBook(this.active.bookId);
      const level = this.getLevel(this.active.bookId, this.active.levelId);
      return { level, mode: book.mode, biomes: bookBiomes(book) };
    }
    if (this.active.kind === 'custom' && this.customPuzzle) {
      return {
        level: this.customPuzzle.level,
        mode: this.customPuzzle.mode,
        biomes:
          this.customPuzzle.biomes && this.customPuzzle.biomes.length > 0
            ? this.customPuzzle.biomes
            : customBiomesForParams(this.customParams),
      };
    }
    return null;
  }

  private bookStats(book: BookData): { cleared: number; trophies: number; stars: number } {
    let cleared = 0;
    let trophies = 0;
    let stars = 0;
    for (const lv of book.levels) {
      const p = this.progress[levelKey(book.id, lv.id)];
      if (!p) continue;
      cleared++;
      if (p.tier === 'trophies') {
        trophies++;
        stars += 3;
      } else if (p.tier === 'stars3') {
        stars += 3;
      } else if (p.tier === 'stars2') {
        stars += 2;
      } else if (p.tier === 'stars1') {
        stars += 1;
      }
    }
    return { cleared, trophies, stars };
  }

  private clearWinTimer(): void {
    if (this.winTimer !== null) {
      window.clearTimeout(this.winTimer);
      this.winTimer = null;
    }
  }

  private clearDriftTimer(): void {
    if (this.driftTimer !== null) {
      window.clearTimeout(this.driftTimer);
      this.driftTimer = null;
    }
  }

  private cancelPendingGeneration(): void {
    this.genRequestId++;
    this.customGenerating = false;
  }

  private startLevel(bookId: number, levelId: number, historyMode: 'push' | 'replace' | 'none' = 'replace'): void {
    this.clearWinTimer();
    this.clearDriftTimer();
    this.activeModal = null;
    this.pickerBiome = null;
    this.browseNote = null;
    this.bookLevelMap[bookId] = levelId;
    saveBookLevel(bookId, levelId);
    saveLastPlayed(bookId, levelId);

    const level = this.getLevel(bookId, levelId);
    this.active = { kind: 'book', bookId, levelId };
    this.history = [this.initialSnapshot(level)];
    this.historyIndex = 0;
    this.solvedThisRun = false;
    this.lastWinTier = 'none';
    this.lastWinNewBest = false;
    if (historyMode !== 'none') this.syncUrl(historyMode);
    this.render();
  }

  private startCustomPuzzle(result: CustomGenResult, historyMode: 'push' | 'replace' = 'replace'): void {
    this.clearWinTimer();
    this.clearDriftTimer();
    this.activeModal = null;
    this.pickerBiome = null;
    this.customPuzzle = result;
    this.customCounter++;
    this.customBest = null;
    this.customError = null;
    this.active = { kind: 'custom' };
    this.history = [this.initialSnapshot(result.level)];
    this.historyIndex = 0;
    this.solvedThisRun = false;
    this.lastWinTier = 'none';
    this.lastWinNewBest = false;
    this.saveCustomSession();
    this.syncUrl(historyMode);
    this.render();
  }

  private ensureGenWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null;
    if (!this.genWorker) {
      this.genWorker = new Worker(new URL('./engine/generator.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.genWorker.addEventListener('message', (event: MessageEvent<GeneratorResponse>) => {
        const { requestId, result, error } = event.data;
        if (requestId !== this.genRequestId) return;
        this.customGenerating = false;
        if (result) {
          this.startCustomPuzzle(result, this.active.kind === 'custom' ? 'replace' : 'push');
        } else {
          this.customError = error ?? 'Could not generate a puzzle.';
          this.renderCustomModalBody();
        }
      });
      this.genWorker.addEventListener('error', () => {
        this.genWorker?.terminate();
        this.genWorker = null;
        if (this.customGenerating) {
          this.customGenerating = false;
          try {
            const result = generateCustomLevel(this.customParams);
            this.startCustomPuzzle(result, this.active.kind === 'custom' ? 'replace' : 'push');
          } catch (err) {
            this.customError = err instanceof Error ? err.message : 'Could not generate a puzzle.';
            this.renderCustomModalBody();
          }
        }
      });
    }
    return this.genWorker;
  }

  private requestCustomPuzzle(): void {
    if (this.customGenerating) return;
    this.customParams = normalizeCustomParams(this.customParams);
    this.customGenerating = true;
    this.customError = null;
    const reqId = ++this.genRequestId;
    this.syncGeneratingButtons();

    const worker = this.ensureGenWorker();
    if (worker) {
      const msg: GeneratorRequest = { requestId: reqId, params: this.customParams };
      worker.postMessage(msg);
      return;
    }

    window.setTimeout(() => {
      if (reqId !== this.genRequestId) return;
      this.customGenerating = false;
      try {
        const result = generateCustomLevel(this.customParams);
        this.startCustomPuzzle(result, this.active.kind === 'custom' ? 'replace' : 'push');
      } catch (err) {
        this.customError = err instanceof Error ? err.message : 'Could not generate a puzzle.';
        this.renderCustomModalBody();
      }
    }, 0);
  }

  private syncGeneratingButtons(): void {
    const genBtn = this.root.querySelector<HTMLButtonElement>('[data-generate-custom]');
    if (genBtn) {
      genBtn.disabled = this.customGenerating;
      genBtn.textContent = this.customGenerating ? 'Generating…' : 'Generate Puzzle';
    }
    const rerollBtn = this.root.querySelector<HTMLButtonElement>('[data-custom-reroll]');
    if (rerollBtn) {
      rerollBtn.disabled = this.customGenerating;
      rerollBtn.textContent = this.customGenerating ? '…' : 'New';
    }
    const winNextBtn = this.root.querySelector<HTMLButtonElement>('[data-win-next]');
    if (winNextBtn && this.active.kind === 'custom') {
      winNextBtn.disabled = this.customGenerating;
    }
  }

  private currentPawns(): PawnState[] {
    return this.history[this.historyIndex].pawns;
  }

  private currentCracked(): number[] {
    return this.history[this.historyIndex].cracked;
  }

  private currentPads(): number[] {
    return this.history[this.historyIndex].pads;
  }

  private currentBoulders(): number[] {
    return this.history[this.historyIndex].boulders;
  }

  private completeSolve(level: LevelData, mode: GameMode, biomes: Biome[], extraDelayMs = 0): void {
    const moves = this.historyIndex;
    const tier = evaluateTier(moves, level.opt);
    let isNewBest = false;

    if (this.active.kind === 'book') {
      const res = recordSolve(this.progress, this.active.bookId, this.active.levelId, moves, tier);
      this.progress = res.updated;
      isNewBest = res.isNewBest;
    } else if (this.active.kind === 'custom') {
      if (!this.customBest) {
        this.customBest = { bestMoves: moves, tier };
        isNewBest = true;
      } else {
        const betterMoves = moves < this.customBest.bestMoves;
        const betterTier = isBetterTier(tier, this.customBest.tier);
        if (betterMoves || betterTier) {
          this.customBest = {
            bestMoves: Math.min(this.customBest.bestMoves, moves),
            tier: betterTier ? tier : this.customBest.tier,
          };
          isNewBest = true;
        }
      }
      this.saveCustomSession();
    }

    this.solvedThisRun = true;
    this.lastWinTier = tier;
    this.lastWinNewBest = isNewBest;
    sound.playWin(tier === 'trophies', biomes);
    haptics.win(tier === 'trophies');
    this.updatePlayHud();
    this.clearWinTimer();
    const overlayDelay = (mode === 'ice' ? 280 : 240) + extraDelayMs;
    this.winTimer = window.setTimeout(() => {
      this.winTimer = null;
      this.showWinOverlay();
    }, overlayDelay);
  }

  private applyMove(dir: Direction): void {
    if (this.solvedThisRun || this.anyModalOpen()) return;
    const ctx = this.activePlayContext();
    if (!ctx) return;
    this.clearDriftTimer();
    const pawns = this.currentPawns();
    const cracked = this.currentCracked();
    const pads = this.currentPads();
    const boulders = this.currentBoulders();
    const outcome = stepLevel(ctx.level, pawns, dir, ctx.mode, cracked, pads, boulders);
    this.boardView?.clearHint();

    if (!outcome.changed) {
      if (outcome.midPawns && outcome.driftedIds && outcome.driftedIds.length > 0) {
        // Tide Pool upstream wash-back: show dot/boulder stepping onto the opposing current and getting pushed back
        this.boardView?.updatePawns(outcome.midPawns, outcome.blockedIds, dir, outcome.maxSlideCells);
        if (outcome.midBoulders) this.boardView?.updateBoulders(outcome.midBoulders);
        sound.playDrift();
        haptics.blocked();
        const beatMs = ctx.mode === 'ice' ? Math.min(185, 100 + outcome.maxSlideCells * 20) : 120;
        this.driftTimer = window.setTimeout(() => {
          this.driftTimer = null;
          this.boardView?.updatePawns(pawns, [], null, 1);
          if (outcome.midBoulders) this.boardView?.updateBoulders(boulders);
        }, beatMs);
        return;
      }
      sound.playBlocked(ctx.biomes);
      haptics.blocked();
      this.boardView?.updatePawns(pawns, outcome.blockedIds, dir, 0);
      return;
    }

    const nextCracked = outcome.nextCracked ?? cracked;
    const nextPads = outcome.nextPads ?? pads;
    const nextBoulders = outcome.nextBoulders ?? boulders;
    this.history = this.history.slice(0, this.historyIndex + 1);
    this.history.push({
      pawns: outcome.nextPawns,
      cracked: nextCracked,
      pads: nextPads,
      boulders: nextBoulders,
    });
    this.historyIndex++;

    // Tide Pool & River Quarry: two-beat swipe -> water current drift animation
    if (outcome.midPawns && outcome.driftedIds && outcome.driftedIds.length > 0) {
      const moveIdx = this.historyIndex - 1;
      this.boardView?.updatePawns(outcome.midPawns, outcome.blockedIds, dir, outcome.maxSlideCells);
      if (outcome.midBoulders) this.boardView?.updateBoulders(outcome.midBoulders);
      sound.playMove(moveIdx, false, ctx.biomes);
      if (outcome.pushedBoulders && outcome.pushedBoulders.length > 0) {
        sound.playBoulderPush();
      }
      const beatMs = ctx.mode === 'ice' ? Math.min(200, 105 + outcome.maxSlideCells * 22) : 135;
      this.driftTimer = window.setTimeout(() => {
        this.driftTimer = null;
        this.boardView?.updatePawns(outcome.nextPawns, [], null, 1);
        if (outcome.nextBoulders) this.boardView?.updateBoulders(outcome.nextBoulders);
        if (!outcome.solved) {
          sound.playDrift();
          if (outcome.newlySeatedIds.length > 0) haptics.seated();
        }
      }, beatMs);

      if (outcome.solved) {
        this.completeSolve(ctx.level, ctx.mode, ctx.biomes, beatMs);
      } else {
        this.updatePlayHud();
      }
      return;
    }

    this.boardView?.updatePawns(outcome.nextPawns, outcome.blockedIds, dir, outcome.maxSlideCells);
    if (outcome.brokenCracked && outcome.brokenCracked.length > 0) {
      this.boardView?.updateCracked(nextCracked, outcome.brokenCracked);
    }
    if (outcome.sunkPads && outcome.sunkPads.length > 0) {
      this.boardView?.updatePads(nextPads, outcome.sunkPads);
    }
    if (outcome.pushedBoulders && outcome.pushedBoulders.length > 0) {
      this.boardView?.updateBoulders(nextBoulders);
    }

    if (outcome.solved) {
      if (outcome.brokenCracked && outcome.brokenCracked.length > 0) {
        sound.playShatter();
      } else if (outcome.sunkPads && outcome.sunkPads.length > 0) {
        sound.playSink();
      } else if (outcome.pushedBoulders && outcome.pushedBoulders.length > 0) {
        sound.playBoulderPush();
      }
      this.completeSolve(ctx.level, ctx.mode, ctx.biomes);
    } else {
      const newlySeated = outcome.newlySeatedIds.length > 0;
      const shattered = Boolean(outcome.brokenCracked && outcome.brokenCracked.length > 0);
      const sunk = Boolean(outcome.sunkPads && outcome.sunkPads.length > 0);
      const pushed = Boolean(outcome.pushedBoulders && outcome.pushedBoulders.length > 0);
      // Always play the biome scale note so special SFX layer cleanly without interrupting the melody
      sound.playMove(this.historyIndex - 1, newlySeated, ctx.biomes);
      if (shattered) {
        sound.playShatter();
        haptics.shatter();
      } else if (sunk) {
        sound.playSink();
        haptics.seated();
      } else if (pushed) {
        sound.playBoulderPush();
        haptics.seated();
      } else if (newlySeated) {
        haptics.seated();
      }
      this.updatePlayHud();
    }
  }

  private undo(): void {
    if (this.historyIndex === 0) return;
    const ctx = this.activePlayContext();
    this.clearWinTimer();
    this.clearDriftTimer();
    if (this.solvedThisRun) {
      this.solvedThisRun = false;
      this.hideWinOverlay();
    }
    this.historyIndex--;
    sound.playUndo(ctx?.biomes ?? 'caves');
    this.boardView?.clearHint();
    this.boardView?.updatePawns(this.currentPawns(), [], null);
    this.boardView?.updateCracked(this.currentCracked());
    this.boardView?.updatePads(this.currentPads());
    this.boardView?.updateBoulders(this.currentBoulders());
    this.updatePlayHud();
  }

  private redo(): void {
    if (this.historyIndex >= this.history.length - 1 || this.solvedThisRun) return;
    const ctx = this.activePlayContext();
    if (!ctx) return;
    this.clearDriftTimer();
    const prevCracked = this.currentCracked();
    const prevPads = this.currentPads();
    const prevBoulders = this.currentBoulders();
    this.historyIndex++;
    const nextCracked = this.currentCracked();
    const nextPads = this.currentPads();
    const nextBoulders = this.currentBoulders();
    const broken = prevCracked.filter((c) => !nextCracked.includes(c));
    const sunk = prevPads.filter((p) => !nextPads.includes(p));
    const pushedBoulder = nextBoulders.some((b, i) => b !== prevBoulders[i]);
    this.boardView?.clearHint();
    this.boardView?.updatePawns(this.currentPawns(), [], null);
    this.boardView?.updateCracked(nextCracked, broken);
    this.boardView?.updatePads(nextPads, sunk);
    this.boardView?.updateBoulders(nextBoulders);
    if (isSolved(ctx.level, this.currentPawns())) {
      this.completeSolve(ctx.level, ctx.mode, ctx.biomes);
    } else {
      sound.playMove(this.historyIndex - 1, false, ctx.biomes);
      if (broken.length > 0) sound.playShatter();
      else if (sunk.length > 0) sound.playSink();
      else if (pushedBoulder) sound.playBoulderPush();
      this.updatePlayHud();
    }
  }

  private restart(): void {
    const ctx = this.activePlayContext();
    if (!ctx) return;
    this.clearWinTimer();
    this.clearDriftTimer();
    this.history = [this.initialSnapshot(ctx.level)];
    this.historyIndex = 0;
    this.solvedThisRun = false;
    this.hideWinOverlay();
    sound.playUndo(ctx.biomes);
    this.boardView?.clearHint();
    this.boardView?.updatePawns(this.currentPawns(), [], null);
    this.boardView?.updateCracked(this.currentCracked());
    this.boardView?.updatePads(this.currentPads());
    this.boardView?.updateBoulders(this.currentBoulders());
    this.updatePlayHud();
  }

  private triggerHint(): void {
    if (this.solvedThisRun || this.hintBusy) return;
    const ctx = this.activePlayContext();
    if (!ctx) return;
    this.hintBusy = true;
    let dir: Direction | null = null;
    if (this.historyIndex === 0 && ctx.level.solution.length > 0) {
      dir = ctx.level.solution[0] as Direction;
    } else {
      dir = computeOptimalHint(
        ctx.level,
        this.currentPawns(),
        ctx.mode,
        80000,
        this.currentCracked(),
        this.currentPads(),
        this.currentBoulders()
      );
    }
    this.hintBusy = false;
    if (dir) {
      this.boardView?.showHint(dir);
    } else if (this.historyIndex > 0) {
      this.boardView?.showUndoHint();
    }
  }

  private nextLevel(): void {
    if (this.active.kind === 'custom') {
      this.requestCustomPuzzle();
      return;
    }
    const book = this.getBook(this.active.bookId);
    const primary = bookPrimaryBiome(book);
    const biomeBooks = booksInBiome(primary);
    const bookIdx = biomeBooks.findIndex((b) => b.id === book.id);
    if (this.active.levelId < book.levels.length) {
      this.startLevel(this.active.bookId, this.active.levelId + 1, 'replace');
    } else if (bookIdx >= 0 && bookIdx + 1 < biomeBooks.length) {
      this.startLevel(biomeBooks[bookIdx + 1].id, 1, 'replace');
    } else {
      this.openModal('books');
    }
  }

  // ---- Modal Management ----

  private openModal(modal: Exclude<ActiveModal, null>): void {
    this.activeModal = modal;
    this.browseNote = null;
    if (modal === 'books') {
      this.renderBookPickerModalBody();
    } else if (modal === 'browse') {
      this.renderBrowseModalBody();
    } else if (modal === 'custom') {
      this.customError = null;
      this.renderCustomModalBody();
    } else if (modal === 'settings') {
      this.syncSettingsModal();
    }
    this.syncModalVisibility();
  }

  private closeModals(): void {
    if (this.activeModal === 'custom') {
      this.cancelPendingGeneration();
    }
    this.activeModal = null;
    this.pickerBiome = null;
    this.browseNote = null;
    this.syncModalVisibility();
  }

  private syncModalVisibility(): void {
    const map: [Exclude<ActiveModal, null>, string][] = [
      ['settings', '[data-settings-modal]'],
      ['books', '[data-book-modal]'],
      ['browse', '[data-browse-modal]'],
      ['custom', '[data-custom-modal]'],
    ];
    for (const [kind, sel] of map) {
      const el = this.root.querySelector<HTMLElement>(sel);
      if (!el) continue;
      const open = this.activeModal === kind;
      el.classList.toggle('visible', open);
      el.setAttribute('aria-hidden', String(!open));
    }
    this.syncInPlayClass();
  }

  private toggleMute(): void {
    this.settings.muted = !this.settings.muted;
    sound.setMuted(this.settings.muted);
    saveSettings(this.settings);
    this.syncSettingsModal();
  }

  private toggleHaptics(): void {
    this.settings.haptics = !this.settings.haptics;
    haptics.setEnabled(this.settings.haptics);
    saveSettings(this.settings);
    this.syncSettingsModal();
  }

  private toggleColorBlind(): void {
    this.settings.colorBlind = !this.settings.colorBlind;
    saveSettings(this.settings);
    this.boardView?.setColorBlind(this.settings.colorBlind);
    this.syncSettingsModal();
  }

  private toggleVimMode(): void {
    this.settings.vimMode = !this.settings.vimMode;
    saveSettings(this.settings);
    this.syncSettingsModal();
    this.syncPlayShortcutLabels();
  }

  private syncSettingsModal(): void {
    const soundToggle = this.root.querySelector<HTMLButtonElement>('[data-toggle="sound"]');
    if (soundToggle) {
      const enabled = !this.settings.muted;
      soundToggle.textContent = enabled ? 'On' : 'Off';
      soundToggle.classList.toggle('is-on', enabled);
      soundToggle.setAttribute('aria-pressed', String(enabled));
    }
    const hapticsToggle = this.root.querySelector<HTMLButtonElement>('[data-toggle="haptics"]');
    if (hapticsToggle) {
      hapticsToggle.textContent = this.settings.haptics ? 'On' : 'Off';
      hapticsToggle.classList.toggle('is-on', this.settings.haptics);
      hapticsToggle.setAttribute('aria-pressed', String(this.settings.haptics));
    }
    const cbToggle = this.root.querySelector<HTMLButtonElement>('[data-toggle="colorblind"]');
    if (cbToggle) {
      cbToggle.textContent = this.settings.colorBlind ? 'On' : 'Off';
      cbToggle.classList.toggle('is-on', this.settings.colorBlind);
      cbToggle.setAttribute('aria-pressed', String(this.settings.colorBlind));
    }
    const vimToggle = this.root.querySelector<HTMLButtonElement>('[data-toggle="vim"]');
    if (vimToggle) {
      vimToggle.textContent = this.settings.vimMode ? 'On' : 'Off';
      vimToggle.classList.toggle('is-on', this.settings.vimMode);
      vimToggle.setAttribute('aria-pressed', String(this.settings.vimMode));
    }
    this.root.querySelectorAll<HTMLButtonElement>('[data-theme-opt]').forEach((btn) => {
      const active = btn.dataset.themeOpt === this.settings.theme;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  private syncPlayShortcutLabels(): void {
    const kb = this.getKeyBindings();
    const undoBtn = this.root.querySelector<HTMLButtonElement>('[data-ctrl="undo"]');
    const redoBtn = this.root.querySelector<HTMLButtonElement>('[data-ctrl="redo"]');
    const resetBtn = this.root.querySelector<HTMLButtonElement>('[data-ctrl="restart"]');
    const hintBtn = this.root.querySelector<HTMLButtonElement>('[data-ctrl="hint"]');
    if (undoBtn) {
      undoBtn.innerHTML = `Undo ${this.keyTag(kb.undo)}`;
      undoBtn.title = this.settings.vimMode ? 'Undo (u)' : 'Undo (U or Z)';
    }
    if (redoBtn) {
      redoBtn.innerHTML = `Redo ${this.keyTag(kb.redo)}`;
      redoBtn.title = `Redo (${kb.redo})`;
    }
    if (resetBtn) {
      resetBtn.innerHTML = `Reset ${this.keyTag(kb.reset)}`;
      resetBtn.title = this.settings.vimMode ? 'Reset (x or 0)' : 'Reset (R)';
    }
    if (hintBtn) {
      hintBtn.innerHTML = `Hint ${this.keyTag(kb.hint)}`;
      hintBtn.title = `Optimal Hint (${kb.hint})`;
    }
    const kbdHint = this.root.querySelector<HTMLElement>('[data-kbd-hint]');
    if (kbdHint) {
      const navPart = this.active.kind === 'custom' ? '] new puzzle' : '[ ] prev/next level';
      kbdHint.textContent = `${kb.moveDesc} or swipe · ${navPart}`;
    }
    if (this.solvedThisRun && this.winTimer === null) {
      this.showWinOverlay();
    }
  }

  private bindKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.activeModal === 'books' && this.pickerBiome !== null) {
          this.pickerBiome = null;
          this.renderBookPickerModalBody();
          return;
        }
        if (this.anyModalOpen()) {
          this.closeModals();
          return;
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }

      if (this.anyModalOpen()) return;

      const lower = e.key.toLowerCase();

      if (e.metaKey || e.ctrlKey) {
        if (lower === 'z') {
          e.preventDefault();
          if (e.shiftKey) this.redo();
          else this.undo();
        } else if (lower === 'y') {
          e.preventDefault();
          this.redo();
        }
        return;
      }

      const vim = this.settings.vimMode;

      if (this.solvedThisRun) {
        if (e.key === 'Enter' || e.key === ' ' || lower === 'n') {
          e.preventDefault();
          this.nextLevel();
        } else if ((vim && (lower === 'x' || e.key === '0')) || (!vim && lower === 'r')) {
          e.preventDefault();
          this.restart();
        } else if (lower === 'u' || (!vim && lower === 'z') || e.key === 'Backspace') {
          e.preventDefault();
          this.undo();
        }
        return;
      }

      if (e.key === '[') {
        if (this.active.kind === 'book' && this.active.levelId > 1) {
          this.startLevel(this.active.bookId, this.active.levelId - 1, 'replace');
        }
        return;
      }
      if (e.key === ']') {
        if (this.active.kind === 'book') {
          const book = this.getBook(this.active.bookId);
          if (this.active.levelId < book.levels.length) {
            this.startLevel(this.active.bookId, this.active.levelId + 1, 'replace');
          }
        } else if (this.active.kind === 'custom') {
          this.requestCustomPuzzle();
        }
        return;
      }

      switch (e.key) {
        case 'ArrowUp':
          e.preventDefault();
          this.applyMove('U');
          return;
        case 'ArrowDown':
          e.preventDefault();
          this.applyMove('D');
          return;
        case 'ArrowLeft':
          e.preventDefault();
          this.applyMove('L');
          return;
        case 'ArrowRight':
          e.preventDefault();
          this.applyMove('R');
          return;
        case 'Backspace':
          e.preventDefault();
          this.undo();
          return;
      }

      if (vim) {
        switch (lower) {
          case 'k':
            e.preventDefault();
            this.applyMove('U');
            break;
          case 'j':
            e.preventDefault();
            this.applyMove('D');
            break;
          case 'h':
            e.preventDefault();
            this.applyMove('L');
            break;
          case 'l':
            e.preventDefault();
            this.applyMove('R');
            break;
          case 'u':
            e.preventDefault();
            this.undo();
            break;
          case 'r':
            e.preventDefault();
            this.redo();
            break;
          case 'x':
          case '0':
            e.preventDefault();
            this.restart();
            break;
          case '/':
            e.preventDefault();
            this.triggerHint();
            break;
        }
      } else {
        switch (lower) {
          case 'w':
            e.preventDefault();
            this.applyMove('U');
            break;
          case 's':
            e.preventDefault();
            this.applyMove('D');
            break;
          case 'a':
            e.preventDefault();
            this.applyMove('L');
            break;
          case 'd':
            e.preventDefault();
            this.applyMove('R');
            break;
          case 'u':
          case 'z':
            e.preventDefault();
            this.undo();
            break;
          case 'y':
            e.preventDefault();
            this.redo();
            break;
          case 'r':
            e.preventDefault();
            this.restart();
            break;
          case 'h':
            e.preventDefault();
            this.triggerHint();
            break;
        }
      }
    });
  }

  // ---- Modal Templates & Renderers ----

  private renderSettingsModal(): string {
    const soundOn = !this.settings.muted;
    const hapticsOn = this.settings.haptics;
    const cbOn = this.settings.colorBlind;
    const vimOn = this.settings.vimMode;
    const theme = this.settings.theme;
    const open = this.activeModal === 'settings';
    return `
      <div class="modal-backdrop ${open ? 'visible' : ''}" data-settings-modal aria-hidden="${!open}">
        <div class="modal-card" role="dialog" aria-modal="true" aria-label="Settings">
          <div class="modal-header">
            <h3>Settings</h3>
            <button class="text-btn" data-close-modal>Done</button>
          </div>
          <div class="setting-row">
            <div>
              <div class="setting-title">Appearance</div>
              <div class="setting-desc">Match your device or choose a theme.</div>
            </div>
            <div class="seg-group" role="group" aria-label="Theme">
              <button type="button" class="seg-btn ${theme === 'system' ? 'is-active' : ''}" data-theme-opt="system" aria-pressed="${theme === 'system'}">Auto</button>
              <button type="button" class="seg-btn ${theme === 'light' ? 'is-active' : ''}" data-theme-opt="light" aria-pressed="${theme === 'light'}">Light</button>
              <button type="button" class="seg-btn ${theme === 'dark' ? 'is-active' : ''}" data-theme-opt="dark" aria-pressed="${theme === 'dark'}">Dark</button>
            </div>
          </div>
          <div class="setting-row">
            <div>
              <div class="setting-title">Sound effects</div>
              <div class="setting-desc">Biome synth chimes on moves and solves.</div>
            </div>
            <button class="toggle-btn ${soundOn ? 'is-on' : ''}" data-toggle="sound" aria-pressed="${soundOn}">${soundOn ? 'On' : 'Off'}</button>
          </div>
          <div class="setting-row">
            <div>
              <div class="setting-title">Haptics</div>
              <div class="setting-desc">Subtle mobile vibration on bumps, goal locks, and solves.</div>
            </div>
            <button class="toggle-btn ${hapticsOn ? 'is-on' : ''}" data-toggle="haptics" aria-pressed="${hapticsOn}">${hapticsOn ? 'On' : 'Off'}</button>
          </div>
          <div class="setting-row">
            <div>
              <div class="setting-title">Color-blind shapes</div>
              <div class="setting-desc">Show matching shapes (● ▲ ■ ◆ ★) on colored dots and goal squares.</div>
            </div>
            <button class="toggle-btn ${cbOn ? 'is-on' : ''}" data-toggle="colorblind" aria-pressed="${cbOn}">${cbOn ? 'On' : 'Off'}</button>
          </div>
          <div class="setting-row">
            <div>
              <div class="setting-title">Vim mode</div>
              <div class="setting-desc">hjkl move · u undo · r redo · x reset · / hint</div>
            </div>
            <button class="toggle-btn ${vimOn ? 'is-on' : ''}" data-toggle="vim" aria-pressed="${vimOn}">${vimOn ? 'On' : 'Off'}</button>
          </div>
        </div>
      </div>
    `;
  }

  private renderBookPickerModalShell(): string {
    const open = this.activeModal === 'books';
    return `
      <div class="modal-backdrop ${open ? 'visible' : ''}" data-book-modal aria-hidden="${!open}">
        <div class="modal-card modal-card-wide" role="dialog" aria-modal="true" aria-label="Choose a biome">
          <div class="modal-header">
            <h3 data-book-picker-title>Choose a biome</h3>
            <button class="text-btn" data-close-modal>Done</button>
          </div>
          <div class="modal-scroll" data-book-picker-body></div>
        </div>
      </div>
    `;
  }

  private renderBookPickerModalBody(): void {
    const body = this.root.querySelector<HTMLElement>('[data-book-picker-body]');
    if (!body) return;
    const titleEl = this.root.querySelector<HTMLElement>('[data-book-picker-title]');
    if (titleEl) {
      titleEl.textContent = this.pickerBiome === null ? 'Choose a biome' : 'Choose a book';
    }

    const currentBookId = this.active.kind === 'book' ? this.active.bookId : null;
    const currentBiomes = currentBookId !== null ? bookBiomes(this.getBook(currentBookId)) : [];

    if (this.pickerBiome === null) {
      // Root view: 2x3 biome cards + Custom Generator card
      const totalAll = allBooks.reduce((s, b) => s + b.levels.length, 0);
      let clearedAll = 0;
      let trophiesAll = 0;
      for (const b of allBooks) {
        const st = this.bookStats(b);
        clearedAll += st.cleared;
        trophiesAll += st.trophies;
      }

      const cardsHtml = BIOMES.map((bm) => {
        const books = booksInBiome(bm.id);
        const total = books.reduce((s, b) => s + b.levels.length, 0);
        let cleared = 0;
        let trophies = 0;
        for (const b of books) {
          const st = this.bookStats(b);
          cleared += st.cleared;
          trophies += st.trophies;
        }
        const isCurrent = currentBiomes.includes(bm.id);
        const metaParts = [`${books.length} ${books.length === 1 ? 'book' : 'books'}`];
        if (cleared > 0) metaParts.push(`${cleared}/${total} solved`);
        if (trophies > 0) metaParts.push(`🏆 ${trophies}`);
        return `
          <button type="button" class="bp-card ${isCurrent ? 'is-current' : ''}" data-pick-biome="${bm.id}" ${isCurrent ? 'aria-current="true"' : ''}>
            <div class="bp-card-head">
              <span class="bp-swatch bp-swatch-${bm.id}" aria-hidden="true"></span>
              <span class="bp-card-name">${bm.name}</span>
            </div>
            <div class="bp-card-blurb">${bm.blurb}</div>
            <div class="bp-card-meta">${metaParts.join(' · ')}</div>
          </button>
        `;
      }).join('');

      const customCurrent = this.active.kind === 'custom';
      body.innerHTML = `
        <div class="bp-summary">
          <span><strong>${clearedAll}</strong> / ${totalAll} solved</span>
          <span>·</span>
          <span>🏆 <strong>${trophiesAll}</strong> perfect</span>
        </div>
        <div class="bp-cards">
          ${cardsHtml}
          <button type="button" class="bp-card bp-card-full ${customCurrent ? 'is-current' : ''}" data-pick-custom>
            <div class="bp-card-head">
              <span class="bp-card-name">Custom Generator</span>
            </div>
            <div class="bp-card-blurb">Build a fresh puzzle on demand — mix physics, gimmicks, size, dots, and length.</div>
          </button>
        </div>
      `;

      body.querySelectorAll<HTMLButtonElement>('[data-pick-biome]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.pickerBiome = btn.dataset.pickBiome as Biome;
          this.renderBookPickerModalBody();
        });
      });
      body.querySelector('[data-pick-custom]')?.addEventListener('click', () => {
        this.pickerBiome = null;
        this.openModal('custom');
      });
      return;
    }

    // Drilled into a biome: core books + Crossovers section
    const bm = BIOMES.find((b) => b.id === this.pickerBiome)!;
    const books = booksInBiome(bm.id);
    const coreBooks = books.filter((b) => bookBiomes(b).length === 1);
    const crossoverBooks = books.filter((b) => bookBiomes(b).length > 1);
    const total = books.reduce((s, b) => s + b.levels.length, 0);
    let cleared = 0;
    let trophies = 0;
    for (const b of books) {
      const st = this.bookStats(b);
      cleared += st.cleared;
      trophies += st.trophies;
    }

    const renderBookRow = (book: BookData) => {
      const st = this.bookStats(book);
      const isCurrent = book.id === currentBookId;
      const biomes = bookBiomes(book);
      const hybridTag =
        biomes.length > 1
          ? `<span class="bp-hybrid-tag">${biomes.map((id) => biomeName(id)).join(' + ')}</span>`
          : '';
      const trophyStr = st.trophies > 0 ? `<span class="book-trophies">🏆 ${st.trophies}</span>` : '';
      const countDone = st.cleared >= book.levels.length ? ' is-done' : '';
      return `
        <button type="button" class="bp-book ${isCurrent ? 'is-current' : ''}" data-choose-book="${book.id}" ${isCurrent ? 'aria-current="true"' : ''}>
          <div class="bp-book-main">
            <div class="bp-book-title-row">
              <span class="bp-book-title">${book.name}</span>
              ${hybridTag}
            </div>
            ${book.subtitle ? `<div class="bp-book-sub">${book.subtitle}</div>` : ''}
          </div>
          <div class="book-row-right">
            ${trophyStr}
            <span class="book-count${countDone}">${st.cleared}/${book.levels.length}</span>
          </div>
        </button>
      `;
    };

    const coreHtml = coreBooks.length > 0 ? `<div class="bp-list">${coreBooks.map(renderBookRow).join('')}</div>` : '';
    const crossoverHtml =
      crossoverBooks.length > 0
        ? `
          <div class="bp-section-label">Crossovers</div>
          <div class="bp-list">${crossoverBooks.map(renderBookRow).join('')}</div>
        `
        : '';

    body.innerHTML = `
      <div class="bp-drill-head">
        <button type="button" class="text-btn bp-back" data-picker-back>← All biomes</button>
        <div class="bp-drill-info">
          <div class="bp-drill-title">
            <span class="bp-swatch bp-swatch-${bm.id}" aria-hidden="true"></span>
            <span>${bm.name}</span>
          </div>
          <div class="bp-drill-sub">${bm.rule}</div>
        </div>
      </div>
      <div class="bp-summary">
        <span><strong>${cleared}</strong> / ${total} solved</span>
        <span>·</span>
        <span>🏆 <strong>${trophies}</strong> perfect</span>
      </div>
      ${coreHtml}
      ${crossoverHtml}
    `;

    body.scrollTop = 0;
    body.querySelector('[data-picker-back]')?.addEventListener('click', () => {
      this.pickerBiome = null;
      this.renderBookPickerModalBody();
    });
    body.querySelectorAll<HTMLButtonElement>('[data-choose-book]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextBookId = Number(btn.dataset.chooseBook);
        if (this.active.kind === 'book' && this.active.bookId === nextBookId) {
          this.closeModals();
        } else {
          this.startLevel(nextBookId, this.savedLevelForBook(nextBookId), 'push');
        }
      });
    });
  }

  private renderBrowseModalShell(): string {
    const open = this.activeModal === 'browse';
    return `
      <div class="modal-backdrop ${open ? 'visible' : ''}" data-browse-modal aria-hidden="${!open}">
        <div class="modal-card modal-card-wide" role="dialog" aria-modal="true" aria-label="Browse puzzles">
          <div class="modal-header">
            <h3 data-browse-title>Browse puzzles</h3>
            <button class="text-btn" data-close-modal>Done</button>
          </div>
          <div class="modal-scroll" data-browse-body></div>
        </div>
      </div>
    `;
  }

  private renderBrowseModalBody(): void {
    if (this.active.kind !== 'book') return;
    const book = this.getBook(this.active.bookId);
    const currentLevelId = this.active.levelId;
    const st = this.bookStats(book);
    const titleEl = this.root.querySelector<HTMLElement>('[data-browse-title]');
    if (titleEl) {
      const primary = bookPrimaryBiome(book);
      titleEl.textContent = `${biomeName(primary)} · ${book.name}`;
    }

    const body = this.root.querySelector<HTMLElement>('[data-browse-body]');
    if (!body) return;

    const tiles = book.levels
      .map((lv) => {
        const prog = this.progress[levelKey(book.id, lv.id)];
        const tier = prog?.tier ?? 'none';
        const badge = tierBadgeText(tier);
        const isCurrent = lv.id === currentLevelId ? ' is-current' : '';
        return `
          <button type="button" class="browse-tile tier-${tier}${isCurrent}" data-browse-pick="${lv.id}" ${isCurrent ? 'aria-current="true"' : ''}>
            <span class="browse-tile-num">${lv.id}</span>
            ${badge ? `<span class="browse-tile-badge">${badge}</span>` : ''}
          </button>
        `;
      })
      .join('');

    const noteHtml = this.browseNote ? `<div class="browse-note">${this.browseNote}</div>` : '';

    body.innerHTML = `
      <div class="bp-summary">
        <span><strong>${st.cleared}</strong> / ${book.levels.length} solved</span>
        <span>·</span>
        <span>🏆 <strong>${st.trophies}</strong> perfect</span>
      </div>
      <div class="browse-toolbar">
        <div class="browse-legend">
          <span class="legend-item"><span class="legend-dot legend-trophy"></span>Perfect</span>
          <span class="legend-item"><span class="legend-dot legend-solved"></span>Solved</span>
          <span class="legend-item"><span class="legend-dot legend-current"></span>Current</span>
        </div>
        <button type="button" class="text-btn browse-jump-btn" data-browse-jump>→ First unsolved</button>
      </div>
      ${noteHtml}
      <div class="browse-grid">${tiles}</div>
    `;

    body.querySelector('[data-browse-jump]')?.addEventListener('click', () => {
      const next = book.levels.find((lv) => !this.progress[levelKey(book.id, lv.id)]);
      if (next) {
        this.startLevel(book.id, next.id, 'replace');
      } else {
        this.browseNote = 'Every puzzle in this book is solved!';
        this.renderBrowseModalBody();
      }
    });

    body.querySelectorAll<HTMLButtonElement>('[data-browse-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextId = Number(btn.dataset.browsePick);
        if (nextId === currentLevelId) {
          this.closeModals();
        } else {
          this.startLevel(book.id, nextId, 'replace');
        }
      });
    });

    requestAnimationFrame(() => {
      body.querySelector<HTMLElement>('.browse-tile.is-current')?.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
  }

  private renderCustomModalShell(): string {
    const open = this.activeModal === 'custom';
    return `
      <div class="modal-backdrop ${open ? 'visible' : ''}" data-custom-modal aria-hidden="${!open}">
        <div class="modal-card modal-card-wide" role="dialog" aria-modal="true" aria-label="Custom Puzzle Generator">
          <div class="modal-header">
            <h3>Custom Generator</h3>
            <button class="text-btn" data-close-modal>Done</button>
          </div>
          <div class="modal-scroll" data-custom-modal-body></div>
          <div class="gen-modal-footer">
            <button type="button" class="btn-primary gen-submit" data-generate-custom ${this.customGenerating ? 'disabled' : ''}>
              ${this.customGenerating ? 'Generating…' : 'Generate Puzzle'}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  private renderCustomModalBody(): void {
    const body = this.root.querySelector<HTMLElement>('[data-custom-modal-body]');
    if (!body) return;

    const p = normalizeCustomParams(this.customParams);
    this.customParams = p;
    const maxTotal = maxTotalPawnsForParams(p);
    const maxColored = Math.min(5, maxTotal);
    const minColored = p.vines ? 2 : 1;
    const maxNeutral = Math.min(2, Math.max(0, maxTotal - p.numPawns));

    const seg = (group: string, options: { value: string; label: string; active: boolean; disabled?: boolean }[]) =>
      `<div class="seg-group">${options
        .map(
          (o) =>
            `<button type="button" class="seg-btn ${o.active ? 'is-active' : ''}" data-gen-${group}="${o.value}" ${
              o.disabled ? 'disabled' : ''
            }>${o.label}</button>`
        )
        .join('')}</div>`;

    const modeSeg = seg('mode', [
      { value: 'classic', label: 'Classic', active: p.mode === 'classic' },
      { value: 'ice', label: 'Ice', active: p.mode === 'ice' },
    ]);

    const sizeSeg = seg(
      'size',
      [3, 4, 5, 6, 7].map((s) => ({ value: String(s), label: `${s}×${s}`, active: p.size === s }))
    );

    const gimmickDefs: { key: 'vines' | 'cracked' | 'pads' | 'currents' | 'boulder'; label: string }[] = [
      { key: 'vines', label: 'Vines' },
      { key: 'cracked', label: 'Bricks' },
      { key: 'pads', label: 'Pads' },
      { key: 'currents', label: 'Currents' },
      { key: 'boulder', label: 'Boulder' },
    ];
    const gimmicksDisabled = p.size < 4;
    const activeGimmickNames: string[] = [];
    if (p.vines) activeGimmickNames.push('Vine-linked pair');
    if (p.cracked) activeGimmickNames.push('Crumbling bricks');
    if (p.pads) activeGimmickNames.push('Sinking lily pads');
    if (p.currents) activeGimmickNames.push('Water currents');
    if (p.boulder) activeGimmickNames.push('Pushable boulder');
    const gimmicksHint = gimmicksDisabled
      ? 'Available on 4×4+ boards'
      : activeGimmickNames.length > 0
        ? activeGimmickNames.join(' + ')
        : 'Optional · Vines+Bricks or Currents+Boulder combine';
    const gimmicksPills = `<div class="gimmick-pills">${gimmickDefs
      .map((g) => {
        const active = Boolean(p[g.key]);
        return `<button type="button" class="gimmick-pill ${active ? 'is-active' : ''}" data-gen-gimmick="${g.key}" aria-pressed="${active}" ${
          gimmicksDisabled ? 'disabled' : ''
        }>${g.label}</button>`;
      })
      .join('')}</div>`;

    const pawnsSeg = seg(
      'pawns',
      [1, 2, 3, 4, 5].map((n) => ({
        value: String(n),
        label: String(n),
        active: p.numPawns === n,
        disabled: n < minColored || n > maxColored,
      }))
    );

    const colorsSeg = seg(
      'colors',
      [1, 2, 3, 4, 5].map((c) => ({
        value: String(c),
        label: String(c),
        active: p.numColors === c,
        disabled: c > p.numPawns,
      }))
    );

    const neutralSeg = seg(
      'neutral',
      [0, 1, 2].map((n) => ({
        value: String(n),
        label: String(n),
        active: p.numNeutral === n,
        disabled: n > maxNeutral,
      }))
    );

    const lengthSeg = seg('length', [
      { value: 'short', label: 'Short', active: p.lengthPreset === 'short' },
      { value: 'medium', label: 'Med', active: p.lengthPreset === 'medium' },
      { value: 'long', label: 'Long', active: p.lengthPreset === 'long' },
      { value: 'exact', label: 'Exact', active: p.lengthPreset === 'exact' },
    ]);

    const exactRow =
      p.lengthPreset === 'exact'
        ? `
          <div class="gen-row">
            <div>
              <div class="gen-label">Exact moves</div>
              <div class="gen-hint">3 to 24 optimal moves</div>
            </div>
            <div class="stepper">
              <button type="button" class="stepper-btn" data-exact-step="-1" ${p.exactLength <= 3 ? 'disabled' : ''}>−</button>
              <input
                type="number"
                class="stepper-input"
                data-exact-input
                min="3"
                max="24"
                value="${p.exactLength}"
                aria-label="Exact solution length"
              />
              <button type="button" class="stepper-btn" data-exact-step="1" ${p.exactLength >= 24 ? 'disabled' : ''}>+</button>
            </div>
          </div>
        `
        : '';

    const errHtml = this.customError ? `<p class="gen-error" data-gen-error></p>` : '';

    body.innerHTML = `
      <div class="gen-panel gen-panel-modal">
        <div class="gen-row">
          <div>
            <div class="gen-label">Movement</div>
            <div class="gen-hint">${p.mode === 'ice' ? 'Dots slide to walls or other dots' : 'Dots shift 1 cell together'}</div>
          </div>
          ${modeSeg}
        </div>
        <div class="gen-row">
          <div><div class="gen-label">Board size</div></div>
          ${sizeSeg}
        </div>
        <div class="gen-row gen-row-stack">
          <div>
            <div class="gen-label">Gimmicks</div>
            <div class="gen-hint">${gimmicksHint}</div>
          </div>
          ${gimmicksPills}
        </div>
        <div class="gen-row">
          <div><div class="gen-label">Colored dots</div></div>
          ${pawnsSeg}
        </div>
        <div class="gen-row">
          <div>
            <div class="gen-label">Colors</div>
            <div class="gen-hint">${p.numColors === 1 ? 'All same color' : p.numColors === p.numPawns ? 'All different colors' : `${p.numColors} color groups`}</div>
          </div>
          ${colorsSeg}
        </div>
        <div class="gen-row">
          <div>
            <div class="gen-label">Neutral dots (○)</div>
            <div class="gen-hint">Move with colored dots, no goal of their own</div>
          </div>
          ${neutralSeg}
        </div>
        <div class="gen-row">
          <div>
            <div class="gen-label">Solution length</div>
            <div class="gen-hint">${
              p.lengthPreset === 'short'
                ? '4–6 moves'
                : p.lengthPreset === 'medium'
                  ? '7–11 moves'
                  : p.lengthPreset === 'long'
                    ? '12–18 moves'
                    : `Target ${p.exactLength} moves`
            }</div>
          </div>
          ${lengthSeg}
        </div>
        ${exactRow}
        ${errHtml}
      </div>
    `;

    const errEl = body.querySelector<HTMLElement>('[data-gen-error]');
    if (errEl && this.customError) errEl.textContent = this.customError;

    const update = (patch: Partial<CustomGenParams>) => {
      this.customParams = normalizeCustomParams({ ...this.customParams, ...patch });
      this.customError = null;
      this.renderCustomModalBody();
    };

    body.querySelectorAll<HTMLButtonElement>('[data-gen-mode]').forEach((btn) => {
      btn.addEventListener('click', () => update({ mode: btn.dataset.genMode as GameMode }));
    });
    body.querySelectorAll<HTMLButtonElement>('[data-gen-size]').forEach((btn) => {
      btn.addEventListener('click', () => update({ size: Number(btn.dataset.genSize) }));
    });
    body.querySelectorAll<HTMLButtonElement>('[data-gen-gimmick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.genGimmick as 'vines' | 'cracked' | 'pads' | 'currents' | 'boulder';
        const turningOn = !this.customParams[key];
        if (!turningOn) {
          update({ [key]: false });
          return;
        }
        // Smart auto-swap: clear conflicting gimmick families while preserving compatible pairs.
        if (key === 'vines' || key === 'cracked') {
          update({ [key]: true, pads: false, currents: false, boulder: false });
        } else if (key === 'pads') {
          update({ pads: true, vines: false, cracked: false, currents: false, boulder: false });
        } else {
          update({ [key]: true, vines: false, cracked: false, pads: false });
        }
      });
    });
    body.querySelectorAll<HTMLButtonElement>('[data-gen-pawns]').forEach((btn) => {
      btn.addEventListener('click', () => update({ numPawns: Number(btn.dataset.genPawns) }));
    });
    body.querySelectorAll<HTMLButtonElement>('[data-gen-colors]').forEach((btn) => {
      btn.addEventListener('click', () => update({ numColors: Number(btn.dataset.genColors) }));
    });
    body.querySelectorAll<HTMLButtonElement>('[data-gen-neutral]').forEach((btn) => {
      btn.addEventListener('click', () => update({ numNeutral: Number(btn.dataset.genNeutral) }));
    });
    body.querySelectorAll<HTMLButtonElement>('[data-gen-length]').forEach((btn) => {
      btn.addEventListener('click', () => update({ lengthPreset: btn.dataset.genLength as LengthPreset }));
    });
    body.querySelectorAll<HTMLButtonElement>('[data-exact-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        update({ exactLength: this.customParams.exactLength + Number(btn.dataset.exactStep) });
      });
    });

    const exactInput = body.querySelector<HTMLInputElement>('[data-exact-input]');
    exactInput?.addEventListener('input', () => {
      const parsed = Number(exactInput.value);
      if (Number.isFinite(parsed) && parsed >= 3 && parsed <= 24) {
        this.customParams = normalizeCustomParams({ ...this.customParams, exactLength: parsed });
      }
    });
    exactInput?.addEventListener('change', () => {
      const parsed = Number(exactInput.value);
      if (Number.isFinite(parsed)) update({ exactLength: parsed });
    });
    exactInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const parsed = Number(exactInput.value);
        if (Number.isFinite(parsed)) {
          this.customParams = normalizeCustomParams({ ...this.customParams, exactLength: parsed });
        }
        this.requestCustomPuzzle();
      }
    });
  }

  // ---- Main Board-First Render ----

  private render(): void {
    this.clearWinTimer();
    this.clearDriftTimer();
    this.boardView?.destroy();
    const ctx = this.activePlayContext();
    if (!ctx) return;

    const kb = this.getKeyBindings();
    const isCustom = this.active.kind === 'custom';
    let bookBtnLabel = '';
    let pagerHtml = '';
    let ruleNote = '';
    let bestText = '—';
    let navHint = '[ ] prev/next level';

    if (this.active.kind === 'book') {
      const book = this.getBook(this.active.bookId);
      const level = this.getLevel(this.active.bookId, this.active.levelId);
      const primary = bookPrimaryBiome(book);
      bookBtnLabel = `${biomeName(primary)} · ${book.name}`;

      const prevDisabled = level.id <= 1 ? 'disabled' : '';
      const nextDisabled = level.id >= book.levels.length ? 'disabled' : '';
      pagerHtml = `
        <div class="pager">
          <button type="button" class="step-btn" data-prev-level ${prevDisabled} title="Previous level ([)" aria-label="Previous level">‹</button>
          <input type="number" class="puz-num" data-puz-num min="1" max="${book.levels.length}" value="${level.id}" inputmode="numeric" aria-label="Level number" />
          <span class="pager-total">/ ${book.levels.length}</span>
          <button type="button" class="step-btn" data-next-level ${nextDisabled} title="Next level (])" aria-label="Next level">›</button>
          <button type="button" class="text-btn browse-btn" data-open-browse aria-haspopup="dialog">Browse</button>
        </div>
      `;

      const prog = this.progress[levelKey(book.id, level.id)];
      bestText = prog ? `${prog.bestMoves} ${tierBadgeText(prog.tier)}` : '—';

      const hasNeutral = level.pawns.some((p) => p[0] < 0);
      const hasLinks = Boolean(level.links && level.links.length > 0);
      const hasCracked = Boolean(level.cracked && level.cracked.length > 0);
      const hasPads = Boolean(level.pads && level.pads.length > 0);
      const hasCurrents = Boolean(level.currents && level.currents.length > 0);
      const hasBoulders = Boolean(level.boulders && level.boulders.length > 0);
      if (hasLinks && hasCracked) {
        ruleNote = 'Linked dots · bricks break on impact';
      } else if (hasNeutral && hasCracked) {
        ruleNote = '○ has no goal · bricks break on impact';
      } else if (hasBoulders && hasCurrents) {
        ruleNote = 'Push boulders · currents drift dots & boulders';
      } else if (hasNeutral) {
        ruleNote = book.mode === 'ice' ? 'Dots slide · ○ has no goal' : '○ has no goal';
      } else if (hasLinks) {
        ruleNote = book.mode === 'ice' ? 'Dots slide · frozen pair moves as one' : 'Linked dots move as one';
      } else if (hasCracked) {
        ruleNote = book.mode === 'ice' ? 'Dots slide · bricks break on impact' : 'Crumbling bricks break on impact';
      } else if (hasPads) {
        ruleNote = book.mode === 'ice' ? 'Dots slide · pads sink when left' : 'Lily pads sink when left';
      } else if (hasCurrents) {
        ruleNote = book.mode === 'ice' ? 'Dots slide · currents drift 1 cell' : 'Currents drift resting dots 1 cell';
      } else if (hasBoulders) {
        ruleNote = book.mode === 'ice' ? 'Dots slide · shove boulders 1 cell' : 'Push boulders 1 cell into open space';
      } else if (book.mode === 'ice') {
        ruleNote = 'Dots slide to walls';
      }
    } else if (this.customPuzzle) {
      const p = this.customParams;
      bookBtnLabel = `Custom #${this.customCounter}`;
      pagerHtml = `
        <div class="pager">
          <button type="button" class="text-btn" data-custom-reroll title="Generate another (])">New</button>
          <button type="button" class="text-btn" data-open-custom>Recipe</button>
        </div>
      `;
      bestText = this.customBest ? `${this.customBest.bestMoves} ${tierBadgeText(this.customBest.tier)}` : '—';
      const gimmickTags = [
        p.vines ? 'Vines' : '',
        p.cracked ? 'Bricks' : '',
        p.pads ? 'Pads' : '',
        p.currents ? 'Currents' : '',
        p.boulder ? 'Boulder' : '',
      ].filter(Boolean);
      const parts = [
        ctx.mode === 'ice' ? 'Ice' : 'Classic',
        `${ctx.level.size}×${ctx.level.size}`,
        `${p.numPawns} dot${p.numPawns === 1 ? '' : 's'}`,
        p.numNeutral > 0 ? `+ ${p.numNeutral} ○` : '',
        gimmickTags.join(' + '),
        !this.customPuzzle.exactMatch ? 'closest length' : '',
      ].filter(Boolean);
      ruleNote = parts.join(' · ');
      navHint = '] new puzzle';
    }

    this.root.innerHTML = `
      <div class="shell shell-play">
        <header class="topbar">
          <h1>SHIFT</h1>
          <button type="button" class="text-btn" data-open-settings aria-haspopup="dialog">Settings</button>
        </header>

        <nav class="nav-bar" aria-label="Book and puzzle navigation">
          <button type="button" class="book-btn" data-open-books aria-haspopup="dialog" aria-label="Choose a biome">
            <span class="book-btn-name">${bookBtnLabel}</span>
            <span class="book-btn-caret" aria-hidden="true">▾</span>
          </button>
          ${pagerHtml}
        </nav>

        <section class="hud-bar">
          <div class="hud-metric">
            <span class="hud-label">Moves</span>
            <span class="hud-value" data-hud-moves>0</span>
          </div>
          ${ruleNote ? `<div class="hud-rule">${ruleNote}</div>` : ''}
          <div class="hud-metric hud-right">
            <span class="hud-label">Best</span>
            <span class="hud-value hud-best" data-hud-best>${bestText}</span>
          </div>
        </section>

        <main class="stage-wrap">
          <div class="board-mount" data-board-mount></div>
          <div class="win-overlay" data-win-overlay aria-hidden="true"></div>
        </main>

        <footer class="controls-bar">
          <button type="button" class="ctrl-btn" data-ctrl="undo" title="${this.settings.vimMode ? 'Undo (u)' : 'Undo (U or Z)'}">Undo ${this.keyTag(kb.undo)}</button>
          <button type="button" class="ctrl-btn" data-ctrl="redo" title="Redo (${kb.redo})">Redo ${this.keyTag(kb.redo)}</button>
          <button type="button" class="ctrl-btn" data-ctrl="restart" title="${this.settings.vimMode ? 'Reset (x or 0)' : 'Reset (R)'}">Reset ${this.keyTag(kb.reset)}</button>
          <button type="button" class="ctrl-btn ctrl-hint" data-ctrl="hint" title="Optimal Hint (${kb.hint})">Hint ${this.keyTag(kb.hint)}</button>
        </footer>

        <p class="kbd-hint" data-kbd-hint>${kb.moveDesc} or swipe · ${navHint}</p>
      </div>
      ${this.renderSettingsModal()}
      ${this.renderBookPickerModalShell()}
      ${this.renderBrowseModalShell()}
      ${this.renderCustomModalShell()}
    `;

    const mount = this.root.querySelector<HTMLElement>('[data-board-mount]')!;
    this.boardView = new BoardView();
    this.boardView.setColorBlind(this.settings.colorBlind);
    this.boardView.mountLevel(
      ctx.level,
      this.currentPawns(),
      ctx.mode,
      ctx.biomes,
      this.currentCracked(),
      this.currentPads(),
      this.currentBoulders()
    );
    mount.appendChild(this.boardView.root);

    // Nav bindings
    this.root.querySelector('[data-open-settings]')?.addEventListener('click', () => this.openModal('settings'));
    this.root.querySelector('[data-open-books]')?.addEventListener('click', () => {
      this.pickerBiome = null;
      this.openModal('books');
    });
    this.root.querySelector('[data-open-browse]')?.addEventListener('click', () => this.openModal('browse'));
    this.root.querySelector('[data-open-custom]')?.addEventListener('click', () => this.openModal('custom'));
    this.root.querySelector('[data-generate-custom]')?.addEventListener('click', () => this.requestCustomPuzzle());

    if (!isCustom && this.active.kind === 'book') {
      const { bookId, levelId } = this.active;
      const book = this.getBook(bookId);
      this.root.querySelector('[data-prev-level]')?.addEventListener('click', () => {
        if (levelId > 1) this.startLevel(bookId, levelId - 1, 'replace');
      });
      this.root.querySelector('[data-next-level]')?.addEventListener('click', () => {
        if (levelId < book.levels.length) this.startLevel(bookId, levelId + 1, 'replace');
      });
      const numInput = this.root.querySelector<HTMLInputElement>('[data-puz-num]');
      const commitJump = () => {
        if (!numInput) return;
        const n = Math.round(Number(numInput.value));
        if (Number.isFinite(n) && n >= 1 && n <= book.levels.length) {
          if (n !== levelId) this.startLevel(bookId, n, 'replace');
          else numInput.value = String(levelId);
        } else {
          numInput.value = String(levelId);
        }
      };
      numInput?.addEventListener('change', commitJump);
      numInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitJump();
          numInput.blur();
        }
      });
    } else {
      this.root.querySelector('[data-custom-reroll]')?.addEventListener('click', () => this.requestCustomPuzzle());
    }

    // Play controls
    this.root.querySelector('[data-ctrl="undo"]')?.addEventListener('click', () => this.undo());
    this.root.querySelector('[data-ctrl="redo"]')?.addEventListener('click', () => this.redo());
    this.root.querySelector('[data-ctrl="restart"]')?.addEventListener('click', () => this.restart());
    this.root.querySelector('[data-ctrl="hint"]')?.addEventListener('click', () => this.triggerHint());

    // Modal close & settings bindings
    this.root.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => this.closeModals());
    });
    this.root.querySelectorAll<HTMLElement>('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) this.closeModals();
      });
    });
    this.root.querySelector('[data-toggle="sound"]')?.addEventListener('click', () => this.toggleMute());
    this.root.querySelector('[data-toggle="haptics"]')?.addEventListener('click', () => this.toggleHaptics());
    this.root.querySelector('[data-toggle="colorblind"]')?.addEventListener('click', () => this.toggleColorBlind());
    this.root.querySelector('[data-toggle="vim"]')?.addEventListener('click', () => this.toggleVimMode());
    this.root.querySelectorAll<HTMLButtonElement>('[data-theme-opt]').forEach((btn) => {
      btn.addEventListener('click', () => this.setTheme(btn.dataset.themeOpt as ThemeMode));
    });

    this.syncInPlayClass();
    this.updatePlayHud();
  }

  private updatePlayHud(): void {
    const moves = this.historyIndex;
    const movesEl = this.root.querySelector('[data-hud-moves]');
    if (movesEl) movesEl.textContent = String(moves);

    const prog =
      this.active.kind === 'book'
        ? this.progress[levelKey(this.active.bookId, this.active.levelId)]
        : this.customBest;
    const bestEl = this.root.querySelector('[data-hud-best]');
    if (bestEl) {
      bestEl.textContent = prog ? `${prog.bestMoves} ${tierBadgeText(prog.tier)}` : '—';
    }

    const undoBtn = this.root.querySelector<HTMLButtonElement>('[data-ctrl="undo"]');
    const redoBtn = this.root.querySelector<HTMLButtonElement>('[data-ctrl="redo"]');
    const resetBtn = this.root.querySelector<HTMLButtonElement>('[data-ctrl="restart"]');
    const hintBtn = this.root.querySelector<HTMLButtonElement>('[data-ctrl="hint"]');
    if (undoBtn) undoBtn.disabled = this.historyIndex === 0;
    if (redoBtn) redoBtn.disabled = this.historyIndex >= this.history.length - 1 || this.solvedThisRun;
    if (resetBtn) resetBtn.disabled = this.historyIndex === 0;
    if (hintBtn) hintBtn.disabled = this.solvedThisRun;
  }

  private showWinOverlay(): void {
    const ctx = this.activePlayContext();
    if (!ctx) return;
    const overlay = this.root.querySelector<HTMLElement>('[data-win-overlay]');
    if (!overlay) return;

    const moves = this.historyIndex;
    const isPerfect = this.lastWinTier === 'trophies';
    const badge = tierBadgeText(this.lastWinTier);
    const headline = tierLabel(this.lastWinTier);
    const nextGoal = nextTierPrompt(this.lastWinTier, ctx.level.opt);
    const kb = this.getKeyBindings();
    const isCustom = this.active.kind === 'custom';

    overlay.innerHTML = `
      <div class="win-card">
        <div class="win-badge">${badge}</div>
        <h3 class="win-title">${headline}</h3>
        <p class="win-sub">Solved in ${moves} move${moves === 1 ? '' : 's'}${this.lastWinNewBest ? ' · New best' : ''}</p>
        ${nextGoal ? `<p class="win-next-goal">${nextGoal}</p>` : ''}
        <div class="win-actions">
          <button type="button" class="btn-secondary" data-win-replay>${isPerfect ? 'Replay' : 'Retry'} ${this.keyTag(kb.retry)}</button>
          <button type="button" class="btn-primary" data-win-next ${this.customGenerating ? 'disabled' : ''}>${isCustom ? 'New Puzzle' : 'Next Level'} ${this.keyTag(kb.next)}</button>
        </div>
      </div>
    `;
    overlay.classList.add('visible');
    overlay.setAttribute('aria-hidden', 'false');

    overlay.querySelector('[data-win-replay]')?.addEventListener('click', () => this.restart());
    overlay.querySelector('[data-win-next]')?.addEventListener('click', () => this.nextLevel());
  }

  private hideWinOverlay(): void {
    const overlay = this.root.querySelector<HTMLElement>('[data-win-overlay]');
    if (!overlay) return;
    overlay.classList.remove('visible');
    overlay.setAttribute('aria-hidden', 'true');
  }
}

const appRoot = document.getElementById('app');
if (appRoot) {
  new ShiftApp(appRoot);
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js', { scope: './' });
  });
}
