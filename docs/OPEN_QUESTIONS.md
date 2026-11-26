# Open questions

Decisions taken during the build that the owner should review. Agents propose entries in their reports; the master copies them here. Owner answers dated 2026-11-26 were given with priorities: speed, security, friendly UX.

| ID | Question | Decision taken | Step | Status |
|---|---|---|---|---|
| Q1 | CI on GitHub. | Owner approved pushing main to the private origin (2026-11-19). | P00.03 | resolved |
| Q2 | TypeScript 7 (native port) is `latest` on npm. | Stay on TS 6.0.x: typescript-eslint 8.73 supports `<6.1`. Revisit when it supports 7. | P00.02 | decided |
| Q3 | `eslint-plugin-jsx-a11y` 6.10.2 declares peer ESLint ≤ 9; ESLint 9 is end-of-life. | Use ESLint 10 with a pnpm `peerDependencyRules` override; verified the a11y rules fire. | P00.02 | decided |
| Q4 | App icons are Tauri's default placeholders. | Kept until P16.01 creates the original icon. | P00.01 | open (tracked by P16.01) |
| Q5 | Bundle identifier. | `io.github.wobbblefoot.athena` (owner-controlled namespace, no domain purchase, no collision). | P00.01 | decided (owner delegated) |
| Q6 | i64 values (ids, mtime, usn) in IPC. | Exported as TS `number` via `dangerously_cast_bigints_to_number`: Anki ids are ms timestamps (~1.7e12) ≪ 2^53. Revisit if any field can exceed 2^53. | P00.05 | decided |
| Q7 | Command error shape in TS. | tauri-specta `ErrorHandlingMode::Result`: `{status:"ok",data}` / `{status:"error",error:AppError}`. | P00.05 | decided |
| Q8 | The P00.05 AppInfo page has hard-coded English strings ("Loading…", "Version"). | Temporary dev page; replaced by the app frame (P10.08) before i18n (P15.05). | P00.05 | decided |
| Q9 | `crt` at creation. | Anki's 04:00 rule (`v1_creation_date`), not raw now — keeps day numbers identical to Anki collections. | P01.02 | decided |
| Q10 | New collections: FSRS on by default. | `fsrs: true` in initial config (kit decision); imported presets keep their own settings. | P01.02 | decided |
| Q11 | Two HTML strippers. | Public `strip_html` inserts spaces for `<br>`/blocks (spec); Anki-exact `strip_html_exact` (pub(crate)) is used for `sfld`/`csum`/empty checks — required for parity. | P02.01 | decided |
| Q12 | CSS `url()` in field HTML counts as a media reference (Anki ignores it). | Kept: Check Media is more conservative (never reports a file used by inline style as unused). **Owner 2026-11-26:** confirmed — Anki 26.09.4 reports a `url('bg.png')`-only file as *unused* (tested), so users can delete a file still in use. Never risking data loss is worth the tiny difference. | P02.01 | decided |
| Q13 | `--label-2/3` alphas and accent fill darkened vs DESIGN_SYSTEM §2.1 to meet WCAG AA. | Accepted; DESIGN_SYSTEM §2.1 updated to match. | P10.01 | decided |
| Q14 | `loadBalancerEnabled` default (Anki ≥ 24.11 may default it on). | **Owner 2026-11-26: default ON.** Tested Anki 26.09.4: a new collection has no `loadBalancerEnabled` key and `col.load_balancer_enabled` reads `True`, so "off for parity" was wrong. Missing key → true. It also spreads workload, which is better UX. P04.05 flips the code default (`config/mod.rs`, dbcheck default, tests); prompt and ANALYSIS §fuzz updated. | P01.03 | decided |
| Q15 | Missing `nextPos`. | Anki reads missing as 0 but seeds new collections with 1; Athena default 1 matches new collections (P02.05, from memory; parity fixtures confirm). | P02.05 | resolved |
| Q16 | ANALYSIS §3.5 lists Anki's `fsrs` default false; Athena seeds true (Q10). | ANALYSIS describes Anki; Athena's own default is recorded in Q10. No change. | P01.03 | decided |
| Q17 | macOS private API for sidebar vibrancy. | Not used. Owner principle: smooth, fast, friendly UX with all of Anki's core functions; no strict Apple emulation. | P09.05 | decided (owner) |
| Q18 | Menu shortcut clashes: Study Now = S, Decks = ⌘⌥D, Main window = ⌘⌥0 (⌘↩ / ⌘⇧D / ⌘0 are taken). | Accepted; feature agents must not reuse menu accelerators for window-local shortcuts. | P09.05 | decided |
| Q19 | Colour-coded counts on tinted backgrounds fail AA. | CountPill = plain coloured numbers; warning/success Badges outlined (P10.02). | P10.02 | decided |
| Q20 | Deck-name/tree departures from Anki: empty `::` parts dropped (Anki: "blank"); unknown reparent target → NotFound (Anki: top level); A→AB drop allowed (Anki prefix bug); curDeck reset to 1 on removal. | Accepted (contract + safer behaviour). Import (P08.03) must normalise Anki names the same way. **Owner 2026-11-26:** confirmed. Anki turns `A::::B` into `A::blank::B` (tested); dropping the empty part is what the user meant. Stored Anki names never contain empty parts, so import and export round-trips are unaffected. | P01.04 | decided |
| Q21 | `{{#cN}}` with no cN field. | Resolved from Anki notetype/render.rs: a pseudo-field `c<ord>`="1" exists for the card's ordinal (real field wins) → `{{#c1}}` true on card 1 only. | P02.04 | resolved |
| Q22 | Negative elapsed (clock skew / corrupt due) clamps to 0; Anki's `as u32` wraps. | Clamp; parity fixtures (P05.06) decide. **Owner 2026-11-26:** keep the clamp even if fixtures differ. A wrapped u32 gives a ~136-year elapsed time and a nonsense interval. Record any difference as an intentional departure. | P03.02 | decided |
| Q23 | Tag departures from Anki: rename/reparent of unused tag updates the registry (Anki no-op); reparent self-check per component (Anki byte prefix). | Accepted (not RULE; safer). **Owner 2026-11-26:** confirmed. | P01.08 | decided |
| Q24 | Browse/Stats: in-frame screens (sidebar) vs separate windows (Window menu). | **Owner 2026-11-26:** in-frame is the default for both (one window, instant switching, no extra webview to start or hold in memory). Browse also gets "Open in New Window" for multi-monitor users. Stats is in-frame only. The Window menu lists only the detached Browse window. | P10.08 | decided |
| Q25 | Sticky field values persist across restarts (taken from the newest note of the type); Anki keeps them per editor session. | Accepted UX improvement (not RULE). **Owner 2026-11-26:** confirmed. Show a visible pin per field so it's obvious why a value is pre-filled. | P02.07 | decided |

- **P08.01 (master, 2026-11-25):** Package protobufs are hand-written `prost::Message` derives; `crates/core/proto/anki_interop.proto` is documentation only (no prost-build/protoc). Schema-18 settings messages deferred to P08.02; test package writer lives in core until P08.04; media filename normalisation on import is P08.03's job.

  - **Owner answer (2026-11-26):** accepted. Hand-written derives avoid a protoc build dependency (faster, reproducible builds).

- **P12.01 (master, 2026-11-25):** Filtered/custom-study behaviours ported from memory, pending parity fixtures (P15.07): only positive dues replaced; empty build on save = error, plain rebuild returns 0; new filtered deck defaults; custom-study limit bumps reach ancestors+descendants (Python extendLimits); per-option search/order/resched; "Custom Study Session" untranslated core constant; defaults 10/50, available_* are raw totals.

  - **Owner answer (2026-11-26):** accepted pending P15.07. Any fixture mismatch is fixed to match Anki (filtered decks are RULE territory). The exception is "Custom Study Session": it must go through i18n by P15.05, and import has to recognise Anki's English name.

- **P13.02 (master, 2026-11-25) — owner please review:** Sync server account DB uses rusqlite, not sqlx as SYNC_PROTOCOL §1 said: sqlx-sqlite and rusqlite link incompatible libsqlite3-sys versions and Cargo forbids both. Postgres support moves to new step P13.02b (store trait; sqlx with postgres feature only, or tokio-postgres). Also: per-IP limits need TRUST_PROXY/X-Forwarded-For handling (P13.08) before any public deploy.

  - **Owner answer (2026-11-26):** rusqlite accepted. P13.02b moves to post-1.0 and only happens if someone asks for it: SQLite in WAL mode is plenty for a self-hosted personal or family server, and a smaller surface is easier to secure. If it does happen, use tokio-postgres behind the store trait, so no sqlx and no libsqlite3-sys clash. TRUST_PROXY is **off by default**. When on, X-Forwarded-For is honoured only from configured proxy CIDRs (`TRUSTED_PROXIES`). Without that, any client can spoof its IP and get around per-IP lockout. P13.08 must ship this before any public deploy.

- **P16.01 (master, 2026-11-25) — owner decisions needed before any release:** (1) "Athena" has had no trademark/domain/app-store check and clashes are likely; (2) AGPL source-offer URL is `https://github.com/WobbbleFoot/project-hercules`, which is private, so shipped builds need a reachable public URL (set in `legal::SOURCE_URL`); (3) copyright holder/publisher is "The Athena contributors" until confirmed; (4) the JS dependency licensed BlueOak-1.0.0 (permissive, AGPL-compatible) should be added to the JS licence allowlist.

  - **Owner answer (2026-11-26): Athena is a non-commercial, free project. It will never be sold or monetised.** (1) No formal trademark search is needed, since nothing is sold and no mark is claimed. Before publishing, do a quick check that no other study or flashcard app uses the name in the store or package registry where we publish, because duplicate names confuse users and stores can reject them. Renaming is cheap while `APP_NAME` is the single source. (2) Still required: AGPL applies whether or not we charge. Make the repo (or a public mirror of release tags) public at the **first** distribution, including beta testers, and set `legal::SOURCE_URL` to it. Release CI (P16.05) should fail if the URL doesn't respond. (3) "The Athena contributors" stays as copyright holder and publisher. (4) Already done: `BlueOak-1.0.0` is in `tools/gates/js_licenses.py` ALLOWED → resolved. Because the project is non-commercial: no paywalls, accounts, telemetry, ads or upsell UI anywhere, and any hosted sync server is optional and self-hostable.
  - **Source hosting (owner, 2026-11-26):** publish by making `WobbbleFoot/project-hercules` itself public on GitHub at the first distribution (no mirror; `legal::SOURCE_URL` stays as is). Tag every build handed out; GitHub Releases attach the source archive. Pre-publication history scan (gitleaks 8.30.1 over all 569 commits, plus pattern checks for keys, tokens, passwords, sensitive files and home paths): **clean**. The author email in commit metadata will become public, and the owner **accepted** that (no history rewrite). `.gitignore` now also covers `.claude/*.log` and `.claude/settings.local.json`. Re-run `gitleaks git --log-opts="--all"` right before flipping visibility.

- **P11.01 (master, 2026-11-25) — owner:** "Study All" on Today: study the whole collection (Anki has no such mode) or the current deck? Interim: dispatches studyNow on current deck.

  - **Owner answer (2026-11-26):** "Study All" studies the **whole collection**, because that is what the label promises on a Today screen. Core builds one queue over all top-level decks, each keeping its own limits, with no extra limit on top. Add a queues-search step (`P06.xx` "collection-wide queue") before P11.01 is ticked. Until it lands, label the button "Study <current deck>" so it never says something it doesn't do.

- **P11.04 (master, 2026-11-25):** Card JavaScript can send schema-checked `key` messages, so a card's script could answer it. That's the same trust level as Anki's pycmd bridge, and it gives no IPC or DOM access. Accepted under ADR-0006; reconsider if shared decks become a threat model.

  - **Owner answer (2026-11-26):** accepted. Hardening goes into P15.03: the host ignores grading keys from the card until the answer side has been shown for ≥ 250 ms, and accepts at most one grade per card shown. That stops a hostile shared deck from auto-answering cards. The message schema stays a strict allowlist of keys.

- **P05.05 (master, 2026-11-25) — owner:** The deck list's "about N min" estimate uses our own formula (Anki has none): the per-kind average answer time over the last 30 days × due counts, rounded up.

  - **Owner answer (2026-11-26):** accepted. Show nothing (not "0 min") when there are no answers in the last 30 days, show "< 1 min" below a minute, and compute it in core from cached aggregates so the deck list stays within its render budget.

- **P08.02 (master, 2026-11-26):** Import reader normalisations: negative counters are clamped to 0, an Easy Days list that isn't 7 long becomes [1.0;7], and schema-11 templates get mtime/usn 0. Not kept: protobuf `other` bytes, field/template ids and notetype `reqs`; P08.04 export decides on round-tripping `other`.

  - **Owner answer (2026-11-26):** accepted. Clamping and defaulting beats rejecting a user's file. Import should report how many values it fixed in its summary, so it doesn't change things silently.

- **P08.04 (master, 2026-11-26) — owner:** Exports don't carry unknown legacy keys (protobuf `other`), so data that add-ons stored in note types, decks or presets is lost on export. Keeping it would need a contract change.

  - **Owner answer (2026-11-26):** **keep the data.** Losing add-on settings when someone round-trips to Anki breaks trust. Raise the CCR: store `other` as an opaque blob per note type, deck and preset on import, never read it, and write it back unchanged on export. Cap it at 64 KiB per object (anything over is dropped with a warning in the import summary) so a crafted package can't bloat the collection. Do this before P15.07. This also reverses "not kept: protobuf `other` bytes" in P08.02.

- **P06.03 (master, 2026-11-26) — owner:** Browser cell markers ((new), (learning), (filtered), New #n, and the d/mo/y units) are produced in core as untranslated text. Translating them needs a CCR to give each table cell a kind and a value. Decide whether that's needed before i18n (P15.05).

  - **Owner answer (2026-11-26):** **yes, do the CCR before P15.05.** Cells become `{kind, value}` (e.g. `New{position}`, `Interval{days}`) and the UI formats them through i18n. It also lets the UI style markers (dimmed "new") and saves string formatting in core on large tables.
