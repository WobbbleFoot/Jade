# Notes — apple-designer

## Where things stand
- Plan approved by wobbblefoot 2026-11-29: `~/.claude/plans/tender-toasting-tide-of-797f350c-d07b-48df-93fc-164f6900b214.md` (full token and motion design, step table).
- AW-SPEC (P19.01) merged as 6e5b644; A-APPLE-WEB is in the answers file. Steps are P19.01–P19.10: name both ids ("AW-TOKENS (P19.02)").
- AW-TOKENS (P19.02) reported (`reports/AW-TOKENS.md`). Next: AW-PRIM (P19.03), only after the master says P18.08a/b and WIRE-WINDOWS have merged. Effort is medium since AW-TOKENS (owner).
- Playwright `-g` through `pnpm exec`: no spaces in the pattern (use `'\stype(\s|$)'`). A full visual + gallery axe run is 805 tests, 45 min at load 20+.
- Edit files with Edit/Write only: a `sed -i` slip in AW-TOKENS produced a half-applied change.
- Worktree: `.claude/worktrees/apple-designer`. One branch per step, `agent/apple-designer/<STEP>`, each from current `main`.

## Owner answers (not yet in the answers file; the master transcribes A-APPLE-WEB)
D1 app-wide · D2 one kind, all 17 px; Browse default 44 px rows, compact 14 px / 32 px; no big title on tool screens · D3 black page · D4 pinned tests may move, each listed with before/after · D5 my sub-agents: Opus, high · D6 gate after three screens · D7 walkthrough waits · D8 WebKit CI for nav and motion specs (master edits CI) · D9 install `make-interfaces-feel-better` only after I read all of it (wobbblefoot runs the install) · D10 handoff paths + `app/src/i18n/locales/` + `app/src/i18n/ns/` · baselines: I regenerate, master verifies.

## Facts worth keeping
- Screens own their scrollers (`overflow-y-auto` on the screen root), not `<main>`.
- `html` font size is `--type-body-size`, so `rem` = 14 px; 42 `max-w-{sm…6xl}` uses depend on it. Keep the root at 14 px for good.
- Baselines are three looks (light, dark, light-hc): 132 sections × 3 + 4 reduced-motion.
- Mock IPC has `?latency=<ms>`. The card iframe is `bg-transparent`.
- Tests that pin old values: `tokens.test.ts` (radius/type scale, macOS body split, dark sidebar `#1e1e20`), `design/insights/insights.test.tsx:194–196`, `features/home/home.test.tsx:53`, the two primitive snapshot files.
- `preloadScreen` is called from `app/src/main.tsx` (not my path): keep its call shape.
- `data-tile` is free; Insights uses `data-tile-index`.
- G7 counts CSS; total headroom was about 24.7 KB on 2026-11-29.
- The 125 % reflow spec sets the root font size; token-sized text only scales with `data-text-size`.

## Rules I set
- AW-TOKENS is additive: zero diffs on existing baselines is its proof. Value flips (radii, dark surfaces, themes, row heights, macOS body split) happen in AW-PRIM part 1.
- Gallery walker runs as a ratchet over a `MIGRATED` list from AW-PRIM on; each screen step adds its sections first (red), then makes them pass.
- Sub-agents never update baselines; I do, on a quiet machine, and re-run three times.
- One Bash command per call, `git` on its own, files staged by name.

## Waiting on
- wobbblefoot: effort change before AW-TOKENS; D9 install.
- master: A-APPLE-WEB transcription; AW rows; word when P18.08 and WIRE-WINDOWS have merged (both before AW-PRIM).
