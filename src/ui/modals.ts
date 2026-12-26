import {
  allBooks,
  bookDisplayTitle,
  booksForMode,
  gimmickBiomesOf,
  modeToDefaultBiome,
} from '../data/biomes';
import { maxTotalPawnsForParams, normalizeCustomParams } from '../engine/generator';
import { tierBadgeText } from '../engine/scoring';
import { getLevelProgress, type ProgressMap } from '../engine/storage';
import type {
  BookData,
  CustomGenParams,
  GameMode,
  LengthPreset,
  SettingsState,
} from '../engine/types';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export interface BookStats {
  cleared: number;
  trophies: number;
  stars: number;
}

export function computeBookStats(book: BookData, progress: ProgressMap): BookStats {
  let cleared = 0;
  let trophies = 0;
  let stars = 0;
  for (const lv of book.levels) {
    const p = getLevelProgress(progress, lv, book.mode);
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

export function renderSettingsModalShell(settings: SettingsState, open: boolean): string {
  const soundOn = !settings.muted;
  const hapticsOn = settings.haptics;
  const cbOn = settings.colorBlind;
  const vimOn = settings.vimMode;
  const theme = settings.theme;
  return `
    <div class="modal-backdrop ${open ? 'visible' : ''}" data-settings-modal aria-hidden="${!open}" ${open ? '' : 'inert'}>
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="Settings">
        <div class="modal-header">
          <h3>Settings</h3>
          <button type="button" class="text-btn" data-close-modal>Done</button>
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
          <button type="button" class="toggle-btn ${soundOn ? 'is-on' : ''}" data-toggle="sound" aria-pressed="${soundOn}">${soundOn ? 'On' : 'Off'}</button>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">Haptics</div>
            <div class="setting-desc">Subtle mobile vibration on bumps, goal locks, and solves.</div>
          </div>
          <button type="button" class="toggle-btn ${hapticsOn ? 'is-on' : ''}" data-toggle="haptics" aria-pressed="${hapticsOn}">${hapticsOn ? 'On' : 'Off'}</button>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">Color-blind mode</div>
            <div class="setting-desc">Color-blind-safe palette and matching shapes (● ▲ ■ ◆ ★) on dots and goals.</div>
          </div>
          <button type="button" class="toggle-btn ${cbOn ? 'is-on' : ''}" data-toggle="colorblind" aria-pressed="${cbOn}">${cbOn ? 'On' : 'Off'}</button>
        </div>
        <div class="setting-row">
          <div>
            <div class="setting-title">Vim mode</div>
            <div class="setting-desc">hjkl move · u undo · r redo · x reset · / hint</div>
          </div>
          <button type="button" class="toggle-btn ${vimOn ? 'is-on' : ''}" data-toggle="vim" aria-pressed="${vimOn}">${vimOn ? 'On' : 'Off'}</button>
        </div>
      </div>
    </div>
  `;
}

export function renderBookPickerModalShell(open: boolean): string {
  return `
    <div class="modal-backdrop ${open ? 'visible' : ''}" data-book-modal aria-hidden="${!open}" ${open ? '' : 'inert'}>
      <div class="modal-card modal-card-wide" role="dialog" aria-modal="true" aria-label="Choose a pack">
        <div class="modal-header">
          <h3 data-book-picker-title>Choose a pack</h3>
          <button type="button" class="text-btn" data-close-modal>Done</button>
        </div>
        <div class="modal-scroll" data-book-picker-body></div>
      </div>
    </div>
  `;
}

const PICKER_MODES: readonly { id: GameMode; label: string; sub: string; desc: string; swatch: string }[] = [
  { id: 'classic', label: 'Classic', sub: '1 step', desc: 'Shift 1 step', swatch: 'caves' },
  { id: 'ice', label: 'Ice', sub: 'Slide', desc: 'Slide until blocked', swatch: 'ice' },
  { id: 'lunar', label: 'Lunar', sub: 'Leap 2', desc: 'Leap 2 spaces', swatch: 'lunar' },
];

export function renderBookPickerBody(
  body: HTMLElement,
  titleEl: HTMLElement | null,
  opts: {
    pickerMode: GameMode;
    currentBookId: number | null;
    isCustomActive: boolean;
    progress: ProgressMap;
    onPickMode: (mode: GameMode) => void;
    onPickCustom: () => void;
    onChooseBook: (bookId: number) => void;
  }
): void {
  if (titleEl) {
    titleEl.textContent = 'Choose a pack';
  }

  let clearedAll = 0;
  let trophiesAll = 0;
  for (const b of allBooks) {
    const st = computeBookStats(b, opts.progress);
    clearedAll += st.cleared;
    trophiesAll += st.trophies;
  }

  const activeMode = PICKER_MODES.find((m) => m.id === opts.pickerMode) ?? PICKER_MODES[0];
  const { pure, biomes, hybrids } = booksForMode(opts.pickerMode);
  const baseSwatch = modeToDefaultBiome(opts.pickerMode);

  const tabsHtml = PICKER_MODES.map((m) => {
    const isSel = m.id === opts.pickerMode;
    return `
      <button type="button" role="tab" class="bp-mode-tab ${isSel ? 'is-active' : ''}" data-pick-mode="${m.id}" aria-selected="${isSel}">
        <span class="bp-mode-tab-head">
          <span class="bp-swatch bp-swatch-sm bp-swatch-${m.swatch}" aria-hidden="true"></span>
          <span>${m.label}</span>
        </span>
        <span class="bp-mode-tab-sub">${m.sub}</span>
      </button>
    `;
  }).join('');

  const tiersHtml = pure
    .map((book) => {
      const st = computeBookStats(book, opts.progress);
      const isCurrent = book.id === opts.currentBookId;
      const doneClass = st.cleared >= book.levels.length ? ' is-done' : '';
      const trophyHtml = st.trophies > 0 ? `<span class="bp-tier-trophy">🏆 ${st.trophies}</span>` : '';
      return `
        <button type="button" class="bp-tier-card ${isCurrent ? 'is-current' : ''}" data-choose-book="${book.id}" ${isCurrent ? 'aria-current="true"' : ''}>
          <div class="bp-card-head">
            <span class="bp-swatch bp-swatch-sm bp-swatch-${baseSwatch}" aria-hidden="true"></span>
            <span class="bp-tier-name">${escapeHtml(book.name)}</span>
          </div>
          ${book.subtitle ? `<div class="bp-tier-sub">${escapeHtml(book.subtitle)}</div>` : ''}
          <div class="bp-card-meta${doneClass}"><span>${st.cleared}/${book.levels.length}</span>${trophyHtml}</div>
        </button>
      `;
    })
    .join('');

  const renderGimmickCard = (book: BookData) => {
    const st = computeBookStats(book, opts.progress);
    const isCurrent = book.id === opts.currentBookId;
    const gBiomes = gimmickBiomesOf(book);
    const swatchId = gBiomes[0] ?? baseSwatch;
    const doneClass = st.cleared >= book.levels.length ? ' is-done' : '';
    const countText = `${st.cleared}/${book.levels.length}${st.trophies > 0 ? ` · 🏆 ${st.trophies}` : ''}`;
    return `
      <button type="button" class="bp-card ${isCurrent ? 'is-current' : ''}" data-choose-book="${book.id}" ${isCurrent ? 'aria-current="true"' : ''}>
        <div class="bp-card-top">
          <div class="bp-card-head">
            <span class="bp-swatch bp-swatch-${swatchId}" aria-hidden="true"></span>
            <span class="bp-card-name">${escapeHtml(book.name)}</span>
          </div>
          <span class="bp-card-count${doneClass}">${countText}</span>
        </div>
        ${book.subtitle ? `<div class="bp-card-blurb">${escapeHtml(book.subtitle)}</div>` : ''}
      </button>
    `;
  };

  const renderHybridCard = (book: BookData) => {
    const st = computeBookStats(book, opts.progress);
    const isCurrent = book.id === opts.currentBookId;
    const gBiomes = gimmickBiomesOf(book);
    const doneClass = st.cleared >= book.levels.length ? ' is-done' : '';
    const countText = `${st.cleared}/${book.levels.length}${st.trophies > 0 ? ` · 🏆 ${st.trophies}` : ''}`;
    const swatches = gBiomes
      .map((id) => `<span class="bp-swatch bp-swatch-sm bp-swatch-${id}" aria-hidden="true"></span>`)
      .join('');
    return `
      <button type="button" class="bp-card ${isCurrent ? 'is-current' : ''}" data-choose-book="${book.id}" ${isCurrent ? 'aria-current="true"' : ''}>
        <div class="bp-card-top">
          <div class="bp-card-head">
            <span class="bp-dual-swatch" aria-hidden="true">${swatches}</span>
            <span class="bp-card-name">${escapeHtml(book.name)}</span>
          </div>
          <span class="bp-card-count${doneClass}">${countText}</span>
        </div>
        ${book.subtitle ? `<div class="bp-card-blurb">${escapeHtml(book.subtitle)}</div>` : ''}
      </button>
    `;
  };

  const hybridsHtml =
    hybrids.length > 0
      ? `
        <div class="bp-section">
          <div class="bp-section-head">
            <span class="bp-section-label">Hybrids</span>
            <span class="bp-section-sub">Two gimmicks combined</span>
          </div>
          <div class="bp-cards">
            ${hybrids.map(renderHybridCard).join('')}
          </div>
        </div>
      `
      : '';

  body.innerHTML = `
    <div class="bp-tabs-sticky">
      <div class="bp-mode-tabs" role="tablist" aria-label="Movement mode">
        ${tabsHtml}
      </div>
    </div>

    <div class="bp-section">
      <div class="bp-section-head">
        <span class="bp-section-label">${activeMode.label} · Pure</span>
        <span class="bp-section-sub">${activeMode.desc}</span>
      </div>
      <div class="bp-tiers">
        ${tiersHtml}
      </div>
    </div>

    <div class="bp-section">
      <div class="bp-section-head">
        <span class="bp-section-label">Biomes</span>
        <span class="bp-section-sub">${opts.pickerMode === 'classic' ? 'Each starts gentle and ramps up' : `${activeMode.label} + biome gimmick`}</span>
      </div>
      <div class="bp-cards">
        ${biomes.map(renderGimmickCard).join('')}
      </div>
    </div>

    ${hybridsHtml}

    <div class="bp-footer">
      <div class="bp-summary">
        <span>${allBooks.length} books</span>
        <span>·</span>
        <span><strong>${clearedAll}</strong> solved</span>
        <span>·</span>
        <span>🏆 <strong>${trophiesAll}</strong></span>
      </div>
      <button type="button" class="text-btn bp-custom-btn ${opts.isCustomActive ? 'is-current' : ''}" data-pick-custom>Custom Generator →</button>
    </div>
  `;

  body.querySelectorAll<HTMLButtonElement>('[data-pick-mode]').forEach((btn) => {
    btn.addEventListener('click', () => opts.onPickMode(btn.dataset.pickMode as GameMode));
  });
  body.querySelectorAll<HTMLButtonElement>('[data-choose-book]').forEach((btn) => {
    btn.addEventListener('click', () => opts.onChooseBook(Number(btn.dataset.chooseBook)));
  });
  body.querySelector('[data-pick-custom]')?.addEventListener('click', opts.onPickCustom);
}

export function renderBrowseModalShell(open: boolean): string {
  return `
    <div class="modal-backdrop ${open ? 'visible' : ''}" data-browse-modal aria-hidden="${!open}" ${open ? '' : 'inert'}>
      <div class="modal-card modal-card-wide" role="dialog" aria-modal="true" aria-label="Browse puzzles">
        <div class="modal-header">
          <h3 data-browse-title>Browse puzzles</h3>
          <button type="button" class="text-btn" data-close-modal>Done</button>
        </div>
        <div class="modal-scroll" data-browse-body></div>
      </div>
    </div>
  `;
}

export function renderBrowseBody(
  body: HTMLElement,
  titleEl: HTMLElement | null,
  opts: {
    book: BookData;
    currentLevelId: number;
    progress: ProgressMap;
    note: string | null;
    onJumpFirstUnsolved: () => void;
    onPickLevel: (levelId: number) => void;
  }
): void {
  const { book, currentLevelId, progress, note } = opts;
  const st = computeBookStats(book, progress);
  if (titleEl) {
    titleEl.textContent = bookDisplayTitle(book);
  }

  const renderTile = (lv: BookData['levels'][number]): string => {
    const prog = getLevelProgress(progress, lv, book.mode);
    const tier = prog?.tier ?? 'none';
    const badge = tierBadgeText(tier);
    const isCurrent = lv.id === currentLevelId ? ' is-current' : '';
    const tierDesc =
      tier === 'trophies'
        ? 'Perfect'
        : tier === 'stars3'
          ? '3 stars'
          : tier === 'stars2'
            ? '2 stars'
            : tier === 'stars1'
              ? '1 star'
              : 'Unsolved';
    const tileLabel = `Level ${lv.id}, ${tierDesc}${prog ? `, best ${prog.bestMoves} moves` : ''}`;
    return `
      <button type="button" class="browse-tile tier-${tier}${isCurrent}" data-browse-pick="${lv.id}" aria-label="${tileLabel}" ${isCurrent ? 'aria-current="true"' : ''}>
        <span class="browse-tile-num" aria-hidden="true">${lv.id}</span>
        ${badge ? `<span class="browse-tile-badge" aria-hidden="true">${badge}</span>` : ''}
      </button>
    `;
  };

  let gridHtml = '';
  if (book.chapters && book.chapters.length > 1) {
    gridHtml = book.chapters
      .map((ch) => {
        const chLevels = book.levels.filter((lv) => lv.id >= ch.start && lv.id <= ch.end);
        let chSolved = 0;
        let chTrophies = 0;
        for (const lv of chLevels) {
          const prog = getLevelProgress(progress, lv, book.mode);
          if (prog) {
            chSolved++;
            if (prog.tier === 'trophies') chTrophies++;
          }
        }
        const trophyStr = chTrophies > 0 ? ` · 🏆 ${chTrophies}` : '';
        return `
          <div class="browse-chapter">
            <div class="browse-chapter-head">
              <span class="browse-chapter-name">${escapeHtml(ch.name)}</span>
              <span class="browse-chapter-meta">${chSolved}/${chLevels.length}${trophyStr}</span>
            </div>
            <div class="browse-grid">${chLevels.map(renderTile).join('')}</div>
          </div>
        `;
      })
      .join('');
  } else {
    gridHtml = `<div class="browse-grid">${book.levels.map(renderTile).join('')}</div>`;
  }

  const noteHtml = note ? `<div class="browse-note">${escapeHtml(note)}</div>` : '';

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
    ${gridHtml}
  `;

  body.querySelector('[data-browse-jump]')?.addEventListener('click', opts.onJumpFirstUnsolved);
  body.querySelectorAll<HTMLButtonElement>('[data-browse-pick]').forEach((btn) => {
    btn.addEventListener('click', () => opts.onPickLevel(Number(btn.dataset.browsePick)));
  });

  requestAnimationFrame(() => {
    body.querySelector<HTMLElement>('.browse-tile.is-current')?.scrollIntoView({ block: 'center', behavior: 'instant' });
  });
}

export function renderCustomModalShell(open: boolean, generating: boolean): string {
  return `
    <div class="modal-backdrop ${open ? 'visible' : ''}" data-custom-modal aria-hidden="${!open}" ${open ? '' : 'inert'}>
      <div class="modal-card modal-card-wide" role="dialog" aria-modal="true" aria-label="Custom Puzzle Generator">
        <div class="modal-header">
          <h3>Custom Generator</h3>
          <button type="button" class="text-btn" data-close-modal>Done</button>
        </div>
        <div class="modal-scroll" data-custom-modal-body></div>
        <div class="gen-modal-footer">
          <button type="button" class="btn-primary gen-submit" data-generate-custom ${generating ? 'disabled' : ''}>
            ${generating ? 'Generating…' : 'Generate Puzzle'}
          </button>
        </div>
      </div>
    </div>
  `;
}

export function renderCustomBody(
  body: HTMLElement,
  opts: {
    params: CustomGenParams;
    error: string | null;
    onUpdate: (patch: Partial<CustomGenParams>, rerender: boolean) => void;
    onGenerate: () => void;
  }
): CustomGenParams {
  const p = normalizeCustomParams(opts.params);
  const maxTotal = maxTotalPawnsForParams(p);
  const maxColored = Math.min(5, maxTotal);
  const minColored = p.vines ? 2 : 1;
  const maxNeutral = p.crowded ? 0 : Math.min(2, Math.max(0, maxTotal - p.numPawns));

  const seg = (
    group: string,
    ariaLabel: string,
    options: { value: string; label: string; active: boolean; disabled?: boolean }[]
  ) =>
    `<div class="seg-group" role="group" aria-label="${ariaLabel}">${options
      .map(
        (o) =>
          `<button type="button" class="seg-btn ${o.active ? 'is-active' : ''}" data-gen-${group}="${o.value}" aria-pressed="${o.active}" ${
            o.disabled ? 'disabled' : ''
          }>${o.label}</button>`
      )
      .join('')}</div>`;

  const modeSeg = seg('mode', 'Movement', [
    { value: 'classic', label: 'Classic', active: p.mode === 'classic' },
    { value: 'lunar', label: 'Lunar', active: p.mode === 'lunar' },
    { value: 'ice', label: 'Ice', active: p.mode === 'ice' },
  ]);

  const sizeSeg = seg(
    'size',
    'Board size',
    [3, 4, 5, 6, 7].map((s) => ({ value: String(s), label: `${s}×${s}`, active: p.size === s }))
  );

  const gimmickDefs: { key: 'vines' | 'cracked' | 'pads' | 'currents' | 'boulder' | 'crowded'; label: string }[] = [
    { key: 'vines', label: 'Vines' },
    { key: 'cracked', label: 'Bricks' },
    { key: 'pads', label: 'Pads' },
    { key: 'currents', label: 'Currents' },
    { key: 'boulder', label: 'Boulder' },
    { key: 'crowded', label: 'Hive' },
  ];
  const gimmicksDisabled = p.size < 4;
  const activeGimmickNames: string[] = [];
  if (p.vines) activeGimmickNames.push('Vine-linked pair');
  if (p.cracked) activeGimmickNames.push('Crumbling bricks');
  if (p.pads) activeGimmickNames.push('Sinking lily pads');
  if (p.currents) activeGimmickNames.push('Water currents');
  if (p.boulder) activeGimmickNames.push('Pushable boulder');
  if (p.crowded) activeGimmickNames.push('Crowded hive (1–3 empty gaps)');
  const gimmicksHint = gimmicksDisabled
    ? 'Available on 4×4+ boards'
    : activeGimmickNames.length > 0
      ? activeGimmickNames.join(' + ')
      : 'Optional · Vines+Bricks, Currents+Boulder, or Hive+Vines';
  const gimmicksPills = `<div class="gimmick-pills" role="group" aria-label="Gimmicks">${gimmickDefs
    .map((g) => {
      const active = Boolean(p[g.key]);
      const disabled = gimmicksDisabled || (g.key === 'crowded' && p.size > 5);
      return `<button type="button" class="gimmick-pill ${active ? 'is-active' : ''}" data-gen-gimmick="${g.key}" aria-pressed="${active}" ${
        disabled ? 'disabled' : ''
      }>${g.label}</button>`;
    })
    .join('')}</div>`;

  const pawnsSeg = seg(
    'pawns',
    'Colored dots',
    [1, 2, 3, 4, 5].map((n) => ({
      value: String(n),
      label: String(n),
      active: p.numPawns === n,
      disabled: n < minColored || n > maxColored,
    }))
  );

  const colorsSeg = seg(
    'colors',
    'Colors',
    [1, 2, 3, 4, 5].map((c) => ({
      value: String(c),
      label: String(c),
      active: p.numColors === c,
      disabled: c > p.numPawns,
    }))
  );

  const neutralSeg = seg(
    'neutral',
    'Neutral dots',
    [0, 1, 2].map((n) => ({
      value: String(n),
      label: String(n),
      active: p.numNeutral === n,
      disabled: n > maxNeutral,
    }))
  );

  const lengthSeg = seg('length', 'Solution length', [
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
            <button type="button" class="stepper-btn" data-exact-step="-1" aria-label="Decrease exact moves" ${p.exactLength <= 3 ? 'disabled' : ''}>−</button>
            <input
              type="number"
              class="stepper-input"
              data-exact-input
              min="3"
              max="24"
              value="${p.exactLength}"
              aria-label="Exact solution length"
            />
            <button type="button" class="stepper-btn" data-exact-step="1" aria-label="Increase exact moves" ${p.exactLength >= 24 ? 'disabled' : ''}>+</button>
          </div>
        </div>
      `
      : '';

  const errHtml = opts.error ? `<p class="gen-error" data-gen-error></p>` : '';

  body.innerHTML = `
    <div class="gen-panel gen-panel-modal">
      <div class="gen-row">
        <div>
          <div class="gen-label">Movement</div>
          <div class="gen-hint">${
            p.mode === 'ice'
              ? 'Dots slide to walls or other dots'
              : p.mode === 'lunar'
                ? 'Dots leap 2 spaces until clipped'
                : 'Dots shift 1 cell together'
          }</div>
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
  if (errEl && opts.error) errEl.textContent = opts.error;

  body.querySelectorAll<HTMLButtonElement>('[data-gen-mode]').forEach((btn) => {
    btn.addEventListener('click', () => opts.onUpdate({ mode: btn.dataset.genMode as GameMode }, true));
  });
  body.querySelectorAll<HTMLButtonElement>('[data-gen-size]').forEach((btn) => {
    btn.addEventListener('click', () => opts.onUpdate({ size: Number(btn.dataset.genSize) }, true));
  });
  body.querySelectorAll<HTMLButtonElement>('[data-gen-gimmick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.genGimmick as 'vines' | 'cracked' | 'pads' | 'currents' | 'boulder' | 'crowded';
      const turningOn = !p[key];
      if (!turningOn) {
        opts.onUpdate({ [key]: false }, true);
        return;
      }
      if (key === 'crowded') {
        opts.onUpdate({ crowded: true, cracked: false, pads: false, currents: false, boulder: false }, true);
      } else if (key === 'vines') {
        opts.onUpdate({ vines: true, pads: false, currents: false, boulder: false }, true);
      } else if (key === 'cracked') {
        opts.onUpdate({ cracked: true, pads: false, currents: false, boulder: false, crowded: false }, true);
      } else if (key === 'pads') {
        opts.onUpdate({ pads: true, vines: false, cracked: false, currents: false, boulder: false, crowded: false }, true);
      } else {
        opts.onUpdate({ [key]: true, vines: false, cracked: false, pads: false, crowded: false }, true);
      }
    });
  });
  body.querySelectorAll<HTMLButtonElement>('[data-gen-pawns]').forEach((btn) => {
    btn.addEventListener('click', () => opts.onUpdate({ numPawns: Number(btn.dataset.genPawns) }, true));
  });
  body.querySelectorAll<HTMLButtonElement>('[data-gen-colors]').forEach((btn) => {
    btn.addEventListener('click', () => opts.onUpdate({ numColors: Number(btn.dataset.genColors) }, true));
  });
  body.querySelectorAll<HTMLButtonElement>('[data-gen-neutral]').forEach((btn) => {
    btn.addEventListener('click', () => opts.onUpdate({ numNeutral: Number(btn.dataset.genNeutral) }, true));
  });
  body.querySelectorAll<HTMLButtonElement>('[data-gen-length]').forEach((btn) => {
    btn.addEventListener('click', () => opts.onUpdate({ lengthPreset: btn.dataset.genLength as LengthPreset }, true));
  });
  body.querySelectorAll<HTMLButtonElement>('[data-exact-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      opts.onUpdate({ exactLength: p.exactLength + Number(btn.dataset.exactStep) }, true);
    });
  });

  const exactInput = body.querySelector<HTMLInputElement>('[data-exact-input]');
  exactInput?.addEventListener('input', () => {
    const parsed = Number(exactInput.value);
    if (Number.isFinite(parsed) && parsed >= 3 && parsed <= 24) {
      opts.onUpdate({ exactLength: parsed }, false);
    }
  });
  exactInput?.addEventListener('change', () => {
    const parsed = Number(exactInput.value);
    if (Number.isFinite(parsed)) opts.onUpdate({ exactLength: parsed }, true);
  });
  exactInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const parsed = Number(exactInput.value);
      if (Number.isFinite(parsed)) opts.onUpdate({ exactLength: parsed }, false);
      opts.onGenerate();
    }
  });

  return p;
}
