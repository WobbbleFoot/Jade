# MOTION-LADDER-RESET (v1): the ladders are measured again after an update and after 14 days

**Status:** built and gated. Waiting for the master's review (one deviation in vite.config.ts needs his OK), then MERGE-LOCK and §12.
**Branch:** `agent/apple-designer/MOTION-LADDER-RESET` (this worktree), from main 3357d698. Helper r1 6b436842 merged in (2122202c); docs 06194fa3. **Plan:** `notes/apple-designer-plan-25-motion-ladder-reset.md` (PLAN-OK, master [d69ce4], 2026-12-18, three conditions; grant: app/vite.config.ts for the define and the meta tag, this step only).

## What changed
- **Build stamp** (`app/src/config/build-stamp.ts`, new, pure): `buildStamp(version, readSha)` gives `<version>+<git short sha>`, or the version alone when the reader throws or returns nothing. **Condition 1:** vite.config.ts reads the sha with `execFileSync("git", …)`, with stdio ignored and the try/catch inside `buildStamp`, so a tarball or fork build without git builds with the version alone. Tests: version+sha, a reader that throws (ENOENT), and one that returns "" or whitespace.
- **vite.config.ts:** `define: { __JADE_BUILD__ }` (typed in vite-env.d.ts) and `<meta name="jade-build">`. Vitest inherits the define through `vitest.config.ts`'s `mergeConfig(viteConfig(…))`; there the value read `0.1.0+72730842`. The gate's build wrote `<meta name="jade-build" content="0.1.0+06194fa3">` first in the head, before the boot script.
- **frame-budget.ts:** `LADDER_MAX_AGE_MS` = 14 days.
- **frame-probe.ts:** the stored shape is `{ level, opaque, card, build, savedAt }`. `Ladder` takes the stamp and a clock, both injectable. `read()` treats the save as a new device and removes the key when:
  - the build differs or is missing (an old save, so every device is measured once more after this ships);
  - `savedAt` isn't a number;
  - `savedAt` is in the future or older than 14 days. Exactly 14 days is still fresh.
- **appearance-boot.js:** it applies the stored opaque only when the save's `build` equals the meta tag and its `savedAt` is 0–14 days old. With no meta (an old index.html) the save is stale. Its 14-day constant names frame-budget.ts, and a test keeps the two equal.
- **Unchanged:** the ladder rules, the blur trial, Reset in the motion lab, Reduce Motion, MotionLab, every string. There is no Settings row.
- **Docs (mine):** DESIGN_SYSTEM §2.5 replaces "outside dev builds there is no reset yet" with the rule; the trial's stored outcome follows the same freshness at launch.

## For the master: one deviation from the grant
The grant said "the meta tag via the existing HTML tags hook". That hook (`preloadDefaultScreen`) is `apply: "build"`. It only runs with a bundle, so the dev server, and with it every Playwright run, would get no meta, and the boot script would read every save as stale there. The helper added a small separate plugin instead, `jade:build-stamp-meta`: dev and build, `/index.html` only (the card frame gets none), `injectTo: "head-prepend"`, so the meta comes before the parser-blocking boot script. The vite.config.ts diff is +41 lines: the stamp read, that plugin and the define, nothing else. I checked it and I'm keeping it. It needs your OK, because it is more than the two lines you granted. A side effect: the meta now sits before `<meta charset>`. That is harmless, since charset still falls within the first 1024 bytes, but if you prefer charset first, the plugin can use `head` with an `order` instead.

## Tests (before → after; red first for each rule, condition 2)
frame-probe.test.ts 56 → 63 · window-background.test.ts 53 → 55 · build-stamp.test.ts 0 → 4.
- Each read() rule failed first: other build, no build, 14 days + 1 ms, 1 ms ahead, savedAt missing. Each was proven again by its own revert mutation. "Fresh save keeps everything" passed before by design and was proven by a mutation. save() writing build and savedAt was red first.
- Boot: stale (another build, 15 days old, an hour ahead, savedAt not a number) red first. Fresh still applies (mutation: 13 days → false). The constants are equal (mutation: 15 vs 14 days). No meta and no build share the build-check path, proven through that mutation.
- Tests that seeded the old shape now write current saves, so they test what they tested before. Their stored-shape assertions also pin `build` and `savedAt`, which makes them stronger.
- e2e: the specs only read or remove the key, and none seeds an old shape (checked), so nothing there depends on the change.

## Gates (2122202c + docs 06194fa3)
- tsc 0 on both configs.
- Scoped vitest (design, app-frame, dev-gallery, config, study): **2085/2085**, 141 files. The helper's run had one timeout in screen-preload.test.tsx at load ~11; it passed alone and is untouched here.
- `GATES quick: PASS G0 G1 G8` (436 s, a loaded machine).
- **G7 (condition 3):** total 2,496,173 B (+294 vs main 3357d698's 2,495,879), startup JS 546,010 B (+0; the stamp string lands only in the lazy frame-probe chunk). appearance-boot.js, the startup script G7's chunk count doesn't include, went from 3,838 B to 4,679 B (+841). The meta tag adds ~50 B to index.html.
- No Playwright: no picture can move (the gallery starts with no stored ladder, and a meta tag doesn't render).

## For the owner
Nothing to look at. After this ships, each computer is measured once more from full motion, so if the motion had stepped down after a slow spell, it comes back.
