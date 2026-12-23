# SMALL-FOUR (plan 26): report, part 1 (items 2 and 3)

Branch `agent/apple-designer/SMALL-FOUR`. Items 1 and 4 (look changes) wait for the picture slot and the owner's picks.

## Item 2, TABLE-SELECTALL-SHORTCUT (980b4881, merge 60a4a034)
- Bug: the Table took any Mod+A as select-all, so Add Tags (Mod+Shift+A) and Remove Tags (Mod+Alt+Shift+A) opened over a selection of every row.
- Fix: `design/primitives/Table.tsx`, one line. Select-all is Mod+A with neither Shift nor Alt.
- Tests: table.test 15 → 18 (three modified-A cases, red on the old code); bulk.test 25 → 25 (`expect.any(Array)` → the exact note ids, red with 12 extra). Red again with the fix reverted.
- The Remove Tags path is covered at the Table level (Mod+Alt+Shift+A), not through the Browser dialog.

## Item 3, FLAKE-REVIEWER-50MS (8f51948e, merge 1a1f7cdf)
- Cause: the test thread was waiting for a core. Quiet: wall p95 5.8–6.8 ms, thread CPU p95 5.7–6.6. With 16 busy processes (8 runs): wall 34.6–61.5, CPU 11.4–12.5, run-queue wait p95 22–49. The old assertion failed 3 of the 8.
- Change: `Reviewer.test.tsx` only. Same 40 answers and count checks; p95 thread CPU < 50 ms and p95 wall < 200 ms.
- Under load: 14 of 14 valid runs passed; the old assertion would have failed 5 of them. Highest CPU p95 14.1, highest wall p95 89.6.
- Red proofs: 60 ms busy loop → CPU p95 69.0; 210 ms blocking sleep → wall p95 232.6 with CPU p95 13.8; `setTimeout(markNextShown, 210)` → the sample count (36 of 40).
- Limits to know:
  - A wait without CPU that puts p95 wall between 50 and 200 ms no longer fails. It comes with the agreed ceiling.
  - The `setTimeout` case is caught by the sample count, not by the wall limit. A much shorter timer might pass; untested.
  - Thread CPU about doubles under load. Shared cores (SMT) are an untested guess at why.

## Gates (on 1a1f7cdf, base main ac5b802f)
- Quick: PASS G0, G1 (vitest 724), G8; 219 s.
- G7 and Playwright: not run. No picture should move from items 2 and 3.
