# SHIFT Architecture & Engineering Guide

A concise map of how **SHIFT** fits together — state encodings, exact solvers, the on-the-fly generator, biome theming/audio, content-hashed saves, and the C++ campaign builder pipeline.

---

## 1. Board Representation & 30-Bit State Packing

Every board is an `N × N` grid (`size ∈ [3, 7]`, `nCells = size * size`, row-major index `pos = r * size + c`):

- **Cells:** `walls: number[]` (permanent stone blocks), optional `cracked: number[]` (Temple one-use bricks), optional `pads: number[]` (Swamp sinking lily pads), optional `currents: [number, Direction][]` (Tide Pool acyclic chained post-move drift until off arrows or blocked).
- **Entities:** `pawns: [color, pos][]` (`color >= 0` colored dot; `color = -1` Desert neutral `○` dot), `goals: [color, pos][]`, optional `links: [idxA, idxB][]` (Forest rigid 1×2 vine-linked pair), optional `boulders: number[]` (Mines pushable boulder).

### JS Bit-Packing Budget (`<= 30` bits)
Both the live optimal hint solvers (`src/engine/game.ts`) and the on-the-fly custom generator (`src/engine/generator.ts`) pack full game states into non-negative 30-bit JS integers (`< 2^30`) for fast `Map`/`Set` BFS and bucketed A\*:

| Board size | Bits/slot | Extra state bits | Max total dots (`colored + neutral`) |
| --- | --- | --- | --- |
| `3×3` | 5 | 0 (no board gimmicks) | 4 |
| `4×4`–`5×5` | 5 | `0` (plain / currents) · `3` (2–3 bricks or pads) · `5` (1 boulder) | `6` (plain / currents / vines+bricks) · `5` (bricks / pads / boulder) |
| `6×6`–`7×7` | 6 | `0` (plain / currents) · `3` (2–3 bricks or pads) · `6` (1 boulder) | `5` (plain / currents / vines+bricks) · `4` (bricks / pads / boulder) |

- **Canonical symmetry reduction:** Dots sharing a color (and neutral `○` dots) are insertion-sorted within their color group before packing.
- **Linked pairs (`Vines`):** Stored by a single anchor cell (`units[0]`) plus fixed relative `[dr, dc]` offset, saving 1 slot.

---

## 2. Solver, Hint & Custom Generator Pipeline

```text
LevelData + live state (pawns, cracked, pads, boulders)
  ├─► src/engine/game.ts
  │     ├── stepLevel()          canonical physics (Classic/Ice + all 8 biomes & hybrids)
  │     └── computeOptimalHint() exact shortest-path solver from ANY live board state
  │           ├── links          -> computeLinkedHint   (A* Classic / BFS Ice; supports bricks)
  │           ├── cracked        -> computeCrackedHint  (A* Classic / BFS Ice)
  │           ├── pads           -> computePadsHint     (A* Classic / BFS Ice)
  │           ├── currents       -> computeCurrentsHint (BFS; supports boulder drift)
  │           ├── boulders       -> computeBouldersHint (A* Classic / BFS Ice)
  │           └── plain          -> computeIceHint (BFS) / Classic bucketed A*
  └─► src/engine/generator.ts (run off-thread via src/engine/generator.worker.ts)
        ├── normalizeCustomParams() enforces 4x4+ gimmicks, compatible families, & 30-bit cap
        ├── generateCustomLevel()   bounded forward BFS + anti-greedy + neutral ablation
        └── generateGimmickLevel()  exact BFS + stepLevel replay requiring gimmick engagement
```

- **Custom gimmick compatibility families:**
  - `Ice` and `Neutral ○` (`0–2`) combine freely with every gimmick.
  - **Family A:** `Vines` (`>= 2` colored dots) + `Bricks` (*Overgrown Ruins*).
  - **Family B:** `Pads` (standalone).
  - **Family C:** `Currents` + `Boulder` (*River Quarry*).

---

## 3. UI, Biomes, Audio & Persistence

| Module | Responsibility |
| --- | --- |
| `src/data/biomes.ts` | Loads the 8 campaign JSONs (`44` books, `3,800` levels), biome metadata, and crossover membership (`alsoIn`) |
| `src/main.ts` | Board-first app controller: hash routing (`#/book/:b/level/:l`, `#/custom/play`), input (keyboard/Vim + full-page mobile swipe), undo/redo history, audio/haptics, `.inert` modal focus management |
| `src/ui/boardView.ts` | Flat DOM/SVG board renderer, CSS-transformed pawn/boulder/vine animations, tile shatter/sink transitions, hint/undo badges |
| `src/ui/modals.ts` | Pure renderers for Settings, Biome/Book Picker, Browse grid, and Custom Generator modals |
| `src/ui/colors.ts` | Default 5-color matte palette (`PALETTE`) + Okabe-Ito color-blind-safe palette (`COLORBLIND_PALETTE`) |
| `src/engine/audio.ts` | Zero-asset Web Audio synthesizer with 8 biome instrument ensembles + consonant cross-biome duets; layered gimmick SFX never interrupt the move scale |
| `src/engine/storage.ts` | `localStorage` persistence keyed by 64-bit content hash (`puzzleHash(level, mode)`) with automatic migration from legacy `bookId:levelId` keys |
| `vite.config.ts` | Splits `src/data/*.json` into `data-core` and `data-biomes` chunks and generates `dist/sw.js` with content-hashed offline precaching |

### Checklist for Adding a New Biome or Hybrid
1. **Types & engine (`src/engine/types.ts`, `src/engine/game.ts`):** Add optional `LevelData` / `StepOutcome` fields, implement physics in `stepLevel()`, and add/extend the exact solver in `computeOptimalHint()`.
2. **Visuals (`src/ui/boardView.ts`, `src/styles.css`):** Add flat board palette tokens (`--board-<id>-border`, `.biome-<id>`), SVG tile/entity rendering, and light/dark contrast checks.
3. **Audio (`src/engine/audio.ts`):** Add move/win/blocked/undo ensemble and any cross-biome duets; layer gimmick SFX on top of `playMove`.
4. **Catalog & data (`src/data/biomes.ts`, `src/data/*.json`):** Register biome metadata, book JSON, and `alsoIn` crossover tags.
5. **Verification (`src/engine/game.test.ts`, `tests/site.test.ts`):** Verify exact replay of every level, off-path live hints, and unique content hashes.

---

## 4. C++ Campaign Generators (`tools/`)

Campaign books are generated offline by compiled C++17 exact-BFS search tools in `tools/`. Every generated puzzle is checked for exact optimal length (strictly within `completedDepth`), low optimal-path multiplicity, non-trivial depth over Manhattan distance, and gimmick-specific quality gates (e.g., double ablation for Desert Neutral `○` dots; zero starting dots on Swamp lily pads). Compiled binaries (`tools/gen_*`) are gitignored; compile and run any generator locally with:

```bash
clang++ -O3 -std=c++17 tools/<generator>.cpp -o tools/<generator> && ./tools/<generator>
```

Each generator writes or updates its target campaign JSON under `src/data/` (formatted one level object per line matching `CampaignData` in `src/engine/types.ts`):

| Generator | Target `src/data/*.json` output |
| --- | --- |
| `gen_packs.cpp`, `gen_new_books.cpp` | `src/data/books.json` (Caves) & `src/data/desert_books.json` |
| `gen_ice_packs.cpp` | `src/data/ice_books.json` (Ice) |
| `gen_linked_books.cpp` | `src/data/forest_books.json` (Forest) |
| `gen_biome_books.cpp`, `gen_expansion_books.cpp` | `src/data/temple_books.json`, `src/data/desert_books.json`, `src/data/forest_books.json` |
| `gen_swamp_tidepool.cpp` | `src/data/swamp_books.json`, `src/data/tidepool_books.json` |
| `gen_mines_factory.cpp` | `src/data/mines_books.json` |
| `gen_hybrids.cpp` | Hybrid crossover books (`304`, `402`, `804`) & Intro books (`901–908`) |
| `gen_lunar_hive.cpp` | `src/data/lunar_books.json` (`909`, `1001–1011`) & `src/data/hive_books.json` (`910`, `1101–1107`) |
| `gen_tangled_hive.cpp` | Appends `4×4 · Tangled Hive` (`1108`, Hive + Forest) to `src/data/hive_books.json` |
| `gen_tidepool_chain.cpp` | Generates all 6 Tide Pool books (`907`, `701`, `702`, `703`, `804`, `1006`) under acyclic chained-drift physics |
| `gen_rebalance_core.cpp`, `gen_rebalance_gimmicks.cpp` | Balanced Option A campaign rebalancers for Caves/Ice/Desert/Swamp (`18` books) and Forest/Temple/Mines/Hybrids (`12` books) |
| `gen_intro_pool.cpp` | Candidate-pool generator for Intro books (`901–902`, `904–906`, `908–910`), curated & ranked via `src/engine/difficulty.ts` |

After regenerating any book, run `npm run check` to verify exact `opt` minimality, 8-symmetry dihedral uniqueness, and content hashes across all 5,750 levels.
