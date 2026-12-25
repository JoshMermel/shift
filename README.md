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

## Highlights

- **Three movement modes** (*Classic, Ice, Lunar*), **ten board gimmicks** (*Forest, Desert, Temple, Swamp, Tide Pool, Mines, Hive, Amber, Crystal, Meadow*), and **curated multi-gimmick hybrids** — every pack opens gently and ramps smoothly up, with bespoke Web Audio soundscapes.
- **On-the-fly Custom Generator** running in a Web Worker, plus **live exact-optimal hints** from any board state.
- **Installable offline PWA** with Auto/Light/Dark themes, color-blind shapes (`● ▲ ■ ◆ ★`), Vim keybindings, full undo/redo, and optional mobile micro-haptics.

See [docs/design.md](docs/design.md) for the design philosophy and biome mechanics, and [docs/architecture.md](docs/architecture.md) for engine/solver architecture and the C++ campaign generator pipeline.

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

On the victory card, press `N` / `Enter` / `Space` for the next level and `R` (Standard) or `x` (Vim) to replay.

## Development

```bash
npm install
npm run dev      # Start local dev server
npm test         # Run campaign, solver, generator, audio, and site tests
npm run build    # Type-check and build production bundle into dist/
npm run check    # Run full test suite + production build
npm run preview  # Preview the production build locally
```

Deployment to GitHub Pages is configured via [.github/workflows/deploy.yml](.github/workflows/deploy.yml) with relative asset paths (`base: './'`).

## Credits & License

SHIFT is an independent tribute to Nitako's discontinued Android game **Move: A Brain Shifting Puzzle** (`com.nitako.move`). All puzzles, code, and synthesized audio are 100% original. Released under the [MIT License](LICENSE).
