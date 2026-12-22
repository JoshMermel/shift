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

SHIFT is an independent tribute to Nitako's discontinued Android game **Move: A Brain Shifting Puzzle** (`com.nitako.move`). All 2,100 campaign puzzles and the on-the-fly generator are 100% original — built from scratch to capture the clean, tactile feel and crisp solution structure that made *Move* so memorable, organized into four distinct biomes with bespoke synthesized Web Audio soundscapes.

## Biomes & Features

- **Classic (8 Books · 800 Puzzles — Marimba)** — Every unblocked dot moves **1 cell** together per swipe.
  1. `3×3 · 1 Color`
  2. `3×3 · 3 Colors`
  3. `4×4 · 1 Color`
  4. `4×4 · 4 Colors`
  5. `5×5 · 1 Color`
  6. `5×5 · 5 Colors`
  7. `4×4 · Neutral Dot` (3 colored + 1 neutral `○`)
  8. `7×7 · 2 Dots` (2 colors)
- **Ice (8 Books · 800 Puzzles — Piano + Xylophone)** — Every dot **slides as far as possible** until stopped by a wall, edge, or another dot.
  1. `4×4 · 1 Color` (3 dots)
  2. `4×4 · 4 Colors` (4 dots)
  3. `5×5 · 1 Color` (4 dots)
  4. `5×5 · 4 Colors` (4 dots)
  5. `6×6 · 4 Colors` (4 dots)
  6. `5×5 · Neutral Dot` (3 colored + 1 neutral `○`)
  7. `7×7 · 2 Dots` (2 colors)
  8. `5×5 · Frozen Dots` (4 colors · 1 frozen pair)
- **Forest (3 Books · 300 Puzzles — Flute + Violin)** — 1-step movement with **Vines**: linked dots move together as one rigid piece.
  1. `4×4 · Vines` (3 colors · 1 vine pair)
  2. `5×5 · Vines` (4 colors · 1 vine pair)
  3. `5×5 · Double Vines` (5 colors · 2 vine pairs)
- **Volcano (2 Books · 200 Puzzles — Drums + Choir)** — 1-step movement with **Cracked Obsidian**: one-use brakes that stop a dot once, then shatter into open floor.
  1. `4×4 · Cracked Obsidian` (3 colors · one-use brakes)
  2. `5×5 · Cracked Obsidian` (4 colors · one-use brakes)
- **Custom Puzzle Generator** — Generate fresh, exact-optimal puzzles on the fly in a background Web Worker. Choose movement physics (`Classic` / `Ice`), board size (`3×3`–`7×7`), colored dots (`1`–`5`), number of colors, neutral dots (`0`–`2`), and target solution length (`Short`, `Med`, `Long`, or an `Exact` move count).
- **Live Exact Optimal Hints** — Built-in A\* (Classic) and exact BFS (Ice) solvers compute a genuinely optimal next move from *any* board state, even if you wander off-path.
- **Hidden-Par Reward Tiers** — No forced move-limit game overs. Par stays hidden during play; on victory, you earn a tier and learn how many moves reach the next tier up:
  - **🏆🏆🏆 Perfect**: exact optimal move count
  - **★★★ Near Perfect**: within 2–3 moves of optimal
  - **★★ Nice Solve**: within 5–7 moves of optimal
  - **★ Cleared**: any completion
- **Installable PWA & Offline Support** — Add SHIFT to your iOS/Android home screen or desktop for a standalone full-screen app experience. All 2,100 puzzles and the custom puzzle generator work completely offline once loaded.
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
npm test         # Verify all 2,100 campaign puzzles, live hint solvers, and custom generator
npm run build    # Type-check and build production bundle into dist/
npm run preview  # Preview the production build locally
```

## Deploying to GitHub Pages

The Vite config uses relative asset paths (`base: './'`) and includes a ready-to-use GitHub Actions workflow at [.github/workflows/deploy.yml](.github/workflows/deploy.yml).

1. Push this repository to GitHub (default branch `main`).
2. In your repository settings, go to **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
3. Every push to `main` will automatically test, build, and publish SHIFT to `https://<your-username>.github.io/<repo-name>/`.
