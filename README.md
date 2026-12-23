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

SHIFT is an independent tribute to Nitako's discontinued Android game **Move: A Brain Shifting Puzzle** (`com.nitako.move`). All 3,600 campaign puzzles across 36 books and the on-the-fly generator are 100% original — built from scratch to capture the clean, tactile feel and crisp solution structure that made *Move* so memorable, organized into ten distinct biomes with bespoke synthesized Web Audio soundscapes and cross-biome duets.

## Biomes & Features

- **Caves (6 Books · 600 Puzzles — Marimba)** — Core 1-step movement where every unblocked dot moves **1 cell** together per swipe.
  1. `3×3 · 1 Color`
  2. `3×3 · 3 Colors`
  3. `4×4 · 1 Color`
  4. `4×4 · 4 Colors`
  5. `5×5 · 1 Color`
  6. `5×5 · 5 Colors`
- **Ice (5 Core + 8 Crossovers — Piano + Xylophone)** — Every dot **slides as far as possible** until stopped by a wall, edge, or another dot.
  - Core: `4×4 · 1 Color`, `4×4 · 4 Colors`, `5×5 · 1 Color`, `5×5 · 4 Colors`, `6×6 · 4 Colors`
  - Crossovers: `5×5 · Frozen Dots` (Ice + Forest), `5×5 · Crumbling Ice` (Ice + Temple), `5×5 · Ice Neutral Dot` (Ice + Desert), `7×7 · Ice Drift` (Ice + Space), `5×5 · Frozen Marsh` (Ice + Swamp), `5×5 · Riptide` (Ice + Tide Pool), `5×5 · Ice Quarry` (Ice + Mines), `5×5 · Cryo Lab` (Ice + Factory)
- **Forest (3 Core + 1 Crossover — Flute + Violin)** — 1-step movement with **Vines**: linked dots move together as one rigid piece.
  - Core: `4×4 · Vines`, `5×5 · Vines`, `5×5 · Double Vines`
  - Crossover: `5×5 · Frozen Dots` (Ice + Forest)
- **Temple (2 Core + 1 Crossover — Drums + Choir)** — 1-step movement with **Crumbling Bricks**: one-use masonry walls that stop a dot once, then shatter into open floor.
  - Core: `4×4 · Crumbling Bricks`, `5×5 · Crumbling Bricks`
  - Crossover: `5×5 · Crumbling Ice` (Ice + Temple)
- **Desert (2 Core + 2 Crossovers — Plucked Harp + Hand Drum)** — **Neutral Dots (`○`)** that move with your colored dots and act as roving brakes with no goal of their own.
  - Core: `4×4 · Neutral Dot`, `5×5 · Neutral Dot`
  - Crossovers: `5×5 · Ice Neutral Dot` (Ice + Desert), `6×6 · Binary + Moon` (Space + Desert)
- **Space (1 Core + 2 Crossovers — Glass Bell + Ethereal Pad)** — Wide `6×6`–`7×7` boards with just **2 colored dots**.
  - Core: `7×7 · 2 Dots`
  - Crossovers: `6×6 · Binary + Moon` (Space + Desert), `7×7 · Ice Drift` (Ice + Space)
- **Swamp (2 Core + 1 Crossover — Woodblock + Bassoon)** — **Sinking Lily Pads**: walkable pads that sink into impassable water the moment a dot leaves them unoccupied — letting you build your own brakes mid-solve.
  - Core: `4×4 · Lily Pads`, `5×5 · Lily Pads`
  - Crossover: `5×5 · Frozen Marsh` (Ice + Swamp)
- **Tide Pool (2 Core + 1 Crossover — Steel Pan + Ocean Shimmer)** — **Water Currents**: directional chevron tiles that automatically drift any resting dot 1 cell after each move.
  - Core: `4×4 · Currents`, `5×5 · Currents`
  - Crossover: `5×5 · Riptide` (Ice + Tide Pool)
- **Mines (2 Core + 1 Crossover — Bass Pizzicato + Stone Clack)** — **Pushable Boulders**: heavy stone blocks that act like walls unless a dot shoves them 1 cell into open space.
  - Core: `4×4 · Boulders`, `5×5 · Boulders`
  - Crossover: `5×5 · Ice Quarry` (Ice + Mines)
- **Factory (2 Core + 1 Crossover — Retro Synth + Relay Click)** — **Toggle Switches & Gates**: landing on a diamond switch flips striped mechanical gates open or closed (unless a dot is standing in a gate).
  - Core: `4×4 · Switches`, `5×5 · Switches`
  - Crossover: `5×5 · Cryo Lab` (Ice + Factory)
- **Custom Puzzle Generator** — Generate fresh, exact-optimal puzzles on the fly in a background Web Worker. Choose movement physics (`Classic` / `Ice`), board size (`3×3`–`7×7`), colored dots (`1`–`5`), number of colors, neutral dots (`0`–`2`), and target solution length (`Short`, `Med`, `Long`, or an `Exact` move count).
- **Live Exact Optimal Hints** — Built-in A\* (Classic) and exact BFS (Ice) solvers compute a genuinely optimal next move from *any* board state, even if you wander off-path.
- **Hidden-Par Reward Tiers** — No forced move-limit game overs. Par stays hidden during play; on victory, you earn a tier and learn how many moves reach the next tier up:
  - **🏆🏆🏆 Perfect**: exact optimal move count
  - **★★★ Near Perfect**: within 2–3 moves of optimal
  - **★★ Nice Solve**: within 5–7 moves of optimal
  - **★ Cleared**: any completion
- **Installable PWA & Offline Support** — Add SHIFT to your iOS/Android home screen or desktop for a standalone full-screen app experience. All 3,600 puzzles and the custom puzzle generator work completely offline once loaded.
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
npm test         # Verify all 3,600 campaign puzzles, live hint solvers, and custom generator
npm run build    # Type-check and build production bundle into dist/
npm run preview  # Preview the production build locally
```

## Deploying to GitHub Pages

The Vite config uses relative asset paths (`base: './'`) and includes a ready-to-use GitHub Actions workflow at [.github/workflows/deploy.yml](.github/workflows/deploy.yml).

1. Push this repository to GitHub (default branch `main`).
2. In your repository settings, go to **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
3. Every push to `main` will automatically test, build, and publish SHIFT to `https://<your-username>.github.io/<repo-name>/`.
