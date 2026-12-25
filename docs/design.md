# SHIFT — Design Philosophy & Mechanics

## Core Principles

- **Direct, local spatial physics:** Every mechanic should be readable at a glance with clear local cause-and-effect. When you swipe, you should be able to predict what happens without tracking hidden global state, remote switches, or non-local teleports.
- **Strictly flat, zero-chrome visuals:** Matte surfaces, clear figure-ground contrast, crisp geometric markers, system typography, and zero gradients, glows, or external network requests.
- **Hidden par & generous scoring:** There are no forced move-limit game overs. Optimal move count stays hidden during play so you can explore freely. On victory, you earn a reward tier and see the target for the next tier up:
  - **🏆🏆🏆 Perfect:** exact optimal move count
  - **★★★ Near Perfect:** within 2–3 moves of optimal
  - **★★ Nice Solve:** within 5–7 moves of optimal
  - **★ Cleared:** any completion
- **Free optimal hints:** Live exact A\* and BFS solvers can compute an optimal next move from *any* reachable state (or warn when an irreversible dead-end has been reached). Hints are always free and never lock you out of earning `🏆🏆🏆` on an optimal solve.
- **Zero-asset synthesized audio:** Every biome has its own Web Audio instrument ensemble and pentatonic/modal scale, with consonant duets for crossover books. Gimmick SFX layer on top of the move contour rather than interrupting it.

## Biomes & Mechanics

Every biome pairs a single crisp rule twist with its own palette and instrument family, plus crossover books that combine compatible gimmicks:

| Biome | Mechanic | Audio Ensemble |
| --- | --- | --- |
| **Caves** | All unblocked dots shift 1 space together | Marimba |
| **Ice** | Dots slide until blocked by a wall, edge, or another dot | Piano + Xylophone |
| **Forest** | Vine-linked dots move together as one rigid piece | Flute + Violin |
| **Temple** | Crumbling bricks stop a dot once, then shatter into open floor | Drums + Choir |
| **Desert** | Neutral `○` dots move with colored dots as roving brakes with no goal | Plucked Harp + Hand Drum |
| **Swamp** | Sinking lily pads float over water and disappear once left unoccupied | Woodblock + Bassoon |
| **Tide Pool** | Acyclic water currents sweep resting dots (and boulders) along arrows until off currents or blocked | Steel Pan + Ocean Shimmer |
| **Mines** | Heavy boulders act as walls unless shoved 1 space into open floor | Bass Pizzicato + Stone Clack |
| **Lunar** | Low-gravity dots leap 2 spaces at a time unless clipped short | C Lydian Cosmic Bell |
| **Hive** | Packed boards with 1–3 empty gaps — a 15-puzzle hybrid where full rows lock | B♭ Kalimba |
| **Amber** | Seated colored dots freeze in place and act as walls for other dots | Low Wood-Cello + Latch |
| **Crystal** | Diagonal `/` and `\` mirror tiles deflect moving dots 90° (loop-free) | Celesta / Glass Harmonica |
| **Meadow** | Spring tiles fling entering dots 2 spaces over obstacles (or stop on the spring if blocked) | Folk Pluck + Pitch Bend |

## Puzzle Quality & Difficulty Curve

All campaign and custom puzzles are original and generated with exact forward BFS:

- **Composite human-difficulty ranking:** Books are ranked primarily by a 5-factor composite difficulty score (`src/engine/difficulty.ts`) with optimal path length (`opt`) as a secondary tiebreaker, rather than raw move count alone:
  1. **Decision information (`pathBits`):** $\sum_t \log_2(\text{legal}_t / \text{optimal}_t)$ along the optimal path (capturing length, branching, and solution narrowness together).
  2. **Delayed feedback:** Consecutive opening moves where no colored dot moves (`silentPrefix`) or before Manhattan distance drops (`blindPrefix`).
  3. **Mistake sensitivity:** Average and worst extra-move penalty from wrong Turn-1 and mid-path moves.
  4. **Irreversible fragility:** One-misstep soft-locks reachable on Turn 1 (`dead1`) or along the optimal path (`pathDeads`).
  5. **Coupled lookahead:** Longest streak of moves without seating a new dot (`maxUnseatedStreak`).
- **Gentle onboarding:** Every biome starts with a dedicated 25-level `Intro` book curated with hard friendliness guardrails (zero Turn-1 soft-locks, gentle Turn-1 wrong-move penalties `<= +4`, immediate colored-dot feedback on opening levels) so each mechanic is learned cleanly before larger boards or crossovers.
- **Human-playable ceiling:** Core and crossover books ramp smoothly across `opt 5..10` (with larger/expert books capping at `11–12`) rather than clustering at needle-in-a-haystack move counts.
- **Essential gimmicks:** Campaign puzzles are ablation-tested so removing or neutralizing a biome's gimmick prevents solving within `opt` moves (including double ablation for Desert neutral dots, zero dots starting on Swamp lily pads, and strictly acyclic current graphs in Tide Pool).
- **Uniqueness:** No two campaign puzzles are equivalent under board rotations, reflections, or color relabeling.
