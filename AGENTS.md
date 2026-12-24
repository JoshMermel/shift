# SHIFT — Project Working Preferences & Guardrails

## Design & Product Taste
- **Original content only:** All campaign puzzles, custom puzzles, and synthesized Web Audio soundscapes are 100% original.
- **Strictly flat, zero-chrome visual language:** No gradients, no glow filters, no heavy drop shadows, system sans-serif typography, zero external network requests (no web fonts or CDNs).
- **Direct, local spatial physics:** Every gimmick should be readable at a glance with local cause-and-effect (no remote switches/triggers, no wraparound/portals).
- **Terminology:** Call movable circles **dots** everywhere in UI copy.
- **Hidden par & generous scoring:** Never show optimal move count during play; award `🏆🏆🏆` (exact optimal), `★★★` (near optimal), `★★` (OK), or `★` (any solve), showing the move target for the next tier up on the victory card.
- **Audio layering:** Special gimmick SFX (`playShatter`, `playSink`, `playBoulderPush`) always layer on top of `sound.playMove(...)` during play so the musical contour is never interrupted. On a winning move, `sound.playWin(...)` replaces `playMove` with a resolution pickup from the prior scale degree plus the tier cadence.
- **Swamp invariant:** Zero dots may start on top of a lily pad.
- **Desert invariant:** Every Neutral `○` dot campaign puzzle must fail both removal ablation and static-wall freeze ablation within `opt` moves.

## Engineering Guardrails
- **Verification before shipping:** Always run `npm run check` (`vitest run && tsc --noEmit && vite build`). Every campaign puzzle, off-path live hint, custom generator recipe, content hash uniqueness check, and site/asset metadata invariant is verified automatically.
- **Preserve book IDs & saves:** Never reuse or break existing book IDs; progress is keyed by 64-bit content hash (`puzzleHash`) with automatic migration from legacy `bookId:levelId` keys.
- **Focus containment:** Closed modals and the background `.shell-play` when a modal is open must set `.inert = true` (enforced by `tests/site.test.ts`).
- **PNG artwork from SVG:** Render `public/icons/*.png` (including `og-image.png`) via headless Chrome (`--headless=new --force-device-scale-factor=1`) rather than ImageMagick.
- **Compiled tools stay untracked:** Keep compiled `tools/gen_*` binaries gitignored.
