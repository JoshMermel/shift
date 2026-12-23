import { isGoalCellForColor } from '../engine/game';
import type { Biome, Direction, GameMode, LevelData, PawnState } from '../engine/types';
import { PALETTE } from './colors';

const BUMP_OFFSET: Record<Direction, [number, number]> = {
  U: [0, -7],
  D: [0, 7],
  L: [-7, 0],
  R: [7, 0],
};

const HINT_ANGLE: Record<Direction, number> = {
  R: 0,
  D: 90,
  L: 180,
  U: -90,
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
  private boulderEls: HTMLDivElement[] = [];
  private crackedEls = new Map<number, HTMLDivElement>();
  private padEls = new Map<number, HTMLDivElement>();
  private linkRefs: LinkBarRef[] = [];
  private level: LevelData | null = null;
  private mode: GameMode = 'classic';
  private colorBlind = false;
  private hintTimer: number | null = null;

  constructor() {
    this.root = document.createElement('div');
    this.root.className = 'board-shell';

    this.gridEl = document.createElement('div');
    this.gridEl.className = 'board-grid';

    this.pawnsLayer = document.createElement('div');
    this.pawnsLayer.className = 'pawns-layer';

    this.hintOverlay = document.createElement('div');
    this.hintOverlay.className = 'hint-overlay';

    this.root.append(this.gridEl, this.pawnsLayer, this.hintOverlay);
  }

  setColorBlind(enabled: boolean): void {
    this.colorBlind = enabled;
    this.root.classList.toggle('color-blind', enabled);
  }

  mountLevel(
    level: LevelData,
    pawns: PawnState[],
    mode: GameMode = 'classic',
    biomes: Biome | Biome[] = mode === 'ice' ? 'ice' : 'caves',
    intactCracked?: number[],
    intactPads?: number[],
    boulders?: number[]
  ): void {
    this.level = level;
    this.mode = mode;
    this.clearHint();
    const fallbackBiome: Biome = mode === 'ice' ? 'ice' : 'caves';
    const biomeList = Array.isArray(biomes) ? (biomes.length > 0 ? biomes : [fallbackBiome]) : [biomes];
    const primaryBiome = biomeList[0];
    const hasForest = biomeList.includes('forest');
    const size = level.size;
    this.root.style.setProperty('--grid-size', String(size));
    this.root.style.setProperty('--slide-ms', mode === 'ice' ? '185ms' : '145ms');
    this.root.classList.toggle('mode-ice', mode === 'ice');
    this.root.classList.toggle('biome-caves', primaryBiome === 'caves');
    this.root.classList.toggle('biome-ice', primaryBiome === 'ice');
    this.root.classList.toggle('biome-forest', primaryBiome === 'forest');
    this.root.classList.toggle('biome-temple', primaryBiome === 'temple');
    this.root.classList.toggle('biome-desert', primaryBiome === 'desert');
    this.root.classList.toggle('biome-space', primaryBiome === 'space');
    this.root.classList.toggle('biome-swamp', primaryBiome === 'swamp');
    this.root.classList.toggle('biome-tidepool', primaryBiome === 'tidepool');
    this.root.classList.toggle('biome-mines', primaryBiome === 'mines');
    this.root.classList.toggle('grid-large', size >= 7);

    this.gridEl.innerHTML = '';
    this.crackedEls.clear();
    this.padEls.clear();
    const wallSet = new Set(level.walls);
    const allCrackedSet = new Set(level.cracked ?? []);
    const intactSet = new Set(intactCracked ?? level.cracked ?? []);
    const allPadsSet = new Set(level.pads ?? []);
    const intactPadSet = new Set(intactPads ?? level.pads ?? []);
    const currentByPos = new Map<number, Direction>(level.currents ?? []);
    const wrapRowSet = new Set(level.wrapRows ?? []);
    const wrapColSet = new Set(level.wrapCols ?? []);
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

      if (allCrackedSet.has(pos)) {
        const crackedEl = document.createElement('div');
        crackedEl.className = 'cracked-tile';
        if (!intactSet.has(pos)) crackedEl.classList.add('is-shattered');
        crackedEl.innerHTML = `
          <svg viewBox="0 0 40 40" class="cracked-svg" aria-hidden="true">
            <rect x="0" y="0" width="20" height="13.5" class="brick-alt" />
            <rect x="11" y="13.5" width="18" height="13" class="brick-alt" />
            <rect x="20" y="26.5" width="20" height="13.5" class="brick-alt" />
            <path d="M0 13.5 H40 M0 26.5 H40 M20 0 V13.5 M11 13.5 V26.5 M29 13.5 V26.5 M20 26.5 V40" fill="none" stroke="currentColor" stroke-width="2.4" />
            <path d="M23 13.5 L18 20 L22 26.5 M18 20 L13 22" fill="none" class="brick-crack" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
            <polygon points="33,0 40,0 40,7 36,5" fill="currentColor" />
          </svg>
        `;
        cell.appendChild(crackedEl);
        this.crackedEls.set(pos, crackedEl);
      }

      if (allPadsSet.has(pos)) {
        const padEl = document.createElement('div');
        padEl.className = 'pad-tile';
        if (!intactPadSet.has(pos)) padEl.classList.add('is-sunk');
        padEl.innerHTML = `
          <div class="pad-water" aria-hidden="true">
            <svg viewBox="0 0 40 40" class="pad-water-svg">
              <path d="M5 14 Q11 10 17 14 T29 14 T35 14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
              <path d="M5 26 Q11 22 17 26 T29 26 T35 26" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
            </svg>
          </div>
          <div class="pad-leaf" aria-hidden="true">
            <svg viewBox="0 0 40 40" class="pad-leaf-svg">
              <path d="M20 20 L35 12 A17 17 0 1 0 35 28 Z" class="pad-leaf-fill" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" />
              <path d="M20 20 L7 14 M20 20 L8 27 M20 20 L19 5 M20 20 L19 35" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" opacity="0.5" />
            </svg>
          </div>
        `;
        cell.appendChild(padEl);
        this.padEls.set(pos, padEl);
      }

      const currDir = currentByPos.get(pos);
      if (currDir) {
        cell.classList.add('cell-current');
        const angle = HINT_ANGLE[currDir];
        const currEl = document.createElement('div');
        currEl.className = 'current-tile';
        currEl.innerHTML = `
          <svg viewBox="0 0 40 40" class="current-svg" style="transform: rotate(${angle}deg)" aria-hidden="true">
            <path d="M11 11 L20 20 L11 29 M21 11 L30 20 L21 29" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        `;
        cell.appendChild(currEl);
      }

      if (wrapRowSet.size > 0 || wrapColSet.size > 0) {
        const r = Math.floor(pos / size);
        const c = pos % size;
        const onWrapRow = wrapRowSet.has(r);
        const onWrapCol = wrapColSet.has(c);
        if ((onWrapRow || onWrapCol) && !wallSet.has(pos) && !goalColorByPos.has(pos)) {
          cell.classList.add('cell-warp-lane');
        }
        const addMouth = (side: 'l' | 'r' | 't' | 'b', angle: number) => {
          const m = document.createElement('div');
          m.className = `warp-mouth warp-mouth-${side}`;
          m.innerHTML = `
            <svg viewBox="0 0 16 16" class="warp-mouth-svg" style="transform: rotate(${angle}deg)" aria-hidden="true">
              <path d="M6 3 L11 8 L6 13" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          `;
          cell.appendChild(m);
        };
        if (onWrapRow && c === 0) addMouth('l', 180);
        if (onWrapRow && c === size - 1) addMouth('r', 0);
        if (onWrapCol && r === 0) addMouth('t', -90);
        if (onWrapCol && r === size - 1) addMouth('b', 90);
      }

      this.gridEl.appendChild(cell);
    }

    this.pawnsLayer.innerHTML = '';
    this.pawnEls.clear();
    this.boulderEls = [];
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
        if (hasForest) {
          const leaf = document.createElement('span');
          leaf.className = 'vine-leaf';
          barEl.appendChild(leaf);
        }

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

    const initBoulders = boulders ?? level.boulders ?? [];
    for (let bi = 0; bi < initBoulders.length; bi++) {
      const slot = document.createElement('div');
      slot.className = 'boulder-slot';
      const block = document.createElement('div');
      block.className = 'boulder-block';
      block.innerHTML = `
        <svg viewBox="0 0 40 40" class="boulder-svg" aria-hidden="true">
          <rect x="6" y="6" width="28" height="28" rx="3" fill="none" stroke="currentColor" stroke-width="2.4" />
          <path d="M10 10 L30 30 M30 10 L10 30" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" opacity="0.65" />
        </svg>
      `;
      slot.appendChild(block);
      this.pawnsLayer.appendChild(slot);
      this.boulderEls.push(slot);
    }

    this.pawnsLayer.classList.add('no-anim');
    this.updatePawns(pawns, [], null);
    this.updateBoulders(initBoulders);
    void this.pawnsLayer.offsetWidth;
    this.pawnsLayer.classList.remove('no-anim');
    this.setColorBlind(this.colorBlind);
  }

  updatePawns(
    pawns: PawnState[],
    blockedIds: number[],
    dir: Direction | null,
    maxSlideCells = 1,
    wrappedIds: number[] = []
  ): void {
    if (!this.level) return;
    const size = this.level.size;
    const blockedSet = new Set(blockedIds);
    const wrappedSet = new Set(wrappedIds);
    const slideMs = this.mode === 'ice' ? Math.min(270, 120 + maxSlideCells * 28) : 145;
    this.root.style.setProperty('--slide-ms', `${slideMs}ms`);

    for (const p of pawns) {
      const el = this.pawnEls.get(p.id);
      if (!el) continue;
      const r = Math.floor(p.pos / size);
      const c = p.pos % size;
      const seated = isGoalCellForColor(this.level, p.pos, p.color);
      el.classList.toggle('is-seated', seated);

      if (dir && wrappedSet.has(p.id)) {
        // Snap across the wrapped edge without sliding backwards across the interior, then emerge from the tunnel mouth
        el.style.transition = 'none';
        el.style.setProperty('--col', String(c));
        el.style.setProperty('--row', String(r));
        void el.offsetWidth;
        el.style.transition = '';
        const disc = el.firstElementChild as HTMLElement | null;
        if (disc) {
          const [bx, by] = BUMP_OFFSET[dir];
          const sx = -Math.sign(bx) * 42;
          const sy = -Math.sign(by) * 42;
          const scale = seated ? ' scale(0.92)' : '';
          disc.animate(
            [
              { transform: `translate(${sx}%, ${sy}%) scale(0.76)`, opacity: 0.25 },
              { transform: `translate(0px, 0px)${scale}`, opacity: 1 },
            ],
            { duration: 175, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          );
        }
        continue;
      }

      el.style.setProperty('--col', String(c));
      el.style.setProperty('--row', String(r));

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

  updateCracked(intactCracked: number[], justBroken: number[] = []): void {
    if (this.crackedEls.size === 0) return;
    const intactSet = new Set(intactCracked);
    const brokenSet = new Set(justBroken);
    for (const [pos, el] of this.crackedEls.entries()) {
      const shattered = !intactSet.has(pos);
      el.classList.toggle('is-shattered', shattered);
      if (brokenSet.has(pos)) {
        el.animate(
          [
            { transform: 'scale(1)', opacity: 1 },
            { transform: 'scale(1.1)', opacity: 0.9, offset: 0.3 },
            { transform: 'scale(0.65)', opacity: 0 },
          ],
          { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
        );
      }
    }
  }

  updatePads(intactPads: number[], justSunk: number[] = []): void {
    if (this.padEls.size === 0) return;
    const intactSet = new Set(intactPads);
    const sunkSet = new Set(justSunk);
    for (const [pos, el] of this.padEls.entries()) {
      const sunk = !intactSet.has(pos);
      el.classList.toggle('is-sunk', sunk);
      if (sunkSet.has(pos)) {
        const leaf = el.querySelector<HTMLElement>('.pad-leaf');
        leaf?.animate(
          [
            { transform: 'scale(1)', opacity: 1 },
            { transform: 'scale(0.6)', opacity: 0 },
          ],
          { duration: 200, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
        );
      }
    }
  }

  updateBoulders(boulders: number[]): void {
    if (!this.level || this.boulderEls.length === 0) return;
    const size = this.level.size;
    for (let i = 0; i < this.boulderEls.length; i++) {
      const pos = boulders[i];
      if (pos === undefined) continue;
      const el = this.boulderEls[i];
      el.style.setProperty('--col', String(pos % size));
      el.style.setProperty('--row', String(Math.floor(pos / size)));
    }
  }

  showHint(dir: Direction): void {
    this.clearHint();
    const angle = HINT_ANGLE[dir];
    this.hintOverlay.innerHTML = `
      <div class="hint-badge" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="38" height="38" style="transform: rotate(${angle}deg)">
          <path d="M5 12h14M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </div>
    `;
    this.hintOverlay.classList.add('visible');
    this.hintTimer = window.setTimeout(() => {
      this.hintOverlay.classList.remove('visible');
      this.hintTimer = null;
    }, 1100);
  }

  showUndoHint(): void {
    this.clearHint();
    this.hintOverlay.innerHTML = `
      <div class="hint-badge" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="36" height="36">
          <path d="M9 14L4 9l5-5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" />
          <path d="M20 20v-7a4 4 0 0 0-4-4H4" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </div>
    `;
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
