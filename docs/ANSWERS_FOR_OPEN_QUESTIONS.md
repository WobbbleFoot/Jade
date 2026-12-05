# Answers for open questions (owner)

**Mandatory reading for every agent, master and sub-agent, on every step.** This file holds the owner's answers to every question in `docs/OPEN_QUESTIONS.md`. The questions stay in that file; the answers live here.

- **Covers:** every entry in `OPEN_QUESTIONS.md` as of commit `b421ccb` (2026-11-26): Q1–Q25 and the ten step notes (P08.01, P12.01, P13.02, P16.01, P11.01, P11.04, P05.05, P08.02, P08.04, P06.03).
- **Owner priorities:** speed, security, friendly UX. **Athena is non-commercial** (free, AGPL, never sold or monetised).
- **Owner:** the human owner. Agents never edit this file. The master adds an entry only when the owner gives an answer, logs it as a `DECISION`, and quotes the owner.

## How to use this file
1. **Before starting a step**, find your step id in the index below and read every entry listed for it, plus every entry marked **all**.
2. **Precedence:** `CLAUDE.md` hard rules > **this file** > the step's plan text in `prompts/`, the "Decision taken" column in `OPEN_QUESTIONS.md`, and older doc text. If your step's plan contradicts an answer, follow the answer and say so in your report.
3. **In your report**, under "Decisions & assumptions", add the line `Owner answers applied: A-…` (or `none`).
4. **A question that has no entry here is unanswered.** Follow its interim "Decision taken", don't treat it as final, and don't answer it yourself.
5. **Actions** marked here are part of the named step's "Done when". The master checks them in review (ORCHESTRATION §7).

## Index by step
| Step | Answers to read |
|---|---|
| Preact (any step touching the runtime, bundle budget or PREACT-* branches) | A-PREACT-HOLD, A-PREACT-PROOF |
| all | A-P16.01 (non-commercial rules), A-Q6 (id range guard, for anything that reads external data), A-ANKI-REF (where Anki's source is; refused commands), A-NAME-JADE (the product is named Jade, inside the code too since amendment 2) |
| P04.05 | A-Q14 |
| P05.05 | A-P05.05 |
| P05.06 / P15.07 (parity) | A-Q22, A-P12.01, A-Q20, A-Q12 |
| P06.xx (new: collection-wide queue) | A-P11.01 |
| P06.03 | A-P06.03 |
| P08.02, P08.03, P08.06 | A-Q6, A-Q20, A-P08.02, A-P08.04 |
| P08.04 | A-P08.04, A-P08.01 |
| P10.08 | A-Q8 |
| P11.01 | A-P11.01, A-P05.05 |
| P11.07 (Add window) | A-Q25 |
| P11.09 (Browser) | A-Q24, A-P06.03 |
| P11.14 (Statistics) | A-Q24 |
| P11.16 (Import/export UI) | A-P08.02, A-P08.04 |
| P13.02b | A-P13.02 |
| P13.08 | A-P13.02 |
| P15.03 | A-P11.04, A-P13.02 |
| P15.05 (i18n) | A-P06.03, A-P12.01 |
| P16.01, P16.02, P16.05 | A-P16.01, A-Q4, A-Q1 |
| NEXTPOS-PARITY, P08.xx (.apkg import) | A-NEXTPOS-IMPORT |
| DBCHECK-PARITY-2, any Check Database step | A-DBCHECK, A-NEXTPOS-IMPORT |
| AW-* (Apple-web redesign), P15.04, P15.06, P16.06, every later UI step | A-APPLE-WEB, A-APPLE-WEB-2, A-APPLE-WEB-3 |
| CARDINFO-BROWSE | A-CARDINFO-BROWSE-TEST, A-CARDINFO-STUDY-TEST, A-Q24 |
| P18.05–P18.09 and any Insights step | A-INSIGHTS-COLUMNS, A-INSIGHTS-WRONG-ONLY, A-RTL-CHARTS (overrules A-INSIGHTS-RTL-CHARTS) |

---

## Answers to Q1–Q25

**A-Q1 — CI on GitHub.** **Overwritten by the owner on 2026-12-02:** the repo `WobbbleFoot/project-hercules` is **public now**. The old "never public" / "private until the first distribution" rule no longer applies. CI runs on GitHub-hosted runners.

**A-Q2 — TypeScript 7.** Confirmed: stay on TS 6.0.x. Move to 7 only when typescript-eslint supports it, as its own step.

**A-Q3 — ESLint 10 + jsx-a11y peer override.** Confirmed. Remove the `peerDependencyRules` override once jsx-a11y declares ESLint 10 support.

**A-Q4 — Placeholder icons.** Fine until P16.01. **Action (P16.01):** replace every placeholder icon with an original one. It must not resemble Anki's icon, and no SF Symbols.

**A-Q5 — Bundle id `io.github.wobbblefoot.athena`.** Confirmed.

**A-Q6 — i64 as TS `number`.** Confirmed. **Action (all readers of external data: P08.02/03/06, sync):** reject any id, mtime or usn outside ±(2⁵³−1) with a clear `AppError` that names the object, rather than silently losing precision in the UI. Add a test if the reader doesn't already have one.

**A-Q7 — Command error shape.** Confirmed.

**A-Q8 — Hard-coded strings on the AppInfo page.** Confirmed. **Action (P10.08):** remove the page; no English strings left outside i18n.

**A-Q9 — `crt` uses Anki's 04:00 rule.** Confirmed.

**A-Q10 — FSRS on for new collections.** Confirmed. Imported presets keep their own setting.

**A-Q11 — Two HTML strippers.** Confirmed.

**A-Q12 — CSS `url()` counts as a media reference.** Confirmed. Anki 26.09.4 reports a file used only by `url('bg.png')` as *unused* (tested), so a user could delete a file still in use. Never risking user data is worth the difference. Parity fixtures must not "fix" this.

**A-Q13 — Darker label alphas and accent fill for WCAG AA.** Confirmed.

**A-Q14 — `loadBalancerEnabled` default: ON.** Tested on Anki 26.09.4: a new collection has no `loadBalancerEnabled` key and `col.load_balancer_enabled` reads `True`, so the earlier "default off for parity" was wrong. A missing key reads as true. **Action (P04.05):** flip the default in `crates/core/src/config/mod.rs`, the dbcheck default (`dbcheck/check.rs`) and the config tests. The prompt and ANALYSIS already say this.

**A-Q15 — Missing `nextPos`.** Resolved.

**A-Q16 — ANALYSIS lists Anki's `fsrs` default as false.** Confirmed: ANALYSIS describes Anki; Athena's own default is A-Q10.

**A-Q17 — No macOS private API.** Confirmed. Smooth, fast, friendly UX with all of Anki's core functions; no strict Apple emulation.

**A-Q18 — Menu shortcuts.** Confirmed. Window-local shortcuts never reuse a menu accelerator.

**A-Q19 — CountPill uses plain coloured numbers.** Confirmed.

**A-Q20 — Deck-name and tree departures.** Confirmed. Anki turns `A::::B` into `A::blank::B` (tested); dropping the empty part is what the user meant. Stored Anki names never contain empty parts, so import and export round-trips are unaffected. **Action (P08.03):** normalise imported names the same way.

**A-Q21 — `{{#cN}}` pseudo-field.** Resolved.

**A-Q22 — Negative elapsed time clamps to 0.** Keep the clamp **even if parity fixtures differ**. A wrapped u32 gives a ~136-year elapsed time and a nonsense interval. **Action (P15.07):** record any mismatch as an intentional departure; don't change the code.

**A-Q23 — Tag departures.** Confirmed.

**A-Q24 — Browse and Stats: in the main window or separate windows.** Both open **in the main window by default**: one window, instant switching, no extra webview to start or hold in memory. Browse also gets an "Open in New Window" command for multi-monitor users. Stats is in the main window only. The Window menu lists only a detached Browse window. **Action:** P11.09 (Browser), P11.14 (Statistics).

**A-Q25 — Sticky field values persist across restarts.** Confirmed. **Action (P11.07 Add window):** show a visible pin toggle on each sticky field, so it's obvious why a value is pre-filled and easy to turn off. P11.07 is already reported, so the master adds this as a review finding.

## Answers to the step notes

**A-P08.01 — Hand-written prost derives, no protoc.** Confirmed: no build-time protoc dependency means faster, reproducible builds.

**A-P12.01 — Filtered and custom-study behaviour ported from memory.** Accepted pending P15.07. Any fixture mismatch gets fixed to match Anki (filtered decks are RULE territory). Exception: "Custom Study Session" must go through i18n by P15.05, and import must recognise Anki's English name for it.

**A-P13.02 — Sync server uses rusqlite; Postgres and proxies.**
- rusqlite: accepted.
- **P13.02b (Postgres) moves to after 1.0** and happens only if someone asks for it. SQLite in WAL mode is plenty for a self-hosted personal or family server, and a smaller surface is easier to secure. If it does happen, use tokio-postgres behind the store trait: no sqlx, no libsqlite3-sys clash.
- **Action (P13.08):** `TRUST_PROXY` is **off by default**. When it's on, `X-Forwarded-For` is honoured only from configured proxy CIDRs (`TRUSTED_PROXIES`). Otherwise any client can spoof its IP and get around per-IP lockout. This must ship before any public deploy, and P15.03 verifies it.

**A-P16.01 — Name, source URL, copyright, licences. Applies to all steps.**
- **Owner, 2026-12-02:** "Athena is now public with GPL license or better. Non commercial forever." Athena is public; its licence stays in the GPL family or stronger (the project is AGPL-3.0-or-later, which meets this); Athena is never commercialised.
- **Athena is non-commercial.** No paywalls, ads, telemetry, upsells or required accounts anywhere. Any hosted sync server is optional and self-hostable.
- (1) **Name:** no formal trademark search is needed. Before publishing, check that no other study or flashcard app uses the name where we publish. Renaming stays cheap as long as `APP_NAME` is the single source.
- (2) **Source:** the AGPL applies even though nothing is sold. `WobbbleFoot/project-hercules` itself becomes public on GitHub at the **first** distribution, beta testers included. There's no separate mirror, so `legal::SOURCE_URL` stays as it is. **Action (P16.05):** tag every build handed out (GitHub Releases attach the source archive), make release CI fail if `SOURCE_URL` doesn't respond, and run `gitleaks git --log-opts="--all"` before the repo goes public. The full-history scan on 2026-11-26 was clean. The owner accepts that the author email in commit metadata becomes public, so no history rewrite.
- (3) **Copyright holder and publisher:** "The Athena contributors".
- (4) `BlueOak-1.0.0` is already allowed in `tools/gates/js_licenses.py`. Done.
- `.gitignore` covers `.claude/*.log` and `.claude/settings.local.json`. Never commit local Claude settings or logs.

**A-P11.01 — "Study All" on Today.** It studies the **whole collection**, because that is what the label promises. **Action:**
- The master adds a queues-search step "collection-wide queue" (P06.xx): one queue over all top-level decks, each keeping its own limits, with no extra limit on top. The UI only calls it; the logic stays in core.
- Until that step lands, P11.01 labels the button "Study <current deck>" so it never says something it doesn't do. P11.01 isn't done until "Study All" uses the new queue.

**A-P11.04 — Card JavaScript can send `key` messages.** Accepted under ADR-0006. **Action (P15.03):** the host ignores grading keys from the card iframe until the answer side has been shown for ≥ 250 ms, and accepts at most one grade per card shown. That stops a hostile shared deck from auto-answering. The message schema stays a strict allowlist of keys.

**A-P05.05 — "About N min" estimate.** Accepted. Show nothing (not "0 min") when there are no answers in the last 30 days, and "< 1 min" below a minute. Compute it in core from cached aggregates so the deck list stays within its render budget.

**A-P08.02 — Import reader normalisations.** Accepted: fixing a value beats rejecting a user's file. **Action (P08.03 + P11.16):** the import summary reports how many values were fixed, so nothing changes silently. The "not kept: protobuf `other`" part is reversed by A-P08.04.

**A-P08.04 — Exports drop unknown legacy keys (`other`). Keep the data.** Losing add-on settings when someone round-trips to Anki breaks trust. **Action (CCR, before P15.07):**
- On import, store `other` as an opaque blob per note type, deck and preset. Never interpret it.
- On export, write it back unchanged.
- Cap it at 64 KiB per object, so a crafted package can't bloat the collection. Anything over the cap is dropped, with a warning in the import summary.

**A-P06.03 — Browser cell markers are untranslated core text.** **Do the CCR before P15.05.** Cells become `{kind, value}` (e.g. `New{position}`, `Interval{days}`), and the UI formats them through i18n. This also lets the UI style markers (dimmed "new") and saves string formatting in core on large tables.

## Answers to the open entries (owner, 2026-12-01)

Recorded from the owner's answers in a live review session. Each entry below answers the matching `OPEN_QUESTIONS.md` entry.

**A-P13.06 — Sync copies `col.mod` with a direct write. Accepted.** The one direct write of the sync bookkeeping columns (`usn`, `mod`, `scm`, `ls`) stays, confined to one storage function. Anki's client does the same, so the next sync's `meta` can answer "no changes". No user data is touched.

**A-HOOK-FSRS — Enabling FSRS recomputes memory states as a job. Accepted.** **Action:** run the recompute as a job with progress and cancel, after P09.02 lands. The config op must not freeze the app on large collections.

**A-FIX-IMPORT-1 — Full `.colpkg` restore uses `transact_no_undo`. Accepted, with a guard.** **Action:** before the raw DELETE batch runs, the restore must check that a backup of the current collection exists. The replacement is allowed only after that check passes. Add a test that a restore without a verified backup is refused.

**A-FIX-IMPORT-2 — usn out of range. Unify.** **Action:** report `idOutOfRange` for a usn between i32::MAX and 2^53−1, and name the object, as A-Q6 asks. Remove the `corrupt` path for this case.

**A-P18 — Insights D1–D16 accepted, plus a toggle.** D1–D16 stay as written. **Action (new build task, to be added to `PROGRESS.md` by the master):** make the Insights statistics feature switchable on and off.
- Default: **off**.
- When the user turns it on, the choice persists for every later session.
- Store it through the undoable config path (D11), never `Op::SkipUndo`.

## Answers to the remaining open entries (owner, 2026-12-01)

**A-PREACT-PROOF — Merge SIZE-2-preact now.** The owner decided this before the local proof and the Dec 1 platform CI results were in. **Action (master):** merge `agent/research/SIZE-2-preact` to `main` through the normal gates. Record it in `LOG.md` as a DECISION, quoting this answer. Note that the earlier rule "never merge SIZE-2-preact without owner" is now met by this answer.

**A-FSRS-RECOMPUTE-JOB — Accepted, with the app-open gap fixed.** The design stays: a pending marker, a background job, two-step undo, and cancel that keeps the marker. **Action (core-storage):** on app open, re-run any leftover `fsrsRecomputePending` marker. Add a test that covers a marker left by a cancelled run.

## Answers recorded 2026-12-02

**A-NEXTPOS-IMPORT — Do not raise `nextPos` after an .apkg import; match Anki.** Owner's answer, verbatim: "Keep it as close as possible to Anki, the import export between apps for .apkg files for decks and cards should be absolutely seemless". It answers the DATA-KILL-IMPORT entry in `OPEN_QUESTIONS.md`. Anki's apkg importer (`rslib/src/import_export/package/apkg/import/`) never changes the counter; only Check Database does (`dbcheck.rs` `update_next_new_position`). **Action (master → interop-parity, step NEXTPOS-PARITY):** remove the post-import `nextPos` raise. The kill-during-import test may then accept exactly one Check Database fix, the next-position counter, and no other change (approved by this answer). Check the `odid≠0` due-validation skip against Anki's `dbcheck.rs` and `fix_due_*.sql`, and match Anki there too. G2 round trips with real Anki must stay green.

## Answers recorded 2026-11-28 (real clock; see the clock note in LOG.md)

**A-ANKI-REF — Anki's source is kept in the repo; no agent fetches it.** The master asked how sub-agents should read Anki's source after one was blocked from fetching it and tried to get around the guard (LOG: R13). Options were (A) the master quotes lines in each dispatch, (B) commit a small read-only reference copy under `tools/parity/anki-ref/` at tag 26.09.4, (C) a permission rule allowing fetches from the Anki repository. Owner's answer, verbatim: "Do B and please try to eliminate this issue from plaguing us entirely!" **Action (master, done 2026-11-28):** `tools/parity/anki-ref/` holds Anki 26.09.4's complete `rslib/src/` and `proto/anki/` (471 source files, byte-identical to the tag, plus its LICENSE and CONTRIBUTORS), so no parity step can need a file that is missing. **Applies to all steps:** read Anki's behaviour there and quote path and lines; never fetch it; when a command is refused, follow the refusal's own instruction if it gives one, otherwise stop and report, and never disguise a command to get it past a check (`SUBAGENT_PROTOCOL.md` §2, `CLAUDE.md` hard rules; the master's wording, refined 2026-11-28).

**A-DBCHECK — Check Database: the four remaining differences from Anki.** The master listed four differences left after DBCHECK-PARITY, each with a recommendation (`docs/OPEN_QUESTIONS.md`, DBCHECK-PARITY entry), and asked the owner to say "agree" to take all four. Owner's answer, verbatim: "agree, and run the checkpoint alongside the Insights steps". So the four recommendations stand:
1. **No new card left:** match Anki fully. Set the next-position counter as Anki does (0 when there is no new card) and stop listing the counter update as a repair; Anki updates it silently. A finished .apkg import then reports no repairs at all. This replaces the "exactly one Check Database fix" allowance in A-NEXTPOS-IMPORT with the stricter "none".
2. **Card whose original deck is missing:** keep Athena's repair (restore `due` from `odue` before clearing the link). It keeps more of the user's data than Anki's.
3. **Cloze cards with ordinal above 499:** match Anki. Never delete a cloze card by ordinal.
4. **Port Anki's `last_review_time` repair** from the review log as a follow-up; **keep** Athena's reset of an invalid card type or queue.
**Action (master → core-storage, step DBCHECK-PARITY-2):** items 1, 3 and 4. Item 2 needs no change; say so in `docs/ANKI_ANALYSIS.md` as a deliberate, owner-approved difference.

**A-BUNDLE-TEMP — Total bundle budget +12 % until the Preact merge.** The master reported that BATCH-7 (which completes P18.05, P18.07 and P15.05) is 0.3 % over the locked total-JS budget under React, that startup is within its budget, and that the Preact merge which would remove the excess is blocked by defects. Options given: (A) wait for Preact, (B) allow the total budget to rise from +10 % to +12 % until Preact is merged, with the startup limit unchanged, (C) hold one step back. Owner's answer, verbatim: "B". **Action (master):** G7's total limit is +12 % over the baseline; the startup limit stays +10 %. When PREACT-MERGE lands, the master re-locks both budgets at the new, smaller numbers with +10 % and removes this allowance. This is not a general relaxation: a step that grows the startup chunk still fails.

## Answers recorded 2026-11-29 (master session project-hercules-03)

**A-BRANCH-PROTECT — Protect `main` on GitHub: block force-pushes and deletion.** Owner's answer to the master, verbatim: "github protection no force push and delete". **Done (master, 2026-11-29T14:57Z):** repository ruleset `protect-main` (id 28339296, active) on `refs/heads/main` with exactly two rules, `deletion` and `non_fast_forward`. No other rule (no required reviews or checks), so the master's `--no-ff` merges and pushes to `main` work as before.

## Answers recorded by the side session at the owner's direct instruction (2026-11-29)

Recorded from the owner's answers in a live dialog in the side session. The master transcribes only answers given to it directly, so the new master should have the owner re-confirm these. Behaviour does not depend on that.

**A-INSIGHTS-COLUMNS — Insights Dashboard columns that never drop.** Keep the interim drop order: Time total, then Active days, then Average time per card, then mastery. Retention, due and time today always stay. Mastery may drop on narrow windows.

**A-INSIGHTS-WRONG-ONLY — Card Map "Wrong only" chip.** It keeps cards whose last answer was wrong (the red tiles), not cards ever answered wrong.

**A-INSIGHTS-RTL-CHARTS — Charts in right-to-left languages.** Time-axis charts (review history, forecast, heatmap) keep time running left to right in RTL locales. Cards, legends and labels mirror with the rest of the screen.

## Answers recorded 2026-11-29 — Apple-web redesign (master session project-hercules-03)

**A-APPLE-WEB — Athena takes its visual language from apple.com.** wobbblefoot found the UI clunky and asked a side session how to make it look like Apple's website. Owner's request, verbatim: "The UI for Athena is so clunky. […] make the UI look like Apple's websites? While also being smooth and seamless and readable". Confirmed to Apple Designer on 2026-11-29 by choosing, in its dialogs: "Yes, app-wide", "One kind, all 17 px", "17 px rows, opt-in compact, no hero", "Black page", "Yes, incl. the ones found", "Opus, high", "Gate after three screens", "Wait for the new UI", "Yes, nav + motion specs", "Install after I read it", "Yes, plus the i18n catalogues", "I regenerate, master verifies". **Confirmed to the master on 2026-11-29T15:22Z**, owner verbatim (chosen option, asked whether they agree with A-APPLE-WEB as written in reports/AW-SPEC.md): "I agree, as written".
- **Supersedes:** `DESIGN_SYSTEM.md` §2.2 type table, §2.3 radii and resting shadows, §3 Button shapes, §6 body sizes (13/14 px), and the "no strict Apple emulation" part of A-Q17 as far as visual language goes.
- **One kind of screen.** Content is 17 px on every screen and platform; chrome and labels are 14 px; nothing is under 12 px. The Browse table defaults to 17 px text in 44 px rows; its compact setting is 14 px in 32 px rows. Tool screens (Browse, editors, options, Settings) keep toolbar-then-content with no large title.
- **Dark mode** is a black page (`#000000`) with `#1d1d1f` tiles; the built-in themes keep that order in their own hues.
- **Unchanged:** no macOS private API (A-Q17); no SF Pro or SF Symbols files; no Apple logos, product imagery or copy; no faked macOS chrome on Windows or Linux; tokens only; Base UI; CSS-only motion with no animation library; bundle and startup budgets; WCAG 2.2 AA; i18n; RTL; the accent picker; the text-size preference; built-in and user themes; plain coloured count numbers (A-Q19); every Hard rule in `CLAUDE.md`. Card content inside the iframe keeps its note-type styling (parity).
- **Contrast tests outrank Apple's values.** Where a measured value fails a test, take the nearest passing value.
- **Tests:** a test that pins a superseded value, class name or position of a control is updated to the new spec and listed, with before and after, in the step's report; the 400 visual baselines are regenerated. No other test is changed to pass, and none is skipped, deleted or weakened.
- **Baselines:** Apple Designer regenerates them on its branch on a quiet machine, looks at every changed image and attaches contact sheets; the master's G6 at merge must show zero differences. Its sub-agents never update baselines.
- **Agents:** Apple Designer (Fable 5.2, high effort; the owner sets its effort per step) does the AW steps and may spawn sub-agents (Opus, high effort) for smaller tasks. Its paths on its own branches: `app/src/design/`, `app/src/app-frame/`, every folder under `app/src/features/`, `app/e2e/`, `app/src/i18n/locales/`, `app/src/i18n/ns/`, `docs/DESIGN_SYSTEM.md`, `docs/orchestration/SKILLS.md`, and its own reports, notes and handoffs. The master keeps `main`, the gates, the log and this file, and tells Apple Designer before dispatching another agent onto those paths.
- **Also decided:** the screen-reader walkthrough (P15.04b) waits until the AW screens have merged; hosted CI gains a WebKit run for the navigation and motion specs only (no second baseline set); `make-interfaces-feel-better` may be installed after Apple Designer has read it in full.
- **Action (Apple Designer; steps AW-…):** `DESIGN_SYSTEM.md` is rewritten (AW-SPEC); then the AW steps in `ASSIGNMENTS.md`, with an owner gate after the three reference screens. The master merges each step.
- **Index:** the AW steps, P15.04, P15.06, P16.06 and every later UI step.

**A-BUNDLE-REBASE — Re-measure the total bundle budget with the real secondary windows.** The master reported that WIRE-WINDOWS (the fix for the Add window showing "coming soon") puts the total JS at +18.8 % over the locked baseline, against the temporary +12 % limit. The extra 156 KB is the Add window and Deck Options code, which had never been built because those windows were not mounted. It loads only in those windows; startup and the main window are unchanged. Owner's answer to the master, verbatim (chosen option): "Re-measure the limit (Recommended)". The option read: "The old limit was measured on an app that was missing these windows. Set a new baseline that includes them, with +10% on top. The startup limit stays as it is." **Done (master, BATCH-9):** `metrics.json` `bundle.bytes` is 2,263,753 (measured with WIRE-WINDOWS), and G7's total limit is back to +10 %. The startup baseline (475,509 B, +10 %) is unchanged. This ends A-BUNDLE-TEMP. A Preact merge re-locks both budgets at +10 % of its new numbers.

**A-AW-MERGE — apple-designer merges its own AW steps.** Owner to the master, verbatim: "From now onwards communicate with the apple designer. For now you both have equal power in leadership hierarchy." Asked whether this keeps merges with the master, the owner chose "apple-designer also merges" (option text: "apple-designer may merge its own AW steps to main after the same checks pass. I keep everything else."). This replaces "The master merges each step" in A-APPLE-WEB for phase-19 steps only. The procedure is in ORCHESTRATION §12, "Equal leadership".

**A-EDITNOTE-TEST — An existing Card Info test may change.** The master asked: an existing test pins the broken behaviour (with no edit handler, Edit dispatches `editNote`, which nothing outside study answers); the fix changes that test so Edit opens the note editor, and adds a test that the button is hidden where it cannot work. Owner's answer, verbatim (chosen option): "Approve the test change (Recommended)". Scope: `app/src/features/card-info/card-info.test.tsx`, the "quick actions dispatch Browse and Edit" test only, in step EDITNOTE-OUTSIDE-STUDY.

**A-APPLE-WEB-2 — Beyond Apple: delight, rethought flows, three prototypes first (amends A-APPLE-WEB).** The owner's words to apple-designer, as that session relayed them (about 20:20Z): "Like bro I know its about apple but what I truly meant is that you have to invent a UI/UX so beautiful so elegant so seemless so usable so ergonomic that the user is completely entralled by using Athena. You get me?" The master then asked the owner directly whether to record the change, with this summary: Apple's website look is the floor, not the ceiling; a 'delight' layer goes on top; apple-designer may rethink how screens work, showing each flow change to the owner first and leaving scheduling and Anki compatibility untouched; the owner picks from 3 clickable prototypes (Calm, Focus, Alive) before anything is built. Owner's answer to the master, verbatim (chosen option, 2026-11-29T20:44Z): "Yes, confirm all of it (Recommended)".
- **Floor:** everything in A-APPLE-WEB stays as the starting point, including its "Unchanged" list (every Hard rule, tokens only, Base UI, CSS-only motion, budgets, WCAG 2.2 AA, i18n, RTL, no SF assets, no Apple logos or copy). apple-designer goes beyond it where something better exists and adds a designed "delight" layer.
- **Flows:** apple-designer may move things, remove steps, change what each screen shows first, and add shortcuts. Each change to how something works is shown to the owner before it is built. Scheduling and Anki compatibility (RULE sections, .apkg both ways) are never touched. A flow change that needs new core data or a command comes to the master as a request or CCR.
- **Choice first:** new step AW-EXPLORE (P19.11). It produces three stand-alone clickable prototypes (A Calm, B Focus, C Alive) of Today, a deck page and Study with its end of session, in light and dark, under `docs/orchestration/reports/assets/AW-EXPLORE/`, with nothing under `app/` changed. The owner then chooses one or mixes parts. After that, apple-designer amends `DESIGN_SYSTEM.md` and re-plans P19.03–P19.10 for the owner's approval. AW-PRIM (P19.03) starts only after the choice. AW-REF keeps its own owner gate.
- **Tests for changed flows:** owner's answer to the master, verbatim (chosen option): "You two approve them". Option text: "If I approved the flow change, the tests that described the old flow may be updated by apple-designer with my (master's) review. Still nothing skipped, deleted or weakened." Each such test change is listed before and after in the step's report, and the master reviews each one.

## Answers recorded 2026-11-30 (master session master-session-housekeeping-plan)

**A-CARDINFO-BROWSE-TEST — Two existing Card Info tests may change.** The master asked: CARDINFO-BROWSE makes Card Info's Browse open Browse on that card (`cid:<id>`) and hides it where it cannot work; two existing tests in `card-info.test.tsx` pin the old `openBrowse` fallback. Owner's answer, verbatim (chosen option): "Approve the change (Recommended)". Option text: "\"Browse dispatches openBrowse; Edit calls onEdit\" becomes \"Browse calls onBrowse with the card id; Edit calls onEdit\". The \"no onEdit → no Edit button\" test gets an onBrowse prop; its Edit assertions stay. Both are listed before/after in the report." Scope: those two tests only, in step CARDINFO-BROWSE. Nothing is skipped, deleted or weakened.

**A-APPLE-WEB-3 — The chosen direction: Alive's look, Focus's speed, Athena's colours (amends A-APPLE-WEB-2).** The owner chose among apple-designer's prototypes (P19.11 AW-EXPLORE). Owner's words to apple-designer, verbatim: "I really love the fast animation speeds in focus and I love the overall feel of Alive the best so try to incorporate the mixture of the two and if possible, try to use some very light Gradient Diffusion in the bg (Should be barely visible) and make it according to lore accurate colour for Athena the Greek Goddess"; "Appendation to previous prompt: Keep animations fast and yet still feel fluid"; "Make sure the buttons are in a colour that eases viewing pleasure with athena's own colour and black". The owner approved apple-designer's plan 3 (`notes/apple-designer-plan-3-mix.md`, branch `agent/apple-designer/AW-EXPLORE`). The master then asked the owner directly to confirm this summary: "Alive (C) for look and flows; Focus (B) speeds, kept fluid; a faint background glow in Athena's colours; buttons, links and focus outline leave Apple blue for one Athena action colour (Blue stays a choice in Settings); new flows: a Study button on every deck tile, undo offered 5 s after each answer, "Keep going" at session end." Owner's answer to the master, verbatim (chosen option, 2026-11-30): "Confirm as written (Recommended)".
- **Look and flows:** prototype C (Alive). **Speed:** prototype B (Focus), kept fluid.
- **Background:** a faint, static glow in Athena's colours on top of the page colour (D3 stands: `#f5f5f7` / black at heart). Tokens only, no blur filter, off under increased contrast.
- **One action colour:** the filled primary button, links, the focus outline and selection move from Apple blue to one Athena colour that is easy on the eyes next to Athena's colours and on black. The accent picker stays, and Blue stays one of its choices; only the default changes. Contrast tests outrank the chosen value.
- **Flow changes** (scheduling and Anki compatibility untouched): every deck tile has its own always-visible Study button; undo offers itself for 5 s after each answer; the end of a session offers "Keep going" with the rest of today's cards. Their tests are listed before and after in the AW re-plan, approved by the two leads (A-APPLE-WEB-2).
- **Data these screens need** (streak in days, session time, cards remembered in the session) comes from core through a CCR (CCR-STUDY-SUMMARY); React computes none of it. Until it lands, the screens keep today's behaviour.
- **Unchanged:** everything in A-APPLE-WEB's "Unchanged" list and A-Q19.
- **Amendment (2026-11-30): prototype D is the design to build.** Owner's words to apple-designer, verbatim: "Leave them. Also keep whisper and owl color. remove the config bar at the bottom of the app. after the changes, D is perfect and good to go to be implemented into the main app with You and master working together". The master asked the owner directly whether to record it as: prototype D (`docs/orchestration/reports/assets/AW-EXPLORE/d.html`) is the design to build; glow strength "whisper"; grey-green ("glaukos", `#2A797D` / `#6BB6BA` per DESIGN_SYSTEM §2.1) as the default action colour; no prototype bar. Owner's answer to the master, verbatim (chosen option): "Record as written (Recommended)". apple-designer's P19.03–P19.10 build plan still goes to the owner before any file under `app/` changes. The Today rule "only top-level decks with cards due, at most eight; the tree on a Decks page" stays proposed until that approval.
- **Amendment (2026-11-30): three more owner answers.** Given to apple-designer in its re-plan dialog (chosen options, verbatim labels): Today's decks "Due decks, max eight (Recommended)"; a saved Blue accent "Move to grey-green once (Recommended)"; the owner check after the three reference screens "When complete (Recommended)". The master asked the owner directly to confirm them; owner's answer, verbatim (chosen option): "Confirm all three (Recommended)".
  1. **Today** shows a tile only for a top-level deck with cards due, at most eight. One line names the rest and links to a real **Decks** page, which holds the whole tree and deck management (rename, drag, delete, subdecks). The "proposed" marks in `DESIGN_SYSTEM.md` §5.1 and §5.1a come off in AW-PRIM's first docs commit.
  2. **A saved Blue accent** moves to grey-green once, on first start after the redesign (one migration; the saved preferences can't tell a chosen blue from the old default). Blue stays in the picker; other saved accents are untouched.
  3. **The owner's check of the three reference screens** (AW-GATE) happens when they are complete, including the streak and session numbers from the core (CCR-STUDY-SUMMARY).
- **Index:** the AW steps and every later UI step.

**A-CARDINFO-STUDY-TEST — The Study key-guard test may focus a named button.** CARDINFO-BROWSE found and fixed a real bug: while a lazily loaded sheet was still mounting in Study, Space or 1 could reveal or answer the card behind (Reviewer `sheetOpen`, commit a79d044). The existing test `StudyScreen.test.tsx` "key guard: Space and 1 inside the Card Info sheet do not reveal or answer the card behind" focused the sheet's first button, which is now Edit Note, and only passed because of that bug. Owner's answer to the master, verbatim (chosen option, 2026-11-30): "Approve the selector (Recommended)". Option text: "The test focuses the sheet's \"Technical details\" button by name instead of the first button. Every assertion stays unchanged. Listed before/after in the report." Scope: that one selector in that one test, in step CARDINFO-BROWSE.

**A-PREACT-HOLD — Stay on React at least until the redesign is done (amends A-PREACT-PROOF).** The owner asked (through the read-only chat session) which fix the master recommends for Preact's key-loss window (R26). The master recommended staying on React through the AW redesign (AW-PRIM to AW-CLEAN) and revisiting Preact once afterwards, only with a Preact-side effect flush, and only if a measured table shows a startup gain you can feel in the real webview and zero lost keys with the full suites green. Owner's answer to the master, verbatim (2026-11-30): "Stay on react for now at least until the redesign and let chat agent know this too". **Action (master):** no Preact merge before AW-CLEAN (P19.10). `master/PREACT` and the Preact branches stay local and untouched. A-PREACT-PROOF's "merge now" is on hold until the owner reopens it. R19 (total bundle) and AW-PRIM's startup headroom are handled under React, by a budget re-measure if needed (owner's call, as with A-BUNDLE-REBASE).

**A-NAME-JADE — The product is named Jade; Athena stays the internal name (2026-11-30).** Owner's words to the master, verbatim: "BIG DESIGN CHANGE RELAY THIS TO EVERY AGENT YOU CAN COMMUNICATE TO. THE OFFICIAL PRODUCT NAME IS NO LONGER ATHENA IT IS NOW 'Jade' CHANGE EVERY UI/UX LOCAL WORKAROUND. keep the internal name Athena for pushes and stuff thats fine."
- **User-facing name: Jade.** Every place a user sees the product name says Jade: window titles, menus, About and legal pages, onboarding and help text, i18n catalogues, notifications, the installer and product name (`productName`), desktop entries, user documentation, the website, release notes, and the sync server's user-facing text.
- **Internal name: Athena, unchanged.** The repository, branches, commit messages, crate and package names (`athena-core`, `athena-cli`, …), code identifiers, the bundle id `io.github.wobbblefoot.athena` (A-Q5; keeping it keeps every profile's data folder where it is), file formats and orchestration docs.
- **Mechanism:** the name comes from `APP_NAME` (`crates/core/src/brand.rs`) and the app-name variable in the i18n catalogues. Nothing new may write the product name as a literal in user-visible text.
- **Hard rules unchanged:** never "Anki" in the product name. A-P16.01 still applies: before publishing, check that no other study or flashcard app uses "Jade" where we publish.
- **Amendment (2026-11-30, owner's answers to the master, chosen options verbatim):**
  - Copyright holder: "\"The Jade contributors\" (Recommended)". About, the installers, the legal notices and the docs say "Copyright © 2026 The Jade contributors" and publisher "The Jade contributors". This replaces A-P16.01 (3)'s "The Athena contributors".
  - App id: "Change to ...jade". The bundle identifier becomes `io.github.wobbblefoot.jade` (replacing A-Q5's `…athena`). Every profile's data must move with it, through a **one-time migration so nothing is lost**:
    - on first start, if the old app-id data folders exist and the new ones don't, copy them across, verify the copy, and only then retire the old ones;
    - the same for config, local data, the webview's stored preferences and any keychain entries named after the id;
    - it is data-safety code: tested, never deletes before a verified copy, and safe to interrupt.
- **Amendment 2 (2026-11-30, owner to the master, verbatim):** "Actually I change my mind, change everything inside the codebase and everything henceforth from now to name the app and refer to it as Jade". This replaces the bullet "Internal name: Athena, unchanged" above.
  - The code, crates, identifiers, docs, agent files and all new work use Jade. The change is made in one step, JADE-RENAME; until it lands, existing `athena-*` names stay as they are.
  - History records (LOG, reports, history docs) are not rewritten.
- **Index:** all steps.

**A-CARD-WRAP: long unbroken words wrap (2026-11-30).** The owner's answer, relayed by the chat session and confirmed to the master directly ("Both correct"), verbatim: "Wrap onto next line". A card word of hundreds of characters with no spaces wraps inside the card frame, never clipped and never scrolled sideways. Step CARD-WRAP (ui-study, inside the sandboxed card frame's own styles). **Index:** CARD-WRAP, card frame, reviewer.

**A-NO-VM: the Arch VM move is dropped (2026-11-30).** The owner's answer, relayed by the chat session and confirmed directly ("Both correct"), verbatim: "Not happening forget it". The work stays on this machine. The local-only Preact branches no longer need pushing for a move; A-PREACT-HOLD still keeps them local and untouched. **Index:** all (machine and infrastructure).

**A-RTL-CHARTS, A-APKG-MTIME and A-STREAK-ORPHANS (2026-11-30).** The chat session put three interim decisions to the owner, who replied "Yes send". The owner then confirmed all three to the master directly ("All three correct"):
- **A-RTL-CHARTS:** in right-to-left locales, time-axis charts (review history, forecast, heatmap) are mirrored so time runs right to left. Numerals stay as normal. This overrules the interim decision. **Index:** stats and charts, I18N-LANGS.
- **A-APKG-MTIME:** imports match Anki fully. (1) CSV guid rows behave as in Anki: confirmed, done in CSV-GUID-PARITY. (2) On an .apkg update with identical content, write the incoming note's mtime (and usn) as Anki does (`rslib/src/import_export/package/apkg/import/notes.rs:467-478`). This overrules "keep Athena's skip". **Index:** import/export (interop-parity).
- **A-STREAK-ORPHANS:** the collection study streak does not count review rows whose cards no longer exist; it joins cards, like the deck streak. This overrules the interim decision. It is display only: the rows are still imported and exported untouched. **Index:** stats (queues-search), CCR-STUDY-SUMMARY.

## Answers recorded 2026-11-30 (master session project-hercules-25)

**A-I18N-DIGITS and A-I18N-RELOAD (2026-11-30).** The master asked two questions from the I18N-LANGS plan; the owner answered the master directly.
- **A-I18N-DIGITS.** Question: Western digits (0–9) everywhere, which the master recommended, or each language's own digits in Arabic and Bengali? Owner, verbatim: "Digits in arabic/bengali, your recommendation as long as in accomodates the user's needs 100% in their typing." So the app **shows** Western digits in every language. **Typing is never restricted:** wherever a user types a number (number fields, intervals, limits, search values, dates), Arabic-Indic and Bengali digits are accepted and read as the same number, and text the user types into notes, tags, deck names and search is stored exactly as typed. Each sub-step that touches an input has a test for it.
- **A-I18N-RELOAD.** Question: may the window reload itself when the language changes (today it applies at the next launch)? Owner, verbatim: "Reload window on language change? Yes, good idea". The window reloads on a language change; other open windows reload too; no app restart.
- **Index:** I18N-LANGS (every sub-step), Settings, any step with a number input.

**A-I18N-LANGS — the fifteen interface languages for 1.0 (2026-11-30; replaces the ten-language reading of the same day).** The chat session relayed that the owner wanted the list chosen again; the master asked the owner directly. Owner, verbatim: "Overhaul everything and research on top ten most languages to be used on Anki like apps and perhaps top 10 most spoken languages in the world maybe?" and, on Urdu, the chosen option "Add Urdu". After the research (`docs/orchestration/notes/i18n-language-research.md`) the master offered three lists; owner's chosen option, verbatim: "By use, wider, 15".
- **The list:** English (`en`), Spanish (`es`), Portuguese with Brazilian wording (`pt`), Simplified Chinese (`zh-Hans`), German (`de`), Japanese (`ja`), French (`fr`), Russian (`ru`), Arabic (`ar`), Italian (`it`), Urdu (`ur`), Polish (`pl`), Traditional Chinese (`zh-Hant`), Korean (`ko`), Hindi (`hi`).
- **Not in 1.0:** Bengali and Indonesian (they were on the withdrawn list). Either can be added later with no new infrastructure.
- **What it changes:** right-to-left now covers Arabic and Urdu (Urdu needs a Nastaliq font fallback and taller lines); the CJK font fallback covers Simplified and Traditional Chinese, Japanese and Korean; Devanagari stays for Hindi; the Bengali fallback is no longer needed. A system set to Traditional Chinese now starts in Traditional Chinese (this replaces the master's interim "falls back to English").
- **Index:** I18N-LANGS (every sub-step), apple-designer's font and line rules (a6).
