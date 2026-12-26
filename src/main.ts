import {
  allBooks,
  bookBiomes,
  bookDisplayTitle,
  bookPrimaryBiome,
  booksForMode,
  cavesBooks,
  getBookById,
  getLevelInBook,
  type PickerCategory,
} from './data/biomes';
import { sound } from './engine/audio';
import { computeOptimalHintDetailed, createInitialPawns, isSolved, stepLevel, type HintResult } from './engine/game';
import { planMoveRender } from './engine/movePlan';
import { customBiomesForParams, generateCustomLevel, normalizeCustomParams } from './engine/generator';
import type { WorkerRequest, WorkerResponse } from './engine/generator.worker';
import { haptics } from './engine/haptics';
import { evaluateTier, isBetterTier, nextTierPrompt, tierBadgeText, tierLabel } from './engine/scoring';
import {
  getLevelProgress,
  loadBookLevelMap,
  loadLastPlayed,
  loadProgress,
  loadSettings,
  parseCustomSession,
  recordSolve,
  saveBookLevel,
  saveLastPlayed,
  saveSettings,
  type ProgressMap,
  type SavedCustomSession,
} from './engine/storage';
import type {
  Biome,
  CustomGenParams,
  CustomGenResult,
  Direction,
  GameMode,
  LevelData,
  LevelProgress,
  PawnState,
  RewardTier,
  SettingsState,
  ThemeMode,
} from './engine/types';
import { BoardView } from './ui/boardView';
import {
  renderBookPickerBody,
  renderBookPickerModalShell,
  renderBrowseBody,
  renderBrowseModalShell,
  renderCustomBody,
  renderCustomModalShell,
  renderSettingsModalShell,
} from './ui/modals';
import './styles.css';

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

class ShiftApp {
  private root: HTMLElement;
  private active: ActivePuzzle = { kind: 'book', bookId: cavesBooks[0].id, levelId: 1 };
  private activeModal: ActiveModal = null;
  private modalReturnFocus: HTMLElement | null = null;
  private pickerCategory: PickerCategory | null = null;
  private browseNote: string | null = null;

  private progress: ProgressMap = loadProgress(allBooks);
  private settings: SettingsState = loadSettings();
  private bookLevelMap: Record<number, number> = loadBookLevelMap();

  private history: HistorySnapshot[] = [];
  private historyIndex = 0;
  private solvedThisRun = false;
  private winOverlayOpen = false;
  private lastWinTier: RewardTier = 'none';
  private lastWinNewBest = false;
  private boardView: BoardView | null = null;
  private hintBusy = false;
  private hintRequestId = 0;
  private winTimer: number | null = null;
  private driftTimer: number | null = null;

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
    crowded: false,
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
      this.modalReturnFocus = null;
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
      return parseCustomSession(sessionStorage.getItem(CUSTOM_SESSION_KEY));
    } catch {
      return null;
    }
  }

  private currentRouteHash(): string {
    if (this.active.kind === 'custom') return '#/custom/play';
    const book = getBookById(this.active.bookId);
    return `#/book/${book.slug}/level/${this.active.levelId}`;
  }

  private syncUrl(mode: 'push' | 'replace' = 'replace'): void {
    const target = this.currentRouteHash();
    if (window.location.hash === target) return;
    try {
      if (mode === 'push') window.history.pushState(null, '', target);
      else window.history.replaceState(null, '', target);
    } catch {
      // Ignore history restrictions
    }
  }

  private defaultBookAndLevel(): { bookId: number; levelId: number } {
    const saved = loadLastPlayed();
    if (saved) {
      const book = allBooks.find((b) => b.id === saved.bookId);
      if (book && book.levels.some((l) => l.id === saved.levelId)) return saved;
    }
    return { bookId: cavesBooks[0].id, levelId: 1 };
  }

  private savedLevelForBook(bookId: number): number {
    const book = getBookById(bookId);
    const saved = this.bookLevelMap[bookId];
    if (saved && book.levels.some((l) => l.id === saved)) return saved;
    return 1;
  }

  private findBookByHashToken(token: string) {
    const bySlug = allBooks.find((b) => b.slug === token);
    if (bySlug) return bySlug;
    if (/^\d+$/.test(token)) {
      const id = Number(token);
      return allBooks.find((b) => b.id === id);
    }
    return undefined;
  }

  private restoreFromHash(): void {
    const hash = window.location.hash || '';

    const playMatch = /^#\/book\/([a-z0-9-]+)\/level\/(\d+)$/.exec(hash);
    if (playMatch) {
      const token = playMatch[1];
      const levelId = Number(playMatch[2]);
      const book = this.findBookByHashToken(token);
      if (book && book.levels.some((l) => l.id === levelId)) {
        this.startLevel(book.id, levelId, token === book.slug ? 'none' : 'replace');
        return;
      }
    }

    const bookMatch = /^#\/book\/([a-z0-9-]+)$/.exec(hash);
    if (bookMatch) {
      const book = this.findBookByHashToken(bookMatch[1]);
      if (book) {
        this.startLevel(book.id, this.savedLevelForBook(book.id), 'replace');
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
        this.winOverlayOpen = false;
        this.lastWinTier = 'none';
        this.lastWinNewBest = false;
        this.render();
        return;
      }
    }

    const def = this.defaultBookAndLevel();
    this.startLevel(def.bookId, def.levelId, 'replace');

    const catHashMap: Record<string, PickerCategory> = {
      '#/caves': 'classic',
      '#/classic': 'classic',
      '#/ice': 'ice',
      '#/lunar': 'lunar',
    };
    const biomeSlugShortcut = hash.startsWith('#/') ? hash.slice(2) : '';
    const directBook = allBooks.find((b) => b.slug === (biomeSlugShortcut === 'volcano' ? 'temple' : biomeSlugShortcut));
    if (hash === '#/custom') {
      this.openModal('custom');
    } else if (hash in catHashMap) {
      this.pickerCategory = catHashMap[hash];
      this.openModal('books');
    } else if (directBook) {
      this.startLevel(directBook.id, this.savedLevelForBook(directBook.id), 'replace');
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
        e.target.closest('button, input, select, textarea, a, .topbar, .nav-bar, .modal-backdrop, [data-win-overlay]')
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
      if (Math.abs(dx) > Math.abs(dy)) this.applyMove(dx > 0 ? 'R' : 'L');
      else this.applyMove(dy > 0 ? 'D' : 'U');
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
        if (this.settings.theme === 'system') this.applyTheme();
      });
    }
    this.applyTheme();
  }

  private resolveTheme(): 'light' | 'dark' {
    if (this.settings.theme === 'light' || this.settings.theme === 'dark') return this.settings.theme;
    return this.systemThemeQuery?.matches ? 'dark' : 'light';
  }

  private applyTheme(): void {
    const resolved = this.resolveTheme();
    document.documentElement.dataset.theme = resolved;
    const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (themeMeta) themeMeta.content = resolved === 'dark' ? '#121214' : '#f6f5f1';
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
      return { undo: 'u', redo: 'r', reset: 'x', hint: '/', retry: 'x', next: 'n', moveDesc: 'hjkl / Arrows' };
    }
    return { undo: 'U', redo: 'Y', reset: 'R', hint: 'H', retry: 'R', next: 'N', moveDesc: 'Arrows / WASD' };
  }

  private keyTag(key: string): string {
    return `<span class="kbd-tag">${key}</span>`;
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
      const book = getBookById(this.active.bookId);
      const level = getLevelInBook(this.active.bookId, this.active.levelId);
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

  private clearWinTimer(): void {
    if (this.winTimer !== null) {
      window.clearTimeout(this.winTimer);
      this.winTimer = null;
    }
  }

  private announce(message: string): void {
    const el = this.root.querySelector<HTMLElement>('[data-live-status]');
    if (!el) return;
    el.textContent = '';
    requestAnimationFrame(() => {
      el.textContent = message;
    });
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

  private cancelPendingHint(): void {
    this.hintRequestId++;
    this.hintBusy = false;
  }

  private startLevel(bookId: number, levelId: number, historyMode: 'push' | 'replace' | 'none' = 'replace'): void {
    this.clearWinTimer();
    this.clearDriftTimer();
    this.cancelPendingHint();
    this.activeModal = null;
    this.modalReturnFocus = null;
    this.browseNote = null;
    this.bookLevelMap[bookId] = levelId;
    saveBookLevel(bookId, levelId);
    saveLastPlayed(bookId, levelId);

    const level = getLevelInBook(bookId, levelId);
    this.active = { kind: 'book', bookId, levelId };
    this.history = [this.initialSnapshot(level)];
    this.historyIndex = 0;
    this.solvedThisRun = false;
    this.winOverlayOpen = false;
    this.lastWinTier = 'none';
    this.lastWinNewBest = false;
    if (historyMode !== 'none') this.syncUrl(historyMode);
    this.render();
  }

  private startCustomPuzzle(result: CustomGenResult, historyMode: 'push' | 'replace' = 'replace'): void {
    this.clearWinTimer();
    this.clearDriftTimer();
    this.cancelPendingHint();
    this.activeModal = null;
    this.modalReturnFocus = null;
    this.customPuzzle = result;
    this.customCounter++;
    this.customBest = null;
    this.customError = null;
    this.active = { kind: 'custom' };
    this.history = [this.initialSnapshot(result.level)];
    this.historyIndex = 0;
    this.solvedThisRun = false;
    this.winOverlayOpen = false;
    this.lastWinTier = 'none';
    this.lastWinNewBest = false;
    this.saveCustomSession();
    this.syncUrl(historyMode);
    this.render();
  }

  private ensureGenWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null;
    if (!this.genWorker) {
      this.genWorker = new Worker(new URL('./engine/generator.worker.ts', import.meta.url), { type: 'module' });
      this.genWorker.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
        const msg = event.data;
        if (msg.kind === 'hint') {
          if (msg.requestId !== this.hintRequestId) return;
          this.hintBusy = false;
          this.presentHintResult(msg.hint);
          return;
        }
        const { requestId, result, error } = msg;
        if (requestId !== this.genRequestId) return;
        this.customGenerating = false;
        if (result) {
          this.startCustomPuzzle(result, this.active.kind === 'custom' ? 'replace' : 'push');
        } else {
          this.customError = error ?? 'Could not generate a puzzle.';
          this.syncGeneratingButtons();
          this.refreshCustomModalBody();
        }
      });
      this.genWorker.addEventListener('error', () => {
        this.genWorker?.terminate();
        this.genWorker = null;
        if (this.hintBusy) {
          this.hintBusy = false;
          this.presentHintResult({ status: 'unknown' });
        }
        if (this.customGenerating) {
          this.customGenerating = false;
          try {
            const result = generateCustomLevel(this.customParams);
            this.startCustomPuzzle(result, this.active.kind === 'custom' ? 'replace' : 'push');
          } catch (err) {
            this.customError = err instanceof Error ? err.message : 'Could not generate a puzzle.';
            this.syncGeneratingButtons();
            this.refreshCustomModalBody();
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
      const msg: WorkerRequest = { kind: 'generate', requestId: reqId, params: this.customParams };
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
        this.syncGeneratingButtons();
        this.refreshCustomModalBody();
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
      const res = recordSolve(this.progress, level, mode, moves, tier);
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
    sound.playWin(tier, biomes, Math.max(0, this.historyIndex - 2));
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
    this.cancelPendingHint();
    const hadPendingDrift = this.driftTimer !== null;
    this.clearDriftTimer();
    const pawns = this.currentPawns();
    const cracked = this.currentCracked();
    const pads = this.currentPads();
    const boulders = this.currentBoulders();
    const hasBoulders = Boolean(ctx.level.boulders && ctx.level.boulders.length > 0);
    const outcome = stepLevel(ctx.level, pawns, dir, ctx.mode, cracked, pads, boulders);
    const renderPlan = planMoveRender({
      hadPendingDrift,
      prevPawns: pawns,
      prevBoulders: boulders,
      hasBoulders,
      outcome,
    });
    if (renderPlan.flushBeforeMove) {
      this.boardView?.updatePawns(renderPlan.flushBeforeMove.pawns, [], null, 1);
      if (renderPlan.flushBeforeMove.boulders) {
        this.boardView?.updateBoulders(renderPlan.flushBeforeMove.boulders);
      }
    }
    this.boardView?.clearHint();

    if (!outcome.changed) {
      if (renderPlan.deferred) {
        const frames = renderPlan.deferredFrames ?? [renderPlan.deferred];
        this.boardView?.updatePawns(renderPlan.immediate.pawns, outcome.blockedIds, dir, outcome.maxSlideCells);
        if (renderPlan.immediate.boulders) this.boardView?.updateBoulders(renderPlan.immediate.boulders);
        sound.playDrift(ctx.biomes);
        haptics.blocked();
        const beatMs = ctx.mode === 'ice' ? Math.min(185, 100 + outcome.maxSlideCells * 20) : 120;
        const stepMs = 95;
        const playFrame = (idx: number): void => {
          const frame = frames[idx];
          this.boardView?.updatePawns(frame.pawns, [], null, 1);
          if (frame.boulders) this.boardView?.updateBoulders(frame.boulders);
          if (idx + 1 < frames.length) {
            this.driftTimer = window.setTimeout(() => playFrame(idx + 1), stepMs);
          } else {
            this.driftTimer = null;
          }
        };
        this.driftTimer = window.setTimeout(() => playFrame(0), beatMs);
        return;
      }
      sound.playBlocked(ctx.biomes);
      haptics.blocked();
      this.boardView?.updatePawns(renderPlan.immediate.pawns, outcome.blockedIds, dir, 0);
      return;
    }

    const nextCracked = outcome.nextCracked ?? cracked;
    const nextPads = outcome.nextPads ?? pads;
    const nextBoulders = outcome.nextBoulders ?? boulders;
    this.history = this.history.slice(0, this.historyIndex + 1);
    this.history.push({ pawns: outcome.nextPawns, cracked: nextCracked, pads: nextPads, boulders: nextBoulders });
    this.historyIndex++;

    if (renderPlan.deferred) {
      const frames = renderPlan.deferredFrames ?? [renderPlan.deferred];
      const kind = outcome.frameKind ?? 'drift';
      const moveIdx = this.historyIndex - 1;
      this.boardView?.updatePawns(renderPlan.immediate.pawns, outcome.blockedIds, dir, outcome.maxSlideCells);
      if (outcome.sunkPads && outcome.sunkPads.length > 0) {
        this.boardView?.updatePads(nextPads, outcome.sunkPads);
        if (!outcome.solved) sound.playSink();
      }
      if (renderPlan.immediate.boulders) this.boardView?.updateBoulders(renderPlan.immediate.boulders);
      sound.playMove(moveIdx, false, ctx.biomes);
      if (outcome.pushedBoulders && outcome.pushedBoulders.length > 0) sound.playBoulderPush();
      const beatMs =
        kind === 'spring'
          ? 80
          : kind === 'mirror'
            ? ctx.mode === 'ice'
              ? 105
              : 85
            : ctx.mode === 'ice'
              ? Math.min(200, 105 + outcome.maxSlideCells * 22)
              : 135;
      const stepMs = kind === 'mirror' ? 90 : 95;
      const totalDriftMs = beatMs + (frames.length - 1) * stepMs;
      const playFrame = (idx: number): void => {
        const frame = frames[idx];
        this.boardView?.updatePawns(frame.pawns, [], null, kind === 'spring' ? 2 : 1);
        if (frame.boulders) this.boardView?.updateBoulders(frame.boulders);
        if (kind === 'spring' && idx === 0) {
          if (outcome.sprungIds) this.boardView?.animateSpringHop(outcome.sprungIds);
          if (!outcome.solved) sound.playSpring();
        } else if (kind === 'mirror') {
          if (!outcome.solved) sound.playMirrorBounce(idx);
        } else if (idx === 0 && !outcome.solved) {
          sound.playDrift(ctx.biomes);
        }
        if (idx + 1 < frames.length) {
          this.driftTimer = window.setTimeout(() => playFrame(idx + 1), stepMs);
        } else {
          this.driftTimer = null;
          if (!outcome.solved && outcome.lockedIds && outcome.lockedIds.length > 0) {
            sound.playAmberLock();
          }
          if (!outcome.solved && outcome.newlySeatedIds.length > 0) haptics.seated();
        }
      };
      this.driftTimer = window.setTimeout(() => playFrame(0), beatMs);

      if (outcome.solved) this.completeSolve(ctx.level, ctx.mode, ctx.biomes, totalDriftMs);
      else this.updatePlayHud();
      return;
    }

    this.boardView?.updatePawns(renderPlan.immediate.pawns, outcome.blockedIds, dir, outcome.maxSlideCells);
    if (outcome.brokenCracked && outcome.brokenCracked.length > 0) {
      this.boardView?.updateCracked(nextCracked, outcome.brokenCracked, dir, outcome.maxSlideCells);
    }
    if (outcome.sunkPads && outcome.sunkPads.length > 0) {
      this.boardView?.updatePads(nextPads, outcome.sunkPads);
    }
    if (renderPlan.immediate.boulders) {
      this.boardView?.updateBoulders(renderPlan.immediate.boulders);
    }

    if (outcome.solved) {
      if (outcome.brokenCracked && outcome.brokenCracked.length > 0) sound.playShatter();
      if (outcome.sunkPads && outcome.sunkPads.length > 0) sound.playSink();
      if (outcome.pushedBoulders && outcome.pushedBoulders.length > 0) sound.playBoulderPush();
      this.completeSolve(ctx.level, ctx.mode, ctx.biomes);
    } else {
      const newlySeated = outcome.newlySeatedIds.length > 0;
      const shattered = Boolean(outcome.brokenCracked && outcome.brokenCracked.length > 0);
      const sunk = Boolean(outcome.sunkPads && outcome.sunkPads.length > 0);
      const pushed = Boolean(outcome.pushedBoulders && outcome.pushedBoulders.length > 0);
      const amberLocked = Boolean(outcome.lockedIds && outcome.lockedIds.length > 0);
      sound.playMove(this.historyIndex - 1, newlySeated && !amberLocked, ctx.biomes);
      if (shattered) sound.playShatter();
      if (sunk) sound.playSink();
      if (pushed) sound.playBoulderPush();
      if (amberLocked) sound.playAmberLock();
      if (shattered) haptics.shatter();
      else if (sunk || pushed || amberLocked || newlySeated) haptics.seated();
      this.updatePlayHud();
    }
  }

  private undo(): void {
    if (this.historyIndex === 0) return;
    const ctx = this.activePlayContext();
    const wasWinOpen = this.winOverlayOpen;
    this.clearWinTimer();
    this.clearDriftTimer();
    this.cancelPendingHint();
    if (this.solvedThisRun || this.winOverlayOpen) {
      this.solvedThisRun = false;
      this.winOverlayOpen = false;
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
    if (wasWinOpen) this.focusPlaySurface(true);
  }

  private redo(): void {
    if (this.historyIndex >= this.history.length - 1 || this.winOverlayOpen) return;
    const ctx = this.activePlayContext();
    if (!ctx) return;
    this.clearDriftTimer();
    this.cancelPendingHint();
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
    const wasWinOpen = this.winOverlayOpen;
    this.clearWinTimer();
    this.clearDriftTimer();
    this.cancelPendingHint();
    this.history = [this.initialSnapshot(ctx.level)];
    this.historyIndex = 0;
    this.solvedThisRun = false;
    this.winOverlayOpen = false;
    this.hideWinOverlay();
    sound.playUndo(ctx.biomes);
    this.boardView?.clearHint();
    this.boardView?.updatePawns(this.currentPawns(), [], null);
    this.boardView?.updateCracked(this.currentCracked());
    this.boardView?.updatePads(this.currentPads());
    this.boardView?.updateBoulders(this.currentBoulders());
    this.updatePlayHud();
    if (wasWinOpen) this.focusPlaySurface();
  }

  private presentHintResult(res: HintResult): void {
    const dirNames: Record<Direction, string> = { U: 'up', D: 'down', L: 'left', R: 'right' };
    if (res.status === 'move') {
      this.boardView?.showHint(res.dir);
      this.announce(`Hint: move ${dirNames[res.dir]}`);
    } else if (res.status === 'unsolvable' && this.historyIndex > 0) {
      this.boardView?.showUndoHint();
      this.announce('Dead end. Undo to step back.');
    } else if (res.status === 'unknown') {
      this.boardView?.showUnknownHint();
      this.announce('No hint available from this position.');
    }
  }

  private triggerHint(): void {
    if (this.solvedThisRun || this.hintBusy) return;
    const ctx = this.activePlayContext();
    if (!ctx) return;
    this.hintBusy = true;
    const reqId = ++this.hintRequestId;
    if (this.historyIndex === 0 && ctx.level.solution.length > 0) {
      this.hintBusy = false;
      this.presentHintResult({ status: 'move', dir: ctx.level.solution[0] as Direction, dist: ctx.level.opt });
      return;
    }
    const pawns = this.currentPawns();
    const cracked = this.currentCracked();
    const pads = this.currentPads();
    const boulders = this.currentBoulders();
    const res = computeOptimalHintDetailed(ctx.level, pawns, ctx.mode, 140000, cracked, pads, boulders);
    if (res.status === 'unknown') {
      const worker = this.ensureGenWorker();
      if (worker) {
        const msg: WorkerRequest = {
          kind: 'hint',
          requestId: reqId,
          level: ctx.level,
          pawns,
          mode: ctx.mode,
          maxNodes: 450000,
          cracked,
          pads,
          boulders,
        };
        worker.postMessage(msg);
        return;
      }
    }
    this.hintBusy = false;
    this.presentHintResult(res);
  }

  private nextLevel(): void {
    if (this.active.kind === 'custom') {
      this.requestCustomPuzzle();
      return;
    }
    const book = getBookById(this.active.bookId);
    const { pure, biomes, hybrids } = booksForMode(book.mode);
    const modeBooks = [...pure, ...biomes, ...hybrids];
    const bookIdx = modeBooks.findIndex((b) => b.id === book.id);
    if (this.active.levelId < book.levels.length) {
      this.startLevel(this.active.bookId, this.active.levelId + 1, 'replace');
    } else if (bookIdx >= 0 && bookIdx + 1 < modeBooks.length) {
      this.startLevel(modeBooks[bookIdx + 1].id, 1, 'replace');
    } else {
      this.pickerCategory = null;
      this.openModal('books');
    }
  }

  // ---- Modal Management & Focus Containment (.inert) ----

  private openModal(modal: Exclude<ActiveModal, null>): void {
    if (!this.anyModalOpen() && document.activeElement instanceof HTMLElement) {
      this.modalReturnFocus = document.activeElement;
    }
    this.activeModal = modal;
    this.browseNote = null;
    if (modal === 'books') this.refreshBookPickerBody();
    else if (modal === 'browse') this.refreshBrowseBody();
    else if (modal === 'custom') {
      this.customError = null;
      this.refreshCustomModalBody();
    } else if (modal === 'settings') {
      this.syncSettingsModal();
    }
    this.syncModalVisibility(true);
  }

  private closeModals(): void {
    if (this.activeModal === 'custom') this.cancelPendingGeneration();
    const restoreEl = this.modalReturnFocus;
    this.modalReturnFocus = null;
    this.activeModal = null;
    this.browseNote = null;
    this.syncModalVisibility(false);
    if (this.winOverlayOpen) {
      this.focusWinOverlay();
    } else if (restoreEl && restoreEl.isConnected) {
      restoreEl.focus();
    }
  }

  private syncModalVisibility(focusActiveModal = false): void {
    const map: [Exclude<ActiveModal, null>, string][] = [
      ['settings', '[data-settings-modal]'],
      ['books', '[data-book-modal]'],
      ['browse', '[data-browse-modal]'],
      ['custom', '[data-custom-modal]'],
    ];
    let activeEl: HTMLElement | null = null;
    for (const [kind, sel] of map) {
      const el = this.root.querySelector<HTMLElement>(sel);
      if (!el) continue;
      const open = this.activeModal === kind;
      el.classList.toggle('visible', open);
      el.setAttribute('aria-hidden', String(!open));
      el.inert = !open;
      if (open) activeEl = el;
    }
    const shell = this.root.querySelector<HTMLElement>('.shell-play');
    if (shell) shell.inert = this.anyModalOpen();
    this.syncInPlayClass();
    if (focusActiveModal && activeEl) {
      activeEl.querySelector<HTMLElement>('[data-close-modal]')?.focus();
    }
  }

  private startRandomPuzzleFrom(books: typeof allBooks): void {
    if (books.length === 0) return;
    // Two-stage random (matching loops): pick uniformly across books with unsolved puzzles, then a random unsolved puzzle inside it.
    const booksWithUnsolved = books.filter((b) =>
      b.levels.some((lv) => !getLevelProgress(this.progress, lv, b.mode))
    );
    const bookPool = booksWithUnsolved.length > 0 ? booksWithUnsolved : books;
    const book = bookPool[Math.floor(Math.random() * bookPool.length)];

    const unsolvedIds = book.levels
      .filter((lv) => !getLevelProgress(this.progress, lv, book.mode))
      .map((lv) => lv.id);
    const allIds = book.levels.map((lv) => lv.id);
    const rawPool = unsolvedIds.length > 0 ? unsolvedIds : allIds;
    if (rawPool.length === 0) return;

    const currentLevelId =
      this.active.kind === 'book' && this.active.bookId === book.id ? this.active.levelId : -1;
    const levelPool =
      rawPool.length > 1 && currentLevelId >= 0 ? rawPool.filter((id) => id !== currentLevelId) : rawPool;
    const levelId = levelPool[Math.floor(Math.random() * levelPool.length)];
    this.startLevel(book.id, levelId, 'push');
  }

  private navigateBookPickerCategory(nextCat: PickerCategory | null): void {
    const prevCat = this.pickerCategory;
    this.pickerCategory = nextCat;
    const body = this.root.querySelector<HTMLElement>('[data-book-picker-body]');
    this.refreshBookPickerBody();
    if (!body) return;
    body.scrollTop = 0;
    if (nextCat !== null) {
      body.querySelector<HTMLElement>('[data-pick-back]')?.focus();
    } else if (prevCat !== null) {
      body.querySelector<HTMLElement>(`[data-pick-category="${prevCat}"]`)?.focus();
    }
  }

  private refreshBookPickerBody(): void {
    const body = this.root.querySelector<HTMLElement>('[data-book-picker-body]');
    if (!body) return;
    renderBookPickerBody(body, this.root.querySelector<HTMLElement>('[data-book-picker-title]'), {
      pickerCategory: this.pickerCategory,
      currentBookId: this.active.kind === 'book' ? this.active.bookId : null,
      isCustomActive: this.active.kind === 'custom',
      progress: this.progress,
      onNavigateCategory: (cat) => {
        this.navigateBookPickerCategory(cat);
      },
      onRandom: (books) => {
        this.startRandomPuzzleFrom(books);
      },
      onPickCustom: () => {
        this.openModal('custom');
      },
      onChooseBook: (nextBookId) => {
        if (this.active.kind === 'book' && this.active.bookId === nextBookId) this.closeModals();
        else this.startLevel(nextBookId, this.savedLevelForBook(nextBookId), 'push');
      },
    });
  }

  private refreshBrowseBody(): void {
    if (this.active.kind !== 'book') return;
    const body = this.root.querySelector<HTMLElement>('[data-browse-body]');
    if (!body) return;
    const book = getBookById(this.active.bookId);
    const currentLevelId = this.active.levelId;
    renderBrowseBody(body, this.root.querySelector<HTMLElement>('[data-browse-title]'), {
      book,
      currentLevelId,
      progress: this.progress,
      note: this.browseNote,
      onJumpFirstUnsolved: () => {
        const next = book.levels.find((lv) => !getLevelProgress(this.progress, lv, book.mode));
        if (next) {
          this.startLevel(book.id, next.id, 'replace');
        } else {
          this.browseNote = 'Every puzzle in this book is solved!';
          this.refreshBrowseBody();
        }
      },
      onPickLevel: (nextId) => {
        if (nextId === currentLevelId) this.closeModals();
        else this.startLevel(book.id, nextId, 'replace');
      },
    });
  }

  private refreshCustomModalBody(): void {
    const body = this.root.querySelector<HTMLElement>('[data-custom-modal-body]');
    if (!body) return;
    this.customParams = renderCustomBody(body, {
      params: this.customParams,
      error: this.customError,
      onUpdate: (patch, rerender) => {
        this.customParams = normalizeCustomParams({ ...this.customParams, ...patch });
        this.customError = null;
        if (rerender) this.refreshCustomModalBody();
      },
      onGenerate: () => this.requestCustomPuzzle(),
    });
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
    const syncToggle = (sel: string, enabled: boolean) => {
      const btn = this.root.querySelector<HTMLButtonElement>(sel);
      if (!btn) return;
      btn.textContent = enabled ? 'On' : 'Off';
      btn.classList.toggle('is-on', enabled);
      btn.setAttribute('aria-pressed', String(enabled));
    };
    syncToggle('[data-toggle="sound"]', !this.settings.muted);
    syncToggle('[data-toggle="haptics"]', this.settings.haptics);
    syncToggle('[data-toggle="colorblind"]', this.settings.colorBlind);
    syncToggle('[data-toggle="vim"]', this.settings.vimMode);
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
    if (this.winOverlayOpen && this.winTimer === null) this.showWinOverlay();
  }

  private bindKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.activeModal === 'books' && this.pickerCategory !== null) {
          this.navigateBookPickerCategory(null);
          return;
        }
        if (this.anyModalOpen()) {
          this.closeModals();
          return;
        }
        if (this.winOverlayOpen) {
          this.dismissWinOverlay();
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
        if (e.repeat) return;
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

      if (this.winOverlayOpen) {
        if (e.repeat) return;
        const onButton = Boolean(target?.closest('button'));
        if ((e.key === 'Enter' || e.key === ' ') && onButton) return;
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

      if (this.solvedThisRun) {
        if (e.repeat) return;
        if (e.key === '[') {
          if (this.active.kind === 'book' && this.active.levelId > 1) {
            this.startLevel(this.active.bookId, this.active.levelId - 1, 'replace');
          }
        } else if (e.key === ']') {
          if (this.active.kind === 'book') {
            const book = getBookById(this.active.bookId);
            if (this.active.levelId < book.levels.length) {
              this.startLevel(this.active.bookId, this.active.levelId + 1, 'replace');
            }
          } else if (this.active.kind === 'custom') {
            this.requestCustomPuzzle();
          }
        } else if (lower === 'n') {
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
        if (e.repeat) return;
        if (this.active.kind === 'book' && this.active.levelId > 1) {
          this.startLevel(this.active.bookId, this.active.levelId - 1, 'replace');
        }
        return;
      }
      if (e.key === ']') {
        if (e.repeat) return;
        if (this.active.kind === 'book') {
          const book = getBookById(this.active.bookId);
          if (this.active.levelId < book.levels.length) {
            this.startLevel(this.active.bookId, this.active.levelId + 1, 'replace');
          }
        } else if (this.active.kind === 'custom') {
          this.requestCustomPuzzle();
        }
        return;
      }

      switch (e.key) {
        case 'ArrowUp': e.preventDefault(); this.applyMove('U'); return;
        case 'ArrowDown': e.preventDefault(); this.applyMove('D'); return;
        case 'ArrowLeft': e.preventDefault(); this.applyMove('L'); return;
        case 'ArrowRight': e.preventDefault(); this.applyMove('R'); return;
        case 'Backspace': if (!e.repeat) { e.preventDefault(); this.undo(); } return;
      }

      if (vim) {
        switch (lower) {
          case 'k': e.preventDefault(); this.applyMove('U'); break;
          case 'j': e.preventDefault(); this.applyMove('D'); break;
          case 'h': e.preventDefault(); this.applyMove('L'); break;
          case 'l': e.preventDefault(); this.applyMove('R'); break;
          case 'u': if (!e.repeat) { e.preventDefault(); this.undo(); } break;
          case 'r': if (!e.repeat) { e.preventDefault(); this.redo(); } break;
          case 'x':
          case '0': if (!e.repeat) { e.preventDefault(); this.restart(); } break;
          case '/': if (!e.repeat) { e.preventDefault(); this.triggerHint(); } break;
        }
      } else {
        switch (lower) {
          case 'w': e.preventDefault(); this.applyMove('U'); break;
          case 's': e.preventDefault(); this.applyMove('D'); break;
          case 'a': e.preventDefault(); this.applyMove('L'); break;
          case 'd': e.preventDefault(); this.applyMove('R'); break;
          case 'u':
          case 'z': if (!e.repeat) { e.preventDefault(); this.undo(); } break;
          case 'y': if (!e.repeat) { e.preventDefault(); this.redo(); } break;
          case 'r': if (!e.repeat) { e.preventDefault(); this.restart(); } break;
          case 'h': if (!e.repeat) { e.preventDefault(); this.triggerHint(); } break;
        }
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
      const book = getBookById(this.active.bookId);
      const level = getLevelInBook(this.active.bookId, this.active.levelId);
      bookBtnLabel = bookDisplayTitle(book);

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

      const prog = getLevelProgress(this.progress, level, book.mode);
      bestText = prog ? `${prog.bestMoves} ${tierBadgeText(prog.tier)}` : '—';

      const isHive = bookPrimaryBiome(book) === 'hive';
      const hasNeutral = level.pawns.some((p) => p[0] < 0);
      const hasLinks = Boolean(level.links && level.links.length > 0);
      const hasCracked = Boolean(level.cracked && level.cracked.length > 0);
      const hasPads = Boolean(level.pads && level.pads.length > 0);
      const hasCurrents = Boolean(level.currents && level.currents.length > 0);
      const hasBoulders = Boolean(level.boulders && level.boulders.length > 0);
      const hasAmber = Boolean(level.amber);
      const hasMirrors = Boolean(level.mirrors && level.mirrors.length > 0);
      const hasSprings = Boolean(level.springs && level.springs.length > 0);
      const modePrefix = book.mode === 'ice' ? 'Dots slide · ' : book.mode === 'lunar' ? 'Leap 2 · ' : '';
      if (isHive) {
        if (hasAmber) {
          ruleNote = 'Steer empty gaps · seated dots lock as walls';
        } else if (hasLinks) {
          ruleNote =
            book.mode === 'ice'
              ? 'Dots slide · align 2 gaps for vine pair'
              : book.mode === 'lunar'
                ? 'Leap 2 · align 2 gaps for vine pair'
                : 'Align 2 empty gaps to shift the vine pair';
        } else {
          ruleNote =
            book.mode === 'ice'
              ? 'Dots slide · gaps merge on ice'
              : book.mode === 'lunar'
                ? 'Leap 2 · steer empty gaps'
                : 'Steer empty gaps to shift colored dots';
        }
      } else if (hasSprings && hasPads) ruleNote = 'Springs vault over sunk lily pads';
      else if (hasAmber && hasMirrors)
        ruleNote =
          book.mode === 'ice'
            ? 'Mirrors deflect 90° · seated dots lock as ice stoppers'
            : 'Mirrors deflect 90° · seated dots lock as walls';
      else if (hasAmber && hasCracked) ruleNote = 'Bricks shatter · seated dots lock as walls';
      else if (hasAmber && hasBoulders) ruleNote = 'Shove boulders · seated dots lock as walls';
      else if (hasLinks && hasCracked) ruleNote = 'Linked dots · bricks break on impact';
      else if (hasNeutral && hasCracked) ruleNote = '○ has no goal · bricks break on impact';
      else if (hasBoulders && hasCurrents) ruleNote = 'Push boulders · currents sweep dots & boulders';
      else if (hasNeutral) ruleNote = `${modePrefix}○ has no goal`;
      else if (hasLinks)
        ruleNote =
          book.mode === 'ice'
            ? 'Dots slide · frozen pair moves as one'
            : `${modePrefix}linked dots move as one`;
      else if (hasCracked) ruleNote = `${modePrefix}bricks break on impact`;
      else if (hasPads) ruleNote = `${modePrefix}pads sink when left`;
      else if (hasCurrents) ruleNote = `${modePrefix}currents sweep dots along arrows`;
      else if (hasBoulders) ruleNote = `${modePrefix}shove boulders 1 cell`;
      else if (hasAmber) ruleNote = `${modePrefix}seated dots lock as walls`;
      else if (hasMirrors)
        ruleNote =
          book.mode === 'ice'
            ? 'Slide & ricochet 90° off mirrors'
            : book.mode === 'lunar'
              ? 'Leap 2 · bend 90° through mirrors'
              : 'Mirrors deflect dots 90°';
      else if (hasSprings) ruleNote = `${modePrefix}springs fling dots 2 spaces over obstacles`;
      else if (book.mode === 'ice') ruleNote = 'Dots slide to walls';
      else if (book.mode === 'lunar') ruleNote = 'Dots leap 2 spaces until clipped';
      else if (book.slug === 'caves-intro') ruleNote = 'Shift all dots onto matching squares';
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
        p.crowded ? 'Hive' : '',
      ].filter(Boolean);
      const parts = [
        ctx.mode === 'ice' ? 'Ice' : ctx.mode === 'lunar' ? 'Lunar' : 'Classic',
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
          <button type="button" class="book-btn" data-open-books aria-haspopup="dialog" aria-label="Choose a book">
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
          <div class="board-frame">
            <div class="board-mount" data-board-mount tabindex="-1"></div>
            <div class="win-overlay" data-win-overlay aria-hidden="true" inert></div>
          </div>
        </main>

        <footer class="controls-bar">
          <button type="button" class="ctrl-btn" data-ctrl="undo" title="${this.settings.vimMode ? 'Undo (u)' : 'Undo (U or Z)'}">Undo ${this.keyTag(kb.undo)}</button>
          <button type="button" class="ctrl-btn" data-ctrl="redo" title="Redo (${kb.redo})">Redo ${this.keyTag(kb.redo)}</button>
          <button type="button" class="ctrl-btn" data-ctrl="restart" title="${this.settings.vimMode ? 'Reset (x or 0)' : 'Reset (R)'}">Reset ${this.keyTag(kb.reset)}</button>
          <button type="button" class="ctrl-btn ctrl-hint" data-ctrl="hint" title="Optimal Hint (${kb.hint})">Hint ${this.keyTag(kb.hint)}</button>
        </footer>

        <p class="kbd-hint" data-kbd-hint>${kb.moveDesc} or swipe · ${navHint}</p>
        <div class="sr-only" role="status" aria-live="polite" data-live-status></div>
      </div>
      ${renderSettingsModalShell(this.settings, this.activeModal === 'settings')}
      ${renderBookPickerModalShell(this.activeModal === 'books')}
      ${renderBrowseModalShell(this.activeModal === 'browse')}
      ${renderCustomModalShell(this.activeModal === 'custom', this.customGenerating)}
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

    this.root.querySelector('[data-open-settings]')?.addEventListener('click', () => this.openModal('settings'));
    this.root.querySelector('[data-open-books]')?.addEventListener('click', () => {
      this.pickerCategory = null;
      this.openModal('books');
    });
    this.root.querySelector('[data-open-browse]')?.addEventListener('click', () => this.openModal('browse'));
    this.root.querySelector('[data-open-custom]')?.addEventListener('click', () => this.openModal('custom'));
    this.root.querySelector('[data-generate-custom]')?.addEventListener('click', () => this.requestCustomPuzzle());

    if (!isCustom && this.active.kind === 'book') {
      const { bookId, levelId } = this.active;
      const book = getBookById(bookId);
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

    this.root.querySelector('[data-ctrl="undo"]')?.addEventListener('click', () => this.undo());
    this.root.querySelector('[data-ctrl="redo"]')?.addEventListener('click', () => this.redo());
    this.root.querySelector('[data-ctrl="restart"]')?.addEventListener('click', () => this.restart());
    this.root.querySelector('[data-ctrl="hint"]')?.addEventListener('click', () => this.triggerHint());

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

    this.syncModalVisibility(false);
    this.updatePlayHud();
  }

  private updatePlayHud(): void {
    const movesEl = this.root.querySelector('[data-hud-moves]');
    if (movesEl) movesEl.textContent = String(this.historyIndex);

    let prog: LevelProgress | null | undefined = this.customBest;
    if (this.active.kind === 'book') {
      const book = getBookById(this.active.bookId);
      const level = getLevelInBook(this.active.bookId, this.active.levelId);
      prog = getLevelProgress(this.progress, level, book.mode);
    }
    const bestEl = this.root.querySelector('[data-hud-best]');
    if (bestEl) bestEl.textContent = prog ? `${prog.bestMoves} ${tierBadgeText(prog.tier)}` : '—';

    const undoBtn = this.root.querySelector<HTMLButtonElement>('[data-ctrl="undo"]');
    const redoBtn = this.root.querySelector<HTMLButtonElement>('[data-ctrl="redo"]');
    const resetBtn = this.root.querySelector<HTMLButtonElement>('[data-ctrl="restart"]');
    const hintBtn = this.root.querySelector<HTMLButtonElement>('[data-ctrl="hint"]');
    if (undoBtn) undoBtn.disabled = this.historyIndex === 0;
    if (redoBtn) redoBtn.disabled = this.historyIndex >= this.history.length - 1 || this.winOverlayOpen;
    if (resetBtn) resetBtn.disabled = this.historyIndex === 0;
    if (hintBtn) hintBtn.disabled = this.solvedThisRun;
  }

  private focusPlaySurface(preferUndo = false): void {
    if (preferUndo) {
      const undoBtn = this.root.querySelector<HTMLButtonElement>('[data-ctrl="undo"]');
      if (undoBtn && !undoBtn.disabled) {
        undoBtn.focus();
        return;
      }
    }
    this.root.querySelector<HTMLElement>('[data-board-mount]')?.focus();
  }

  private dismissWinOverlay(): void {
    this.clearWinTimer();
    this.winOverlayOpen = false;
    this.hideWinOverlay();
    this.updatePlayHud();
    this.focusPlaySurface(true);
  }

  private showWinOverlay(): void {
    const ctx = this.activePlayContext();
    if (!ctx) return;
    const overlay = this.root.querySelector<HTMLElement>('[data-win-overlay]');
    if (!overlay) return;

    this.winOverlayOpen = true;
    const moves = this.historyIndex;
    const isPerfect = this.lastWinTier === 'trophies';
    const badge = tierBadgeText(this.lastWinTier);
    const headline = tierLabel(this.lastWinTier);
    const nextGoal = nextTierPrompt(this.lastWinTier, ctx.level.opt);
    const kb = this.getKeyBindings();
    const isCustom = this.active.kind === 'custom';

    overlay.innerHTML = `
      <div class="win-card" role="dialog" aria-modal="true" aria-label="Level complete">
        <button type="button" class="win-close" data-win-dismiss title="Inspect board (Esc)" aria-label="Close summary to inspect board">×</button>
        <div class="win-badge" aria-hidden="true">${badge}</div>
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
    overlay.inert = false;
    this.updatePlayHud();
    this.announce(`${headline} Solved in ${moves} move${moves === 1 ? '' : 's'}.`);

    overlay.onclick = (e) => {
      if (e.target === overlay) this.dismissWinOverlay();
    };
    overlay.querySelector('[data-win-dismiss]')?.addEventListener('click', () => this.dismissWinOverlay());
    overlay.querySelector('[data-win-replay]')?.addEventListener('click', () => this.restart());
    const nextBtn = overlay.querySelector<HTMLButtonElement>('[data-win-next]');
    nextBtn?.addEventListener('click', () => this.nextLevel());
    if (!this.anyModalOpen()) this.focusWinOverlay();
  }

  private focusWinOverlay(): void {
    const overlay = this.root.querySelector<HTMLElement>('[data-win-overlay]');
    if (!overlay) return;
    const nextBtn = overlay.querySelector<HTMLButtonElement>('[data-win-next]');
    if (nextBtn && !nextBtn.disabled) nextBtn.focus();
    else overlay.querySelector<HTMLButtonElement>('[data-win-replay]')?.focus();
  }

  private hideWinOverlay(): void {
    const overlay = this.root.querySelector<HTMLElement>('[data-win-overlay]');
    if (!overlay) return;
    overlay.classList.remove('visible');
    overlay.setAttribute('aria-hidden', 'true');
    overlay.inert = true;
  }
}

const appRoot = document.getElementById('app');
if (appRoot) {
  new ShiftApp(appRoot);
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  });
}
