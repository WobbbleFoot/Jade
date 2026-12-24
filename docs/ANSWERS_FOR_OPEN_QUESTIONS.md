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
| QUEUE-MISSING-CARD | A-QUEUE-MISSING-CARD |
| CUSTOM-SCRIPT-LIVE | A-CUSTOM-SCRIPT-LIVE |
| TEST-OPT, any CI or gate change | A-TEST-OPT |
| LATEX-GEN-a and its rounds | A-LATEX-PAYLOAD |
| TEST-OPT-1c | A-TEST-OPT-1C-SLOT |
| SIDEBAR-FOLD, Today screen deck link copy | A-HOME-DECKS-LINK |
| Settings screens, setting descriptions | A-SETTINGS-COPY |
| WIRE-P12.08, any step retiring a component | A-RETIRED-TESTS |
| AW-REF-b, deck rename | A-DECK-RENAME-LEAF |
| AW-SETTINGS, Settings titles, setting info hover | A-SETTINGS-TITLES, A-SETTINGS-HOVER |
| AW-MENUBAR, the top menu bar, menu.rs | A-MENUBAR-NATIVE |
| P13.02b, P16.03-P16.07, P17.01-P17.02, any release or distribution work | A-SCOPE-NONCOMMERCIAL |
| SEC-S03-r1, any change to the outbound-request scan (csp.rs) | A-FIXTURE-SCAN |
| DBCHECK-PARITY-2, any Check Database step | A-DBCHECK, A-NEXTPOS-IMPORT |
| AW-* (Apple-web redesign), P15.04, P15.06, P16.06, every later UI step | A-APPLE-WEB, A-APPLE-WEB-2, A-APPLE-WEB-3 |
| NAV-JITTER, screen changes (§2.5), SCREEN-DATA-WARM | A-NAV-DATA-WAIT |
| CARDINFO-BROWSE | A-CARDINFO-BROWSE-TEST, A-CARDINFO-STUDY-TEST, A-Q24 |
| P18.05–P18.09 and any Insights step | A-INSIGHTS-COLUMNS, A-INSIGHTS-WRONG-ONLY, A-RTL-CHARTS (overrules A-INSIGHTS-RTL-CHARTS) |
| QUEUE-ANSWER-REFUSE, NOT-AT-TOP-FOLLOW-2, answer_card | A-ANSWER-NOT-QUEUED |
| SYNC-ON-CLOSE*, SYNC-CLOSE-BG-RESEARCH, SYNC-CLOSE-FULL-TIMEOUT, SYNC-CANCEL-MIDREQUEST, SYNC-CLOSE-BG-b, SYNC-CLOSE-WIN-SHUTDOWN | A-SYNC-CLOSE-BG, A-SYNC-CLOSE-FULL-TIMEOUT , A-WIN-CLOSE-SYNC-ON, A-SYNC-CLOSE-WIN-SHUTDOWN, A-SYNC-CLOSE-REOPEN-LIMIT, A-SYNC-CLOSE-T3-QUIT |
| SYNC-EXPECT-FOLLOW-2b, media upload admission | A-MEDIA-UPLOAD-WAIT |
| Settings screens, Sync and Plugin settings panels, SETTINGS-TRIM | A-SETTINGS-TRIM |
| SEC-LINK-CONFIRM, SEC-UNSAFE-ATTR* | A-MAILTO-ASK, A-UNSAFE-ATTR-RUN-SCOPE, A-UNSAFE-ATTR-UNPARSEABLE |
| COLPKG-MEDIA-ANKI-NAMES, SEC-COLPKG-MEDIA-NAME, MEDIA-RESTORE-ATOMIC, .colpkg media restore | A-COLPKG-MEDIA-ANKI-NAMES, A-MEDIA-RESTORE-DURABILITY |
| AW-MOTION-a, G7 bundle budget, STARTUP-SIZE-CREEP | A-G7-RELOCK |
| all (every agent and session) | A-COMPACT-ONCE |
| SEARCH-REGEX-ERROR-KIND, PEK-1, search error kinds | A-SEARCH-REGEX-KIND |
| Button and menu labels, DESIGN_SYSTEM §8, every UI step | A-BUTTON-TITLE-CASE |
| MEDIA-SYNC-CONFLICT-NOTICE, MEDIA-CHECK-DUP-TRASH, Check Media duplicates | A-MEDIA-CONFLICT-NOTICE-LATER, A-MEDIA-CHECK-DUP-DELETE |
| NOTETYPE-SAVE-VALIDATION, browser formats; SYNC-EXPECT-FOLLOW-2a 417; PERF-CHECKPOINT-WIN-MTIME; DRAIN-PROXY-CLIENT-KEY | A-BROWSER-FMT-EMPTY-KEEP, A-417-RESEND-ACCEPT, A-WIN-MTIME-FIX-IF-REAL, A-DRAIN-PROXY-LATER |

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

**A-QUEUE-MISSING-CARD — A queued card missing or changed in storage: Anki's error, then recover (option B, a deliberate deviation).** Asked by the master (AskUserQuestion, 2026-12-02) with options B "Same error, then recover (Recommended)", A "Exactly like Anki", C "Keep it silent". Owner's answer, verbatim: "Option B and write a research agent to make a detailed bug report on this for Anki". **Action (queues-search, step QUEUE-MISSING-CARD):** detect what Anki detects (`anki-ref rslib/src/scheduler/queue/mod.rs:109-120`: a queued card missing from storage → not found; a card whose mtime differs from its queue entry → error), return the same typed errors, and clear the cached study queues when either fires, so the next fetch rebuilds them. This deviates from Anki, whose error repeats until something else clears the queues; record it in ANKI_ANALYSIS. **Action (master):** a research agent writes a detailed bug report about Anki's sticky behaviour, for the owner to read; nothing is filed upstream without the owner's go-ahead.

**A-CUSTOM-SCRIPT-LIVE — A saved or cleared custom scheduling script applies right away in an open study session (a deliberate deviation).** Asked by the master (AskUserQuestion, 2026-12-02): Anki's desktop reviewer reads `cardStateCustomizer` once in `Reviewer.show()` (`anki-ref qt/aqt/reviewer.py:182`) and keeps it until the reviewer is shown again; Jade's CUSTOM-SCRIPT-LIVE applies the change to the card on screen and every later card. Owner's answer (option label, verbatim): "Apply right away (Recommended)". **Action:** keep the build; record the deviation in ANKI_ANALYSIS (custom scheduling) and OPEN_QUESTIONS.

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

## Answers recorded 2026-11-30 (master session project-hercules-a7)

**A-LATEX-TL-NEW — LaTeX generation refuses TeX Live 2026 and anything newer than the versions checked (2026-11-30).** The master asked, after the security researcher's read of the containment branch: refuse generation on TeX Live 2026 and later until an OS-level file sandbox exists, or allow it and state the risk? Owner's answer, verbatim: "TeX Live 2026 and later: refuse. Refuse LaTeX generation on TeX Live 2026 and later until the OS-level file sandbox exists, then allow it once the sandbox lands. Also refuse any version newer than the ones we've checked, not just 2026." And the owner's reason, verbatim: "in kpathsea 6.4.2, the file-lookup library TeX Live 2026 uses, the read-blocking setting (openin_any) has no effect. A shared deck could then read any file you can read, draw it into a card image, and media sync would upload that image. Refusing is safe, and only users who turn on LaTeX generation are affected."
- So the recipe has an upper bound as well as a floor: a release is accepted only if it is one we have checked. Anything newer is refused with its own reason until the sandbox step (LATEX-SANDBOX) lands.
- **Index:** LATEX-GEN-a (every round), LATEX-SANDBOX, LATEX-GEN-UI.

**A-RECORD-PRIVATE — the orchestration record is private (2026-11-30).** Owner's answers to the master, verbatim. On pushes: "Do it fix it" (to the master's recommendation of a private repository for the record). On the security folder: "Back up the security folder: yes, to the private record repo only. Never to main or the public repo. Commit it on the record branch (it's git-ignored, so it has to be added explicitly). Check the visibility is still PRIVATE before every push." On the public copy: "Remove the old public copy of the record: yes, at the next quiet point. Remove only the live record files (LOG, BOARD, plans, reports, notes and the like). Keep whatever agents read from main: ORCHESTRATION.md, SUBAGENT_PROTOCOL.md, ASSIGNMENTS.md and SKILLS.md. Before removing anything, confirm the public copy contains nothing security-sensitive. If it does, tell me, because removing a file doesn't remove it from git history."
- The live record is branch `record`, pushed only to the private remote `record` (WobbbleFoot/project-hercules-record). The branch `record` is never merged into `main` and never pushed to `origin`.
- **Index:** all (master).

**A-OWNER-2130 — seven instructions (2026-11-30, relayed by the chat session, then confirmed to the master directly).** Owner's words as relayed, verbatim: "close the old master bg, acknowledge the security findings but dont do anythng to it. Rename to Jade as commanded.Card Wrap for that make it function exactly like Anki's feel. Latex do what you feel is best. Starting in english initially is fine. wobbblefoot wont be performing in any hands on tests until apple designer and master successfully integrate AW's UI/UX themes". The master asked the owner to confirm two of the points; owner's answer to the master, verbatim: "log that and make sure my sayings are implemented".
1. **The previous master's background session is closed**, its pending prompt never approved.
2. _(Closed since: A-SHIP-FAST of 2026-12-01 replaced this point; the findings were fixed before v1.)_ **Security findings: acknowledged by the owner; nothing is done to them for now.** The master's reading, the literal one: the holds stay; the two fix rounds already running finish on their local branches and are parked unmerged; no further security build, plan or merge starts until the owner says so. The record stays in the private repository.
3. **JADE-RENAME goes ahead as commanded**; the interim decisions (goddess phrases stay; clean breaks, no alias) stand.
4. **CARD-WRAP: card content behaves exactly as in Anki.** This replaces A-CARD-WRAP ("Wrap onto next line") and the interim "pre lines wrap too". Jade adds no wrapping rule of its own to the card frame. The running CARD-WRAP round was stopped; its branches are kept and not merged. A comparison of the card frame's defaults with Anki's reviewer needs Anki's web reviewer styles, which are not in `tools/parity/anki-ref/` (it holds `rslib/` and `proto/` only): a follow-up, CARD-ANKI-FEEL, plan-first.
5. **LaTeX: at the master's discretion.** It stays fail-closed (A-LATEX-TL-NEW).
6. **Starting in English is fine** for the first build of the language work.
7. **No hands-on tests by the owner until apple-designer and the master have integrated the AW look.** M1 to M3, the `just dev` check and every other manual check are scheduled after that; steps gated on them (LATEX-GEN-UI) wait.
- **Index:** all (master); CARD-WRAP, card frame, reviewer; JADE-RENAME; LATEX-GEN; I18N-LANGS.

**A-OWNER-0030 — four relayed answers confirmed (2026-12-01, to master project-hercules-56).** The owner's chat agent (project-hercules-88) relayed at 00:24Z the owner's "yes" to four items; the owner confirmed all four to the master directly by AskUserQuestion, selecting verbatim: "Fix two CI holes", "Delete 9 artifacts", "Fetch Anki ts/ sass/", "Settings probe first". Meaning as relayed: (1) the master may fix the two CI gate holes only; the rest of the security hold stays; (2) delete the nine athena-unsigned-Windows artifacts listed, check ids first, leave 15327301361; (3) run the researcher's isolated probe first, then the owner edits .claude/settings.json; (4) a one-time fetch of ts/ and sass/ from ankitects/anki at 26.09.4 (c06370f) into tools/parity/anki-ref/, by the master only. Applies to: master; CARD-ANKI-FEEL (item 4).

**A-SUBAGENT-MODEL — sub-agents run Sonnet at medium (2026-12-01, to master project-hercules-56).** Owner's words, verbatim: "Make sure all subagents run Sonnet 5.5 medium for future tasks unless its debugging". Applies to: every sub-agent the master (or any session) spawns from now on, including read-only review helpers: `model: sonnet`, effort medium. Exception: debugging work (fix rounds after a review, a red main, a flaky or failing test) may run higher, as before. Running agents keep their settings.
- **Amendment 1 (2026-12-01, to master project-hercules-56), replaces the model above.** Owner's words, verbatim: "Actually make all subagents you run switch to Opus 5.5 medium from now onwards". Every sub-agent the master runs, review helpers included: `model: opus`, effort medium. The debugging exception of the first answer is kept by the master's reading (fix rounds may go high) until the owner says otherwise.

**A-DEEP-JADE-MOODIER — Deep Jade darker and moodier in both modes (2026-12-01, given to apple-designer directly; relayed to the master verbatim).** Owner's words to apple-designer (/plan, ~01:1xZ): "For the deep jade themes I want the greens to be bolder more striking dark and also the background to be darker in both light and dark mode of deep jade. It should be much more different and moodier than regular jade". On how dark light mode should go: "Sage (Recommended)". After the before/after sheet (01:25Z): "its perfect do the needful documentation and letting master know". Replaces, for Deep Jade dark, the earlier "clearly green … not near-black" reading of 2026-11-30. Applies to: AW-PRIM (apple-designer, plan change 3, commit 7277a908) and any later theme work.

**A-SHIP-FAST — ship secure code fast (2026-12-01; owner-approved text relayed by session project-hercules-88, confirmed to master project-hercules-56 by AskUserQuestion: "Confirm as relayed (Recommended)").** Applies to: all. The approved text, as relayed:
1. The rule. Ship secure code fast. Security effort goes into the code: finding and fixing vulnerabilities in Jade. It no longer goes into gating the shipping process. CLAUDE.md's hard rules on code safety stay exactly as they are (card sandbox, no unwrap, AppError, i18n, licence checks).
2. Update the docs to match: ORCHESTRATION.md, SUBAGENT_PROTOCOL.md, the security researcher handoff and the CI line in CLAUDE.md.
   - Security hold lifted. Point 2 of A-OWNER-2130 no longer applies. The parked fix rounds may merge after the quick gate and your review.
   - Researcher reviews after merge. The researcher reviews the codebase for vulnerabilities after merge, not before it. It no longer audits CI, gates, permissions or the shipping process. Its findings become ordinary steps on the board.
   - Lighter gates. Quick gate before merge. Full suites, Playwright and the Windows, Mac and Linux checks run on main after merge. Fix failures forward as the next step; revert only if main is unusable.
   - Batch merges allowed. You may merge several finished steps in one go.
   - _(S-01 was closed before v1.)_ Open findings, including the Critical S-01: fixed in parallel as normal steps, and unrelated work merges freely. No release or public installer goes out while a Critical is open.
3. Push guard. Find out exactly what is refusing your pushes: a rule in .claude/settings.json, or Claude Code's safety classifier. Propose the smallest change that lets you push and show the owner the exact diff. The owner approves the edit in your session. If the harness refuses the edit, or the guard can't be changed through settings, stop and tell the owner. Don't work around it.
4. Earlier items, confirmed. Fix the two CI gate holes. Delete the nine athena-unsigned-Windows artifacts. Check the IDs first and leave the Playwright report alone. Fetch Anki's ts/ and sass/ once, at tag 26.09.4, read-only into tools/parity/anki-ref/. Drop the settings.json probe, since it's a process audit. Still add the read denies for .env.*, deploy/.env, *.pem and *.p12 in the same diff as point 3.
5. The UI merge. Give the designer the roughly 70-minute quiet window as soon as pushing works. The designer remakes the reference pictures now, without waiting for the charts change or the rename, and redoes the 2 chart pictures later. The designer finishes the leftovers meanwhile. The half-new look is fine. Merge it, then rebuild the Today, deck page and Study screens next.

**A-OWNER-0205 — four answers (2026-12-01; given in the chat agent's session, relayed by project-hercules-88, confirmed to master project-hercules-56: "Confirm all four (Recommended)").** Applies to: all. Owner's choices, verbatim:
1. Pre-approved decisions 1–5 and the interim decisions in OPEN_QUESTIONS (the 2026-11-30 and 2026-12-01 lists): "Accept all (Recommended)".
2. Old background master and clean-up: "Find all idle sessions and close them" (the chat agent stopped bypass-permissions-settings-change and the old background "Project Hercules chat agent"; whole-repo-security-audit kept). The target/ and BATCH-22 temp-folder deletions were not answered and stay held.
3. Manual checks M1–M3: "After the new UI (Recommended)". LATEX-GEN-UI stays blocked until after AW.
4. AW-GATE: "Approve if checks pass". The three rebuilt screens merge once review and all checks pass; the owner looks afterwards.

**A-TEST-OPT — test optimization: CI split, main re-run skip, test selection, experiment pushes (2026-12-02T16:54Z; given in the session "researcher OP [decb1f]" by AskUserQuestion, relayed verbatim to master apple-designer-7a).** Applies to: TEST-OPT steps, any CI or gate change. Owner's choices, verbatim:
1. Q "CI wall time (A1): ... Split it into parallel jobs (same tests, nothing removed)?": "Split all lanes (Recommended)" (option: Rust lane, unit-test lane, Playwright in 3 parallel parts, then a short final gate job that checks counts, a11y and brand on the merged results; estimate ~24 → 12–13 min per PR). Supersedes the "ONE Linux job" line of the CI speed policy once it merges.
2. Q "Main push re-run (A2): ... Skip the test suites on main when the merged code is identical to what the green PR run tested?": "Skip if identical (Recommended)" (option: match by git tree hash; still builds to keep the Rust cache warm and still runs macOS/Windows nextest; any difference from the tested tree runs everything as today; nightly still runs all).
3. Q "Running fewer tests (B): ... Once the shadow data is in, where may it be used?": "Local now, PRs on data (Recommended)" (option: after shadow mode shows zero misses, trim the local screenshot check to affected screens and give agents an early e2e run; using it to shorten PR runs comes back to the owner with the numbers; full suites always stay on main, nightly and checkpoints).
4. Q "Experiments on GitHub: ... push a branch research/test-opt and start manual workflow runs on it. No PR, no merge, branch deleted afterwards. OK?": "Yes, experiments only (Recommended)" (option: push, run workflow_dispatch experiments, report the timings, delete the branch; nothing reaches main except through the master's normal review and merge).
**Action:** the researcher builds C, D, A2, A1, then B phase 1 on research/test-opt; master reviews and merges; experiment pushes go to a separate branch research/test-opt-exp (master, 2026-12-02), deleted afterwards.

**A-FIXTURE-SCAN — test-only fixture folders leave the outbound-request scan (2026-12-02, asked by master apple-designer-7a, AskUserQuestion).** SEC-S03's `app/src/features/editor/engine/__fixtures__/display-corpus.ts` holds `https://` link data and fails `protocols::csp::tests::frontend_source_makes_no_outbound_requests`. Owner's choice, verbatim: "Exclude __fixtures__ (Recommended)" (option: "Add `/__fixtures__/` to the scan's exclusions, and add a test that no app (non-test) file imports from a `__fixtures__` folder, so fixture data can never ship. Done in SEC-S03-r1."). **Action:** SEC-S03-r1 adds both.

## Answers recorded 2026-12-03 (master session apple-designer-71)
**A-LATEX-PAYLOAD — the filter-bypass fixture leaves the repo (2026-12-03T03:11Z, AskUserQuestion).** Applies to: LATEX-GEN-a and its rounds. Q: LATEX-GEN-a holds a fixture with a working payload that passes the LaTeX command filter (Anki's filter probably too); publishing it on main discloses a bypass affecting Anki users. Owner's choice, verbatim: "A: drop payload (Recommended)" (option: "Take the payload out of the repo. A plain file-read document fed straight to the runner proves the containment. Merge as one squash commit. I'll also draft a private note to Anki's maintainers for you to send if you want."). **Action:** LATEX-GEN-a-r2 removes the payload fixture and any test that rebuilds it, proves containment by calling the runner directly; master merges one squash commit; the round branches are never pushed; master drafts the Anki note in chat.

**A-TEST-OPT-1C-SLOT — who runs TEST-OPT-1c's local check (2026-12-03T03:11Z, AskUserQuestion).** Owner's choice, verbatim: "You restart researcher (Recommended)" (option: "You start the researcher session again. Once builds settle I give it the ~20-minute local slot, then the designer signs off, then I merge."). **Action:** master gives the restarted researcher a quiet slot; designer OK on condition 2; then merge.

**A-SCOPE-NONCOMMERCIAL — no public release pipeline (2026-12-03T04:08Z, typed by the owner to master "master" [43ffba]).** Applies to: all; P13.02b, P16.03-P16.07, P17.01-P17.02. Owner's words, verbatim:
"Project scope change — please update the plan docs only.

This project is non-commercial and personal. There will be no public release pipeline, no distribution infrastructure, and no launch. Update the plan to reflect this:

1. Mark these phases as DROPPED (keep the files and their content; add a clear "Status: DROPPED — project is non-commercial, no public release pipeline" note at the top of each, and update any phase index/roadmap/tracker to match):
   - P16.03 code signing
   - P16.04 auto-update
   - P16.05 release pipeline
   - P16.07 beta and launch checklist
   - P17.01–P17.02 mobile

2. Replace P16.06 (website and manual) with a lighter goal: a good README plus a local usage manual in the repo (e.g. docs/MANUAL.md). No website. Keep its dependency on P15.06. Update the plan file and the roadmap to say so.

3. Drop P13.02b (Postgres account store) too.

4. Plan docs only. Do NOT modify, delete, or refactor any source code, config, CI files, or build scripts, even if they reference the dropped phases. If you find code tied to dropped phases, list it in your summary instead.

5. Fix any dependency chains that pointed at dropped phases so no remaining phase is blocked by them.

When done, give me a short summary: files changed, the updated remaining-phase order, and any code you noticed that only existed for dropped phases. These phases are no longer going to be shipped"
**Action:** done by the master the same day: prompts/phase-16-17-release-mobile.md, prompts/phase-13-sync.md, docs/PROGRESS.md, docs/orchestration/ASSIGNMENTS.md (critical path now ends at P16.06). No code, config, CI or build file changed.

**A-HOME-DECKS-LINK — the line under Today's deck tiles (2026-12-03T04:34Z; asked in chat by apple-designer [935380], relayed verbatim to master).** Applies to: SIDEBAR-FOLD, Today screen copy, DESIGN_SYSTEM §5.1. Options: 1 "2 main decks have nothing due today. All 6 decks"; 2 the link reads "Manage all 6 decks"; 3 "2 decks have nothing due today. All decks". Owner, verbatim: "pick 3". Reason given: "2" counts main decks while "6" also counts subdecks, so the line looked as though decks were missing. **Action:** `home.decks.all` (other) becomes "All decks" ("Your deck" stays for one deck); DESIGN_SYSTEM §5.1 updated to match; ships inside SIDEBAR-FOLD (today and frame pictures re-shot once).

**A-SETTINGS-COPY — Settings explanations and title size (2026-12-03T06:55Z, AskUserQuestion by master "master" [43ffba]).** Applies to: Settings screens (AW redesign), every later UI step with setting descriptions. Owner's words before the questions, verbatim: "Also in settings, The font sizes are too small for the titles and there is over explanation for what a particular setting does. grill me with questions". Answers, verbatim: (1) explanations: "Move into an info hover and make the info hover Jade themed"; (2) title size: "Match Today's headings (Recommended)" (option: "Section titles in Settings use the same size and weight as \"Last 12 weeks\" on Today, and the page title matches \"Good evening\". One consistent hierarchy across the app."). The two menu-bar questions were left unanswered. **Action:** apple-designer: setting descriptions move into a Jade-themed info hover (focusable, keyboard and screen-reader reachable); Settings titles use Today's heading scale.

**A-RETIRED-TESTS — tests of retired components stay until a final cleanup (2026-12-03T07:00Z, typed by the owner to master "master" [43ffba]).** Applies to: WIRE-P12.08 and any step that retires a component. Asked: may the unit tests of the four retired deck-extras components (DeckActionsMenu, DeckActionItems, ExportDeckDialog, TemplateDeckOverride; extras.test.tsx) be deleted once AW-REF-b merges? Owner, verbatim: "for the deleting of tests, keep the retired component tests for now. Just before published, a cleanup agent would cleanup everything". **Action:** retired components and their tests stay in the repo (unmounted) until a final CLEANUP step at the end of the plan; WIRE-P12.08 no longer removes them.

**A-DECK-RENAME-LEAF — Rename on the deck page edits the deck's own name (2026-12-03T07:51Z; asked by apple-designer [935380] in its session, relayed verbatim to master).** Applies to: AW-REF-b (P19.04b), deck rename everywhere. Owner, verbatim option: "Just its own name (Recommended)". **Action:** Rename… on the deck page edits only the deck's own (leaf) name, as the Decks page does; typing "::" still nests the deck.

**A-MENUBAR-NATIVE — the top menu bar stays native (2026-12-03T07:59Z, typed by the owner to master "master" [43ffba]).** Applies to: AW-MENUBAR, every AW step, the platform menu code. Asked: should Jade draw its own menu bar and dropdowns (File, Edit, View, Go, Study, Window, Help) on Linux/Windows to look like Jade? Owner, verbatim: "Menu bar: redraw? NO". **Action:** no Jade-drawn menu bar; the OS-native menu (app/src-tauri/src/shell/menu.rs) stays on every platform. AW-MENUBAR is dropped. A-SETTINGS-COPY (Settings info hover, Today's heading scale) is unaffected.

**A-EXP-BRANCHES — experiment branches deleted by the owner (2026-12-03T07:59Z).** Owner, verbatim: "Six branches: deleted by myself" (research/test-opt-exp-1…5, 7 on GitHub). No agent action.

**A-SETTINGS-TITLES — Settings title sizes (asked by apple-designer [935380] in its session, relayed verbatim to master 2026-12-03T08:17Z).** Applies to: AW-SETTINGS, Settings screens. Refines A-SETTINGS-COPY: the earlier pick ("match 'Last 12 weeks'") named a 14 px caption, so the designer asked again. Owner, verbatim option: "Like Today's 'Decks' (Recommended)". **Action:** each Settings tab gets a page title at section-title (28 px), group headers at tile-title (21 px), setting names stay 17 px.

**A-SETTINGS-HOVER — how a setting's explanation shows (asked by apple-designer [935380] in its session, relayed verbatim to master 2026-12-03T08:17Z).** Applies to: AW-SETTINGS, Settings screens. Owner, verbatim option: "Hover, focus or click (Recommended)". **Action:** the ⓘ shows the explanation after a short pause on hover or focus; click or Enter pins it until a click outside or Escape; screen readers get it as the setting's description.

## Answers recorded 2026-12-03 (relayed by assistant [5e6feb] to master "master" [43ffba])
Owner's words, verbatim, for all nine: "1B; 2C Research on making the syncing while close happen in the background else default back to 2A; 3B; 4B; 5A, 6A, 7A, 8B, 9A". Source: asked by the assistant session [5e6feb] as a numbered list; owner typed the answers there on 2026-12-03 and the assistant relayed them verbatim to master "master" [43ffba] at 2026-12-03T10:42Z. The option texts below are the assistant's question wording as relayed.

**A-ANSWER-NOT-QUEUED — answering a card that is no longer in the study queues (item 1).** Options: A) Jade accepts it; B) refuse it as Anki does (anki-ref queue/mod.rs:175). Owner: "1B". **Action:** step QUEUE-ANSWER-REFUSE: Jade refuses the answer like Anki; OPEN_QUESTIONS entry closed.

**A-SYNC-CLOSE-BG — sync on close, decision 1 (item 2).** Options: A) keep as built (overlay "Syncing before closing", 30 s cutoff for an incremental sync, errors at next launch); B) never sync on close; C) change something. Owner: "2C Research on making the syncing while close happen in the background else default back to 2A". **Action:** research step SYNC-CLOSE-BG-RESEARCH (can the close sync run in the background after the window goes away?); if not possible, the built behaviour (A) stays.

**A-SYNC-CLOSE-FULL-TIMEOUT — a full sync on close, decision 2 (item 3).** Options: A) a full sync is never cut off on close; B) allow a timeout. The assistant told the owner that cutting a full sync off mid-request has not been shown to be safe (SYNC-CANCEL-MIDREQUEST). Owner: "3B". **Action:** step SYNC-CLOSE-FULL-TIMEOUT, which must first make the mid-request cancel safe (SYNC-CANCEL-MIDREQUEST, data-safety review) and only then add the timeout.

**A-MEDIA-UPLOAD-WAIT — two devices uploading media at once (item 4).** Options: A) the second gets "busy" (409) and retries on its next sync; B) the second waits for the per-user slot. Owner: "4B". **Action:** SYNC-EXPECT-FOLLOW-2b waits for the per-user upload slot instead of refusing busy (replaces the master's interim Q2 choice).

**A-MAILTO-ASK — SEC-LINK-CONFIRM mailto: ask first as Anki does (item 5).** Owner: "5A" (keep). No change.

**A-UNSAFE-ATTR-RUN-SCOPE — SEC-UNSAFE-ATTR-b1, tel:/ftp:/file: targets kept across windows within one run (item 6).** Owner: "6A" (keep). No change.

**A-UNSAFE-ATTR-UNPARSEABLE — SEC-UNSAFE-ATTR, unparseable stored URLs count as "other" (item 7).** Owner: "7A" (keep). No change.

**A-COLPKG-MEDIA-ANKI-NAMES — SEC-COLPKG-MEDIA-NAME, `con .png` restored as `con_.png` (item 8).** Options: A) keep the rename; B) keep Anki's names. Owner: "8B". The assistant noted `con.png` is a reserved name on Windows, so the Windows case needs a decision (open, see OPEN_QUESTIONS). **Amendment (2026-12-03, relayed by the assistant):** Windows case, owner verbatim: "Accept the interim (Recommended)". On Windows only, do what Anki 26.09.4 does; if Anki fails there too, fall back to `con_.png` with the note references rewritten. **Action:** step COLPKG-MEDIA-ANKI-NAMES: restored media keep Anki's names.

**A-MEDIA-RESTORE-DURABILITY — MEDIA-RESTORE-ATOMIC, durability as Anki (no per-file fsync) (item 9).** Owner: "9A" (keep). No change.

Still open (not answered in this message): the custom-script run-order test and the display.test carrier change; A-TEST-OPT 2 parked; the custom-themes line in Settings; deleting the seven ci/ branches.

## Answers recorded 2026-12-03, items 10-13 (owner's AskUserQuestion choices in the assistant session [5e6feb], relayed verbatim to master "master" [43ffba] at 2026-12-03T10:45Z)
**A-TEST-CHANGES-ACCEPTED: two changed tests (item 10).** Q: "Two existing tests were changed. The custom-script test now ignores which of two cards ran first, which is timing and was never in the spec. The paste-safety test now uses a link carrier, with the same checks. Accept both changes?" Owner: "Accept both (Recommended)". **Action:** STUDY-BACKSTOP-FOLLOW (StudyScreen.custom-script.test.tsx sorted run ids) and SEC-UNSAFE-ATTR r2 (display.test.ts link carrier) stand as merged.

**A-TEST-OPT-2-PARKED: skipping main's re-run when the code matches a green PR run (item 11).** Owner: "Keep parked (Recommended)". No change.

**A-SETTINGS-TRIM: the custom-themes line, and the Sync and Plugin options (item 12).** Q: "Settings still says custom themes will come "in a later update". You said "decide later" before, but public release is now dropped. What should happen with that line?" Owner, typed, verbatim: "Remove the line and also remove Sync and Plugin options entirely from settings". **Amendment (2026-12-03, owner to master "master" [43ffba] directly, AskUserQuestion, verbatim):** Sync: "Don't remove sync and plugin, i change my mind"; Plugins: "Dont remove this"; then, typed: "let assistant know i change my mind too". This replaces the scope the assistant relayed ("Just remove it from settings UI. I may implement them one day who knows"). **Action:** the Sync and Plugins options STAY in Settings. Only the "custom themes … in a later update" line is removed: step SETTINGS-THEMES-LINE (tiny, Settings, agreed with apple-designer).

**A-CI-BRANCHES-DELETE: seven leftover CI branches (item 13).** Q listed ci/SYNC-EXPECT-FOLLOW-A, -head, ci/SEC-S01b2-C1, -head, -r1, ci/SYNC-EXPECT-FOLLOW-2a-A, -2a-head. Owner: "Delete them (Recommended)". The option said the owner deletes them on GitHub. No agent action. ci/SYNC-EXPECT-FOLLOW-2a-r1 is newer and not on that list.

**A-G7-RELOCK: the startup bundle budget is re-locked at today's size (2026-12-03, asked by apple-designer [935380] in its session, relayed verbatim to master at 16:42Z).** Applies to: AW-MOTION-a, the G7 bundle gate. Q: "G7 startup is 532 KB against a 523 KB limit; AW-MOTION-a adds 12.8 KB, and ~44 KB drifted in since 29 Nov." Owner, verbatim option: "Re-lock at today's size (Recommended)", described as: set the startup baseline to today's size, so growth from here is still caught at +10%; the screen motion merges as built. **Action:** metrics.json `bundle.startup_bytes` 475509 → 532413 (measured on AW-MOTION-a + palette fix + 8fc40daf) in the AW-MOTION-a re-merge commit.

**A-COMPACT-ONCE: every agent may be compacted once, never twice (2026-12-03T16:57Z, typed by the owner to master "master" [43ffba]).** Applies to: all. Owner, verbatim: "Preapproved: All agents can compact atleast once and resume work. They must not comopact twice or more and still continue. make sense?" **Action:** any agent (master, sub-agents, apple-designer, researcher, assistant) that has been compacted once may resume and keep working. When it nears a second compaction, it writes its handoff or report of current state, commits what is safe on its own branch, and stops; the master (or the owner, for peer sessions) starts a fresh one.

**A-SEARCH-REGEX-KIND: an invalid regex in a search is bad input, as in Anki (2026-12-03T19:45Z, typed by the owner to master "master" [43ffba]).** Applies to: SEARCH-REGEX-ERROR-KIND, PEK-1. Asked: "Invalid regex in search: Anki calls it bad input, Jade calls it a search error. Match Anki, or keep ours as a listed difference?" Owner, verbatim: "Invalid Regex: Match Anki's bad input thing." **Action:** Jade reports an invalid regex (`re:a[` and the field forms) as InvalidInput like Anki 26.09.4 (rslib/src/error/db.rs:53-56, backend/error.rs:34); SEARCH-REGEX-ERROR-KIND removes the PEK-1 rows from SEARCH_KNOWN.

**A-BUTTON-TITLE-CASE: buttons use Title Case, like macOS (2026-12-03T19:48Z, owner to master "master" [43ffba] via a question).** Applies to: every UI step, DESIGN_SYSTEM §8. Asked: DESIGN_SYSTEM §8 says sentence case for buttons, but "Try Again" ships in title case in 8 languages and macOS uses title case on buttons; which rule should the doc state? Owner chose, verbatim option: "Title Case, like macOS (Recommended)". **Action:** DESIGN_SYSTEM §8 states Title Case for buttons and menu items; shipping strings stay.

**A-MEDIA-CONFLICT-NOTICE-LATER (2026-12-03T19:48Z, same question set).** Asked how important a notice is when a conflicting local media edit goes to the media trash. Owner, verbatim option: "Later, it's rare". **Action:** MEDIA-SYNC-CONFLICT-NOTICE stays queued at low priority.

**A-MEDIA-CHECK-DUP-DELETE (2026-12-03T19:48Z, same question set).** Asked whether Check Media should trash, not delete, an unused duplicate whose bytes stay under the original name. Owner, verbatim option: "Delete is fine". **Action:** keep the MEDIA-CHECK-ATOMIC behaviour; MEDIA-CHECK-DUP-TRASH is dropped.

**A-BROWSER-FMT-EMPTY-KEEP (2026-12-03T19:52Z, owner to master "master" [43ffba] via a question).** Asked whether an empty browser column format should stay empty after a field rename/removal (Jade) or be filled with the first field (Anki). Owner, verbatim option: "Keep Jade's (Recommended)". **Action:** keep the two is_empty guards in crates/core/src/notetype/schema.rs; a listed, tested departure.

**A-417-RESEND-ACCEPT (2026-12-03T19:52Z, same set).** Asked whether to accept that a server ignoring Expect and refusing late may receive an upload twice. Owner, verbatim option: "Accept (Recommended)". **Action:** keep the SYNC-EXPECT-FOLLOW-2a rule (resend a 417 unless 100 Continue came first).

**A-WIN-MTIME-FIX-IF-REAL (2026-12-03T19:52Z, same set).** Asked what to do if CI shows the Windows WAL timestamp delay (flush up to ~32 s late). Owner, verbatim option: "Fix it if it's real (Recommended)". **Action:** read WAL-SIG-MEASURE on Windows CI; if the delay is real, add SQLite's data_version to the checkpointer signature (core-storage step PERF-CHECKPOINT-WIN-MTIME).

**A-DRAIN-PROXY-LATER (2026-12-03T19:52Z, same set).** Asked how soon to key the drain budget on the forwarded client behind Caddy. Owner, verbatim option: "Later". **Action:** DRAIN-PROXY-CLIENT-KEY stays queued at low priority; R43 stays open.

**A-WIN-CLOSE-SYNC-ON: Windows gets the background close sync after the probe fixes (2026-12-03T19:58Z, owner to master "master" [43ffba] via a question, after the researcher's HIDDEN-WEBVIEW2-WINDOWS report).** Applies to: SYNC-CLOSE-BG-a-r2, SYNC-CLOSE-BG-b. Owner, verbatim option: "On, after probe fixes (Recommended)". **Action:** fix the probe (visible phase starts at the page's first ready; new exit 6 SLOW START is not a STALL; per-report times plus performance.now(); loop the built binary 10× in one windows-latest job; one run with CPU load in the hidden phase). If clean, BACKGROUND_CLOSE_SYNC is on for Windows (hide() + 45 s watchdog); -b never uses the webview-level hide, TrySuspend or MemoryUsageTargetLevel=Low.

**A-MORNING-LIST-2026-12-03: the overnight decisions stand (2026-12-03T20:27Z, owner to master "master" [43ffba] via questions).** Owner, verbatim options: item 1 Custom Themes section hidden "Keep it hidden (Recommended)"; item 2 media upload wait "Keep 30 s, 2 waiting (Recommended)"; item 4 close downgrade flag removed "As long as it doesn't break 1:1 Anki:Jade import export compatibility, OK"; item 5 slow-upload risk "Accept (Recommended)"; item 6 media names "Keep Anki's rules (Recommended)"; item 8 Browser sort keeps the selection "Keep (Recommended)"; item 10 Quit waits for a background close sync, macOS Dock convention "Keep both (Recommended)". **Action:** no change. Item 4 carries a condition: 1:1 Anki↔Jade import/export must hold; the G2 export check (latest and legacy packages opened by real Anki 26.09.4) is the guard, and CP-07 confirms it.

**A-NAV-JITTER, A-DEEP-JADE-DARKER, A-THEME-AMBER: owner's review of the latest app (2026-12-03T21:54Z, typed by the owner to master "master" [43ffba]).** Applies to: AW screen motion, the theme set, every UI step. Owner, verbatim: "1. When clicking between decks and today, [screenshot] and even when navigating decks there are a lot of what i imagine UI redrawing in the background which causes a lot of jitter. This is not a big technical bug but it significantly impacts user experience in a negative way. 2. in the attached image I am also using Deep Jade Dark. I want you to make the Background a lot more darker while keeping the green undertones and being distinct from the other appearance themes. And instead of Paper, name the theme Amber as its yellow and fits the gem naming scheme." **Action:** (1) NAV-JITTER: find and remove the visible redraw/jitter when moving between Today and Decks and within Decks; (2) THEME-DEEP-JADE-DARK: Deep Jade Dark's background much darker, green undertones kept, clearly distinct from the other themes; (3) THEME-RENAME-AMBER: the theme shown as "Paper" is named "Amber" (user-visible name; stored theme id migrated or kept so existing users keep their choice).

**A-DEEP-JADE-GLOW-GREEN and A-AMBER-NAME-ONLY (2026-12-04T00:33Z, owner to master via questions).** Owner, verbatim: Deep Jade Dark glow "Remove the violet and plum, keep the green, be minimalistic yet not reductive"; Paper colours "Rename only". **Action:** THEME-DEEP-JADE-DARK replaces the violet and plum tint stops with subdued green, darkens tiles (supersedes the 2026-11-30 plum+violet tint for Deep Jade Dark); THEME-RENAME-AMBER changes only the shown name Paper → Amber, stored id `paper` kept, colours unchanged.

**Note on A-DEEP-JADE-GLOW-GREEN (2026-12-04T00:39Z, master).** Earlier the same evening (~22:0xZ) the owner answered apple-designer's question on the Deep Jade Dark glow with "Keep violet, much dimmer" (and "Show last data, refresh", "Name only"). The later answer to the master, "Remove the violet and plum, keep the green, be minimalistic yet not reductive", is more specific and is applied; both leads agree. The owner confirms on return (OPEN_QUESTIONS).

**A-DEEP-JADE-GLOW-GREEN confirmed (2026-12-04T00:40Z, typed by the owner to master).** Owner, verbatim: "I also agree green only, let designer know". **Action:** green-only glow stands; "Keep violet, much dimmer" is superseded.

### A-DEEP-JADE-SUBTLE (owner, 2026-12-04T00:48Z; Deep Jade Dark, refines A-DEEP-JADE-DARKER and A-DEEP-JADE-GLOW-GREEN)
Owner, verbatim: "Deep Jade has to be a lot darker in terms of ambient light diffusion. Its too much. Deep Jade has to by very subtly Jade green, not disrupt the viewing experience."
Action: THEMES-JADE-AMBER round: cut the ambient glow strength a lot and lower the green in the page and panels so Deep Jade Dark reads as near-black with a very faint jade tint; the owner judges from a live screenshot with the glow on.
Amendment (2026-12-04T00:50Z), owner, verbatim: "the BG green is fine, its the diffused lighting that is too bright". Action: keep round 1's page and panel colours; only the ambient glow gets much dimmer.

### A-DEEP-JADE-LIGHT-GLOW (owner, 2026-12-04T00:53Z; answers OPEN_QUESTIONS "Deep Jade Light glow")
Owner, verbatim: "No Deep Jade's light glow should a faint colour that compliments the background colours in deep jade. let research come up with a solution and report back to you"
Action: Light is not green-only. The researcher proposes faint complementary glow palettes; master brings the recommendation to the owner; then a THEMES follow-up implements it.
Owner choice (2026-12-04T01:01Z): "B champagne (Recommended)". Deep Jade Light glow = champagne per .claude/tmp/research/DEEP-JADE-LIGHT-GLOW.md (--tint-gold #eee4d5, --tint-glaukos #e2e3d5, --tint-olive = page, opacity 0.5, brightest ≤1.05:1). Also relayed by the researcher, owner verbatim: "The ambient colour has to be faint and barely visible."

## Answers recorded 2026-12-04 (relayed by assistant [5e6feb] to master "master" [43ffba])
Source: the owner asked the assistant session "What are my open questions. MCQ Style" and picked these options there at 2026-12-04T01:50Z; the assistant relayed them verbatim.

### A-SYNC-CLOSE-WIN-SHUTDOWN (owner, 2026-12-04T01:50Z; answers OPEN_QUESTIONS "SYNC-CLOSE-BG — Windows shutdown during a close sync")
Options: "Keep as is (Recommended)" / "Block shutdown like Anki". Owner chose: "Block shutdown like Anki".
Action: new Windows-only step SYNC-CLOSE-WIN-SHUTDOWN (platform, after SYNC-CLOSE-BG-b): block OS shutdown with a reason while a close sync runs, as Anki does (qt/aqt/__init__.py:320-325).

### A-SYNC-CLOSE-REOPEN-LIMIT (owner, 2026-12-04T01:50Z; SYNC-CLOSE-BG-b r1 D1)
Options: "Keep (Recommended)" / "Keep the 30 s limit". Owner chose: "Keep (Recommended)".
Action: after a re-open cancels the close, the page stops its 30 s close limit; the sync finishes as in an open window.

### A-SYNC-CLOSE-T3-QUIT (owner, 2026-12-04T01:50Z; SYNC-CLOSE-BG-b r1 finding 7)
Options: "Known limit (Recommended)" / "Fix it now". Owner chose: "Known limit (Recommended)".
Action: a quit pressed while hidden is dropped when a full sync brings the window back with the overlay (T3 background(false)); recorded as a known limit in the SYNC-CLOSE-BG-b report and SYNC_PROTOCOL §6.

Also given (not a decision): Deep Jade Dark round 2, options "Approve" / "Glow still too bright" / "Too dark overall" / "Look later"; owner chose "Look later" (judges in the morning; the Light pictures are being redone).

### A-NAV-DATA-WAIT (owner, 2026-12-04T02:2xZ; asked by apple-designer [935380] in its session, relayed to master)
Question: "Screen changes: when you click from Today to Decks, the app freezes for about 120–150 ms before the crossfade. In that time it waits for the new screen's data, so the picture it fades to is never a half-loaded screen. I can't make it fully smooth and always fully loaded at once, so which do you prefer?" Options: "Short wait (Recommended)" / "No wait" / "Load first, then fade". Owner chose: "Short wait (Recommended)": "Wait at most ~50 ms (3 frames) for the data, then fade. If the data is slower, the screen shows its outline for a moment and the content fills in place, with no re-animation. Revisits are instant once Lane B caches the last data."
Action: NAV-JITTER A2-3: the in-callback data wait is capped at 50 ms; `after` (scroll restore, focus) waits for ready within the full hold outside the callback; DESIGN_SYSTEM §2.5 updated (the new snapshot may be the screen's outline).

### A-SUBAGENT-MODEL amendment 2 (owner, 2026-12-04T04:12Z, to master)
Owner, verbatim: "Rule change: Subsequent subagents from now will be Opus 5.5 medium for all main agents' helper agents. Understand?"
Action: every helper/sub-agent started by any main agent (master, apple-designer, researcher, assistant) runs `model: opus` (Opus 5.5) at effort `medium` — fix rounds and debugging included (replaces "debugging/fix work goes high"). Agents already running keep their effort.

### A-SYNC-CLOSE-WIN-SHUTDOWN amendment (owner, 2026-12-04T05:07Z, AskUserQuestion from master)
Question 1: "Windows shutdown block: blocking shutdown needs a few direct Windows system calls, and the project currently forbids 'unsafe' Rust code everywhere. How should we allow it?" Options: "Tiny separate crate (Recommended)" / "Relax the app's rule" / "Drop the feature". Owner chose: "Drop the feature".
Question 2 (scope: also sync at shutdown like Anki): owner answered "Dropped Feature".
Action: SYNC-CLOSE-WIN-SHUTDOWN is dropped (supersedes "Block shutdown like Anki"). The workspace unsafe_code=forbid stays. SYNC_PROTOCOL §6: the Windows line becomes a permanent known difference ("Anki blocks Windows shutdown while syncing; Jade doesn't: a shutdown ends the close sync early and the next sync catches up").

### A-V1-NO-SYNC-PLUGINS (owner, 2026-12-04, to the researcher [285409] in its session; relayed verbatim to master)
Context: the owner ran the master's close-sync test steps 2-5 (no local server was running: step 1 was not in the paste); Create account failed "Check your connection and try again. Nothing was changed." He proposed password-free local profiles syncing the whole app to the user's own server; the researcher asked questions.
Owner, verbatim: "Can we keep sync server a future feature for now? v1 wont have it. Keep the code for it (as long as its safe to do so) But hide it from the UI and shortcuts so users have no access for it. Make a Future Featues MD and add sync server and custom plugins in that."
Option chosen: "Hide it in v1 (Recommended)" — "Turn off the Sync settings tab and the sync-on-close feature in v1. Park the in-flight sync work, including SYNC-CLOSE-BG-b. Rebuild sync without accounts after v1. Nobody spends time on a feature you're replacing."
Skipped: "Who will share one sync server?", "'Sync the entire app': how should the profiles travel?".
Supersedes A-SETTINGS-TRIM's amendment that kept the Sync and Plugins options. Research note (researcher): an account-free design still needs a secret (server key) or anyone reaching the address can read/wipe profiles — open in FUTURE_FEATURES.
Action: v1 hides every user path to sync and custom plugins (UI, shortcuts, menus, palette, automatic sync on open/close/periodic, capability grants reachable from the page) while keeping the code where safe; in-flight sync feature work is parked (SYNC-CLOSE-FINISH-CMD stopped); docs/FUTURE_FEATURES.md lists Sync server and Custom plugins. Step V1-HIDE-SYNC-PLUGINS from the researcher's map (.claude/tmp/research/V1-HIDE-SYNC-PLUGINS.md).

### A-DEEP-JADE-APPROVED (owner, 2026-12-04, to master)
Owner, verbatim: "The Deep Jade light and dark are perfect!"
Action: THEMES-JADE-AMBER round-2 + band-fix pictures approved (Dark glow 0.04 green-only incl. the dropped teal stop and darker forest; Light champagne; bar-only 110 % material); merge.

### A-SIDEBAR-SETTINGS (owner, 2026-12-04T05:33Z, approved the apple-designer's plan in its session; relayed to master)
Placement: the Settings row is pinned to the BOTTOM of the sidebar (not directly under Insights). Order: SIDEBAR-SETTINGS before FLAKE-UNDER-LOAD.
Action: `SidebarButton` primitive (native button, tree-row look, aria-current="page", second Tab stop), runs the existing `openSettings` action; shown whenever Settings exists (Insights on or off); palette unchanged.

### A-V1-HIDE-SCOPE (owner, 2026-12-04T05:36Z, AskUserQuestion from master)
Q1 "...the deck options also have a 'custom scheduling script' (Anki's advanced FSRS card-state customizer, in its own sandbox, separate from plugins). Is that part of 'custom plugins' to hide?" → "Keep it in v1 (Recommended)".
Q2 "Changing a note type (e.g. deleting a field) shows Anki's warning 'this requires a full sync'. With sync hidden in v1, what should that warning say?" → "Drop the sync sentence (Recommended)".
Action: the custom scheduling script stays in v1 (not behind the plugins flag). While features.sync is false, schema-change confirmations keep their confirm step but omit the "full sync" sentence (note types, Browser, anywhere else it appears).

### A-OVERNIGHT-2026-12-04 (owner, 2026-12-04T06:08Z, to master; applies to all leads)
Owner, verbatim: "I am going to bed so make a agents make handoffs before i clear their context and make a special case here to allow context to fill upto 800k before autocompact and each lead agent can autocompact twice and continue working on tasks. only when it has to auto compact a 3rd time does it let the other agents know that it is going to be taking a break. Hopefully by the time I wake up should sync with how the agent work is going. grill me with questions"
Answers to the master's questions: (1) order: "Yes thats right. master also makes preapproved decisions and each decision is logged in a special md so that i wake up tmrw and read what the master preapproved." (2) 800k setting: "Yes, set it for this project (Recommended)". (3) authority: "leads get approval from master. master has full autonomy. i review the special logfile in the morning." (4) morning: "Make the special logs the MORNING.md file with the master's brief comments after the end of the logs reporting the status of the project".
Action:
- Every lead (master, apple-designer, researcher, assistant) writes its handoff now; the owner /clears; the fresh leads resume from the handoffs and keep working overnight.
- Auto-compact at 80 % (~800k of 1M): CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=80 in .claude/settings.local.json of the leads' working dir (.claude/worktrees/apple-designer) and the main checkout. Effective on session start (after the /clear restart).
- Each lead may auto-compact twice and keep working (this replaces the 2026-12-01 "once" limit for tonight). Before a 3rd compaction it writes its handoff, tells the other leads by SendMessage that it is taking a break, and stops.
- Master has full autonomy overnight; other leads get decisions from the master (not the owner). The master logs every decision it takes for the owner in docs/orchestration/MORNING.md (one line each: time, decision, why, how to undo), and ends the file with a brief status of the project for the owner.

### A-V1-GAPS (owner, 2026-12-18T00:02Z, AskUserQuestion from master [d69ce4])
Q1: Anki features planned but never built (Browse note editing; custom scheduling script screen; saved search create/rename/delete; Study extras: previous card info, audio pause/seek, set due/forget from Study, create copy; Browse preview in notes mode; editor text colour/alignment; remembering collapsed tags; export as plain text; Find and Replace across the whole collection), plus Zoom, Help and Keyboard Shortcuts in the menus with no handler. "What goes into v1?" → "Essentials only" (option text: "Browse editing, the custom script screen and Zoom go into v1. Help and Shortcuts get hidden. Everything else waits until after v1.").
Q2: A-I18N-LANGS asked for 15 interface languages in 1.0; only English exists. "When should translations happen?" → "English for v1 (Recommended)" (option text: "Ship v1 in English. Translations run once the strings settle after v1, with the picker and plural rules already in place.").
Action (master): v1 steps BROWSE-EDIT, CUSTOM-SCRIPT-UI, MENU-ZOOM, MENU-HIDE-DEAD (Help, Keyboard Shortcuts hidden in v1). After v1: SAVED-SEARCH-EDIT, REVIEW-ACTIONS, BROWSE-PREVIEW-NOTES, EDITOR-COLOR-ALIGN, TAG-COLLAPSE, EXPORT-CARDS-TEXT, FIND-REPLACE-WHOLE, I18N-LANGS-b (translations). Amends A-I18N-LANGS: v1 ships English only.
- **Index:** BROWSE-EDIT, CUSTOM-SCRIPT-UI, MENU-ZOOM, MENU-HIDE-DEAD, P16.06, I18N-LANGS-b.
