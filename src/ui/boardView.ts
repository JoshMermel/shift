import { isGoalCellForColor } from '../engine/game';
import type { Biome, Direction, GameMode, LevelData, MirrorKind, PawnState } from '../engine/types';
import { getPalette } from './colors';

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
  private fxLayer: HTMLDivElement;
  private hintOverlay: HTMLDivElement;
  private pawnEls = new Map<number, HTMLDivElement>();
  private coloredPawnEls: { el: HTMLDivElement; color: number }[] = [];
  private coloredGoalEls: { el: HTMLDivElement; color: number }[] = [];
  private goalCellByPos = new Map<number, HTMLDivElement>();
  private boulderEls: HTMLDivElement[] = [];
  private crackedEls = new Map<number, { tile: HTMLDivElement; rubble: HTMLDivElement }>();
  private crackedTimers: number[] = [];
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

    this.fxLayer = document.createElement('div');
    this.fxLayer.className = 'fx-layer';

    this.hintOverlay = document.createElement('div');
    this.hintOverlay.className = 'hint-overlay';

    this.root.append(this.gridEl, this.pawnsLayer, this.fxLayer, this.hintOverlay);
  }

  private clearCrackedTimers(): void {
    for (const id of this.crackedTimers) window.clearTimeout(id);
    this.crackedTimers = [];
  }

  private reducedMotion(): boolean {
    return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  }

  setColorBlind(enabled: boolean): void {
    this.colorBlind = enabled;
    this.root.classList.toggle('color-blind', enabled);
    const palette = getPalette(enabled);
    for (const item of this.coloredGoalEls) {
      const spec = palette[item.color % palette.length];
      item.el.style.setProperty('--goal-bg', spec.goalBg);
      item.el.style.setProperty('--goal-border', spec.goalBorder);
    }
    for (const item of this.coloredPawnEls) {
      const spec = palette[item.color % palette.length];
      item.el.style.setProperty('--pawn-color', spec.pawn);
    }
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
    this.clearCrackedTimers();
    this.fxLayer.innerHTML = '';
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
    this.root.classList.toggle('biome-swamp', primaryBiome === 'swamp');
    this.root.classList.toggle('biome-tidepool', primaryBiome === 'tidepool');
    this.root.classList.toggle('biome-mines', primaryBiome === 'mines');
    this.root.classList.toggle('biome-lunar', primaryBiome === 'lunar');
    this.root.classList.toggle('biome-hive', primaryBiome === 'hive');
    this.root.classList.toggle('biome-amber', primaryBiome === 'amber');
    this.root.classList.toggle('biome-crystal', primaryBiome === 'crystal');
    this.root.classList.toggle('biome-meadow', primaryBiome === 'meadow');
    this.root.classList.toggle('has-amber', Boolean(level.amber));
    this.root.classList.toggle('has-forest', hasForest);
    this.root.classList.toggle('grid-large', size >= 7);

    const coloredCount = pawns.filter((p) => p.color >= 0).length;
    const neutralCount = pawns.length - coloredCount;
    const features: string[] = [
      mode === 'ice' ? 'Ice sliding' : mode === 'lunar' ? 'Lunar 2-step' : 'Classic',
    ];
    if (level.links && level.links.length > 0) features.push('vine-linked dots');
    if (level.cracked && level.cracked.length > 0) features.push('crumbling bricks');
    if (level.pads && level.pads.length > 0) features.push('sinking lily pads');
    if (level.currents && level.currents.length > 0) features.push('water currents');
    if (level.boulders && level.boulders.length > 0) features.push('pushable boulder');
    if (level.amber) features.push('amber lock-on-goal');
    if (level.mirrors && level.mirrors.length > 0) features.push('crystal mirror deflectors');
    if (level.springs && level.springs.length > 0) features.push('meadow spring tiles');
    if (neutralCount > 0) features.push(`${neutralCount} neutral dot${neutralCount === 1 ? '' : 's'}`);
    this.root.setAttribute('role', 'img');
    this.root.setAttribute(
      'aria-label',
      `${size} by ${size} SHIFT puzzle board, ${coloredCount} colored dot${coloredCount === 1 ? '' : 's'}, ${features.join(', ')}`
    );

    this.gridEl.innerHTML = '';
    this.crackedEls.clear();
    this.padEls.clear();
    this.coloredGoalEls = [];
    this.goalCellByPos.clear();
    const palette = getPalette(this.colorBlind);
    const wallSet = new Set(level.walls);
    const allCrackedSet = new Set(level.cracked ?? []);
    const intactSet = new Set(intactCracked ?? level.cracked ?? []);
    const allPadsSet = new Set(level.pads ?? []);
    const intactPadSet = new Set(intactPads ?? level.pads ?? []);
    const currentByPos = new Map<number, Direction>(level.currents ?? []);
    const mirrorByPos = new Map<number, MirrorKind>(level.mirrors ?? []);
    const springSet = new Set(level.springs ?? []);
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
        const spec = palette[colIdx % palette.length];
        cell.classList.add('cell-goal');
        cell.style.setProperty('--goal-bg', spec.goalBg);
        cell.style.setProperty('--goal-border', spec.goalBorder);
        this.coloredGoalEls.push({ el: cell, color: colIdx });
        this.goalCellByPos.set(pos, cell);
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
        const shattered = !intactSet.has(pos);
        const rubbleEl = document.createElement('div');
        rubbleEl.className = 'cracked-rubble';
        if (shattered) rubbleEl.classList.add('is-visible');
        rubbleEl.innerHTML = `
          <svg viewBox="0 0 40 40" class="cracked-rubble-svg" aria-hidden="true">
            <rect x="4" y="5" width="5.5" height="3.5" rx="0.8" transform="rotate(-14 6.7 6.7)" />
            <rect x="30" y="6" width="4.5" height="3.2" rx="0.8" transform="rotate(18 32.2 7.6)" />
            <rect x="29" y="31" width="5.5" height="3.5" rx="0.8" transform="rotate(-12 31.7 32.7)" />
            <rect x="5" y="32" width="4" height="3" rx="0.8" transform="rotate(16 7 33.5)" />
          </svg>
        `;
        cell.appendChild(rubbleEl);

        const crackedEl = document.createElement('div');
        crackedEl.className = 'cracked-tile';
        if (shattered) crackedEl.classList.add('is-shattered');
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
        this.crackedEls.set(pos, { tile: crackedEl, rubble: rubbleEl });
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

      const mirrorKind = mirrorByPos.get(pos);
      if (mirrorKind) {
        cell.classList.add('cell-mirror');
        const mirEl = document.createElement('div');
        mirEl.className = 'mirror-tile';
        const lineCoords = mirrorKind === '/' ? 'x1="8" y1="32" x2="32" y2="8"' : 'x1="8" y1="8" x2="32" y2="32"';
        mirEl.innerHTML = `
          <svg viewBox="0 0 40 40" class="mirror-svg" aria-hidden="true">
            <line ${lineCoords} stroke="currentColor" stroke-width="5.2" stroke-linecap="round" />
          </svg>
        `;
        cell.appendChild(mirEl);
      }

      if (springSet.has(pos)) {
        cell.classList.add('cell-spring');
        const spEl = document.createElement('div');
        spEl.className = 'spring-tile';
        spEl.innerHTML = `
          <svg viewBox="0 0 40 40" class="spring-svg" aria-hidden="true">
            <line x1="9" y1="11" x2="31" y2="11" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" />
            <path d="M12 15 L28 19.5 L12 24 L28 28.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" />
            <line x1="11" y1="31" x2="29" y2="31" stroke="currentColor" stroke-width="3" stroke-linecap="round" />
          </svg>
        `;
        cell.appendChild(spEl);
      }

      this.gridEl.appendChild(cell);
    }

    this.pawnsLayer.innerHTML = '';
    this.pawnEls.clear();
    this.coloredPawnEls = [];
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
      const spec = isNeutral ? null : palette[p.color % palette.length];
      const el = document.createElement('div');
      el.className = 'pawn-slot';
      if (isNeutral) el.classList.add('pawn-neutral');
      if (spec) {
        el.style.setProperty('--pawn-color', spec.pawn);
        this.coloredPawnEls.push({ el, color: p.color });
      }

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

  updatePawns(pawns: PawnState[], blockedIds: number[], dir: Direction | null, maxSlideCells = 1): void {
    if (!this.level) return;
    const size = this.level.size;
    const blockedSet = new Set(blockedIds);
    const slideMs =
      this.mode === 'ice'
        ? Math.min(270, 120 + maxSlideCells * 28)
        : this.mode === 'lunar'
          ? maxSlideCells >= 2
            ? 175
            : 140
          : 145;
    this.root.style.setProperty('--slide-ms', `${slideMs}ms`);

    const lockedGoalPositions = new Set<number>();
    for (const p of pawns) {
      const el = this.pawnEls.get(p.id);
      if (!el) continue;
      const r = Math.floor(p.pos / size);
      const c = p.pos % size;
      el.style.setProperty('--col', String(c));
      el.style.setProperty('--row', String(r));
      const seated = isGoalCellForColor(this.level, p.pos, p.color);
      el.classList.toggle('is-seated', seated);
      const amberLocked = Boolean(this.level.amber && seated);
      el.classList.toggle('is-amber-locked', amberLocked);
      if (amberLocked) lockedGoalPositions.add(p.pos);

      if (dir && blockedSet.has(p.id) && !this.reducedMotion()) {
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

    if (this.level.amber) {
      for (const [pos, gCell] of this.goalCellByPos.entries()) {
        gCell.classList.toggle('is-amber-locked', lockedGoalPositions.has(pos));
      }
    }

    if (this.linkRefs.length > 0) {
      const pawnById = new Map(pawns.map((p) => [p.id, p]));
      for (const ref of this.linkRefs) {
        const anchor = pawnById.get(ref.anchorId);
        if (!anchor) continue;
        ref.slotEl.style.setProperty('--col', String(anchor.pos % size));
        ref.slotEl.style.setProperty('--row', String(Math.floor(anchor.pos / size)));
        if (dir && blockedSet.has(anchor.id) && !this.reducedMotion()) {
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

  animateSpringHop(pawnIds: number[]): void {
    if (this.reducedMotion()) return;
    for (const id of pawnIds) {
      const el = this.pawnEls.get(id);
      const disc = el?.firstElementChild as HTMLElement | null;
      if (!disc) continue;
      disc.animate(
        [
          { transform: 'scale(0.86)' },
          { transform: 'scale(1.26)', offset: 0.45 },
          { transform: 'scale(1)' },
        ],
        { duration: 210, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
    }
  }

  updateCracked(
    intactCracked: number[],
    justBroken: number[] = [],
    impactDir: Direction | null = null,
    maxSlideCells = 1
  ): void {
    if (this.crackedEls.size === 0) return;
    this.clearCrackedTimers();
    const intactSet = new Set(intactCracked);
    const brokenSet = new Set(justBroken);
    const reduced = this.reducedMotion();

    // Sync any bricks not currently breaking (handles Undo, Reset, and flushes prior timers)
    for (const [pos, { tile, rubble }] of this.crackedEls.entries()) {
      if (brokenSet.has(pos)) continue;
      const shattered = !intactSet.has(pos);
      tile.classList.remove('is-instant-break');
      tile.classList.toggle('is-shattered', shattered);
      rubble.classList.toggle('is-visible', shattered);
    }

    if (brokenSet.size === 0) {
      this.fxLayer.innerHTML = '';
      return;
    }

    const delayMs =
      reduced || !impactDir
        ? 0
        : maxSlideCells > 1
          ? Math.min(125, 35 + maxSlideCells * 22)
          : 50;

    for (const pos of brokenSet) {
      const ref = this.crackedEls.get(pos);
      if (!ref) continue;
      const { tile, rubble } = ref;

      if (reduced) {
        tile.classList.add('is-instant-break', 'is-shattered');
        rubble.classList.add('is-visible');
        continue;
      }

      // Brief impact shudder right before breaking
      if (impactDir && delayMs > 0) {
        const [bx, by] = BUMP_OFFSET[impactDir];
        tile.animate(
          [
            { transform: 'translate(0px, 0px)' },
            { transform: `translate(${Math.round(bx * 0.45)}px, ${Math.round(by * 0.45)}px)` },
          ],
          { duration: delayMs, easing: 'ease-in' }
        );
      }

      const triggerBreak = (): void => {
        tile.classList.add('is-instant-break', 'is-shattered');
        rubble.classList.add('is-visible');
        this.spawnBrickShards(pos, impactDir);
      };

      if (delayMs === 0) {
        triggerBreak();
      } else {
        const tid = window.setTimeout(() => {
          this.crackedTimers = this.crackedTimers.filter((x) => x !== tid);
          triggerBreak();
        }, delayMs);
        this.crackedTimers.push(tid);
      }
    }
  }

  private spawnBrickShards(pos: number, dir: Direction | null): void {
    if (!this.level) return;
    const size = this.level.size;
    const burst = document.createElement('div');
    burst.className = 'brick-burst';
    burst.style.setProperty('--col', String(pos % size));
    burst.style.setProperty('--row', String(Math.floor(pos / size)));

    const biasX = dir === 'R' ? 11 : dir === 'L' ? -11 : 0;
    const biasY = dir === 'D' ? 11 : dir === 'U' ? -11 : 0;

    // Four flat brick chunks splitting from each quadrant outward along impact direction
    const chunks: { cls: string; dx: number; dy: number; rot: number }[] = [
      { cls: 'shard-tl', dx: -15 + biasX, dy: -13 + biasY, rot: -34 },
      { cls: 'shard-tr', dx: 15 + biasX, dy: -12 + biasY, rot: 28 },
      { cls: 'shard-bl', dx: -14 + biasX, dy: 14 + biasY, rot: -26 },
      { cls: 'shard-br', dx: 15 + biasX, dy: 14 + biasY, rot: 36 },
    ];

    let finished = 0;
    for (const ch of chunks) {
      const shard = document.createElement('span');
      shard.className = `brick-shard ${ch.cls}`;
      burst.appendChild(shard);
      const anim = shard.animate(
        [
          { transform: 'translate(0px, 0px) rotate(0deg) scale(1)', opacity: 1 },
          {
            transform: `translate(${Math.round(ch.dx * 0.65)}px, ${Math.round(ch.dy * 0.65)}px) rotate(${Math.round(ch.rot * 0.65)}deg) scale(0.92)`,
            opacity: 0.95,
            offset: 0.48,
          },
          {
            transform: `translate(${ch.dx}px, ${ch.dy}px) rotate(${ch.rot}deg) scale(0.55)`,
            opacity: 0,
          },
        ],
        { duration: 310, easing: 'cubic-bezier(0.18, 0.88, 0.32, 1)', fill: 'forwards' }
      );
      anim.onfinish = () => {
        if (++finished >= chunks.length) burst.remove();
      };
    }

    this.fxLayer.appendChild(burst);
  }

  updatePads(intactPads: number[], justSunk: number[] = []): void {
    if (this.padEls.size === 0) return;
    const intactSet = new Set(intactPads);
    const sunkSet = new Set(justSunk);
    for (const [pos, el] of this.padEls.entries()) {
      const sunk = !intactSet.has(pos);
      el.classList.toggle('is-sunk', sunk);
      if (sunkSet.has(pos) && !this.reducedMotion()) {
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

  showUnknownHint(): void {
    this.clearHint();
    this.hintOverlay.innerHTML = `
      <div class="hint-badge" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="34" height="34">
          <path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.5-3 4" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" />
          <circle cx="12" cy="17.8" r="1.4" fill="currentColor" />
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
