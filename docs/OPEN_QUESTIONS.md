# Open questions

Decisions taken during the build that the owner should review. Agents propose entries in their reports; the master copies them here.

**Owner answers live in [`ANSWERS_FOR_OPEN_QUESTIONS.md`](ANSWERS_FOR_OPEN_QUESTIONS.md), which is mandatory reading and takes precedence over the "Decision taken" column below.** Every entry here up to and including P06.03 has an answer (`A-<id>`). A new entry with no `A-` answer is still open.

| ID | Question | Decision taken | Step | Status |
|---|---|---|---|---|
| Q1 | CI on GitHub. | Owner approved pushing main to the private origin (2026-11-19). | P00.03 | answered → A-Q1 |
| Q2 | TypeScript 7 (native port) is `latest` on npm. | Stay on TS 6.0.x: typescript-eslint 8.73 supports `<6.1`. Revisit when it supports 7. | P00.02 | answered → A-Q2 |
| Q3 | `eslint-plugin-jsx-a11y` 6.10.2 declares peer ESLint ≤ 9; ESLint 9 is end-of-life. | Use ESLint 10 with a pnpm `peerDependencyRules` override; verified the a11y rules fire. | P00.02 | answered → A-Q3 |
| Q4 | App icons are Tauri's default placeholders. | Kept until P16.01 creates the original icon. | P00.01 | answered → A-Q4 |
| Q5 | Bundle identifier. | `io.github.wobbblefoot.athena` (owner-controlled namespace, no domain purchase, no collision). | P00.01 | answered → A-Q5 |
| Q6 | i64 values (ids, mtime, usn) in IPC. | Exported as TS `number` via `dangerously_cast_bigints_to_number`: Anki ids are ms timestamps (~1.7e12) ≪ 2^53. Revisit if any field can exceed 2^53. | P00.05 | answered → A-Q6 |
| Q7 | Command error shape in TS. | tauri-specta `ErrorHandlingMode::Result`: `{status:"ok",data}` / `{status:"error",error:AppError}`. | P00.05 | answered → A-Q7 |
| Q8 | The P00.05 AppInfo page has hard-coded English strings ("Loading…", "Version"). | Temporary dev page; replaced by the app frame (P10.08) before i18n (P15.05). | P00.05 | answered → A-Q8 |
| Q9 | `crt` at creation. | Anki's 04:00 rule (`v1_creation_date`), not raw now — keeps day numbers identical to Anki collections. | P01.02 | answered → A-Q9 |
| Q10 | New collections: FSRS on by default. | `fsrs: true` in initial config (kit decision); imported presets keep their own settings. | P01.02 | answered → A-Q10 |
| Q11 | Two HTML strippers. | Public `strip_html` inserts spaces for `<br>`/blocks (spec); Anki-exact `strip_html_exact` (pub(crate)) is used for `sfld`/`csum`/empty checks — required for parity. | P02.01 | answered → A-Q11 |
| Q12 | CSS `url()` in field HTML counts as a media reference (Anki ignores it). | Kept: Check Media is more conservative (never reports a file used by inline style as unused). | P02.01 | answered → A-Q12 |
| Q13 | `--label-2/3` alphas and accent fill darkened vs DESIGN_SYSTEM §2.1 to meet WCAG AA. | Accepted; DESIGN_SYSTEM §2.1 updated to match. | P10.01 | answered → A-Q13 |
| Q14 | `loadBalancerEnabled` default (Anki ≥ 24.11 may default it on). | Off, per P04.05 "default off for parity"; verify against Anki 26.09.4 source in P04.05. | P01.03 | answered → A-Q14 |
| Q15 | Missing `nextPos`. | Anki reads missing as 0 but seeds new collections with 1; Athena default 1 matches new collections (P02.05, from memory; parity fixtures confirm). | P02.05 | answered → A-Q15 |
| Q16 | ANALYSIS §3.5 lists Anki's `fsrs` default false; Athena seeds true (Q10). | ANALYSIS describes Anki; Athena's own default is recorded in Q10. No change. | P01.03 | answered → A-Q16 |
| Q17 | macOS private API for sidebar vibrancy. | Not used. Owner principle: smooth, fast, friendly UX with all of Anki's core functions; no strict Apple emulation. | P09.05 | answered → A-Q17 |
| Q18 | Menu shortcut clashes: Study Now = S, Decks = ⌘⌥D, Main window = ⌘⌥0 (⌘↩ / ⌘⇧D / ⌘0 are taken). | Accepted; feature agents must not reuse menu accelerators for window-local shortcuts. | P09.05 | answered → A-Q18 |
| Q19 | Colour-coded counts on tinted backgrounds fail AA. | CountPill = plain coloured numbers; warning/success Badges outlined (P10.02). | P10.02 | answered → A-Q19 |
| Q20 | Deck-name/tree departures from Anki: empty `::` parts dropped (Anki: "blank"); unknown reparent target → NotFound (Anki: top level); A→AB drop allowed (Anki prefix bug); curDeck reset to 1 on removal. | Accepted (contract + safer behaviour). Import (P08.03) must normalise Anki names the same way. | P01.04 | answered → A-Q20 |
| Q21 | `{{#cN}}` with no cN field. | Resolved from Anki notetype/render.rs: a pseudo-field `c<ord>`="1" exists for the card's ordinal (real field wins) → `{{#c1}}` true on card 1 only. | P02.04 | answered → A-Q21 |
| Q22 | Negative elapsed (clock skew / corrupt due) clamps to 0; Anki's `as u32` wraps. | Clamp; parity fixtures (P05.06) decide. | P03.02 | answered → A-Q22 |
| Q23 | Tag departures from Anki: rename/reparent of unused tag updates the registry (Anki no-op); reparent self-check per component (Anki byte prefix). | Accepted (not RULE; safer). | P01.08 | answered → A-Q23 |
| Q24 | Browse/Stats: in-frame screens (sidebar) vs separate windows (Window menu). | Both exist; ui-authoring/ui-study decide per screen in P11.09/P11.14. | P10.08 | answered → A-Q24 |
| Q25 | Sticky field values persist across restarts (taken from the newest note of the type); Anki keeps them per editor session. | Accepted UX improvement (not RULE). | P02.07 | answered → A-Q25 |

- **P08.01 (master, 2026-11-25):** Package protobufs are hand-written `prost::Message` derives; `crates/core/proto/anki_interop.proto` is documentation only (no prost-build/protoc). Schema-18 settings messages deferred to P08.02; test package writer lives in core until P08.04; media filename normalisation on import is P08.03's job.

  - **Answered → A-P08.01** in `ANSWERS_FOR_OPEN_QUESTIONS.md`.

- **P12.01 (master, 2026-11-25):** Filtered/custom-study behaviours ported from memory, pending parity fixtures (P15.07): only positive dues replaced; empty build on save = error, plain rebuild returns 0; new filtered deck defaults; custom-study limit bumps reach ancestors+descendants (Python extendLimits); per-option search/order/resched; "Custom Study Session" untranslated core constant; defaults 10/50, available_* are raw totals.

  - **Answered → A-P12.01** in `ANSWERS_FOR_OPEN_QUESTIONS.md`.

- **P13.02 (master, 2026-11-25) — owner please review:** Sync server account DB uses rusqlite, not sqlx as SYNC_PROTOCOL §1 said: sqlx-sqlite and rusqlite link incompatible libsqlite3-sys versions and Cargo forbids both. Postgres support moves to new step P13.02b (store trait; sqlx with postgres feature only, or tokio-postgres). Also: per-IP limits need TRUST_PROXY/X-Forwarded-For handling (P13.08) before any public deploy.

  - **Answered → A-P13.02** in `ANSWERS_FOR_OPEN_QUESTIONS.md`.

- **P16.01 (master, 2026-11-25) — owner decisions needed before any release:** (1) "Athena" has had no trademark/domain/app-store check and clashes are likely; (2) AGPL source-offer URL is `https://github.com/WobbbleFoot/project-hercules`, which is private, so shipped builds need a reachable public URL (set in `legal::SOURCE_URL`); (3) copyright holder/publisher is "The Athena contributors" until confirmed; (4) the JS dependency licensed BlueOak-1.0.0 (permissive, AGPL-compatible) should be added to the JS licence allowlist.

  - **Answered → A-P16.01** in `ANSWERS_FOR_OPEN_QUESTIONS.md`.

- **P11.01 (master, 2026-11-25) — owner:** "Study All" on Today: study the whole collection (Anki has no such mode) or the current deck? Interim: dispatches studyNow on current deck.

  - **Answered → A-P11.01** in `ANSWERS_FOR_OPEN_QUESTIONS.md`.

- **P11.04 (master, 2026-11-25):** Card JavaScript can send schema-checked `key` messages, so a card's script could answer it. That's the same trust level as Anki's pycmd bridge, and it gives no IPC or DOM access. Accepted under ADR-0006; reconsider if shared decks become a threat model.

  - **Answered → A-P11.04** in `ANSWERS_FOR_OPEN_QUESTIONS.md`.

- **P05.05 (master, 2026-11-25) — owner:** The deck list's "about N min" estimate uses our own formula (Anki has none): the per-kind average answer time over the last 30 days × due counts, rounded up.

  - **Answered → A-P05.05** in `ANSWERS_FOR_OPEN_QUESTIONS.md`.

- **P08.02 (master, 2026-11-26):** Import reader normalisations: negative counters are clamped to 0, an Easy Days list that isn't 7 long becomes [1.0;7], and schema-11 templates get mtime/usn 0. Not kept: protobuf `other` bytes, field/template ids and notetype `reqs`; P08.04 export decides on round-tripping `other`.

  - **Answered → A-P08.02** in `ANSWERS_FOR_OPEN_QUESTIONS.md`.

- **P08.04 (master, 2026-11-26) — owner:** Exports don't carry unknown legacy keys (protobuf `other`), so data that add-ons stored in note types, decks or presets is lost on export. Keeping it would need a contract change.

  - **Answered → A-P08.04** in `ANSWERS_FOR_OPEN_QUESTIONS.md`.

- **P06.03 (master, 2026-11-26) — owner:** Browser cell markers ((new), (learning), (filtered), New #n, and the d/mo/y units) are produced in core as untranslated text. Translating them needs a CCR to give each table cell a kind and a value. Decide whether that's needed before i18n (P15.05).

  - **Answered → A-P06.03** in `ANSWERS_FOR_OPEN_QUESTIONS.md`.

- ANSWERED (**A-P13.06**, owner 2026-12-01) **P13.06 (master, 2026-11-27) — exception to a hard rule, owner please review:** after each sync the client copies the server's `col.mod` with one direct `UPDATE col` instead of going through `transact`, because every transaction resets `col.mod = now` and would undo the copy. The write is sync bookkeeping only (no user data, nothing to undo), as in Anki's client. It's confined to one storage function with a comment pointing to this entry.

- ANSWERED (**A-P18**, owner 2026-12-01) **Insights (P18, 2026-11-28) — owner may veto:** Insights planning session decisions D1 to D16 (prompts/phase-18-insights.md section 4), decided on the owner's delegation: Hard counts as right; never-answered includes unseen new cards; suspended/buried shown as inactive; filtered-deck cards counted under home deck; parent target retention is card-weighted mean; mastery is retrievability with FSRS else mature share; streak is secondary and off by default; Insights prefs use the undoable config path (never Op::SkipUndo); CSP hardening split into a non-blocking step (P18.10).

- ANSWERED (**A-HOOK-FSRS**, owner 2026-12-01) **HOOK-FSRS (2026-11-29):** enabling FSRS recomputes memory states for the whole collection inside the config op without progress reporting or cancel (JobContext::none()); fine for typical sizes, may stall large collections. Proposed: run it as a job with progress after P09.02.

- ANSWERED (**A-FIX-IMPORT-1, A-FIX-IMPORT-2**, owner 2026-12-01) **FIX-IMPORT-ANS (2026-11-29):** (1) colpkg full restore runs `transact_no_undo` with a raw DELETE batch into a fresh collection — accepted exception (restore replaces everything and makes a backup first). (2) A usn between i32::MAX and 2⁵³−1 fails as `corrupt`, not `idOutOfRange` (A-Q6 wording); harmless, could be unified.
- ANSWERED (A-PREACT-PROOF, owner 2026-12-01: merge now → PREACT-MERGE) PREACT-PROOF (2026-12-01): merge decision on agent/research/SIZE-2-preact pending local proof + Dec 1 platforms=all CI; see notes/preact-proof.md. Owner decides.
- ANSWERED (owner 2026-12-01: unify → follow-up SCHEMA11-USN; LOG DECISION 17:30Z) RESTORE-GUARD follow-up (master, 2026-12-01): schema-11 JSON reader silently maps an out-of-range usn to 0 (tolerant path) instead of reporting idOutOfRange per A-Q6. Left as is in RESTORE-GUARD; owner may want it unified too.
- ANSWERED (owner 2026-12-01: allow; LOG DECISION 17:30Z) G8 brand allowlist (master, 2026-12-01): allowing the identifiers `anki.imageOcclusion`, `win.anki`, `anki?: unknown` in the card-frame image-occlusion shim. Anki's stock IO template calls `anki.imageOcclusion.setup()`, so .apkg compatibility needs that exact name. It is never shown to users. Owner may veto.

- ANSWERED (owner 2026-12-01: keep; LOG DECISION 17:30Z) **FSRS-RECOMPUTE-JOB (core-storage, 2026-12-01) — owner may veto:** the recompute is no longer inside the config op. `set_bool(Fsrs)` and a preset FSRS-input change only write a pending marker (`fsrsRecomputePending`, in the same undoable op); the app then runs `run_pending_fsrs_recompute` as job id `u32::MAX - 1` (progress events, `jobs_cancel`). Undo: the config/preset change stays one undo step; the recompute is a second, separate step (Op::UpdateMemoryStates), and undoing it also restores the marker. Cancel: one transaction, so all-or-none; the marker stays and the next run finishes it. Known gap: nothing re-runs a leftover marker on open yet (see report CCR). The marker is a normal config key, so it syncs.
- FRAME-NO-REVEAL (platform, 2026-12-01) — for the owner's A-P11.04 entry: real key presses now reach the host only over a private MessageChannel port created by the frame bootstrap before card scripts run; key messages posted on the window are ignored. Card JS can no longer reveal or grade. There is no card-button reveal API; if one is ever added it must be a port message gated by user activation.
- ANSWERED (owner: match Anki → A-NEXTPOS-IMPORT; done by NEXTPOS-PARITY, merged in BATCH-5) DATA-KILL-IMPORT (interop-parity + master, 2026-12-02): after an .apkg import Athena raises `nextPos` above the imported new-card positions (inside the import transaction). Real Anki leaves `nextPos` behind and only its Check Database fixes it, so in Anki a card added right after an import gets a position that collides with imported cards. Imported card rows stay identical to Anki's; exported packages are unaffected. Chosen so a finished import never needs a repair.
- ANSWERED (owner 2026-11-28: B → A-ANKI-REF) **Anki reference source for agents (master, 2026-11-28):** parity steps must read Anki 26.09.4 source (for example `rslib/src/dbcheck.rs` and `storage/card/*.sql`). Sub-agents in worktrees are blocked from fetching it; one tried to get around the guard and was denied (LOG, R13). Options: (A) the master quotes the needed lines in each dispatch; (B) commit a small read-only reference copy under `tools/parity/anki-ref/` at tag 26.09.4 (AGPL, same licence family; G8 allowlist entry needed); (C) a permission rule that lets agents fetch from `github.com/ankitects/anki` only. Interim: A. Master recommends B.
- **Insights Dashboard columns that never drop (master, 2026-11-28):** `prompts/phase-18-insights.md` §8.2 says "the first three data columns never drop" and also lists the second one (mastery) as droppable. Interim decision: follow the explicit drop order (Time total, Active days, Average time per card, mastery); the columns that always stay are retention, due and time today.
- ANSWERED (owner 2026-11-28: "agree" → A-DBCHECK, all four recommendations) **DBCHECK-PARITY (core-storage + master, 2026-11-28).** Check Database now repairs cards with Anki 26.09.4's own statements in Anki's order (source: `tools/parity/anki-ref/`). Differences that remain, each kept on purpose for now:
  1. **No new card left:** Anki sets `nextPos` to 0, Athena keeps 1 (the only effect: the next card added gets position 1, not 0). Kept because Athena lists a counter change as a repair, and an empty collection would then always report one. Master recommends matching Anki fully: set the counter as Anki does and stop listing it as a repair (Anki updates it silently); a finished import would then report no repairs at all.
  2. **Card whose original deck is missing:** Athena restores `due` from `odue` before clearing the link; Anki clears both and the original due is lost. Athena's way keeps more of the user's data. Master recommends keeping it.
  3. **Cloze cards with ordinal above 499:** Athena deletes them, Anki never deletes cloze cards by ordinal. Master recommends matching Anki (never delete).
  4. **Not ported yet:** Anki's `last_review_time` repair from the review log; Athena also resets an invalid card type or queue, which Anki does not.
- **Insights Card Map, "Wrong only" chip (ui-study + master, 2026-11-28):** the plan names the chip but not its meaning. Interim decision: it keeps cards whose last answer was wrong (the red tiles), not cards ever answered wrong. One line to change if the owner meant the other.
- **ANSWERED (A-RTL-CHARTS, owner-confirmed 2026-11-30):** **Charts in right-to-left languages (master, 2026-11-29):** interim decision: charts with a time axis (review history, forecast, heatmap) keep time running left to right in RTL locales; the cards, legends and labels around them mirror like the rest of the screen. The owner may prefer fully mirrored charts.
- ANSWERED (owner 2026-11-29: "B" → A-BUNDLE-TEMP) **BATCH-7 and the total bundle budget (master, 2026-11-29):** BATCH-7 completes P18.05, P18.07 and P15.05 but is 0.3 % over the locked total-JS budget under React (startup is within budget). The Preact merge would bring the total 11 % down but currently fails three tests. Options: (A) wait for the Preact fixes; (B) allow the total budget +12 % until Preact merges, startup limit unchanged; (C) hold one step of BATCH-7 back. Master recommends B.
- **ANSWERED (A-CARD-WRAP, "Wrap onto next line"):** **Very long unbroken words in cards (ui-study + master, 2026-11-29) — owner:** a card containing a word of hundreds of characters with no spaces is clipped at the edge of the card area (found by REVIEWER-SHOT-STABLE; rendering was not changed). Options: wrap the word (master's suggestion; Anki's default card styling wraps), or let the card scroll sideways. No interim change made.
- ANSWERED (owner 2026-11-29: "github protection no force push and delete" → A-BRANCH-PROTECT; ruleset 28339296 active) **Protect `main` on GitHub (master, 2026-11-29) — owner:** block force-pushes and deletion of `main` (nothing else)? A side session relayed an approval; the master acts only on the owner's own word. Not done.
- **ANSWERED (A-NO-VM, "Not happening forget it"):** **Move to the Arch VM (master, 2026-11-29) — owner:** is the move still planned? If yes, the local-only branches (master/PREACT, agent/design-system/PREACT-FOCUS, agent/design-system/PREACT-PROOF, agent/ui-authoring/PREACT-IO-KEYS) are pushed first so nothing is lost.

## Findings logged 2026-11-30 (master session master-session-housekeeping-plan)

- **Browser field search, multi-field globs (PERF-BROWSE-PAGING-a review).** Anki's `write_single_field` (`tools/parity/anki-ref/rslib/src/search/sqlwriter.rs:690-725`) merges adjacent matching field indices into one range slot, so a field-name glob that matches neighbouring fields (e.g. `f*:*foo*`) can match text spanning their separator. Athena ORs one exact clause per field: stricter, and unchanged by PERF-BROWSE-PAGING-a. **Decision taken (interim):** keep Athena's per-field result (no false positives); revisit only if a parity fixture shows a difference users would notice.
- **Intraday learning queue vs Anki (PERF-LEARN-QUEUE findings).** (1) Nudge bound: Anki nudges only if `next.due + 1 < cutoff` (`scheduler/queue/learning.rs:107-119`); Athena if `next.due <= cutoff` (`session.rs:83-88`). (2) Anki's learning count moves only with `current_learning_cutoff`; Athena recomputes it from the clock on every fetch. (3) Anki errors when the answered card isn't on top of the queue; Athena ignores unqueued ids. **Decision taken (interim):** (1) and (2) are RULE-area gaps and are fixed to match Anki in step LEARN-QUEUE-PARITY (scheduler); (3) stays (defensive; no user-visible difference).
  - **LEARN-QUEUE-PARITY (2026-11-30, scheduler): done.** The intraday learning queue now matches Anki 26.09.4:
    - one learning cutoff, set at build, moved to each answer's time and, when all counts are zero, to the clock;
    - the requeue sees the cutoff from before the answer;
    - the nudge bound is `next.due + 1 < cutoff`;
    - the insert order is `(reps == 0, due)`;
    - counts and "now"/"ahead" come from the cutoff.
    A real-Anki fixture (`learning_session.json`, 12 scenarios) replays it in G2.
    **Visible effect (owner chose "Match Anki fully"):** a learning card that falls due while the learner is on a review card waits behind the main queue until the next answer, exactly as in Anki. The learn-ahead window no longer widens with the clock between answers. Two tests and the scripted-session snapshot that pinned the old behaviour were rewritten to Anki's.
    **Still different from Anki:**
    - counts are derived from the queue rather than kept incrementally (identical unless the clock goes backwards);
    - undo clears the queues;
    - answered ids not in the queue are ignored rather than an error;
    - `intraday_learning_only` still truncates to `fetch_limit`, which Anki ignores (`queue/mod.rs:97-102`). Follow-up step LEARN-FETCH-LIMIT.
    Owner to confirm.
- **ANSWERED (A-APKG-MTIME, owner-confirmed 2026-11-30):** **Import differences left by PERF-IMPORT-GUID (ANKI_ANALYSIS §20.2).** (1) For a CSV row with a non-empty guid the collection doesn't have, Anki adds it without trying first-field matching; Athena still falls through to first-field matching. **Decision taken (interim):** match Anki in step CSV-GUID-PARITY (interop-parity), with a real-Anki fixture. (2) When an imported note's content is identical, Anki still rewrites its mtime on update; Athena skips the write. **Decision taken (interim):** keep Athena's (no needless write or sync churn); owner to confirm.
  - **Update from CSV-GUID-PARITY (2026-11-30):** **Import differences left by PERF-IMPORT-GUID / CSV-GUID-PARITY (ANKI_ANALYSIS §20.2).** (1) CSV row with an unknown non-empty guid: fixed in CSV-GUID-PARITY; Athena now adds it with that guid, like Anki, with a real-Anki fixture (`csv_guid.json`). (2) mtime on an identical update: **in the CSV importer Anki does not write either** (the real-Anki fixture shows `modChanged: false` for an identical row), so there is no CSV difference. The difference is in `.apkg` import only: for a note whose guid exists and whose content is identical but whose package mtime is newer, Anki's `update_note` writes the incoming mtime and logs `updated` (`apkg/import/notes.rs:416-428, 461-480`); Athena logs `duplicate` and writes nothing (`differs`). Not verified with a fixture. **Decision taken (interim):** keep Athena's (no needless write or sync churn); owner to confirm. (3) Two CSV differences left, rare: a first-field match with several existing notes (Anki updates all of them, Athena the first); and Anki's `identical` ignores the `#tags:` global tags (Athena adds the tag and logs `updated`). **Decision taken (interim):** leave; recorded in ANKI_ANALYSIS §20.2.
- **ANSWERED (A-STREAK-ORPHANS, owner-confirmed 2026-11-30):** **Collection streak counts orphan revlog rows (CCR-STUDY-SUMMARY-a).** Review rows with no card (from an import or sync) count toward the collection-wide streak; the deck streak (P18), which joins `cards`, doesn't see them. **Decision taken (interim):** count them, because the streak is about the user's study; it differs from the deck streak only in that edge case.

## Languages before 1.0 (master, 2026-11-30, from the feature-gaps audit)
Jade ships `en` only (P15.05: "English first, structure ready for more"). **Owner's choice (2026-11-30): "Add a few before 1.0".** **Owner, 2026-11-30, verbatim:** "Add the top 10 written languages in the world compatibility". Master's reading (the owner can correct it): the top 10 by total speakers are English, Mandarin Chinese (Simplified), Hindi, Spanish, Arabic, French, Bengali, Portuguese, Russian and Indonesian. That is 9 new locales, in wave-4 step I18N-LANGS (a: infrastructure incl. RTL and font fallback; b: translations, machine-drafted, flagged for native review). New strings stay i18n-clean, and layouts avoid fixed text widths.

## Custom themes (master, 2026-11-30)
Settings says "Custom themes will be available in a later update" (`settings.appearance.customUnavailable`), but no step plans them. **Owner's choice (2026-11-30): "Decide later".** The line stays; ask again before release. Meanwhile apple-designer's plan change 1 adds the built-in Jade and Deep Jade themes and a Theme picker.

## Decisions the master took on 2026-11-30 (session project-hercules-25), for the owner to review
- **JADE-RENAME: the goddess phrases stay.** The rename covers the app's name. Phrases about the goddess as the source of the colours ("the grey-green of Athena's owl" in DESIGN_SYSTEM §2.1, the owner's quoted words in apple-designer's log) are left as they are; apple-designer retells the colour story by hand in AW-PRIM. **Decision taken (interim):** keep them. Owner to say if they should go too.
- **JADE-RENAME: clean breaks before release.** The plugin file extension (`.jadeplugin`), the plugin SDK global (`window.jade`), the sync header, the deep-link scheme, the env variables and the metrics names change with no alias, because nothing has been released. Stored data (collection config keys, saved preferences, theme files) is migrated and never deleted.
- **CARD-WRAP: long `<pre>` lines wrap too.** Anki lets the user scroll sideways to a long code line; our card frame clips it. To honour "never clipped and never scrolled sideways" (A-CARD-WRAP) the frame's base style wraps `<pre>` lines, at the lowest priority, so a note type's own CSS still wins. **Decision taken (interim).**
- **LATEX-GEN: generation stays off by default, and an imported collection can't switch it on.** The switch is our own setting (`latexGenerationEnabled`), not Anki's `renderLatex` key. The note-type header is checked more strictly than Anki does (`\input` and file writes are refused there too), because note types arrive in shared decks. **Decision taken (interim):** security first.
- **I18N-LANGS: two defaults.** A system set to Traditional Chinese (zh-TW, zh-HK) starts in English, since Traditional is not on the ten-language list. Portuguese is one catalogue (`pt`) with Brazilian wording as the base. **Decision taken (interim).** Still open for the owner: digits in Arabic and Bengali, and whether a language change may reload the window.
- **LATEX-GEN: generation refuses to run where containment cannot be shown (owner-approved plan, 2026-11-30).** The text check for dangerous LaTeX commands can be bypassed, so safety rests on the TeX distribution confining file access. TeX Live does; for MiKTeX it has to be shown from its own switches. Where it cannot be shown, or the distribution is unknown, generation refuses with a clear message until an OS-level sandbox exists (follow-up LATEX-SANDBOX). The owner approved this with the plan in `docs/orchestration/plans/LATEX-GEN-a-R1.md`. Before the UI step ships, the owner does one real render per OS, since CI has no TeX.
- **LATEX-GEN: no generation on Windows for now (master, 2026-11-30, under the owner-approved fail-closed rule).** Killing a timed-out TeX run together with the helper programs it started needs a Windows Job Object, and no crate for it could be vetted without the network. So on Windows generation refuses with a clear message, as it does for MiKTeX and unknown distributions. Follow-up LATEX-WINDOWS adds the vetted dependency and the Windows recipe. Also: every fact about TeX Live's and MiKTeX's safety switches in this work is from memory (this machine has no TeX), so the owner's manual check M1 (in `plans/LATEX-GEN-a-R1.md`, section 8) is a gate before the UI step ships. **Decision taken (interim).**
