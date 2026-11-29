# Phase 19 — Apple-web redesign (AW)

_Added 2026-11-29 by the master after the owner confirmed A-APPLE-WEB to it directly ("I agree, as written"). The steps come from apple-designer's AW-SPEC report (`docs/orchestration/reports/AW-SPEC.md`, its "AW rows" table). Each step keeps its AW name as an alias, because `tools/progress.ts` only accepts `Pnn.nn` ids. The design source is `docs/DESIGN_SYSTEM.md` (rewritten in AW-SPEC); the history is in `docs/orchestration/handoffs/APPLE_WEB_HANDOFF.md`._

**Owner:** apple-designer, the owner's own session (`claude --agent apple-designer`). It is not dispatched by the master. It plans with the owner, works on `agent/apple-designer/<AW-step>` branches, and hands each finished step to the master for gates and merge. The owner answer for every step here is A-APPLE-WEB.

**Sequencing that the master enforces:**
- P19.03 (AW-PRIM) regenerates every visual baseline once, so it starts from a `main` that contains P18.08 (P18.08a and P18.08b) and WIRE-WINDOWS.
- While AW runs, the master tells apple-designer before it dispatches any other agent onto the AW paths. Those paths are `app/src/design/`, `app/src/app-frame/`, `app/src/features/*`, `app/e2e/`, `app/src/i18n/locales/`, `app/src/i18n/ns/`, `docs/DESIGN_SYSTEM.md` and `docs/orchestration/SKILLS.md`.
- Baselines: apple-designer regenerates them on its branch and attaches contact sheets. The master's G6 at merge must then show zero differences.

### P19.01 — AW-SPEC: design spec and skills
**Do:** rewrite `docs/DESIGN_SYSTEM.md` to the apple.com language, and rewire `docs/orchestration/SKILLS.md` (handoff §6–§7).
**Done when:** no line of the spec contradicts A-APPLE-WEB, and every skill named in SKILLS.md is installed.

### P19.02 — AW-TOKENS: new type, size, width and curve tokens
**Do:** add the new tokens beside the old ones, plus a Type gallery page.
**Done when:** no existing image changes.

### P19.03 — AW-PRIM: primitives, frame chrome and value flips
**Do:** the value flips (radii, dark surfaces, themes, row heights), Tile, every primitive and the frame chrome.
**Done when:** every baseline is regenerated once and reviewed. Needs P18.08 and WIRE-WINDOWS on main.

### P19.04 — AW-REF: the three reference screens
**Do:** Today, Deck overview and Study, with all their states.

### P19.05 — AW-GATE: owner approves the three reference screens
**Do:** wobbblefoot approves the look (handoff §10).
**Done when:** the approval is logged as a DECISION.

### P19.06 — AW-MOTION: screen change and navigation motion
**Do:** the screen change, hold-then-swap, entrance, scroll and scroll restore, the frame-time probe, the navigation specs, and the WebKit CI project for `e2e/nav/` (D8).

### P19.07 — AW-READ: reading screens
**Do:** Stats · Insights · Onboarding · Card info · Custom study and filtered decks (AW-READ-1…5).

### P19.08 — AW-WORK: tool screens
**Do:** Browse · Add, Edit and Image occlusion · Note types · Deck options · Settings and Profiles · Import, Export and Maintenance (AW-WORK-1…6).

### P19.09 — AW-REST: everything else
**Do:** the command palette, About, sync dialogs, the profiles sheet, `features/sync/` and `features/plugins/`.

### P19.10 — AW-CLEAN: remove the old look
**Do:** delete the old type tokens, `--shadow-1` and `shadow-raised`; add a retired-utility test and a walker over every section.
**Done when:** the final baselines are in. P15.04's screen-reader walkthrough and P15.06 follow this step (D7).

### P19.11 — AW-EXPLORE: three prototypes and the owner's choice
**Do:** three stand-alone HTML/CSS prototypes (A Calm, B Focus, C Alive): Today, a deck page, and Study with its end of session, each in light and dark. They go under `docs/orchestration/reports/assets/AW-EXPLORE/`, with `reports/AW-EXPLORE.md` describing them. Nothing under `app/` changes (A-APPLE-WEB-2).
**Done when:** wobbblefoot has chosen a direction, or a mix of parts, and the master has logged the choice as a DECISION. Then `DESIGN_SYSTEM.md` is amended and P19.03–P19.10 are re-planned for the owner's approval.
