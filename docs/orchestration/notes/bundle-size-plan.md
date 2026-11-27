# Bundle size plan (owner-approved 2026-11-29) — step SIZE-1

Measured with sourcemap attribution on main + design batch: 1,951,044 B JS + 89,604 B CSS ≈ 2.05 MB total; startup (main js 286 KB + css 90 KB) ≈ 376 KB.

| Part | Size | Where |
|---|---|---|
| CodeMirror + Lezer (incl. @lezer/javascript 78 KB via lang-html) | ~350 KB | template editor |
| TipTap + ProseMirror | ~260 KB | bundled into StudyScreen via the edit sheet |
| @base-ui/react | 253 KB | all controls |
| react-dom | 207 KB | fixed |
| motion-dom + framer-motion | 142 KB | full engine |
| app code | ~450 KB | |

Targets (owner): **startup ≤ 330 KB**, **total ≤ 1.85 MB**.
Work (design-system leads; grants to features/** for import changes only):
1. Lazy-load the rich-text editor (Add/Edit/edit sheet); StudyScreen ≈ 100 KB.
2. CodeMirror only in the template editor (lazy); drop the JavaScript grammar (HTML/CSS highlighting only).
3. Motion → LazyMotion + `m` + domAnimation; replace layout animations that need domMax with CSS transitions (Reduce Motion honoured).
4. Base UI per-component imports; remove unused components (measure).
5. Startup: no screen imported at startup; purge unused CSS.
6. Gate G7: two budgets (+20% each) — startup (entry chunk + its static imports + entry CSS) and total; baselines set to the measured result after the step, at or under the targets.
Tool: `python3 -I <scratch>/sizes.py <dist>/assets` (sourcemap attribution) — copy into tools/gates as `bundle_attrib.py` in this step.
