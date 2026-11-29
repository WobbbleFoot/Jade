# INSIGHTS-NAV-WAIT (R30) — approved plan (design-system aa739adda75c76068 phase 1; master PLAN-OK 2026-11-29)

## Diagnosis (PR #7 Windows trace)
**H1 confirmed. H2 and H3 refuted.** The click landed:
- the treeitem was `[selected]`;
- the toolbar title read "Insights";
- `main "Insights"` showed only the Suspense "Loading…".

The Vite dev server compiled the cold Insights module graph, about 190 modules in a waterfall, and the last request finished about 4.6 s after the click. The 5 s window closed first.

`app/e2e/global-setup.ts` warms only the gallery and `/`, never Insights. This is the SIZE-2 cold-compile class. `useLazyTrigger` is not involved.

## Files
- `app/e2e/global-setup.ts` (**GRANTED**, about 15 lines): after the existing warm-up, open `/?insights=on` and walk Insights → Dashboard `treegrid` → Biology → Card map → a card → the card frame drawn. Use the existing `COLD_START_MS`. No new timeout, and no test timeout changes.
- `app/e2e/insights/helpers.ts`: `openInsightsDashboard(page, opts?)` does three steps:
  1. click;
  2. `expect(item).toHaveAttribute("aria-selected","true")`, which marks that the route committed;
  3. the existing h1 and treegrid waits, at the default timeout.
  It takes an optional name matcher for ar-XB. **No retry loop**: the click was not lost.
- Deduplicate the four copies of click-and-wait into the helper: `insights-flow.spec.ts:10-13`, `insights-states.spec.ts:200-201`, `insights-zoom-rtl.spec.ts:92-93` and `a11y/axe.insights.spec.ts:69-70`. Weaken or remove no assertion.

## Proof
1. **Mechanism check** (throwaway, not committed): `page.route` delays `InsightsRoute.tsx` by about 6 s.
   - The old helper fails at the h1, the same shape as CI.
   - The new helper passes `aria-selected` and then fails at the h1. The stages are separated.
   - Intercept the click: the new helper fails at `aria-selected`.
   - Delete it afterwards. **Master decision: do not commit a deliberately failing regression spec.**
2. **Fix effectiveness:** 30 fresh-server runs of `axe.insights -g light-hc`, each `nice -n 19 taskset -c 0,1 … --workers=4`. Report the measured click-to-h1 time cold versus warm, and the red/green counts before and after. If Linux can't go red, say so plainly.

## Master decisions
- global-setup is the root-cause fix. Use no `vite.config` `server.warmup`.
- List the other lazy screens with the same exposure (Browse, Note types, Settings, Stats) in the report. Warming them is a follow-up step, not part of this one.
- The heavy Insights chunk (`CardDetail` pulls in Reviewer, CardFrame and `editor/recording`) goes to apple-designer and AW-READ as a note. It is not an app change in this step.
- `app/e2e` is also apple-designer's AW lane. It has been told.

Size about 80–120 lines.
