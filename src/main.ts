import rawClassicCampaign from './data/books.json';
import rawForestCampaign from './data/forest_books.json';
import rawIceCampaign from './data/ice_books.json';
import rawVolcanoCampaign from './data/volcano_books.json';
import { sound } from './engine/audio';
import { computeOptimalHint, createInitialPawns, isSolved, stepLevel } from './engine/game';
import { generateCustomLevel, maxTotalPawnsForSize, normalizeCustomParams } from './engine/generator';
import type { GeneratorRequest, GeneratorResponse } from './engine/generator.worker';
import { haptics } from './engine/haptics';
import { evaluateTier, isBetterTier, nextTierPrompt, tierBadgeText, tierLabel } from './engine/scoring';
import {
  levelKey,
  loadProgress,
  loadSettings,
  recordSolve,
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

const classicBooks: BookData[] = (rawClassicCampaign as unknown as CampaignData).books;
const iceBooks: BookData[] = (rawIceCampaign as unknown as CampaignData).books;
const forestBooks: BookData[] = (rawForestCampaign as unknown as CampaignData).books;
const volcanoBooks: BookData[] = (rawVolcanoCampaign as unknown as CampaignData).books;
const allBooks: BookData[] = [...classicBooks, ...iceBooks, ...forestBooks, ...volcanoBooks];

type HomeTab = Biome | 'custom';

interface HistorySnapshot {
  pawns: PawnState[];
  cracked: number[];
}

type ViewMode =
  | { kind: 'books' }
  | { kind: 'levels'; bookId: number }
  | { kind: 'play'; bookId: number; levelId: number }
  | { kind: 'playCustom' };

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
  private view: ViewMode = { kind: 'books' };
  private activeTab: HomeTab = 'classic';
  private settingsOpen = false;
  private progress: ProgressMap = loadProgress();
  private settings: SettingsState = loadSettings();

  private history: HistorySnapshot[] = [];
  private historyIndex = 0;
  private solvedThisRun = false;
  private lastWinTier: RewardTier = 'none';
  private lastWinNewBest = false;
  private boardView: BoardView | null = null;
  private hintBusy = false;
  private winTimer: number | null = null;
  private lastPlayedLevelByBook = new Map<number, number>();

  // Custom generator state
  private customParams: CustomGenParams = {
    mode: 'classic',
    size: 4,
    numPawns: 3,
    numColors: 3,
    numNeutral: 0,
    lengthPreset: 'medium',
    exactLength: 10,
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
      this.settingsOpen = false;
      this.restoreFromHash();
    });
    this.restoreFromHash();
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
      return {
        params: normalizeCustomParams(parsed.params),
        puzzle: parsed.puzzle,
        counter: typeof parsed.counter === 'number' && parsed.counter > 0 ? parsed.counter : 1,
        best: parsed.best ?? null,
      };
    } catch {
      return null;
    }
  }

  private currentRouteHash(): string {
    if (this.view.kind === 'play') {
      return `#/book/${this.view.bookId}/level/${this.view.levelId}`;
    }
    if (this.view.kind === 'levels') {
      return `#/book/${this.view.bookId}`;
    }
    if (this.view.kind === 'playCustom') {
      return '#/custom/play';
    }
    if (this.activeTab === 'ice') return '#/ice';
    if (this.activeTab === 'forest') return '#/forest';
    if (this.activeTab === 'volcano') return '#/volcano';
    if (this.activeTab === 'custom') return '#/custom';
    return '#/';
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
      // Ignore history API restrictions in non-standard contexts
    }
  }

  private restoreFromHash(): void {
    const hash = window.location.hash || '#/';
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
        this.view = { kind: 'levels', bookId };
        this.render();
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
        this.view = { kind: 'playCustom' };
        this.history = [this.initialSnapshot(saved.puzzle.level)];
        this.historyIndex = 0;
        this.solvedThisRun = false;
        this.lastWinTier = 'none';
        this.lastWinNewBest = false;
        this.render();
        return;
      }
      this.activeTab = 'custom';
      this.view = { kind: 'books' };
      this.syncUrl('replace');
      this.render();
      return;
    }

    if (hash === '#/ice') {
      this.activeTab = 'ice';
    } else if (hash === '#/forest') {
      this.activeTab = 'forest';
    } else if (hash === '#/volcano') {
      this.activeTab = 'volcano';
    } else if (hash === '#/custom') {
      this.activeTab = 'custom';
    } else {
      this.activeTab = 'classic';
    }
    this.view = { kind: 'books' };
    this.render();
  }

  private bindGlobalSwipe(): void {
    let startX = 0;
    let startY = 0;
    let activeId: number | null = null;
    let fired = false;

    window.addEventListener('pointerdown', (e) => {
      if (!this.isPlayView() || this.settingsOpen || this.solvedThisRun) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (
        e.target instanceof Element &&
        e.target.closest('button, input, select, textarea, a, [data-settings-modal], [data-win-overlay]')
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
      if (!this.isPlayView() || this.settingsOpen || this.solvedThisRun) {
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

  private isPlayView(): boolean {
    return this.view.kind === 'play' || this.view.kind === 'playCustom';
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
    return allBooks.find((b) => b.id === bookId) ?? classicBooks[0];
  }

  private getBookBiome(book: BookData): Biome {
    return book.biome ?? book.mode;
  }

  private getBooksForBiome(biome: Biome): BookData[] {
    switch (biome) {
      case 'ice':
        return iceBooks;
      case 'forest':
        return forestBooks;
      case 'volcano':
        return volcanoBooks;
      default:
        return classicBooks;
    }
  }

  private getLevel(bookId: number, levelId: number): LevelData {
    const book = this.getBook(bookId);
    return book.levels.find((l) => l.id === levelId) ?? book.levels[0];
  }

  private initialSnapshot(level: LevelData): HistorySnapshot {
    return {
      pawns: createInitialPawns(level),
      cracked: level.cracked ? level.cracked.slice() : [],
    };
  }

  private activePlayContext(): { level: LevelData; mode: GameMode; biome: Biome } | null {
    if (this.view.kind === 'play') {
      const book = this.getBook(this.view.bookId);
      const level = this.getLevel(this.view.bookId, this.view.levelId);
      return { level, mode: book.mode, biome: this.getBookBiome(book) };
    }
    if (this.view.kind === 'playCustom' && this.customPuzzle) {
      return { level: this.customPuzzle.level, mode: this.customPuzzle.mode, biome: this.customPuzzle.mode };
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

  private cancelPendingGeneration(): void {
    this.genRequestId++;
    this.customGenerating = false;
  }

  private startLevel(bookId: number, levelId: number, historyMode: 'push' | 'replace' | 'none' = 'push'): void {
    this.clearWinTimer();
    this.settingsOpen = false;
    this.lastPlayedLevelByBook.set(bookId, levelId);
    const level = this.getLevel(bookId, levelId);
    this.view = { kind: 'play', bookId, levelId };
    this.history = [this.initialSnapshot(level)];
    this.historyIndex = 0;
    this.solvedThisRun = false;
    this.lastWinTier = 'none';
    this.lastWinNewBest = false;
    if (historyMode !== 'none') this.syncUrl(historyMode);
    this.render();
  }

  private startCustomPuzzle(result: CustomGenResult, historyMode: 'push' | 'replace' = 'push'): void {
    this.clearWinTimer();
    this.settingsOpen = false;
    this.customPuzzle = result;
    this.customCounter++;
    this.customBest = null;
    this.customError = null;
    this.view = { kind: 'playCustom' };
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
          this.startCustomPuzzle(result, this.view.kind === 'playCustom' ? 'replace' : 'push');
        } else {
          this.customError = error ?? 'Could not generate a puzzle.';
          this.render();
        }
      });
      this.genWorker.addEventListener('error', () => {
        // Fallback cleanly to synchronous generation if worker fails to load.
        this.genWorker?.terminate();
        this.genWorker = null;
        if (this.customGenerating) {
          this.customGenerating = false;
          try {
            const result = generateCustomLevel(this.customParams);
            this.startCustomPuzzle(result, this.view.kind === 'playCustom' ? 'replace' : 'push');
          } catch (err) {
            this.customError = err instanceof Error ? err.message : 'Could not generate a puzzle.';
            this.render();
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

    // Synchronous fallback when Web Workers are unavailable.
    window.setTimeout(() => {
      if (reqId !== this.genRequestId) return;
      this.customGenerating = false;
      try {
        const result = generateCustomLevel(this.customParams);
        this.startCustomPuzzle(result, this.view.kind === 'playCustom' ? 'replace' : 'push');
      } catch (err) {
        this.customError = err instanceof Error ? err.message : 'Could not generate a puzzle.';
        this.render();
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
    if (winNextBtn && this.view.kind === 'playCustom') {
      winNextBtn.disabled = this.customGenerating;
    }
  }

  private currentPawns(): PawnState[] {
    return this.history[this.historyIndex].pawns;
  }

  private currentCracked(): number[] {
    return this.history[this.historyIndex].cracked;
  }

  private completeSolve(level: LevelData, mode: GameMode, biome: Biome): void {
    if (!this.isPlayView()) return;
    const moves = this.historyIndex;
    const tier = evaluateTier(moves, level.opt);
    let isNewBest = false;

    if (this.view.kind === 'play') {
      const res = recordSolve(this.progress, this.view.bookId, this.view.levelId, moves, tier);
      this.progress = res.updated;
      isNewBest = res.isNewBest;
    } else if (this.view.kind === 'playCustom') {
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
    sound.playWin(tier === 'trophies', biome);
    haptics.win(tier === 'trophies');
    this.updatePlayHud();
    this.clearWinTimer();
    const overlayDelay = mode === 'ice' ? 280 : 240;
    this.winTimer = window.setTimeout(() => {
      this.winTimer = null;
      this.showWinOverlay();
    }, overlayDelay);
  }

  private applyMove(dir: Direction): void {
    if (!this.isPlayView() || this.solvedThisRun || this.settingsOpen) return;
    const ctx = this.activePlayContext();
    if (!ctx) return;
    const pawns = this.currentPawns();
    const cracked = this.currentCracked();
    const outcome = stepLevel(ctx.level, pawns, dir, ctx.mode, cracked);
    this.boardView?.clearHint();

    if (!outcome.changed) {
      sound.playBlocked(ctx.biome);
      haptics.blocked();
      this.boardView?.updatePawns(pawns, outcome.blockedIds, dir, 0);
      return;
    }

    const nextCracked = outcome.nextCracked ?? cracked;
    this.history = this.history.slice(0, this.historyIndex + 1);
    this.history.push({ pawns: outcome.nextPawns, cracked: nextCracked });
    this.historyIndex++;

    this.boardView?.updatePawns(outcome.nextPawns, outcome.blockedIds, dir, outcome.maxSlideCells);
    if (outcome.brokenCracked && outcome.brokenCracked.length > 0) {
      this.boardView?.updateCracked(nextCracked, outcome.brokenCracked);
    }

    if (outcome.solved) {
      if (outcome.brokenCracked && outcome.brokenCracked.length > 0) {
        sound.playShatter();
      }
      this.completeSolve(ctx.level, ctx.mode, ctx.biome);
    } else {
      const newlySeated = outcome.newlySeatedIds.length > 0;
      const shattered = Boolean(outcome.brokenCracked && outcome.brokenCracked.length > 0);
      if (shattered) {
        sound.playShatter();
        haptics.shatter();
      } else {
        sound.playMove(this.historyIndex - 1, newlySeated, ctx.biome);
        if (newlySeated) haptics.seated();
      }
      this.updatePlayHud();
    }
  }

  private undo(): void {
    if (!this.isPlayView() || this.historyIndex === 0) return;
    const ctx = this.activePlayContext();
    this.clearWinTimer();
    if (this.solvedThisRun) {
      this.solvedThisRun = false;
      this.hideWinOverlay();
    }
    this.historyIndex--;
    sound.playUndo(ctx?.biome ?? 'classic');
    this.boardView?.clearHint();
    this.boardView?.updatePawns(this.currentPawns(), [], null);
    this.boardView?.updateCracked(this.currentCracked());
    this.updatePlayHud();
  }

  private redo(): void {
    if (!this.isPlayView() || this.historyIndex >= this.history.length - 1 || this.solvedThisRun) return;
    const ctx = this.activePlayContext();
    if (!ctx) return;
    const prevCracked = this.currentCracked();
    this.historyIndex++;
    const nextCracked = this.currentCracked();
    const broken = prevCracked.filter((c) => !nextCracked.includes(c));
    this.boardView?.clearHint();
    this.boardView?.updatePawns(this.currentPawns(), [], null);
    this.boardView?.updateCracked(nextCracked, broken);
    if (isSolved(ctx.level, this.currentPawns())) {
      this.completeSolve(ctx.level, ctx.mode, ctx.biome);
    } else {
      if (broken.length > 0) sound.playShatter();
      else sound.playMove(this.historyIndex - 1, false, ctx.biome);
      this.updatePlayHud();
    }
  }

  private restart(): void {
    const ctx = this.activePlayContext();
    if (!ctx) return;
    this.clearWinTimer();
    this.history = [this.initialSnapshot(ctx.level)];
    this.historyIndex = 0;
    this.solvedThisRun = false;
    this.hideWinOverlay();
    sound.playUndo(ctx.biome);
    this.boardView?.clearHint();
    this.boardView?.updatePawns(this.currentPawns(), [], null);
    this.boardView?.updateCracked(this.currentCracked());
    this.updatePlayHud();
  }

  private triggerHint(): void {
    if (!this.isPlayView() || this.solvedThisRun || this.hintBusy) return;
    const ctx = this.activePlayContext();
    if (!ctx) return;
    this.hintBusy = true;
    let dir: Direction | null = null;
    if (this.historyIndex === 0 && ctx.level.solution.length > 0) {
      dir = ctx.level.solution[0] as Direction;
    } else {
      dir = computeOptimalHint(ctx.level, this.currentPawns(), ctx.mode, 80000, this.currentCracked());
    }
    this.hintBusy = false;
    if (dir) {
      this.boardView?.showHint(dir);
    }
  }

  private nextLevel(): void {
    if (this.view.kind === 'playCustom') {
      this.requestCustomPuzzle();
      return;
    }
    if (this.view.kind !== 'play') return;
    const book = this.getBook(this.view.bookId);
    const biomeBooks = this.getBooksForBiome(this.getBookBiome(book));
    const bookIdx = biomeBooks.findIndex((b) => b.id === book.id);
    if (this.view.levelId < book.levels.length) {
      this.startLevel(this.view.bookId, this.view.levelId + 1, 'replace');
    } else if (bookIdx >= 0 && bookIdx + 1 < biomeBooks.length) {
      this.startLevel(biomeBooks[bookIdx + 1].id, 1, 'replace');
    } else {
      this.view = { kind: 'levels', bookId: this.view.bookId };
      this.syncUrl('replace');
      this.render();
    }
  }

  private setSettingsOpen(open: boolean): void {
    this.settingsOpen = open;
    const modal = this.root.querySelector<HTMLElement>('[data-settings-modal]');
    if (!modal) return;
    modal.classList.toggle('visible', open);
    modal.setAttribute('aria-hidden', String(!open));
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
    if (!this.isPlayView()) return;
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
      const navPart = this.view.kind === 'playCustom' ? '] new puzzle' : '[ ] prev/next level';
      kbdHint.textContent = `${kb.moveDesc} or swipe · ${navPart} · Esc back`;
    }
    if (this.solvedThisRun && this.winTimer === null) {
      this.showWinOverlay();
    }
  }

  private bindKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.settingsOpen) {
          this.setSettingsOpen(false);
          return;
        }
        if (this.view.kind === 'play') {
          this.view = { kind: 'levels', bookId: this.view.bookId };
          this.syncUrl('replace');
          this.render();
        } else if (this.view.kind === 'playCustom') {
          this.cancelPendingGeneration();
          this.activeTab = 'custom';
          this.view = { kind: 'books' };
          this.syncUrl('replace');
          this.render();
        } else if (this.view.kind === 'levels') {
          this.view = { kind: 'books' };
          this.syncUrl('replace');
          this.render();
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }

      if (this.settingsOpen || !this.isPlayView()) return;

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
        if (this.view.kind === 'play' && this.view.levelId > 1) {
          this.startLevel(this.view.bookId, this.view.levelId - 1, 'replace');
        }
        return;
      }
      if (e.key === ']') {
        if (this.view.kind === 'play') {
          const book = this.getBook(this.view.bookId);
          if (this.view.levelId < book.levels.length) this.startLevel(this.view.bookId, this.view.levelId + 1, 'replace');
        } else if (this.view.kind === 'playCustom') {
          this.requestCustomPuzzle();
        }
        return;
      }

      // Arrow keys always work in both Standard and Vim mode.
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

  private renderSettingsButton(): string {
    return `<button class="text-btn" data-open-settings>Settings</button>`;
  }

  private renderSettingsModal(): string {
    const soundOn = !this.settings.muted;
    const hapticsOn = this.settings.haptics;
    const cbOn = this.settings.colorBlind;
    const vimOn = this.settings.vimMode;
    const theme = this.settings.theme;
    return `
      <div class="modal-backdrop ${this.settingsOpen ? 'visible' : ''}" data-settings-modal aria-hidden="${!this.settingsOpen}">
        <div class="modal-card" role="dialog" aria-modal="true" aria-label="Settings">
          <div class="modal-header">
            <h3>Settings</h3>
            <button class="text-btn" data-close-settings>Done</button>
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
              <div class="setting-desc">Play chimes on moves and puzzle solves.</div>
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

  private render(): void {
    this.clearWinTimer();
    this.boardView?.destroy();
    document.documentElement.classList.toggle('in-play', this.isPlayView());
    if (this.view.kind === 'books') {
      this.boardView = null;
      this.renderHomeView();
    } else if (this.view.kind === 'levels') {
      this.boardView = null;
      this.renderLevelsView(this.view.bookId);
    } else if (this.view.kind === 'play') {
      this.renderPlayView(this.view.bookId, this.view.levelId);
    } else {
      this.renderCustomPlayView();
    }
  }

  private renderCustomBody(): string {
    const p = normalizeCustomParams(this.customParams);
    this.customParams = p;
    const maxTotal = maxTotalPawnsForSize(p.size);
    const maxColored = Math.min(5, maxTotal);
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

    const pawnsSeg = seg(
      'pawns',
      [1, 2, 3, 4, 5].map((n) => ({
        value: String(n),
        label: String(n),
        active: p.numPawns === n,
        disabled: n > maxColored,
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

    return `
      <main class="gen-panel">
        <div class="gen-row">
          <div>
            <div class="gen-label">Movement</div>
            <div class="gen-hint">${p.mode === 'ice' ? 'Dots slide to walls or other dots' : 'Dots shift 1 cell together'}</div>
          </div>
          ${modeSeg}
        </div>
        <div class="gen-row">
          <div>
            <div class="gen-label">Board size</div>
          </div>
          ${sizeSeg}
        </div>
        <div class="gen-row">
          <div>
            <div class="gen-label">Colored dots</div>
          </div>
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
        <div class="gen-footer">
          <button type="button" class="btn-primary gen-submit" data-generate-custom ${this.customGenerating ? 'disabled' : ''}>
            ${this.customGenerating ? 'Generating…' : 'Generate Puzzle'}
          </button>
        </div>
      </main>
    `;
  }

  private renderHomeView(): void {
    const tab = this.activeTab;
    const tagline =
      tab === 'ice'
        ? 'Dots slide until blocked by a wall, edge, or another dot.'
        : tab === 'forest'
          ? 'Vine-linked dots move together as one rigid piece.'
          : tab === 'volcano'
            ? 'Cracked obsidian stops a dot once, then shatters.'
            : tab === 'custom'
              ? 'Build a fresh puzzle on the fly with exact optimal hints.'
              : 'All dots move 1 step together unless blocked.';

    let bodyHtml = '';
    if (tab === 'custom') {
      bodyHtml = this.renderCustomBody();
    } else {
      const books = this.getBooksForBiome(tab);
      const totalLevels = books.reduce((s, b) => s + b.levels.length, 0);
      let totalCleared = 0;
      let totalTrophies = 0;
      let totalStars = 0;
      for (const b of books) {
        const st = this.bookStats(b);
        totalCleared += st.cleared;
        totalTrophies += st.trophies;
        totalStars += st.stars;
      }

      const rows = books
        .map((book, idx) => {
          const st = this.bookStats(book);
          const trophyStr = st.trophies > 0 ? `<span class="book-trophies">🏆 ${st.trophies}</span>` : '';
          const subHtml = book.subtitle ? `<div class="book-sub">${book.subtitle}</div>` : '';
          return `
            <button class="book-row" data-open-book="${book.id}">
              <div class="book-row-main">
                <div class="book-title">${idx + 1}. ${book.name}</div>
                ${subHtml}
              </div>
              <div class="book-row-right">
                ${trophyStr}
                <span class="book-count">${st.cleared}/${book.levels.length}</span>
              </div>
            </button>
          `;
        })
        .join('');

      bodyHtml = `
        <div class="summary-line">
          <span><strong>${totalCleared}</strong> / ${totalLevels} solved</span>
          <span>·</span>
          <span>🏆 <strong>${totalTrophies}</strong> perfect</span>
          <span>·</span>
          <span>★ <strong>${totalStars}</strong> / ${totalLevels * 3}</span>
        </div>
        <main class="book-list">${rows}</main>
      `;
    }

    this.root.innerHTML = `
      <div class="shell shell-wide">
        <header class="topbar">
          <div>
            <h1>SHIFT</h1>
            <p class="tagline">${tagline}</p>
          </div>
          ${this.renderSettingsButton()}
        </header>

        <nav class="mode-tabs" role="tablist" aria-label="Game biome">
          <button class="mode-tab ${tab === 'classic' ? 'is-active' : ''}" data-tab="classic" role="tab" aria-selected="${tab === 'classic'}">
            Classic <span class="tab-count">${classicBooks.length}</span>
          </button>
          <button class="mode-tab ${tab === 'ice' ? 'is-active' : ''}" data-tab="ice" role="tab" aria-selected="${tab === 'ice'}">
            Ice <span class="tab-count">${iceBooks.length}</span>
          </button>
          <button class="mode-tab ${tab === 'forest' ? 'is-active' : ''}" data-tab="forest" role="tab" aria-selected="${tab === 'forest'}">
            Forest <span class="tab-count">${forestBooks.length}</span>
          </button>
          <button class="mode-tab ${tab === 'volcano' ? 'is-active' : ''}" data-tab="volcano" role="tab" aria-selected="${tab === 'volcano'}">
            Volcano <span class="tab-count">${volcanoBooks.length}</span>
          </button>
          <button class="mode-tab ${tab === 'custom' ? 'is-active' : ''}" data-tab="custom" role="tab" aria-selected="${tab === 'custom'}">
            Custom
          </button>
        </nav>

        ${bodyHtml}
      </div>
      ${this.renderSettingsModal()}
    `;

    this.bindSettingsControls();
    this.root.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.dataset.tab as HomeTab;
        if (nextTab !== this.activeTab) {
          this.cancelPendingGeneration();
          this.activeTab = nextTab;
          this.customError = null;
          this.syncUrl('replace');
          this.render();
        }
      });
    });

    if (tab === 'custom') {
      const errEl = this.root.querySelector<HTMLElement>('[data-gen-error]');
      if (errEl && this.customError) errEl.textContent = this.customError;
      this.bindCustomControls();
    } else {
      this.root.querySelectorAll<HTMLButtonElement>('[data-open-book]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.cancelPendingGeneration();
          this.view = { kind: 'levels', bookId: Number(btn.dataset.openBook) };
          this.syncUrl('push');
          this.render();
        });
      });
    }
  }

  private bindCustomControls(): void {
    const updateAndRender = (patch: Partial<CustomGenParams>) => {
      this.customParams = normalizeCustomParams({ ...this.customParams, ...patch });
      this.customError = null;
      this.render();
    };

    this.root.querySelectorAll<HTMLButtonElement>('[data-gen-mode]').forEach((btn) => {
      btn.addEventListener('click', () => updateAndRender({ mode: btn.dataset.genMode as GameMode }));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-gen-size]').forEach((btn) => {
      btn.addEventListener('click', () => updateAndRender({ size: Number(btn.dataset.genSize) }));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-gen-pawns]').forEach((btn) => {
      btn.addEventListener('click', () => updateAndRender({ numPawns: Number(btn.dataset.genPawns) }));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-gen-colors]').forEach((btn) => {
      btn.addEventListener('click', () => updateAndRender({ numColors: Number(btn.dataset.genColors) }));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-gen-neutral]').forEach((btn) => {
      btn.addEventListener('click', () => updateAndRender({ numNeutral: Number(btn.dataset.genNeutral) }));
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-gen-length]').forEach((btn) => {
      btn.addEventListener('click', () =>
        updateAndRender({ lengthPreset: btn.dataset.genLength as LengthPreset })
      );
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-exact-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const delta = Number(btn.dataset.exactStep);
        updateAndRender({ exactLength: this.customParams.exactLength + delta });
      });
    });
    const exactInput = this.root.querySelector<HTMLInputElement>('[data-exact-input]');
    exactInput?.addEventListener('input', () => {
      const parsed = Number(exactInput.value);
      if (Number.isFinite(parsed) && parsed >= 3 && parsed <= 24) {
        this.customParams = normalizeCustomParams({ ...this.customParams, exactLength: parsed });
      }
    });
    exactInput?.addEventListener('change', () => {
      const parsed = Number(exactInput.value);
      if (Number.isFinite(parsed)) {
        updateAndRender({ exactLength: parsed });
      }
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

    this.root.querySelector('[data-generate-custom]')?.addEventListener('click', () => {
      this.requestCustomPuzzle();
    });
  }

  private biomeTitlePrefix(biome: Biome): string {
    switch (biome) {
      case 'ice':
        return 'Ice · ';
      case 'forest':
        return 'Forest · ';
      case 'volcano':
        return 'Volcano · ';
      default:
        return '';
    }
  }

  private renderLevelsView(bookId: number): void {
    const book = this.getBook(bookId);
    const biome = this.getBookBiome(book);
    this.activeTab = biome;
    const st = this.bookStats(book);

    const lastPlayed = this.lastPlayedLevelByBook.get(book.id);
    const tiles = book.levels
      .map((lv) => {
        const prog = this.progress[levelKey(book.id, lv.id)];
        const tier = prog?.tier ?? 'none';
        const badge = tierBadgeText(tier);
        const isLast = lv.id === lastPlayed ? ' is-last-played' : '';
        return `
          <button class="level-tile tier-${tier}${isLast}" data-play-level="${lv.id}">
            <span class="level-tile-num">${lv.id}</span>
            ${badge ? `<span class="level-tile-badge">${badge}</span>` : ''}
          </button>
        `;
      })
      .join('');

    const prefix = this.biomeTitlePrefix(biome);
    const subParts = [book.subtitle, `${st.cleared}/${book.levels.length} solved`, `🏆 ${st.trophies}`].filter(Boolean);

    this.root.innerHTML = `
      <div class="shell shell-wide">
        <header class="topbar">
          <div class="nav-left">
            <button class="text-btn" data-go-books>← Books</button>
            <div>
              <h2 class="page-title">${prefix}${book.name}</h2>
              <p class="tagline">${subParts.join(' · ')}</p>
            </div>
          </div>
          ${this.renderSettingsButton()}
        </header>

        <main class="level-grid">${tiles}</main>
      </div>
      ${this.renderSettingsModal()}
    `;

    this.bindSettingsControls();
    this.root.querySelector('[data-go-books]')?.addEventListener('click', () => {
      this.view = { kind: 'books' };
      this.syncUrl('replace');
      this.render();
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-play-level]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.startLevel(book.id, Number(btn.dataset.playLevel), 'push');
      });
    });

    if (lastPlayed) {
      const targetTile = this.root.querySelector<HTMLElement>(`[data-play-level="${lastPlayed}"]`);
      targetTile?.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
  }

  private renderPlayScaffold(opts: {
    backLabel: string;
    backAttr: string;
    headerCenterHtml: string;
    extraRightBtnHtml?: string;
    level: LevelData;
    mode: GameMode;
    biome: Biome;
    bestText: string;
    navHint: string;
  }): void {
    const kb = this.getKeyBindings();
    this.root.innerHTML = `
      <div class="shell shell-play">
        <header class="topbar">
          <div class="nav-left">
            <button class="text-btn" ${opts.backAttr}>${opts.backLabel}</button>
            ${opts.headerCenterHtml}
          </div>
          <div class="nav-right">
            ${opts.extraRightBtnHtml ?? ''}
            ${this.renderSettingsButton()}
          </div>
        </header>

        <section class="hud-bar">
          <div class="hud-metric">
            <span class="hud-label">Moves</span>
            <span class="hud-value" data-hud-moves>0</span>
          </div>
          <div class="hud-metric hud-right">
            <span class="hud-label">Best</span>
            <span class="hud-value hud-best" data-hud-best>${opts.bestText}</span>
          </div>
        </section>

        <main class="stage-wrap">
          <div class="board-mount" data-board-mount></div>
          <div class="win-overlay" data-win-overlay aria-hidden="true"></div>
        </main>

        <footer class="controls-bar">
          <button class="ctrl-btn" data-ctrl="undo" title="${this.settings.vimMode ? 'Undo (u)' : 'Undo (U or Z)'}">Undo ${this.keyTag(kb.undo)}</button>
          <button class="ctrl-btn" data-ctrl="redo" title="Redo (${kb.redo})">Redo ${this.keyTag(kb.redo)}</button>
          <button class="ctrl-btn" data-ctrl="restart" title="${this.settings.vimMode ? 'Reset (x or 0)' : 'Reset (R)'}">Reset ${this.keyTag(kb.reset)}</button>
          <button class="ctrl-btn ctrl-hint" data-ctrl="hint" title="Optimal Hint (${kb.hint})">Hint ${this.keyTag(kb.hint)}</button>
        </footer>

        <p class="kbd-hint" data-kbd-hint>${kb.moveDesc} or swipe · ${opts.navHint} · Esc back</p>
      </div>
      ${this.renderSettingsModal()}
    `;

    this.bindSettingsControls();

    const mount = this.root.querySelector<HTMLElement>('[data-board-mount]')!;
    this.boardView = new BoardView();
    this.boardView.setColorBlind(this.settings.colorBlind);
    this.boardView.mountLevel(opts.level, this.currentPawns(), opts.mode, opts.biome, this.currentCracked());
    mount.appendChild(this.boardView.root);

    this.root.querySelector('[data-ctrl="undo"]')?.addEventListener('click', () => this.undo());
    this.root.querySelector('[data-ctrl="redo"]')?.addEventListener('click', () => this.redo());
    this.root.querySelector('[data-ctrl="restart"]')?.addEventListener('click', () => this.restart());
    this.root.querySelector('[data-ctrl="hint"]')?.addEventListener('click', () => this.triggerHint());
  }

  private renderPlayView(bookId: number, levelId: number): void {
    const book = this.getBook(bookId);
    const biome = this.getBookBiome(book);
    this.activeTab = biome;
    const level = this.getLevel(bookId, levelId);
    const prog = this.progress[levelKey(bookId, levelId)];
    const prevDisabled = levelId <= 1 ? 'disabled' : '';
    const nextDisabled = levelId >= book.levels.length ? 'disabled' : '';
    const hasNeutral = level.pawns.some((p) => p[0] < 0);
    const hasLinks = Boolean(level.links && level.links.length > 0);
    const hasCracked = Boolean(level.cracked && level.cracked.length > 0);
    const modeLabel = `${this.biomeTitlePrefix(biome)}${book.name}`;
    const ruleNote = hasNeutral
      ? `${modeLabel} · ○ has no goal`
      : hasLinks
        ? `${modeLabel} · ${biome === 'ice' ? 'frozen' : 'linked'} dots move as one`
        : hasCracked
          ? `${modeLabel} · breaks on impact`
          : modeLabel;

    this.renderPlayScaffold({
      backLabel: '← Levels',
      backAttr: 'data-go-levels',
      headerCenterHtml: `
        <div class="level-heading">
          <span class="level-book-name">${ruleNote}</span>
          <div class="level-switcher">
            <button class="mini-nav" data-prev-level ${prevDisabled} title="Previous level ([)">‹</button>
            <span class="level-num-label">Level ${level.id}</span>
            <button class="mini-nav" data-next-level ${nextDisabled} title="Next level (])">›</button>
          </div>
        </div>
      `,
      level,
      mode: book.mode,
      biome,
      bestText: prog ? `${prog.bestMoves} ${tierBadgeText(prog.tier)}` : '—',
      navHint: '[ ] prev/next level',
    });

    this.root.querySelector('[data-go-levels]')?.addEventListener('click', () => {
      this.view = { kind: 'levels', bookId };
      this.syncUrl('replace');
      this.render();
    });
    this.root.querySelector('[data-prev-level]')?.addEventListener('click', () => {
      if (levelId > 1) this.startLevel(bookId, levelId - 1, 'replace');
    });
    this.root.querySelector('[data-next-level]')?.addEventListener('click', () => {
      if (levelId < book.levels.length) this.startLevel(bookId, levelId + 1, 'replace');
    });

    this.updatePlayHud();
  }

  private renderCustomPlayView(): void {
    if (!this.customPuzzle) {
      this.activeTab = 'custom';
      this.view = { kind: 'books' };
      this.render();
      return;
    }

    const { level, mode, exactMatch } = this.customPuzzle;
    const p = this.customParams;
    const parts = [
      mode === 'ice' ? 'Ice' : 'Classic',
      `${level.size}×${level.size}`,
      `${p.numPawns} dot${p.numPawns === 1 ? '' : 's'}`,
      p.numNeutral > 0 ? `+ ${p.numNeutral} ○` : '',
      !exactMatch ? 'closest length' : '',
    ].filter(Boolean);

    this.renderPlayScaffold({
      backLabel: '← Custom',
      backAttr: 'data-go-custom',
      headerCenterHtml: `
        <div class="level-heading">
          <span class="level-book-name">${parts.join(' · ')}</span>
          <span class="level-num-label level-num-left">Custom #${this.customCounter}</span>
        </div>
      `,
      extraRightBtnHtml: `<button class="text-btn" data-custom-reroll title="Generate another (])">New</button>`,
      level,
      mode,
      biome: mode,
      bestText: this.customBest ? `${this.customBest.bestMoves} ${tierBadgeText(this.customBest.tier)}` : '—',
      navHint: '] new puzzle',
    });

    this.root.querySelector('[data-go-custom]')?.addEventListener('click', () => {
      this.cancelPendingGeneration();
      this.activeTab = 'custom';
      this.view = { kind: 'books' };
      this.syncUrl('replace');
      this.render();
    });
    this.root.querySelector('[data-custom-reroll]')?.addEventListener('click', () => {
      this.requestCustomPuzzle();
    });

    this.updatePlayHud();
  }

  private updatePlayHud(): void {
    if (!this.isPlayView()) return;
    const moves = this.historyIndex;

    const movesEl = this.root.querySelector('[data-hud-moves]');
    if (movesEl) movesEl.textContent = String(moves);

    const prog =
      this.view.kind === 'play'
        ? this.progress[levelKey(this.view.bookId, this.view.levelId)]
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
    const isCustom = this.view.kind === 'playCustom';

    overlay.innerHTML = `
      <div class="win-card">
        <div class="win-badge">${badge}</div>
        <h3 class="win-title">${headline}</h3>
        <p class="win-sub">Solved in ${moves} move${moves === 1 ? '' : 's'}${this.lastWinNewBest ? ' · New best' : ''}</p>
        ${nextGoal ? `<p class="win-next-goal">${nextGoal}</p>` : ''}
        <div class="win-actions">
          <button class="btn-secondary" data-win-replay>${isPerfect ? 'Replay' : 'Retry'} ${this.keyTag(kb.retry)}</button>
          <button class="btn-primary" data-win-next ${this.customGenerating ? 'disabled' : ''}>${isCustom ? 'New Puzzle' : 'Next Level'} ${this.keyTag(kb.next)}</button>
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

  private bindSettingsControls(): void {
    this.root.querySelector('[data-open-settings]')?.addEventListener('click', () => this.setSettingsOpen(true));
    this.root.querySelector('[data-close-settings]')?.addEventListener('click', () => this.setSettingsOpen(false));
    this.root.querySelector('[data-settings-modal]')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) this.setSettingsOpen(false);
    });
    this.root.querySelector('[data-toggle="sound"]')?.addEventListener('click', () => this.toggleMute());
    this.root.querySelector('[data-toggle="haptics"]')?.addEventListener('click', () => this.toggleHaptics());
    this.root.querySelector('[data-toggle="colorblind"]')?.addEventListener('click', () => this.toggleColorBlind());
    this.root.querySelector('[data-toggle="vim"]')?.addEventListener('click', () => this.toggleVimMode());
    this.root.querySelectorAll<HTMLButtonElement>('[data-theme-opt]').forEach((btn) => {
      btn.addEventListener('click', () => this.setTheme(btn.dataset.themeOpt as ThemeMode));
    });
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
