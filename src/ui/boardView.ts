import { isGoalCellForColor } from '../engine/game';
import type { Direction, GameMode, LevelData, PawnState } from '../engine/types';
import { PALETTE } from './colors';

const BUMP_OFFSET: Record<Direction, [number, number]> = {
  U: [0, -7],
  D: [0, 7],
  L: [-7, 0],
  R: [7, 0],
};

const HINT_ARROW: Record<Direction, string> = {
  U: '↑',
  D: '↓',
  L: '←',
  R: '→',
};

/**
 * Flat DOM-layered board renderer with smooth CSS-transformed pawns
 * and tactile micro-bumps when blocked by walls, edges, or other dots.
 */
interface LinkBarRef {
  anchorId: number;
  slotEl: HTMLDivElement;
  bumpEl: HTMLDivElement;
}

export class BoardView {
  readonly root: HTMLDivElement;
  private gridEl: HTMLDivElement;
  private pawnsLayer: HTMLDivElement;
  private hintOverlay: HTMLDivElement;
  private pawnEls = new Map<number, HTMLDivElement>();
  private linkRefs: LinkBarRef[] = [];
  private level: LevelData | null = null;
  private mode: GameMode = 'classic';
  private colorBlind = false;
  private hintTimer: number | null = null;

  constructor(onSwipe: (dir: Direction) => void) {
    this.root = document.createElement('div');
    this.root.className = 'board-shell';

    this.gridEl = document.createElement('div');
    this.gridEl.className = 'board-grid';

    this.pawnsLayer = document.createElement('div');
    this.pawnsLayer.className = 'pawns-layer';

    this.hintOverlay = document.createElement('div');
    this.hintOverlay.className = 'hint-overlay';

    this.root.append(this.gridEl, this.pawnsLayer, this.hintOverlay);
    this.bindPointerSwipe(onSwipe);
  }

  private bindPointerSwipe(onSwipe: (dir: Direction) => void): void {
    let startX = 0;
    let startY = 0;
    let activeId: number | null = null;
    let fired = false;

    this.root.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      activeId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      fired = false;
      this.root.setPointerCapture(e.pointerId);
    });

    this.root.addEventListener('pointermove', (e) => {
      if (activeId !== e.pointerId || fired) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      const threshold = 26;
      if (Math.hypot(dx, dy) < threshold) return;
      fired = true;
      if (Math.abs(dx) > Math.abs(dy)) {
        onSwipe(dx > 0 ? 'R' : 'L');
      } else {
        onSwipe(dy > 0 ? 'D' : 'U');
      }
    });

    const reset = (e: PointerEvent) => {
      if (activeId === e.pointerId) {
        activeId = null;
        fired = false;
      }
    };
    this.root.addEventListener('pointerup', reset);
    this.root.addEventListener('pointercancel', reset);
  }

  setColorBlind(enabled: boolean): void {
    this.colorBlind = enabled;
    this.root.classList.toggle('color-blind', enabled);
  }

  mountLevel(level: LevelData, pawns: PawnState[], mode: GameMode = 'classic'): void {
    this.level = level;
    this.mode = mode;
    this.clearHint();
    const size = level.size;
    this.root.style.setProperty('--grid-size', String(size));
    this.root.style.setProperty('--slide-ms', mode === 'ice' ? '185ms' : '145ms');
    this.root.classList.toggle('mode-ice', mode === 'ice');
    this.root.classList.toggle('grid-large', size >= 7);

    this.gridEl.innerHTML = '';
    const wallSet = new Set(level.walls);
    const goalColorByPos = new Map<number, number>();
    for (const [col, pos] of level.goals) {
      goalColorByPos.set(pos, col);
    }

    for (let pos = 0; pos < size * size; pos++) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      if (wallSet.has(pos)) {
        cell.classList.add('cell-wall');
        const r = Math.floor(pos / size);
        const c = pos % size;
        if (r > 0 && wallSet.has((r - 1) * size + c)) cell.classList.add('wall-join-t');
        if (r < size - 1 && wallSet.has((r + 1) * size + c)) cell.classList.add('wall-join-b');
        if (c > 0 && wallSet.has(r * size + (c - 1))) cell.classList.add('wall-join-l');
        if (c < size - 1 && wallSet.has(r * size + (c + 1))) cell.classList.add('wall-join-r');
      } else if (goalColorByPos.has(pos)) {
        const colIdx = goalColorByPos.get(pos)!;
        const spec = PALETTE[colIdx % PALETTE.length];
        cell.classList.add('cell-goal');
        cell.style.setProperty('--goal-bg', spec.goalBg);
        cell.style.setProperty('--goal-border', spec.goalBorder);
        const pip = document.createElement('span');
        pip.className = 'goal-pip';
        cell.appendChild(pip);
        const glyph = document.createElement('span');
        glyph.className = 'goal-glyph';
        glyph.textContent = spec.symbol;
        cell.appendChild(glyph);
      } else {
        cell.classList.add('cell-empty');
      }
      this.gridEl.appendChild(cell);
    }

    this.pawnsLayer.innerHTML = '';
    this.pawnEls.clear();
    this.linkRefs = [];

    if (level.links && level.links.length > 0) {
      const pawnById = new Map(pawns.map((p) => [p.id, p]));
      for (const [aId, bId] of level.links) {
        const pa = pawnById.get(aId);
        const pb = pawnById.get(bId);
        if (!pa || !pb) continue;
        const anchor = pa.pos <= pb.pos ? pa : pb;
        const other = anchor === pa ? pb : pa;
        const isHorizontal = Math.floor(anchor.pos / size) === Math.floor(other.pos / size);

        const slotEl = document.createElement('div');
        slotEl.className = `pawn-link-slot ${isHorizontal ? 'link-h' : 'link-v'}`;

        const bumpEl = document.createElement('div');
        bumpEl.className = 'pawn-link-bump';

        const barEl = document.createElement('div');
        barEl.className = 'pawn-link-bar';

        bumpEl.appendChild(barEl);
        slotEl.appendChild(bumpEl);
        this.pawnsLayer.appendChild(slotEl);
        this.linkRefs.push({ anchorId: anchor.id, slotEl, bumpEl });
      }
    }

    for (const p of pawns) {
      const isNeutral = p.color < 0;
      const spec = isNeutral ? null : PALETTE[p.color % PALETTE.length];
      const el = document.createElement('div');
      el.className = 'pawn-slot';
      if (isNeutral) el.classList.add('pawn-neutral');
      if (spec) el.style.setProperty('--pawn-color', spec.pawn);

      const disc = document.createElement('div');
      disc.className = 'pawn-disc';
      if (isNeutral) {
        const mark = document.createElement('span');
        mark.className = 'pawn-special-mark';
        mark.textContent = '○';
        disc.appendChild(mark);
      } else {
        const glyph = document.createElement('span');
        glyph.className = 'pawn-glyph';
        glyph.textContent = spec!.symbol;
        disc.appendChild(glyph);
      }
      el.appendChild(disc);

      this.pawnsLayer.appendChild(el);
      this.pawnEls.set(p.id, el);
    }

    this.pawnsLayer.classList.add('no-anim');
    this.updatePawns(pawns, [], null);
    void this.pawnsLayer.offsetWidth;
    this.pawnsLayer.classList.remove('no-anim');
    this.setColorBlind(this.colorBlind);
  }

  updatePawns(pawns: PawnState[], blockedIds: number[], dir: Direction | null, maxSlideCells = 1): void {
    if (!this.level) return;
    const size = this.level.size;
    const blockedSet = new Set(blockedIds);
    const slideMs = this.mode === 'ice' ? Math.min(270, 120 + maxSlideCells * 28) : 145;
    this.root.style.setProperty('--slide-ms', `${slideMs}ms`);

    for (const p of pawns) {
      const el = this.pawnEls.get(p.id);
      if (!el) continue;
      const r = Math.floor(p.pos / size);
      const c = p.pos % size;
      el.style.setProperty('--col', String(c));
      el.style.setProperty('--row', String(r));
      const seated = isGoalCellForColor(this.level, p.pos, p.color);
      el.classList.toggle('is-seated', seated);

      if (dir && blockedSet.has(p.id)) {
        const disc = el.firstElementChild as HTMLElement | null;
        if (disc) {
          const [bx, by] = BUMP_OFFSET[dir];
          const scale = seated ? ' scale(0.92)' : '';
          disc.animate(
            [
              { transform: `translate(0px, 0px)${scale}` },
              { transform: `translate(${bx}px, ${by}px)${scale}`, offset: 0.35 },
              { transform: `translate(0px, 0px)${scale}` },
            ],
            { duration: 150, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          );
        }
      }
    }

    if (this.linkRefs.length > 0) {
      const pawnById = new Map(pawns.map((p) => [p.id, p]));
      for (const ref of this.linkRefs) {
        const anchor = pawnById.get(ref.anchorId);
        if (!anchor) continue;
        ref.slotEl.style.setProperty('--col', String(anchor.pos % size));
        ref.slotEl.style.setProperty('--row', String(Math.floor(anchor.pos / size)));
        if (dir && blockedSet.has(anchor.id)) {
          const [bx, by] = BUMP_OFFSET[dir];
          ref.bumpEl.animate(
            [
              { transform: 'translate(0px, 0px)' },
              { transform: `translate(${bx}px, ${by}px)`, offset: 0.35 },
              { transform: 'translate(0px, 0px)' },
            ],
            { duration: 150, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          );
        }
      }
    }
  }

  showHint(dir: Direction): void {
    this.clearHint();
    this.hintOverlay.textContent = HINT_ARROW[dir];
    this.hintOverlay.classList.add('visible');
    this.hintTimer = window.setTimeout(() => {
      this.hintOverlay.classList.remove('visible');
      this.hintTimer = null;
    }, 1100);
  }

  clearHint(): void {
    if (this.hintTimer !== null) {
      window.clearTimeout(this.hintTimer);
      this.hintTimer = null;
    }
    this.hintOverlay.classList.remove('visible');
  }

  destroy(): void {
    this.clearHint();
  }
}
