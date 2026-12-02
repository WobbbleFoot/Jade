# Plan 6: AW-REF-a-fix (P19.04a-fix): the review's points on Today and Decks

## In plain words (for wobbblefoot)

AW-REF-a is on `main` (`34e6ed3d`, checks green on Linux, Windows and macOS, run 46934153516). The master's review found five things a user can see. This step fixes them, then runs the checks plan 5 promised that the report did not show.

1. **"0 of 1" in the ring** when nothing is due and nothing was studied. The ring shows **"0 studied"** and the sentence says **"Nothing is due today."**
2. **The ring and the sentence counted different things.** Your answer: the ring shows **"25 studied"** (today's answers, as you chose), with no "of N". It fills by the share of today that is done.
3. **"All 4 decks" led to a page that said "5 decks".** Both now count every deck, subdecks included.
4. **The Decks page had no empty state.** It gets the same welcome as Today (Import…, Try a Sample Deck). New Deck stays in its header.
5. **Translations:** each sentence becomes one message, so a language can put the number where it belongs. The subdeck list uses the language's own list style ("Kanji, Vocab N5").

Also: **Try again** on the error screen no longer makes the title jump twice. The button shows a spinner and the screen changes once.

Nothing about scheduling changes. After the master's review, I merge the step by the usual procedure, and you look at it afterwards.

## Context

- The master's APPROVE of AW-REF-a (log 17:08–17:19Z) named the next step, AW-REF-a-fix, to come before SIDEBAR-FOLD. It lists:
  - (1) "0 of 1";
  - (2) the ring counts answers, repeats included, while the lead counts cards;
  - (3) "All N decks" counts top-level decks while the Decks lead counts all decks;
  - (4) the Decks page has no empty state and there is no `decks-empty` section;
  - (5) i18n: the lead splits the number from its words, and the subdeck " · " join;
  - Retry on the error state moves the h1 twice.
- It also asks for the checks plan 5 promised: break-ui, an impeccable critique, design-review, local `rtl.spec`/`keyboard.flows`, and a real-window walk of rename, drag, delete+undo and ⌘⇧N.
- **Owner answer (2026-12-02, AskUserQuestion):** the ring shows **"25 studied"**. Recommended option, verbatim: "\"25 studied\" (Recommended)", with its preview, which included "○ 0 studied / Nothing is due today."
- Queued after this step, not part of it: SIDEBAR-FOLD (with the row-17 tests from `5ef2054a`); then DECKS-200-MEASURE, DECKLIST-NARROW and HOME-LOAD-HOOK.

## What I read (this session)

- Code on `origin/main` `34e6ed3d`:
  - `features/home/` `TodayScreen.tsx`, `DecksScreen.tsx`, `DeckTile.tsx`, `model.ts`, `strings.ts`, `home.test.tsx` and the `decks.test.tsx` headers;
  - `i18n/locales/en/home.json`; `i18n/format.ts` (ICU subset: nested args work inside plural cases; no rich-text tags); `i18n/pseudo.ts`;
  - `Button` (has `loading`: inert, `aria-busy`, keeps its width); `Sidebar` (drag is pointer events, so WebDriver can drive it);
  - the `TodayStats` binding (only answer counts, no distinct-card count), and `core/src/stats/graphs.rs` `today_stats`.
- Spec: `DESIGN_SYSTEM.md` §5.1 and §5.1a.
- My log's last entries and Open items.

**Where the sources no longer match the code**

| Source | Code | Effect |
|---|---|---|
| §5.1: the ring is "done of due today", "◔ 0 of 14" | core gives answers today, not cards | §5.1 rewritten to the owner's answer |
| §5.1: "with nothing left: Everything due is studied" | the same sentence shows when nothing was ever due | a fourth lead kind, "Nothing is due today." |
| §5.1: "All 4 decks ›" | `todayTiles().total` counts top-level decks; the Decks page counts every deck | one count: every deck |
| §5.1: empty state, "Add your first deck" | the code and test say "Start by importing a deck or creating your first one" | the spec takes the code's words (they are already translated and tested) |
| §5.1a: no empty state | the page shows an empty tree for an empty collection | an empty state is added, and the spec gains a line |

## Changes, by file (one branch, about 350 changed lines, no sub-agent)

**Branch:** `agent/apple-designer/AW-REF-a-fix`, created from my `AW-REF-a` head (`790df420`, which holds my notes) with `origin/main` merged in. The code is then identical to `main`.

| # | What | Files | Tests first (seen red) | Ends with |
|---|---|---|---|---|
| f0 | Log (`date -u`; the owner's answer verbatim); copy this plan to `notes/apple-designer-plan-6-ref-a-fix.md`; `handoffs/AW-REF-a-fix.md`; tell the master the step is starting | notes, log | none | branch exists |
| f1 | **Model and words** (details below) | `home/model.ts`, `strings.ts`, `locales/en/home.json` | `model.test.ts`, plus a small `strings.test.ts` (see below) | `check-fast` green |
| f2 | **Today:** the ring's centre becomes number + "studied", with `max` from `dailyProgress`. Fourth lead kind. Sentence built from one message with the bold number spliced in. "All N decks" uses `deckCount`. Retry keeps the error view with `Button loading` until the answer, so the h1 moves at most once | `TodayScreen.tsx` | `home.test.tsx` (list below) | `check-fast` green |
| f3 | **Decks:** an empty state when `isEmptyCollection` (a Tile with EmptyState: the same title, primary **Import…**, plain **Try a Sample Deck**; the header's New Deck stays secondary). The lead line stays reserved (nbsp) when empty. Retry as on Today. New `onTrySample` prop; default dispatches `showOnboarding`, as on Today | `DecksScreen.tsx`, `DeckTile.tsx` (join) | `decks.test.tsx`: empty state and its two actions; retry keeps the h1 and shows a busy button | `check-fast` green |
| f4 | **Gallery:** new `today-none` (nothing due, nothing studied) and `decks-empty`. Both join the home list in `section-ids.ts`, so the walker covers them. Pictures: re-shoot only the changed and new ones (see Verification) | `home/gallery.tsx`, `dev-gallery/section-ids.ts`, baselines | walker on the two new sections, red before f2/f3 | walker green |
| f5 | **Spec:** §5.1 ring, lead kinds, deck count, empty-state words; §5.1a empty state | `docs/DESIGN_SYSTEM.md` | none | doc matches code |
| f6 | **Checks and report** (Verification below); the master's review; merge by ORCHESTRATION §12 (code-only `--no-ff`) | report, assets | none | §9 checks |

**f1 in detail:**
- `dailyProgress(today, summary)` returns `{ done, max }`. `done` is today's answers. `max = max(1, done + remaining)` is used only as the ring's maximum and is never shown.
- `Lead` gains `{kind: "none"}`: due 0 and done 0. Due 0 and done > 0 stays `"done"`.
- `deckCount(root)` counts every deck under the root. `TodayTiles.total` uses it. The Decks lead uses it in place of `index.size`, so the two agree by construction, and a test pins it.
- Messages:
  - `home.lead.waiting`: `"{n, plural, one {{count} card is waiting.} other {{count} cards are waiting.}}"`;
  - `home.lead.toGo` follows the same pattern;
  - new `home.lead.none`: "Nothing is due today.";
  - `home.progress.studied`: `"{n, plural, other {studied}}"` (a plural, so a language can inflect it);
  - `home.progress.value`: `"{n, plural, one {# answer today} other {# answers today}}"` (the ring's spoken value);
  - `home.progress.of` is removed.
- `STRINGS.lead.sentence(n, kind)` returns `[before, after]`. It formats the message with `count` set to a private-use mark (U+E000) and splits on it, so React can put `<strong>{count}</strong>` between the two halves. If a translation drops `{count}`, the whole text is shown and the number is not bolded. A test pins that case.
- `STRINGS.decks.subdecks(names)` uses `Intl.ListFormat(currentLocale(), {type: "unit", style: "short"})`.

## Tests that change (before → after; the master approves as second reviewer; nothing skipped or weakened)

| Test | Before | After |
|---|---|---|
| `home.test` "says everything is studied, with no Study All, when nothing is due" | nothing due; whatever the mock's answers are | the same assertions, with today's answers fixed at > 0 in the test's `statsGraphs` |
| new `home.test` | none | nothing due and nothing studied: "Nothing is due today.", no Study All, the ring reads "0" and "studied", and `aria-valuenow` is 0 |
| new `home.test` | none | the ring's centre reads "studied" and never "of"; its spoken value is "N answers today" |
| `home.test` "links to the Decks page for the whole tree" | "All 4 decks" | "All N decks", where N is every deck in the typical mock, checked against the Decks page's lead in a new `decks.test` case |
| `home.test` "shows an error with retry" | Retry, then the tiles appear | the same, plus: while retrying, the h1 is the same node in the same place and Try again is `aria-busy` |
| `home.test` "groups large counts…" | "18,204 cards are waiting." | unchanged (the one-message sentence gives the same text) |
| `e2e/i18n/rtl.spec` "keeps each count next to its label" | `section bdi` | the same selector (the sentence is still one `bdi`); run locally |

## Design (tokens, type, motion)

- No new token. The ring's centre keeps the number in `tile-title` and the word in `fine`, `label-2`. Lead `lead`; the bold number `font-semibold text-label`.
- The empty state on Decks reuses `EmptyState` inside a `Tile padding="lg"`, as on Today. There is one filled primary (Import…), so the walker's one-primary check holds.
- Motion: none added. The retry spinner is the Button's own.

## Risks

1. **The splice mark in the RTL pseudo-locale.** `ar-XB` wraps messages, and the private-use mark must survive it. `rtl.spec` and a unit test on `ar-XB` catch this. Fallback: whole text, no bold.
2. **Pictures:** today, today-done, today-worst, today-loading (no change expected), today Deep Jade ×2, frame ×4, plus 2 new sections × their theme variants. I need a quiet slot from the master.
3. **Hiding Default on Decks:** an empty collection shows the welcome and hides the untouched Default deck, as Today does. If you want Default listed there, it's a one-line change.

## Where I disagree with the review or spec

None. The spec's empty-state title ("Add your first deck") gives way to the shipped, tested words.

## Verification (ends the step)

- `just check-fast` before every commit, exit code read directly.
- Quick gate `tools/gates/run.sh --level quick --paths "<changed>"`; G7 (`--only G7`).
- Walker on `today*` and `decks*` (Jade and Deep Jade, light and dark, Extra Large).
- Pictures re-shot only for the changed and new sections, plus `frame`. Every changed picture is viewed, then a no-update pass, then one local G6 before merge (the lesson from AW-REF-a).
- Run locally: `rtl.spec.ts`, `keyboard.flows.spec.ts`, `lazy-modules.spec.ts`, `e2e/smooth` ×3.
- **The checks promised in plan 5:**
  - `break-ui` on today* and decks* (long, CJK and RTL names; a count of 1; thousands; a dozen subdecks; 200 decks; nothing due; empty);
  - `impeccable` critique and `design-review` on the gallery sections;
  - a **real-window walk** (`tools/smoke` WebDriver on the debug binary, "quiet please" to the master first): Today → All N decks → rename a deck → drag it into another → delete + Undo → Ctrl+Shift+N on both screens; light and dark.
  - Every finding is fixed in this step, or listed as a follow-up with its reason.
- Report `reports/AW-REF-a-fix.md` with before/after pictures of the ring and lead, and the Decks empty state.

## Open questions

None. The ring was answered above.
