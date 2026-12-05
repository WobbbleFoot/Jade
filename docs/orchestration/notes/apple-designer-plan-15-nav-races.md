# Plan 15: AW-NAV-RACES: five narrow race paths in the frame's navigation

**Source:** the master's review of AW-REF-c3-EDGES (2026-12-05). All five are race paths. Three predate the edges step, and two are nits. There is no data loss in any of them. **Order:** after AW-MOTION-b (plan 13), which also changes `move()` and `changeScreen`, so the two can't conflict. Build only after the owner's gate. **Who:** helper H16 (it wrote this code), with every diff reviewed by me.

## The five (`app/src/app-frame/AppFrame.tsx`, `navigation.ts`, `screen-transition.ts`)
1. **Reselecting Study while a change away is pending** remounts Study and leaves a phantom Decks entry. That contradicts the comment added in EDGES.
   - Fix: when the target's `screenKey` equals the current entry's and a change is pending, cancel the pending change (`cancelScreenChange`) and drop its entry; don't push.
   - Test: Study → click Decks (pending) → click Study. History is unchanged, Study isn't remounted, and there's no Decks entry.
2. **Build during a pending change** replaces the pending entry, not the Study entry.
   - Fix: `onStudy` replaces by the Study entry key captured at click time (as EDGES does), and does nothing if a different change is pending. It never touches the pending entry.
   - Test: a deferred change away, then Build. The pending entry and the Study entry are each where they should be.
3. **curDeck succeeds but the deckName read fails** still drops the heading in the replace case.
   - Fix: keep the current Study entry's param whenever the name can't be read, the same rule as a failed curDeck read.
   - Test: curDeck succeeds, deckName fails, and the heading is unchanged.
4. **Custom Study is silently dropped** if any frame overlay is open when the read resolves (Import/Export).
   - Fix: compare against the overlay open at press time, not "any overlay". If the user opened a new overlay since, skip; if the overlay was already open at press, still skip, but say so with the existing toast. Never drop silently.
   - Test: press with Import open, and the toast shows. Press, then open Card Info before the read lands, and Card Info stays.
5. **`settleEntry` is one boolean** that a second same-route move overwrites.
   - Fix: `settleEntry.current ||= newEntry`.
   - Test: two same-route moves in one tick, the first a new entry. The settle still runs once.

## Tests
Each fix is red first, then green, then red again with the fix removed. Existing nav tests (`screen-change-cancel`, `study-deck`, `AppFrame`) stay green; any retarget is listed before → after. e2e: every `e2e/nav/` spec plus keyboard.flows, once in a slot.

## G7 (every plan states it)
- Headroom after G6-GLOBAL-BUDGET: **49,271 B** total (+7.82 %) and **42,915 B** startup (+1.94 %). AW-MOTION-b, which comes first, is estimated at about +2.5 KB / +1.5 KB.
- Estimate for this step: about +0.3 KB, all frame code.

## Size
About 40 non-test lines.

## Risks
- **It touches `move()` right after AW-MOTION-b.** H16 rebases on b's merge and reruns b's nav specs.
- **#4 changes what the user sees** (a toast where there was silence). The toast and its wording already exist, so there's no new string.

## Open questions
None.
