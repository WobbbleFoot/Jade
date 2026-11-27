# Report FIX-DS-1 — SegmentedControl accessible names inside FormRow
**Agent:** design-system · **Branch:** agent/design-system/FIX-DS-1 · **Base:** main@17db1dd
**Status:** DONE

## Summary
- **Cause:** a Base UI `Field` (FormRow/FormField) gives every `Radio.Root` inside it `aria-labelledby=<field label id>`, so each segment was announced as the row label. The radio group got the same labelledby, which also overrode an explicit `aria-label` on the control.
- **Fix** (`app/src/design/primitives/SegmentedControl.tsx`, no prop changes):
  - each segment now sets `aria-labelledby` to its own label span, so the field's id is overridden. Icon-only segments label themselves with an `sr-only` span holding their `aria-label`, and any visible text is `aria-hidden`;
  - the group keeps the field's labelledby, so it is named by the row label and described by the row description. If the caller passes `aria-label` without `aria-labelledby`, the inherited labelledby is dropped and the explicit label wins.
- **Regression test:** `app/src/design/primitives/segmentedInForm.test.tsx` (2 tests). The radiogroup is named "Theme" (the row label) with the row description. The segments are named Light/Dark/Automatic, none of them is named "Theme", and the checked state is correct. An explicit `aria-label` on the group wins. Both tests failed before the fix and pass after it.
- **Gallery:** the `segmented` section has a new variant, "inside FormRow", with a text control and an icon-only control in a FormSection. Its light, dark and light-hc baselines were regenerated and checked by eye.
- **Gates:** quick `GATES quick: PASS G0 G1 G8` (vitest 403). Playwright `--grep segmented --workers=1` gave 3 a11y (axe, light/dark/light-hc) + 3 visual, **6 passed**. Logs are under `target/fixds1-*.log`.

## Dropping the GroupRow workaround (ui-authoring P11.15 / P11.11)
Replace `<GroupRow label=…><SegmentedControl aria-label=… …/></GroupRow>` with `<FormRow label=… description=…><SegmentedControl …/></FormRow>`. Leave out `aria-label` on the control so the row label names the group. Then delete the local `GroupRow`. Tests that query `getByRole("radio", { name: <segment text> })` and `getByRole("radiogroup", { name: <row label> })` keep working.

## Notes
- The first Playwright attempts timed out on `page.goto` because a cold Vite server was running 4 workers on a loaded machine. `--workers=1` was reliable.
- **Possible test-harness issue for master:** one regeneration run left `segmented-light.png` stale (without the new variant), but `gallery light › segmented @visual` still **passed** against it. I deleted the file and regenerated it, and it is correct now. It may be worth checking that the visual comparison really fails on a large diff.

## Requests to master
- Dependencies: none. CCRs: none (props unchanged).

## Screenshots
`app/e2e/__screenshots__/gallery.visual.spec.ts/segmented-{light,dark,light-hc}.png`
