import {
  allBooks,
  bookDisplayTitle,
  booksForMode,
  categoryForBook,
  gimmickBiomesOf,
  isPureBaseBook,
  modeToDefaultBiome,
  type PickerCategory,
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
      <div class="modal-card modal-card-wide" role="dialog" aria-modal="true" aria-label="Library">
        <div class="modal-header">
          <h3 data-book-picker-title>Library</h3>
          <button type="button" class="text-btn" data-close-modal>Done</button>
        </div>
        <div class="modal-scroll" data-book-picker-body></div>
      </div>
    </div>
  `;
}

type EmblemId =
  | 'caves'
  | 'ice'
  | 'lunar'
  | 'forest'
  | 'desert'
  | 'temple'
  | 'swamp'
  | 'tidepool'
  | 'mines'
  | 'hive'
  | 'amber'
  | 'crystal'
  | 'meadow'
  | 'classicBiomes'
  | 'iceBiomes'
  | 'lunarBiomes'
  | 'custom';

const EMBLEM_TINT: Record<EmblemId, { bg: string; fg: string; accent: string }> = {
  caves: { bg: '#2c2d35', fg: '#f4f4f5', accent: '#38bdf8' },
  ice: { bg: '#0b3854', fg: '#7dd3fc', accent: '#e0f2fe' },
  lunar: { bg: '#212554', fg: '#c7d2fe', accent: '#818cf8' },
  forest: { bg: '#122b1a', fg: '#22c55e', accent: '#86efac' },
  desert: { bg: '#33280d', fg: '#eab308', accent: '#fde047' },
  temple: { bg: '#352014', fg: '#d98a57', accent: '#f0b68a' },
  swamp: { bg: '#152b22', fg: '#68b058', accent: '#38bdf8' },
  tidepool: { bg: '#0d2d2c', fg: '#14b8a6', accent: '#5eead4' },
  mines: { bg: '#2d2416', fg: '#cfa563', accent: '#e7c994' },
  hive: { bg: '#33250b', fg: '#e5ac2e', accent: '#fde68a' },
  amber: { bg: '#381e09', fg: '#e8831f', accent: '#fdba74' },
  crystal: { bg: '#221a3c', fg: '#a78bfa', accent: '#ddd6fe' },
  meadow: { bg: '#1c2c0d', fg: '#84cc16', accent: '#bef264' },
  classicBiomes: { bg: '#153624', fg: '#4ade80', accent: '#fbbf24' },
  iceBiomes: { bg: '#133b42', fg: '#2dd4bf', accent: '#c4b5fd' },
  lunarBiomes: { bg: '#321f4a', fg: '#d8b4fe', accent: '#fbbf24' },
  custom: { bg: '#26262b', fg: '#d4d4d8', accent: '#fafafa' },
};

function emblemSvg(id: EmblemId): string {
  const t = EMBLEM_TINT[id];
  switch (id) {
    case 'caves':
      return `<svg viewBox="0 0 28 28" class="bp-emblem-svg" aria-hidden="true">
        <rect x="3.5" y="3.5" width="9" height="9" rx="2.2" fill="none" stroke="#38bdf8" stroke-width="2.4"/>
        <circle cx="20" cy="8" r="4.6" fill="#38bdf8"/>
        <circle cx="8" cy="20" r="4.6" fill="#fb7185"/>
        <rect x="15.5" y="15.5" width="9" height="9" rx="2.2" fill="none" stroke="#fb7185" stroke-width="2.4"/>
      </svg>`;
    case 'ice':
      return `<svg viewBox="0 0 28 28" class="bp-emblem-svg" aria-hidden="true">
        <g stroke="${t.accent}" stroke-width="2.2" stroke-linecap="round" fill="none">
          <line x1="14" y1="3" x2="14" y2="25"/>
          <line x1="4.5" y1="8.5" x2="23.5" y2="19.5"/>
          <line x1="23.5" y1="8.5" x2="4.5" y2="19.5"/>
          <path d="M11 6 L14 8.8 L17 6"/>
          <path d="M11 22 L14 19.2 L17 22"/>
          <path d="M6.5 13 L9.8 11.5 L8.8 8"/>
          <path d="M21.5 15 L18.2 16.5 L19.2 20"/>
          <path d="M21.5 13 L18.2 11.5 L19.2 8"/>
          <path d="M6.5 15 L9.8 16.5 L8.8 20"/>
        </g>
        <circle cx="14" cy="14" r="2.6" fill="${t.fg}"/>
      </svg>`;
    case 'lunar':
      return `<svg viewBox="0 0 28 28" class="bp-emblem-svg" aria-hidden="true">
        <path d="M18.5 5.2 A9.5 9.5 0 1 0 22.8 18.8 A7.4 7.4 0 1 1 18.5 5.2 Z" fill="${t.fg}"/>
        <circle cx="21" cy="9.5" r="2.1" fill="${t.accent}"/>
      </svg>`;
    case 'classicBiomes':
      return `<svg viewBox="0 0 28 28" class="bp-emblem-svg" aria-hidden="true">
        <rect x="3" y="3" width="10" height="10" rx="2.5" fill="#22c55e"/>
        <rect x="15" y="3" width="10" height="10" rx="2.5" fill="#d98a57"/>
        <rect x="3" y="15" width="10" height="10" rx="2.5" fill="#a78bfa"/>
        <rect x="15" y="15" width="10" height="10" rx="2.5" fill="#f59e0b"/>
      </svg>`;
    case 'iceBiomes':
      return `<svg viewBox="0 0 28 28" class="bp-emblem-svg" aria-hidden="true">
        <line x1="3" y1="14" x2="9.5" y2="14" stroke="#7dd3fc" stroke-width="2.6" stroke-linecap="round"/>
        <polygon points="14,3.5 23.5,14 14,24.5 7.5,14" fill="#38bdf8" fill-opacity="0.28" stroke="#7dd3fc" stroke-width="2.2" stroke-linejoin="round"/>
        <line x1="19.5" y1="10.5" x2="25.5" y2="6.5" stroke="#c084fc" stroke-width="2.4" stroke-linecap="round"/>
        <line x1="19.5" y1="17.5" x2="25.5" y2="21.5" stroke="#fbbf24" stroke-width="2.4" stroke-linecap="round"/>
      </svg>`;
    case 'lunarBiomes':
      return `<svg viewBox="0 0 28 28" class="bp-emblem-svg" aria-hidden="true">
        <circle cx="14" cy="14" r="6.2" fill="#f59e0b"/>
        <ellipse cx="14" cy="14" rx="11.5" ry="4.4" transform="rotate(-24 14 14)" fill="none" stroke="#d8b4fe" stroke-width="2.4"/>
        <circle cx="22.5" cy="8.5" r="2.2" fill="#fde68a"/>
      </svg>`;
    case 'forest':
      return `<svg viewBox="0 0 28 28" class="bp-emblem-svg" aria-hidden="true">
        <line x1="8" y1="14" x2="20" y2="14" stroke="${t.fg}" stroke-width="4" stroke-linecap="round"/>
        <circle cx="7.5" cy="14" r="4.2" fill="#38bdf8"/>
        <circle cx="20.5" cy="14" r="4.2" fill="#f43f5e"/>
      </svg>`;
    case 'desert':
      return `<svg viewBox="0 0 28 28" class="bp-emblem-svg" aria-hidden="true">
        <circle cx="9.5" cy="14" r="4.5" fill="none" stroke="${t.fg}" stroke-width="2.6"/>
        <circle cx="19.5" cy="14" r="4.5" fill="#38bdf8"/>
      </svg>`;
    case 'temple':
      return `<svg viewBox="0 0 28 28" class="bp-emblem-svg" aria-hidden="true">
        <rect x="3" y="4" width="22" height="20" rx="2.5" fill="${t.fg}" opacity="0.25" stroke="${t.fg}" stroke-width="1.8"/>
        <path d="M3 11 H25 M3 17.5 H25 M14 4 V11 M9.5 11 V17.5 M18.5 11 V17.5 M14 17.5 V24" fill="none" stroke="${t.fg}" stroke-width="1.5"/>
        <path d="M16 11 L12.5 14.5 L15 17.5" fill="none" stroke="${t.accent}" stroke-width="1.8" stroke-linecap="round"/>
      </svg>`;
    case 'swamp':
      return `<svg viewBox="0 0 28 28" class="bp-emblem-svg" aria-hidden="true">
        <path d="M14 14 L24 9 A11 11 0 1 0 24 19 Z" fill="${t.fg}" stroke="${t.bg}" stroke-width="1.2" stroke-linejoin="round"/>
        <path d="M14 14 L6.5 10.5 M14 14 L7 18 M14 14 L13.5 5" stroke="${t.bg}" stroke-width="1.3" stroke-linecap="round" opacity="0.5"/>
      </svg>`;
    case 'tidepool':
      return `<svg viewBox="0 0 28 28" class="bp-emblem-svg" aria-hidden="true">
        <path d="M6 8 L13 14 L6 20 M14 8 L21 14 L14 20" fill="none" stroke="${t.fg}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
    case 'mines':
      return `<svg viewBox="0 0 28 28" class="bp-emblem-svg" aria-hidden="true">
        <rect x="4.5" y="4.5" width="19" height="19" rx="3" fill="${t.fg}" opacity="0.28" stroke="${t.fg}" stroke-width="2.2"/>
        <path d="M7.5 7.5 L20.5 20.5 M20.5 7.5 L7.5 20.5" stroke="${t.fg}" stroke-width="2" stroke-linecap="round"/>
      </svg>`;
    case 'hive':
      return `<svg viewBox="0 0 28 28" class="bp-emblem-svg" aria-hidden="true">
        <circle cx="7" cy="7" r="2.6" fill="none" stroke="${t.fg}" stroke-width="1.8"/>
        <circle cx="14" cy="7" r="2.6" fill="none" stroke="${t.fg}" stroke-width="1.8"/>
        <circle cx="21" cy="7" r="2.6" fill="#38bdf8"/>
        <circle cx="7" cy="14" r="2.6" fill="none" stroke="${t.fg}" stroke-width="1.8"/>
        <rect x="11.5" y="11.5" width="5" height="5" rx="1" fill="none" stroke="${t.accent}" stroke-width="1.2" stroke-dasharray="1.5 1.5"/>
        <circle cx="21" cy="14" r="2.6" fill="none" stroke="${t.fg}" stroke-width="1.8"/>
        <circle cx="7" cy="21" r="2.6" fill="#f43f5e"/>
        <circle cx="14" cy="21" r="2.6" fill="none" stroke="${t.fg}" stroke-width="1.8"/>
        <circle cx="21" cy="21" r="2.6" fill="none" stroke="${t.fg}" stroke-width="1.8"/>
      </svg>`;
    case 'amber':
      return `<svg viewBox="0 0 28 28" class="bp-emblem-svg" aria-hidden="true">
        <rect x="4" y="4" width="20" height="20" rx="4" fill="${t.fg}"/>
        <circle cx="14" cy="14" r="5" fill="${t.bg}"/>
        <circle cx="14" cy="14" r="2.4" fill="${t.accent}"/>
      </svg>`;
    case 'crystal':
      return `<svg viewBox="0 0 28 28" class="bp-emblem-svg" aria-hidden="true">
        <line x1="6" y1="22" x2="22" y2="6" stroke="${t.fg}" stroke-width="3.6" stroke-linecap="round"/>
        <circle cx="7.5" cy="9.5" r="2.4" fill="${t.accent}"/>
        <circle cx="20.5" cy="18.5" r="2.4" fill="${t.accent}" opacity="0.5"/>
      </svg>`;
    case 'meadow':
      return `<svg viewBox="0 0 28 28" class="bp-emblem-svg" aria-hidden="true">
        <line x1="6" y1="7" x2="22" y2="7" stroke="${t.fg}" stroke-width="2.6" stroke-linecap="round"/>
        <path d="M8 10.5 L20 14 L8 17.5 L20 20.5" fill="none" stroke="${t.accent}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        <line x1="7" y1="22.5" x2="21" y2="22.5" stroke="${t.fg}" stroke-width="2.4" stroke-linecap="round"/>
      </svg>`;
    case 'custom':
      return `<svg viewBox="0 0 28 28" class="bp-emblem-svg" aria-hidden="true">
        <line x1="4" y1="9" x2="24" y2="9" stroke="${t.fg}" stroke-width="2.4" stroke-linecap="round"/>
        <circle cx="10.5" cy="9" r="3" fill="${t.accent}"/>
        <line x1="4" y1="19" x2="24" y2="19" stroke="${t.fg}" stroke-width="2.4" stroke-linecap="round"/>
        <circle cx="18" cy="19" r="3" fill="${t.accent}"/>
      </svg>`;
  }
}

function renderEmblem(id: EmblemId, large = false): string {
  const t = EMBLEM_TINT[id];
  return `<span class="bp-emblem${large ? ' bp-emblem-lg' : ''}" style="background:${t.bg}" aria-hidden="true">${emblemSvg(id)}</span>`;
}

function renderDualEmblem(ids: EmblemId[]): string {
  return `<span class="bp-emblem-dual" aria-hidden="true">${ids.map((id) => renderEmblem(id, false)).join('')}</span>`;
}

function renderSizeBadge(mode: GameMode, size: number): string {
  const t = EMBLEM_TINT[modeToDefaultBiome(mode)];
  return `<span class="bp-emblem bp-emblem-size" style="background:${t.bg};color:${t.accent}" aria-hidden="true">${size}×${size}</span>`;
}

function sumCategoryStats(books: BookData[], progress: ProgressMap): { cleared: number; total: number; trophies: number } {
  let cleared = 0;
  let total = 0;
  let trophies = 0;
  for (const b of books) {
    const st = computeBookStats(b, progress);
    cleared += st.cleared;
    total += b.levels.length;
    trophies += st.trophies;
  }
  return { cleared, total, trophies };
}

export function renderBookPickerBody(
  body: HTMLElement,
  titleEl: HTMLElement | null,
  opts: {
    pickerCategory: PickerCategory | null;
    currentBookId: number | null;
    isCustomActive: boolean;
    progress: ProgressMap;
    onNavigateCategory: (cat: PickerCategory | null) => void;
    onRandom: (books: BookData[]) => void;
    onPickCustom: () => void;
    onChooseBook: (bookId: number) => void;
  }
): void {
  const classic = booksForMode('classic');
  const ice = booksForMode('ice');
  const lunar = booksForMode('lunar');

  const categoryBooks: Record<PickerCategory, BookData[]> = {
    classic: classic.pure,
    'classic-biomes': [...classic.biomes, ...classic.hybrids],
    ice: ice.pure,
    'ice-biomes': [...ice.biomes, ...ice.hybrids],
    lunar: lunar.pure,
    'lunar-biomes': [...lunar.biomes, ...lunar.hybrids],
  };

  if (opts.pickerCategory === null) {
    if (titleEl) titleEl.textContent = 'Library';
    const overall = sumCategoryStats(allBooks, opts.progress);
    const activeBook = opts.currentBookId !== null ? allBooks.find((b) => b.id === opts.currentBookId) : undefined;
    const activeCat = activeBook ? categoryForBook(activeBook) : null;

    const cards: {
      cat: PickerCategory;
      icon: EmblemId;
      name: string;
      blurb: string;
    }[] = [
      { cat: 'classic', icon: 'caves', name: 'Classic', blurb: 'Shift 1 step together' },
      { cat: 'classic-biomes', icon: 'classicBiomes', name: 'Classic Biomes', blurb: `${classic.biomes.length} biomes + ${classic.hybrids.length} hybrids` },
      { cat: 'ice', icon: 'ice', name: 'Ice', blurb: 'Slide until blocked' },
      { cat: 'ice-biomes', icon: 'iceBiomes', name: 'Ice Biomes', blurb: `${ice.biomes.length} biomes + ${ice.hybrids.length} hybrid${ice.hybrids.length === 1 ? '' : 's'}` },
      { cat: 'lunar', icon: 'lunar', name: 'Lunar', blurb: 'Leap 2 spaces at once' },
      { cat: 'lunar-biomes', icon: 'lunarBiomes', name: 'Lunar Biomes', blurb: '2-space board twists' },
    ];

    const cardsHtml = cards
      .map((c) => {
        const list = categoryBooks[c.cat];
        const st = sumCategoryStats(list, opts.progress);
        const isCurrent = activeCat === c.cat;
        const doneClass = st.cleared >= st.total && st.total > 0 ? ' is-done' : '';
        const progressText =
          st.cleared > 0
            ? `${list.length} books · ${st.cleared}/${st.total.toLocaleString()}`
            : `${list.length} books · ${st.total.toLocaleString()}`;
        return `
          <button type="button" class="bp-gallery-card ${isCurrent ? 'is-current' : ''}" data-pick-category="${c.cat}" ${isCurrent ? 'aria-current="true"' : ''}>
            ${renderEmblem(c.icon, true)}
            <div class="bp-gallery-name">${escapeHtml(c.name)}</div>
            <div class="bp-gallery-blurb">${escapeHtml(c.blurb)}</div>
            <div class="bp-gallery-meta${doneClass}">${progressText}</div>
          </button>
        `;
      })
      .join('');

    const summaryHtml =
      overall.cleared === 0
        ? `<span><strong>${allBooks.length}</strong> books</span><span>·</span><span><strong>${overall.total.toLocaleString()}</strong> puzzles</span>`
        : `<span><strong>${overall.cleared.toLocaleString()}</strong> / ${overall.total.toLocaleString()} solved</span><span>·</span><span>🏆 <strong>${overall.trophies.toLocaleString()}</strong></span>`;

    body.innerHTML = `
      <div class="bp-topbar">
        <div class="bp-summary">${summaryHtml}</div>
        <button type="button" class="bp-random-btn" data-pick-random title="Jump to a random unsolved puzzle">🎲 Random</button>
      </div>

      <div class="bp-gallery">
        ${cardsHtml}
        <button type="button" class="bp-gallery-card bp-gallery-card-wide ${opts.isCustomActive ? 'is-current' : ''}" data-pick-custom ${opts.isCustomActive ? 'aria-current="true"' : ''}>
          ${renderEmblem('custom', true)}
          <div class="bp-gallery-wide-main">
            <div class="bp-gallery-name">Custom Generator</div>
            <div class="bp-gallery-blurb">Mix rules &amp; board size</div>
          </div>
          <span class="bp-gallery-meta">∞ puzzles</span>
        </button>
      </div>
    `;

    body.querySelectorAll<HTMLButtonElement>('[data-pick-category]').forEach((btn) => {
      btn.addEventListener('click', () => opts.onNavigateCategory(btn.dataset.pickCategory as PickerCategory));
    });
    body.querySelector('[data-pick-custom]')?.addEventListener('click', opts.onPickCustom);
    body.querySelector('[data-pick-random]')?.addEventListener('click', () => opts.onRandom(allBooks));
    return;
  }

  // Drill-down view: calm vertical book list (Loops style)
  const cat = opts.pickerCategory;
  const catMeta: Record<
    PickerCategory,
    { title: string; blurb: string; groups: { heading?: string; books: BookData[] }[] }
  > = {
    classic: {
      title: 'Classic',
      blurb: 'Pure SHIFT — every dot shifts 1 space together in the swipe direction.',
      groups: [{ books: classic.pure }],
    },
    'classic-biomes': {
      title: 'Classic Biomes',
      blurb: 'Classic 1-step movement with board twists. Every single-biome pack starts with 25 gentle Intro puzzles.',
      groups: [
        { heading: `Single Biomes (${classic.biomes.length})`, books: classic.biomes },
        { heading: `Classic Hybrids (${classic.hybrids.length})`, books: classic.hybrids },
      ],
    },
    ice: {
      title: 'Ice',
      blurb: 'Pure sliding SHIFT — dots glide until stopped by a wall, edge, or another dot.',
      groups: [{ books: ice.pure }],
    },
    'ice-biomes': {
      title: 'Ice Biomes',
      blurb: 'Sliding ice physics paired with board mechanics.',
      groups: [
        { heading: `Ice Biomes (${ice.biomes.length})`, books: ice.biomes },
        ...(ice.hybrids.length > 0 ? [{ heading: `Ice Hybrid (${ice.hybrids.length})`, books: ice.hybrids }] : []),
      ],
    },
    lunar: {
      title: 'Lunar',
      blurb: 'Low-gravity SHIFT — dots leap 2 spaces at a time unless clipped short by an obstacle.',
      groups: [{ books: lunar.pure }],
    },
    'lunar-biomes': {
      title: 'Lunar Biomes',
      blurb: '2-space lunar leaps paired with board mechanics.',
      groups: [{ books: lunar.biomes }],
    },
  };

  const info = catMeta[cat];
  if (titleEl) titleEl.textContent = info.title;

  const renderRow = (book: BookData): string => {
    const st = computeBookStats(book, opts.progress);
    const isCurrent = book.id === opts.currentBookId;
    const gBiomes = gimmickBiomesOf(book);
    const emblemHtml =
      gBiomes.length >= 2
        ? renderDualEmblem(gBiomes.slice(0, 2) as EmblemId[])
        : isPureBaseBook(book) && book.name !== 'Intro'
          ? renderSizeBadge(book.mode, book.size)
          : renderEmblem((gBiomes[0] ?? modeToDefaultBiome(book.mode)) as EmblemId, false);
    const doneClass = st.cleared >= book.levels.length ? ' is-done' : '';
    const countText =
      st.cleared > 0 ? `${st.cleared} / ${book.levels.length}` : `${book.levels.length}`;
    const trophyHtml = st.trophies > 0 ? `<span class="bp-row-trophy">🏆 ${st.trophies}</span>` : '';
    return `
      <button type="button" class="bp-book-row ${isCurrent ? 'is-current' : ''}" data-choose-book="${book.id}" ${isCurrent ? 'aria-current="true"' : ''}>
        ${emblemHtml}
        <div class="bp-book-row-main">
          <div class="bp-book-row-name">${escapeHtml(book.name)}</div>
          ${book.subtitle ? `<div class="bp-book-row-sub">${escapeHtml(book.subtitle)}</div>` : ''}
        </div>
        <div class="bp-book-row-meta${doneClass}">
          <span>${countText}</span>
          ${trophyHtml}
        </div>
      </button>
    `;
  };

  const groupsHtml = info.groups
    .map(
      (g) => `
      <div class="bp-group">
        ${g.heading ? `<div class="bp-group-label">${escapeHtml(g.heading)}</div>` : ''}
        <div class="bp-book-list">
          ${g.books.map(renderRow).join('')}
        </div>
      </div>
    `
    )
    .join('');

  body.innerHTML = `
    <div class="bp-topbar">
      <button type="button" class="bp-back-btn" data-pick-back>← Library</button>
      <button type="button" class="bp-random-btn" data-pick-random title="Jump to a random unsolved puzzle in ${escapeHtml(info.title)}">🎲 Random</button>
    </div>
    <p class="bp-blurb">${escapeHtml(info.blurb)}</p>
    ${groupsHtml}
  `;

  body.querySelector('[data-pick-back]')?.addEventListener('click', () => opts.onNavigateCategory(null));
  body.querySelector('[data-pick-random]')?.addEventListener('click', () => opts.onRandom(categoryBooks[cat]));
  body.querySelectorAll<HTMLButtonElement>('[data-choose-book]').forEach((btn) => {
    btn.addEventListener('click', () => opts.onChooseBook(Number(btn.dataset.chooseBook)));
  });

  requestAnimationFrame(() => {
    body.querySelector<HTMLElement>('.bp-book-row.is-current')?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  });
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
