# SHIFT

A minimalist grid puzzle web game inspired by **Move: A Brain Shifting Puzzle** by Nitako.

**Play online:** [joshmermelstein.com/shift](https://joshmermelstein.com/shift/)

Swipe or use the keyboard to shift every unblocked dot in the same direction at once. Use walls, board edges, and other dots as brakes to line every colored dot up on a matching goal square.

<p align="center">
  <img src="docs/screenshots/classic.png" alt="SHIFT Classic 4x4 puzzle" width="23%" />
  <img src="docs/screenshots/ice.png" alt="SHIFT Ice 5x5 Neutral Dot puzzle" width="23%" />
  <img src="docs/screenshots/home.png" alt="SHIFT campaign book list" width="23%" />
  <img src="docs/screenshots/custom.png" alt="SHIFT Custom on-the-fly puzzle generator" width="23%" />
</p>

## Inspiration & Credits

SHIFT is an independent tribute to Nitako's discontinued Android game **Move: A Brain Shifting Puzzle** (`com.nitako.move`). All 3,800 campaign puzzles across 44 books (including a gentle 25-puzzle Intro book for every biome) and the on-the-fly generator are 100% original — built from scratch to capture the clean, tactile feel and crisp solution structure that made *Move* so memorable, organized into eight distinct biomes with bespoke synthesized Web Audio soundscapes and cross-biome duets.

## Biomes & Features

- **Caves (Intro + 7 Core Books · 725 Puzzles — Marimba)** — Core 1-step movement where every unblocked dot shifts **1 cell** together per swipe (`Intro · Caves` + `3×3` through `5×5` plus `7×7 · 2 Dots`).
- **Ice (Intro + 6 Core + 6 Crossovers — Piano + Xylophone)** — Every dot **slides until blocked** by a wall, edge, or another dot.
  - Core: `Intro · Ice`, `4×4 · 1 Color`, `4×4 · 4 Colors`, `5×5 · 1 Color`, `5×5 · 4 Colors`, `6×6 · 4 Colors`, `7×7 · 2 Dots`
  - Crossovers: `5×5 · Frozen Dots` (Ice + Forest), `5×5 · Crumbling Ice` (Ice + Temple), `5×5 · Ice Neutral Dot` (Ice + Desert), `5×5 · Frozen Marsh` (Ice + Swamp), `5×5 · Riptide` (Ice + Tide Pool), `5×5 · Ice Quarry` (Ice + Mines)
- **Forest (Intro + 3 Core + 2 Crossovers — Flute + Violin)** — **Vines**: linked dots move together as one rigid piece.
  - Core: `Intro · Vines`, `4×4 · Vines`, `5×5 · Vines`, `5×5 · Double Vines`
  - Crossovers: `5×5 · Frozen Dots` (Ice + Forest), `5×5 · Overgrown Ruins` (Forest + Temple)
- **Temple (Intro + 2 Core + 3 Crossovers — Drums + Choir)** — **Crumbling Bricks**: one-use masonry walls that stop a dot once, then shatter into open floor.
  - Core: `Intro · Crumbling Bricks`, `4×4 · Crumbling Bricks`, `5×5 · Crumbling Bricks`
  - Crossovers: `5×5 · Crumbling Ice` (Ice + Temple), `5×5 · Overgrown Ruins` (Forest + Temple), `5×5 · Dusty Ruins` (Desert + Temple)
- **Desert (Intro + 3 Core + 2 Crossovers — Plucked Harp + Hand Drum)** — **Neutral Dots (`○`)** that move with your colored dots as roving brakes with no goal of their own.
  - Core: `Intro · Neutral Dot`, `4×4 · Neutral Dot`, `5×5 · Neutral Dot`, `6×6 · Binary + Moon`
  - Crossovers: `5×5 · Ice Neutral Dot` (Ice + Desert), `5×5 · Dusty Ruins` (Desert + Temple)
- **Swamp (Intro + 2 Core + 1 Crossover — Woodblock + Bassoon)** — **Sinking Lily Pads**: walkable pads floating over water that sink into impassable water once left unoccupied.
  - Core: `Intro · Lily Pads`, `4×4 · Lily Pads`, `5×5 · Lily Pads`
  - Crossover: `5×5 · Frozen Marsh` (Ice + Swamp)
- **Tide Pool (Intro + 2 Core + 2 Crossovers — Steel Pan + Ocean Shimmer)** — **Water Currents**: directional chevron tiles that drift resting dots (and boulders!) 1 cell after each move.
  - Core: `Intro · Currents`, `4×4 · Currents`, `5×5 · Currents`
  - Crossovers: `5×5 · Riptide` (Ice + Tide Pool), `5×5 · River Quarry` (Mines + Tide Pool)
- **Mines (Intro + 2 Core + 2 Crossovers — Bass Pizzicato + Stone Clack)** — **Pushable Boulders**: heavy stone blocks that act like walls unless a dot shoves them 1 cell into open space.
  - Core: `Intro · Boulders`, `4×4 · Boulders`, `5×5 · Boulders`
  - Crossovers: `5×5 · Ice Quarry` (Ice + Mines), `5×5 · River Quarry` (Mines + Tide Pool)
- **Custom Puzzle Generator** — Generate fresh, exact-optimal puzzles on the fly in a background Web Worker. Choose movement physics (`Classic` / `Ice`), board size (`3×3`–`7×7`), optional biome gimmicks (`Vines`, `Bricks`, `Pads`, `Currents`, `Boulder`, plus hybrids like `Vines + Bricks` and `Currents + Boulder`), colored dots (`1`–`5`), number of colors, neutral dots (`0`–`2`), and target solution length (`Short`, `Med`, `Long`, or an `Exact` move count).
- **Live Exact Optimal Hints** — Built-in A\* (Classic) and exact BFS (Ice) solvers compute a genuinely optimal next move from *any* board state, even if you wander off-path. Hints are always free and never lock you out of earning `🏆🏆🏆` on an optimal solve.
- **Hidden-Par Reward Tiers** — No forced move-limit game overs. Par stays hidden during play; on victory, you earn a tier and learn how many moves reach the next tier up:
  - **🏆🏆🏆 Perfect**: exact optimal move count
  - **★★★ Near Perfect**: within 2–3 moves of optimal
  - **★★ Nice Solve**: within 5–7 moves of optimal
  - **★ Cleared**: any completion
- **Installable PWA & Offline Support** — Add SHIFT to your iOS/Android home screen or desktop for a standalone full-screen app experience. All 3,800 puzzles and the custom puzzle generator work completely offline once loaded.
- **Accessibility & Ergonomics** — **Auto / Light / Dark** appearance (follows system preference by default), optional **Vim mode**, **Color-blind shapes** (`● ▲ ■ ◆ ★`), mobile **Micro Haptics** (with Settings toggle), full **Undo / Redo**, and synthesized Web Audio chimes (with mute toggle). Progress and settings save automatically in `localStorage`.

## Controls

| Action | Standard | Vim mode (Settings) |
| --- | --- | --- |
| Move | `Arrow Keys` / `WASD` / Swipe | `h` `j` `k` `l` / `Arrow Keys` / Swipe |
| Undo | `U` / `Z` / `Backspace` / `Ctrl+Z` | `u` / `Backspace` / `Ctrl+Z` |
| Redo | `Y` / `Ctrl+Shift+Z` | `r` / `Ctrl+Shift+Z` |
| Reset | `R` | `x` / `0` |
| Optimal Hint | `H` | `/` |
| Prev / Next Level | `[` / `]` (`]` rerolls in Custom) | `[` / `]` (`]` rerolls in Custom) |
| Back | `Esc` | `Esc` |

On the victory card, press `N` / `Enter` / `Space` for the next level (or a new Custom puzzle), and `R` (Standard) or `x` (Vim) to retry.

## Development

```bash
npm install
npm run dev      # Start local dev server
npm test         # Verify all 3,800 campaign puzzles, live hints, custom generator, and site invariants
npm run build    # Type-check and build production bundle into dist/
npm run check    # Run full test suite + production build
npm run preview  # Preview the production build locally
```

## Layout

| Path | Purpose |
| --- | --- |
| `src/engine/game.ts`, `src/engine/types.ts` | Canonical physics (`stepLevel`) and exact live optimal hint solvers (A\* / BFS across all 8 biomes & hybrids) |
| `src/engine/generator.ts`, `src/engine/generator.worker.ts` | On-the-fly exact-optimal custom puzzle generator (plain + gimmicks + hybrids) running in a Web Worker |
| `src/engine/audio.ts`, `src/engine/haptics.ts` | Pure Web Audio 8-biome instrument synthesizer + cross-biome duets and mobile micro-haptics |
| `src/engine/scoring.ts`, `src/engine/storage.ts` | Hidden-par reward tiers and content-hashed `localStorage` persistence (with legacy save migration) |
| `src/data/biomes.ts`, `src/data/*.json` | Biome registry and all 44 campaign books (3,800 original puzzles) |
| `src/ui/boardView.ts`, `src/ui/modals.ts`, `src/ui/colors.ts` | Flat DOM/SVG board renderer, modal views (Biome Picker, Browse, Custom Generator, Settings), default & Okabe-Ito color-blind palettes |
| `src/main.ts`, `src/styles.css` | Board-first app controller, keyboard/Vim/swipe input, `.inert` focus management, and flat light/dark CSS themes |
| `src/engine/game.test.ts`, `tests/site.test.ts` | Automated campaign verification, double-ablation gates, custom generator tests, and site/asset/a11y checks |
| `vite.config.ts`, `public/` | Chunked Vite build, automatic offline PWA service worker (`sw.js`), manifest, icons, and 1200×630 Open Graph preview |
| `docs/architecture.md`, `AGENTS.md` | Architecture map, 30-bit state packing guide, and project conventions |
| `tools/*.cpp` | Offline C++17 exact-BFS campaign book generators |

## Deploying to GitHub Pages

The Vite config uses relative asset paths (`base: './'`) and includes a ready-to-use GitHub Actions workflow at [.github/workflows/deploy.yml](.github/workflows/deploy.yml).

1. Push this repository to GitHub (default branch `main`).
2. In your repository settings, go to **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
3. Every push to `main` will automatically test, build, and publish SHIFT to `https://<your-username>.github.io/<repo-name>/`.
