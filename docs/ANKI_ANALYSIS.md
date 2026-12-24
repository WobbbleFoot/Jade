# How Anki Works — A Fundamental-Level Study

> **Purpose.** This is the reference study behind the clone. It explains *how Anki actually works* down to the storage format, scheduler arithmetic and queue-building rules, so a reimplementation behaves identically where it matters (scheduling, card generation, import/export) and can improve freely where it doesn't (UI/UX).
>
> **Sources.** Everything here was verified against Anki's own source code at version **26.09.4** (`ankitects/anki`, commit `0302650`, Nov 2026) — chiefly `rslib/` (the Rust core) and `proto/` (data definitions) — and the `fsrs-rs` crate. File paths in `[brackets]` point into that repository so any claim can be re-checked.
>
> **Normative language.** Sections marked **RULE** are behaviour the clone MUST reproduce exactly. Sections marked **NOTE** are context or explanation.

---

## Table of contents

1. Architecture of Anki (what we are cloning)
2. The core concepts
3. On-disk storage: the SQLite collection (schema 18)
4. Identity, time and "days"
5. The card state machine
6. The SM-2 family scheduler as Anki implements it
7. Fuzz
8. FSRS — the modern scheduler
9. Building the daily study queue (the "v3" scheduler)
10. Burying, suspending, flags, marks, leeches
11. Note types, fields and templates
12. The template language
13. Cloze deletions
14. Card rendering environment
15. Media
16. Search language
17. The Browser
18. Filtered decks and Custom Study
19. Image Occlusion
20. Import and export formats
21. Undo, integrity checks and backups
22. Statistics
23. Anki's sync (for context — we build our own)
24. Legal constraints for a clone
25. The 30 things a clone most often gets wrong

---

## 1. Architecture of Anki

**NOTE.** Modern Anki is three layers:

| Layer | Tech | Responsibility |
|---|---|---|
| **rslib** | Rust | *All* business logic: storage, scheduling, FSRS, search→SQL, templates, card generation, import/export, media, sync, undo. Exposed as a protobuf RPC "backend". |
| **ts/** | Svelte + TypeScript | Modern screens (deck options, editor, graphs, image occlusion, import pages, change-notetype). Rendered in a web view. |
| **qt/ + pylib/** | Python + PyQt | Desktop shell: windows, menus, reviewer host, add-on system. Calls rslib through the protobuf bridge. |

Implications for the clone:

- **Put all logic in a Rust core crate** with no UI dependencies — exactly Anki's best architectural decision. The UI only ever calls typed commands.
- Anki's protobuf boundary exists because Python and TS both call Rust. We have one consumer (the Tauri web view), so typed Tauri commands with generated TypeScript bindings replace it.
- Python add-ons cannot be supported; a sandboxed JavaScript plugin API is the realistic replacement (see the build plan).

---

## 2. The core concepts

**Collection.** A single SQLite file holding everything for one user profile, plus a sibling media folder. One collection = one profile.

**Note vs card — the most important idea in Anki.**
- A **note** is a fact: an ordered list of field values (e.g. `Front = "Hund"`, `Back = "dog"`) plus tags.
- A **card** is one *reviewable prompt* generated from a note by a **card template**. One note produces 0…n cards. A "Basic (and reversed)" note yields 2 cards (Front→Back, Back→Front). A cloze note yields one card per cloze number.
- **Scheduling state lives on cards; content lives on notes.** Editing a note changes every sibling card's content but none of their scheduling.
- Cards from the same note are **siblings**.

**Note type** (historically "model"). Defines: ordered field list, ≥1 card templates (front HTML, back HTML), shared CSS, kind (`normal` or `cloze`), sort field index, LaTeX header/footer. Changing a note type's fields or templates, or only its sort field, is a **schema change** (see §23).

**Deck.** A named container of *cards* (not notes — siblings may sit in different decks). Hierarchy uses `::` in names (`Japanese::Vocab::N5`). Two kinds:
- **Normal deck** — linked to one **deck options preset** (shared config).
- **Filtered deck** — temporarily *borrows* cards matching a search from their home decks (§18).

**Deck options preset** (`deck_config`). Shared settings: daily limits, learning steps, ease/FSRS parameters, ordering, burying, leech handling, audio/timer behaviour. Many decks can share one preset. Preset id `1` is "Default" and can't be deleted.

**Tags.** Space-separated, case-insensitive, hierarchical with `::` (`lang::de`). The special tag `marked` is the "Mark note" feature; `leech` is added automatically to leeches.

**Flags.** A per-*card* colour flag 0–7 (0 none, 1 red, 2 orange, 3 green, 4 blue, 5 pink, 6 turquoise, 7 purple), stored in the low 3 bits of `cards.flags`.

**Review log (revlog).** Append-only history: one row per answer or manual reschedule. It is the ground truth for statistics and for FSRS training.

**Graves.** Tombstones of deleted cards/notes/decks, needed by sync.

**USN & mtime.** Every syncable row has `mtime` (last modified, seconds) and `usn` (update sequence number). `usn = -1` means "changed locally, not yet synced". See §23.

---

## 3. On-disk storage: the SQLite collection (schema 18)

**RULE.** Current Anki uses schema version **18** (`col.ver = 18`). Older shared decks use schema **11** (everything stored as JSON inside the `col` row). The clone must *read both* and *write at least the legacy (11) package format* (§20). Our native database should mirror schema 18's tables and semantics (see the ADR in `ARCHITECTURE.md`), which makes import/export a near-mechanical mapping.

### 3.1 Tables

```sql
-- [rslib/src/storage/schema11.sql] + upgrades/schema14..18
col       (id, crt, mod, scm, ver, dty, usn, ls, conf, models, decks, dconf, tags)
notes     (id, guid, mid, mod, usn, tags, flds, sfld, csum, flags, data)
cards     (id, nid, did, ord, mod, usn, type, queue, due, ivl, factor, reps, lapses,
           left, odue, odid, flags, data)
revlog    (id, cid, usn, ease, ivl, lastIvl, factor, time, type)
graves    (oid, type, usn)  PRIMARY KEY (oid, type)           -- v18
deck_config (id, name COLLATE unicase, mtime_secs, usn, config BLOB)
config    (KEY PRIMARY KEY, usn, mtime_secs, val BLOB)
tags      (tag PRIMARY KEY COLLATE unicase, usn, collapsed, config BLOB)
fields    (ntid, ord, name COLLATE unicase, config BLOB)       PK (ntid, ord)
templates (ntid, ord, name COLLATE unicase, mtime_secs, usn, config BLOB) PK (ntid, ord)
notetypes (id, name COLLATE unicase, mtime_secs, usn, config BLOB)
decks     (id, name COLLATE unicase, mtime_secs, usn, common BLOB, kind BLOB)
```

Indices worth copying: `cards(did, queue, due)` (scheduling), `cards(nid)`, `notes(csum)` (duplicate check), `revlog(cid)`, `*(usn)` (sync), `cards(odid) WHERE odid != 0`, `notes(mid)`.

In schema 18 the `col` row still exists but `models/decks/dconf/tags/conf` are empty `{}`; the real data moved to the dedicated tables. **BLOB columns hold protobuf-encoded messages** (`proto/anki/*.proto`). `unicase` is a custom case-insensitive collation that Anki registers on the SQLite connection; the clone must register an equivalent Unicode-aware collation.

### 3.2 `notes`

| Column | Meaning |
|---|---|
| `id` | Creation time in **milliseconds** (unique). |
| `guid` | Globally unique id used to match notes across collections on import. Anki generates a random `u64` encoded in a **base-91** alphabet: `a–z A–Z 0–9 !#$%&()*+,-./:;<=>?@[]^_\`{|}~` [notes/mod.rs]: random u64 written most-significant digit first, no padding (1–10 chars). |
| `mid` | Note type id. |
| `flds` | Field values joined with the **unit separator `\x1f`**. |
| `sfld` | Sort field value with HTML stripped. Declared `integer` *deliberately* so numeric values sort numerically. |
| `csum` | First-field checksum for duplicate detection: SHA-1 of the first field (HTML stripped, media filenames preserved), first 4 bytes read as a big-endian u32. |
| `tags` | Space-separated, **padded with a leading and trailing space**: `" tag1 tag2 "` (empty string when none). |
| `flags`, `data` | Unused (0 / ""). |

**RULE** [text.rs `strip_html_preserving_media_filenames`, notes/mod.rs]. The stripper used for `sfld` and `csum` must match Anki byte for byte:
1. Every `<img|audio|video|object|source …>` tag with a `src=`/`data=` attribute (double-quoted, single-quoted or bare) becomes `" <filename> "` (one space on each side).
2. Comments `<!--…-->`, `<style…>…</style>`, `<script…>…</script>` and then any `<…>` are removed **without** inserting spaces (`a<br>b` → `ab`). A `<` with no later `>` is not a tag.
3. Entities are decoded **all-or-nothing** (Anki uses the `htmlescape` crate): every `&` must start a well-formed entity ending in `;` — a case-sensitive HTML 4 name (no `&apos;`), `&#123;` or `&#x7B;` (lowercase `x`). If any one is unknown or malformed (`AT&T`, `&amp` without `;`), the whole text is left undecoded. On success every U+00A0 becomes a plain space.
4. `[sound:…]` tags are plain text and stay. No NFC and no trimming here: fields are normalised (control chars except `\n`/`\t` removed, then NFC when "normalise note text" is on) *before* stripping.

Goldens: `csum("test") = 2840236005`, `csum("今日") = 1464653051`, `csum('<img src="a.jpg">') = sha1(" a.jpg ")[..4] = 1196959972`.

### 3.3 `cards`

| Column | Meaning |
|---|---|
| `id` | Creation time in ms. |
| `nid`, `did`, `ord` | Note, *current* deck, template index (for cloze: cloze number − 1). |
| `type` | **CardType**: 0 New, 1 Learn, 2 Review, 3 Relearn. |
| `queue` | **CardQueue**: 0 New, 1 Learn (intraday), 2 Review, 3 DayLearn (interday learning), 4 PreviewRepeat, −1 Suspended, −2 SchedBuried (sibling), −3 UserBuried (manual). |
| `due` | *Meaning depends on queue* — see table below. |
| `ivl` | Current interval in days (review cards). |
| `factor` | Ease in permille (2500 = 250%). Unused for scheduling under FSRS. |
| `reps`, `lapses` | Review count; times forgotten after graduating. |
| `left` | Remaining learning steps. Legacy encoding stored `today_count*1000 + remaining`; always read it as `left % 1000`. |
| `odue`, `odid` | Original due and original (home) deck while in a filtered deck; 0 otherwise. |
| `flags` | Low 3 bits = flag colour. |
| `data` | JSON object: `pos` (original new-queue position), `s` (FSRS stability), `d` (FSRS difficulty 1–10), `dr` (desired retention override), `decay`, `lrt` (last review time, secs), `cd` (custom data string for custom scheduling). Keys omitted when unset. [storage/card/data.rs] |

**RULE — what `due` means:**

| queue | `due` holds |
|---|---|
| 0 New | Position in the new-card order (an integer counter `nextPos`). |
| 1 Learn | Unix timestamp (seconds) when it's due again today. |
| 2 Review | **Day number** = days since collection creation (`crt`), see §4. |
| 3 DayLearn | Day number. |
| 4 PreviewRepeat | Unix timestamp. |
| −1/−2/−3 | Keeps the value that its `type` implies, so unsuspending/unburying restores it instantly. |

### 3.4 `revlog`

| Column | Meaning |
|---|---|
| `id` | Answer time in **ms** (unique, also the timestamp). |
| `ease` | Button: 1 Again, 2 Hard, 3 Good, 4 Easy; **0 = manual reschedule**. |
| `ivl` / `lastIvl` | New/previous interval. **Positive = days, negative = seconds** (learning). |
| `factor` | Ease after answering (permille). Under FSRS: difficulty normalised to **100–1100** (so 0 can still mean "SM-2 learning"). |
| `time` | Milliseconds taken to answer, capped by the preset's "maximum answer seconds" (default 60). |
| `type` | 0 Learning, 1 Review, 2 Relearning, 3 Filtered/"early", 4 Manual, 5 Rescheduled. |

Check Database rounds and clamps `ivl`/`lastIvl`/`time` and turns a type-0 row with `time = 0 AND ease = 0` into type 5 (§21 **Revlog properties RULE**).

**Jade departs from Anki (owner, 2026-11-29): statistics live and die with their card.** Anki keeps orphaned `revlog` rows after a card, note or deck is deleted (only a graves entry remains). Jade deletes a card's revlog rows in the same transaction as the card, on every path that removes cards (remove cards/notes/decks, Empty Cards, note type template removal, Check Database repairs, change-note-type drops). One undo restores card, grave and revlog together. Deck statistics are derived from `revlog` + `cards`, so a deck's numbers drop automatically; a new deck has none (zeros or `None`). Moving cards to another deck keeps their history. Consequences: (1) FSRS optimisation: history of deleted cards no longer trains parameters, so deleting many cards shrinks the training set (an empty set falls back to defaults, `not_enough_data`); (2) sync: revlog has no graves and is insert-or-ignore, so receivers must also drop revlog when applying card graves (see CCR in `docs/orchestration/reports/STATS-LIFECYCLE-a.md`); (3) importing an `.apkg` that carries a deleted card's history re-adds it only if the card is imported again.

### 3.5 Config keys (the `config` table)

Values are JSON. Important keys and defaults [config/mod.rs, config/schema11.rs]:

| Key | Default | Meaning |
|---|---|---|
| `rollover` | 4 | Hour (0–23) at which a new study day starts. |
| `collapseTime` | 1200 | **Learn-ahead limit** in seconds (20 min). |
| `curDeck` | 1 | Currently selected deck. |
| `curModel` | — | Last used note type. |
| `nextPos` | 1 | Next new-card position counter. **An .apkg import never changes it** (Anki: `rslib/src/import_export/package/apkg/import/` has no position handling; Jade matches, A-NEXTPOS-IMPORT, NEXTPOS-PARITY), so a card added right after an import can share a position with imported cards until Check Database runs. Only Check Database moves it: `rslib/src/dbcheck.rs` `update_next_new_position` sets it, on every run and after the card and note repairs, to `max_new_card_position().unwrap_or(0)` (`storage/card/mod.rs`: `select max(due)+1 from cards where type=0`), so it can go down as well as up, reads no `odue` and has no range filter, and is `0` when the collection has no new card (a NULL or negative result is an error for the `u32`, hence `unwrap_or(0)`). Jade's `check_next_position` does exactly the same, including `0` for a collection with no new card, and, like Anki, updates the counter silently: it is not a reported repair (the key `dbcheck.nextPositionFixed` stays defined for the UI string table but is never emitted), so a finished .apkg import followed by Check Database reports no repair at all (owner answer A-DBCHECK). **Card repairs** (`dbcheck.rs` `check_database_inner`: `check_card_properties` runs first, then orphaned cards, missing decks, `check_filtered_cards`, notetypes, revlog, missing deck names, `update_next_new_position`) call `storage/card/mod.rs` `fix_card_properties`, which runs these statements over every card, home deck or filtered, each on the previous result: `fix_due_new.sql` (`type = 0`, `queue != 4`, `due >= 1000000` becomes `1000000 + due % 1000000`, on the stored value; SQLite `%` truncates a REAL), `fix_due_other.sql` (`queue = 2` with `due > 100000` becomes today; any other `due` is rounded and clamped to the i32 range), `fix_odue.sql` (`odue > 0` with `type = 1 OR queue = 2` and `NOT odid` becomes 0; any other `odue` is rounded and clamped), `fix_ivl.sql` (`ivl = min(max(round(ivl), 0), 2147483647)`, for every type), `fix_mod.sql` (`mod` cast to integer) and `fix_ordinal.sql` (`ord` clamped to 0..=30000). Negative dues, and the placeholder dues of filtered cards, match none of these and stay. Jade applies exactly this to every card (`dbcheck/check.rs` `fix_card_properties`, `check_card_properties`), then its own odid/type/queue repairs. The statement list ends with the `last_review_time` repair, see **Check Database details** below. |
| `newSpread` | 0 | Legacy new/review mix. |
| `creationOffset` / `localOffset` | — | UTC offsets (minutes **west** of UTC) used for day calculation. |
| `schedVer` | 2 | Scheduler version (we only implement the current one). |
| `sched2021` | true | Marks the v3 scheduler. |
| `timeLim` | 0 | Session time limit in seconds (0 = off). |
| `sortType`, `sortBackwards` | `noteFld`, false | Browser sort. |
| `addToCur` | true | Add cards to current deck vs note type's last deck. |
| `fsrs` | false | Global FSRS switch (bool key). Written only once the user switches it or saves deck options, so an SM-2 user's collection has no key at all [config/bool.rs `get_config_bool`, config/schema11.rs]. Jade reads a missing key as on, so a `.colpkg` restore writes `false` when the package has none, and Jade's own `.colpkg` always carries the key (OLD-PACKAGES). |
| `backups` | daily 12, weekly 10, monthly 9, min interval 30 min | Backup retention. |

**Add screen defaults (ADD-DEFAULTS-CORE).** As Anki's `defaults_for_adding` (rslib/src/adding.rs:25-51). With `addToCur` on: the deck is the current deck if it isn't filtered, else the reviewer card's home deck if it exists (no filtered check), else Default (:55-71); the note type is that deck's `_deck_<did>_lastNotetype` if it exists, else the current one (:88-97). With it off: the note type is `curModel` if it exists, else the first note type by name (:73-86; see NOTETYPE-FIRST-BY-NAME), and the deck is its `_nt_<id>_lastDeck` if normal (`default_deck_for_notetype`, :105-115), else the current deck for adding. Core command `notes_defaults_for_adding`; React still chooses until ADD-LASTDECK-APP.

### 3.6 Deck options preset fields and defaults

From `proto/anki/deck_config.proto` and `DEFAULT_DECK_CONFIG_INNER` [deckconfig/mod.rs]:

| Option | Default | Notes |
|---|---|---|
| `learn_steps` | `[1, 10]` minutes | Steps for new cards. |
| `relearn_steps` | `[10]` minutes | Steps after a lapse. |
| `new_per_day` | 20 | |
| `reviews_per_day` | 200 | |
| `initial_ease` | 2.5 | SM-2 starting ease. |
| `easy_multiplier` | 1.3 | "Easy bonus". |
| `hard_multiplier` | 1.2 | |
| `lapse_multiplier` | 0.0 | "New interval" after lapse. |
| `interval_multiplier` | 1.0 | "Interval modifier". |
| `maximum_review_interval` | 36 500 days | |
| `minimum_lapse_interval` | 1 day | |
| `graduating_interval_good` | 1 day | |
| `graduating_interval_easy` | 4 days | |
| `new_card_insert_order` | Due | (Due \| Random) |
| `new_card_gather_priority` | Deck | Deck, DeckThenRandomNotes, LowestPosition, HighestPosition, RandomNotes, RandomCards |
| `new_card_sort_order` | Template | Template, NoSort, TemplateThenRandom, RandomNoteThenTemplate, RandomCard |
| `review_order` | Day | Day, DayThenDeck, DeckThenDay, IntervalsAsc/Desc, EaseAsc/Desc, RetrievabilityAsc/Desc, RelativeOverdueness, Random, Added, ReverseAdded |
| `new_mix` | MixWithReviews | (Mix \| AfterReviews \| BeforeReviews) |
| `interday_learning_mix` | MixWithReviews | same enum |
| `leech_action` | TagOnly | (Suspend \| TagOnly) |
| `leech_threshold` | 8 | lapses |
| `cap_answer_time_to_secs` | 60 | |
| `show_timer`, `stop_timer_on_answer` | false, false | |
| `seconds_to_show_question/answer` | 0, 0 | Auto-advance (0 = off). |
| `question_action` / `answer_action` | ShowAnswer / BuryCard | Auto-advance actions. |
| `disable_autoplay`, `wait_for_audio`, `skip_question_when_replaying_answer` | false, true, false | |
| `bury_new`, `bury_reviews`, `bury_interday_learning` | false ×3 | Sibling burying. |
| `desired_retention` | 0.9 | FSRS. |
| `fsrs_params_6` (fallback `_5`, `_4`) | empty → defaults | FSRS weights. The options screen shows the older set in an empty `_6`, and saving an emptied `_6` clears both older sets [`deckconfig/update.rs:96-106`, `:186-192`]. |
| `historical_retention` | 0.9 | Used when converting SM-2 history. |
| `ignore_revlogs_before_date` | "" | FSRS training cut-off. |
| `easy_days_percentages` | `[1.0]×7` | Per-weekday review load (Easy Days). |
| `new_per_day_minimum` | 0 | |

**Range on read** [`deckconfig/mod.rs:227-327`, called from `storage/deckconfig/mod.rs:19-23`]: a number outside its range reads as its default; the stored row changes only when the preset is saved. Daily limits and the minimum 0-9999; initial ease 1.31-5; easy 1-5; hard 0.5-1.3; lapse 0-1; interval modifier 0.5-2; the four interval options 1-36,500; leech threshold and answer time cap 1-9999; desired retention 0.7-0.99; historical 0.7-0.97. Jade: `DeckConfigInner::ensure_values_valid`.

Removing a preset (never id 1) moves its decks to preset 1 and bumps `col.scm` (full sync), as Anki's `remove_deck_config_inner` does — the UI warns first.

Per-deck overrides exist on top of the preset: `review_limit`, `new_limit` (this deck only), `review_limit_today` / `new_limit_today` (today only), and `desired_retention` (per-deck FSRS target).

### 3.7 Decks (schema 18 encoding)

- `decks.name` stores the hierarchy with `\x1f` **instead of** `::` (`"Japanese\x1fVocab"`); convert at the boundary.
- `common` blob: `study_collapsed`, `browser_collapsed`, `last_day_studied`, `new_studied`, `review_studied`, `learning_studied`, `milliseconds_studied` (today's counters).
- `kind` blob: oneof `normal { config_id, extend_new, extend_review, description, markdown_description, review_limit?, new_limit?, review_limit_today, new_limit_today, desired_retention? }` or `filtered { reschedule, search_terms[{search, limit, order}], preview_again_secs, preview_hard_secs, preview_good_secs, … }`.
- Deck id 1 is "Default" and always exists.
- **Nesting limits (IMPORT-LIMITS; Jade's constants are in `crates/core/src/limits.rs`).** Anki has two for decks. (1) Its deck tree has at most 99 levels (`rslib/src/decks/tree.rs:36-38`: "protobuf refuses to decode messages with 100+ levels of nesting, and broken collections with such nesting have been found in the wild"). A deck below that keeps its name, but is shown next to its parent, under its last level only, and the parent's counts leave it out. (2) Adding a deck fails when more than 11 levels of its name are missing (`rslib/src/decks/addupdate.rs:150-167`, "deck nesting level too deep"). Neither limits the stored name: a hierarchy built step by step, or a package holding every parent (`import_export/package/apkg/import/decks.rs:52-61`), can be deeper. Anki has no limit for tags, template sections or search groups. **Jade** uses 99 levels for all four, so every deck name it keeps nests and counts the same way in Anki. **Deviations:** a longer deck name or tag is flattened, never refused: the levels past the 99th are joined to it with `-` when it is added, renamed or moved, for a filtered deck, on import (`.apkg`, `.colpkg`, CSV), and by Check Database for rows that are already stored. Sync is the exception: it copies rows as the other side has them, because both must hold the same names. So a stored name can be deeper, and the deck and tag trees are never deeper than 99 levels either: the collection still opens. Such a deck is shown next to its parent as in Anki, but named with every level below the node it hangs from (`B::A`), so the names joined along the tree are the stored name; with more than 99 of those, its id stands for all but the last (`…1700000000000::A`). Deeper sections are a template error (`sectionsTooDeep`), deeper parentheses a search error (`nestedTooDeep`).
- **Name length (NAME-CAP; `crates/core/src/limits.rs`).** Anki limits no name: it only cleans them (decks `rslib/src/decks/name.rs:163-178`; a clash gets `+`, `:125-138`), and cuts file names alone (`rslib/src/media/files.rs:124, :222-228`). **Deviation:** in Jade a deck, tag, note type, field, card template or preset name has at most 1,000 characters, all levels together, because the lists the app starts with hold every name and one of 100 MB compresses to nothing in a package. Up to that length names are the same as in Anki. Past it, a command that adds, renames or moves refuses (`InvalidInput`, `details.reason` `nameTooLong`), also when a subdeck or a tag below would get too long. An import (`.apkg`, `.colpkg`, CSV) never fails for it: it keeps the first 950 characters, `…` and 16 hex digits of the full name's SHA-1, so names that differ only further on stay different and importing again finds the same rows. A shortened field name is changed in the templates too, and the import log counts each name as a corrected value. Sync copies rows as they are, so a longer name can still be stored; lists and trees show it shortened in the same way, and a command given the shortened form uses the real name. A name clash adds a `+` at most 21 times, then the deck's id as well. The tag tree also has a budget of 64 MiB of names: past it, a tag's upper levels are joined into its own node.

---

## 4. Identity, time and "days"

**RULE — ids.** Note, card and revlog ids are millisecond timestamps. Note and card ids bump by +1 ms until unique. A NEW revlog entry whose id is taken gets `max(id)+1` over the revlog table (rslib/src/storage/revlog/add.sql; revlog/undo.rs:30-35); undo, import and sync skip a taken revlog id (INSERT OR IGNORE). Deck, preset and note type ids are also ms timestamps.

**RULE — study days.** Anki does not use calendar days. A study day starts at the **rollover hour** (default 04:00 local). The collection stores `crt` (creation time). [scheduler/timing.rs]:

```
rollover_today  = today's date at rollover_hour:00:00 (local offset)
rollover_passed = rollover_today <= now
next_day_at     = rollover_today + (rollover_passed ? 1 day : 0)
days_elapsed    = (now.date - created.date) in days, minus 1 if !rollover_passed, min 0
```

- `now.date` uses the **current** offset (`localOffset`, minutes west, the local offset at `now`); `created.date` uses `creationOffset`. Only the *calendar date* of creation matters, not its time: a collection created at 03:00 with rollover 04:00 is still on day 0 until 04:00 the **next** day (the creation-day "day −1" is clamped to 0).
- `rollover_hour` comes from the `rollover` config key, default 4, clamped to 0–23. Offsets are clamped to ±23 h.
- **Timezones and DST.** Anki applies the offset in effect at `now` as a *fixed* offset to the whole of today. So on a DST change day, a timing computed before the change has `next_day_at` one hour off the wall-clock rollover (late on spring-forward, early on fall-back) until it is recomputed; the day count never goes backwards. A DST change between creation and now does not shift the day count (each date uses its own offset). We mirror this exactly.
- **Legacy collections** without a (valid) `creationOffset` use Anki's older cutoff: `crt_at_rollover` = rollover on `crt`'s date in the *current* offset; `days_elapsed = (now − crt_at_rollover) / 86 400` (truncating, min 0); `next_day_at` = today's rollover, +1 day if it is `< now` (strict: exactly at the rollover `next_day_at == now`). The V1 scheduler's timing (no rollover) is not supported.
- **Creation dates far off.** A `crt` in the future counts day 0 (never negative), also one stored in milliseconds; one Anki's date type can't hold makes every day computation fail there (`invalid timestamp`; verified with real Anki 26.09.4). Jade's reader moves a package's `crt` to the nearest date its calendar holds (years −9999 to 9999), which gives Anki's day 0 where Anki has one and a working collection where it has not.
- `secs_until_rollover = max(0, next_day_at − now)`. A learning `due > 1 000 000 000` is a unix timestamp (intraday); otherwise a day number. For `rated:`/`added:`/stats, day *n* is `[next_day_at − (days_elapsed − n + 1) × 86 400, +86 400)` — whole-day steps back from `next_day_at`, ignoring DST.
- **Day labels in the UI come from core** (DAY-FROM-CORE; Jade design, Anki has no equivalent). The UI never redoes the rollover arithmetic. `GraphsData.today_date` is the local date (`YYYY-MM-DD`) on which the current study day began: the date of `next_day_at − 1 day` at the offset in effect at `now` (exactly `rollover:00`, so never ambiguous), and it advances exactly when `days_elapsed` does. `CongratsInfo.next_day_when` (`today`/`tomorrow`) compares the local dates of `next_day_at` and `now`, **each at the offset really in effect at that instant**, so the word agrees with the time the UI formats (owner's choice). This differs from Anki's fixed-offset date only when a DST change between `now` and `next_day_at` moves that instant across local midnight: America/Santiago with rollover 0 (the change is at midnight, so `next_day_at` = 00:00 −03 shows as 23:00 −04 the evening before: "today"), or rollover 0 in New York computed in the fall-back night's EDT hours (`next_day_at` shows as 23:00 EST: "today").
- `days_elapsed` is "today" for every review-due comparison: a review card is due when `due <= days_elapsed`.
- Intraday learning cards are counted and shown against the stored learning cutoff, not the clock: due when `due (unix secs) <= learning_cutoff + learn_ahead_secs`. The cutoff is set at build, moves to each answer's time, and moves to now only when all counts are zero (§9.5, §9.6; Anki `scheduler/queue/learning.rs:33-67`, `mod.rs:189-195`).
- **Converting a learning delay to days:** if a learning step's delay reaches past `next_day_at`, it becomes an interday step: `days = ((secs − secs_until_rollover) / 86 400) + 1`, card goes to queue 3 (DayLearn) with `due = days_elapsed + days`. [states/interval_kind.rs]

---

## 5. The card state machine

```mermaid
stateDiagram-v2
    [*] --> New
    New --> Learning: any answer
    Learning --> Learning: Again / Hard / Good (steps remain)
    Learning --> Review: Good on last step / Easy (graduate)
    Review --> Review: Hard / Good / Easy
    Review --> Relearning: Again (lapse) & relearn steps exist
    Review --> Review: Again with no relearn steps (interval shrinks)
    Relearning --> Relearning: Again / Hard / Good (steps remain)
    Relearning --> Review: Good on last step / Easy
    New --> Suspended
    Learning --> Suspended
    Review --> Suspended
    Suspended --> New: unsuspend (restores by type)
    note right of Review: Buried = hidden until next day
```

**RULE.** The scheduler is a pure function: `next_states(current_state, context) → {again, hard, good, easy}`. Anki computes all four outcomes *before* the user answers (that's how the buttons show "<10m · 1d · 3d · 7d"), then applies the chosen one. Model it the same way: a `SchedulingStates` struct with five states (current + four outcomes), each one `New | Learning | Review | Relearning | Preview | Rescheduling`.

States carry:
- `LearnState { remaining_steps, scheduled_secs, elapsed_secs, memory_state? }`
- `ReviewState { scheduled_days, elapsed_days, ease_factor, lapses, leeched, memory_state? }`
- `RelearnState { learning: LearnState, review: ReviewState }`

---

## 6. The SM-2 family scheduler as Anki implements it

**NOTE.** Anki's default (non-FSRS) algorithm descends from SuperMemo-2 but differs substantially. Implement *Anki's* version.

### 6.1 Constants [states/review.rs]

```
INITIAL_EASE = 2.5   MIN_EASE = 1.3
AGAIN Δease = −0.20  HARD Δease = −0.15  EASY Δease = +0.15  GOOD Δease = 0
```

### 6.2 Learning steps [states/steps.rs, states/learning.rs]

Steps are minutes, e.g. `[1, 10]`. `remaining` counts steps left; `index = len − (remaining % 1000)`, clamped to `[0, len−1]`.

| Button | Result while learning |
|---|---|
| **Again** | Back to the first step (`remaining = len`, delay = step[0]). If there are no steps → graduate with `graduating_interval_good`. |
| **Hard** | Repeat current step. *Special case on the first step:* delay = average of step[0] and step[1]; if only one step, `min(step[0]×1.5, step[0] + 1 day)`. Delays over a day are rounded to whole days. |
| **Good** | Advance to step[index+1]; if none left → **graduate** to Review with interval `graduating_interval_good` (fuzzed). |
| **Easy** | Graduate immediately with `graduating_interval_easy` (fuzzed). Under FSRS, Easy is forced ≥ fuzzed Good + 1. |

On graduation the ease is set to `initial_ease`. **Relearning** uses the same step logic with `relearn_steps`, but graduation differs [states/relearning.rs]: **Good** on the last step returns to Review with the interval stored at the lapse (§6.4) — under FSRS, the fuzzed FSRS Good interval instead; **Easy** returns to Review with *stored interval + 1 day* (SM-2) or, under FSRS, the FSRS Easy interval forced ≥ fuzzed Good + 1. Ease is not reset on relearning graduation.

**Learning-step fuzz** (intraday only): the actual due time is `now + secs + random[0, min(25% of secs, 300 s))`, using a seeded RNG [answering/learning.rs].

**Changed steps (Change Deck, Deck Options).** When a learning or relearning card moves to a deck with other steps, or its home deck's steps change because the preset was edited, replaced by another or deleted (cards held by a filtered deck included, each kind of card only when its own list changed; same undo step) [`deckconfig/update.rs:282`, `:332-362`], `remaining` is worked out again: with the last step it passed (`old[len − remaining − 1]`), every new step from the first one longer than it is still to come; with no passed step, or none of the new steps as short, all of them are. At least 1. If the count comes out the same, the stored value keeps its thousands ("left today"); no old steps means no change [`card/mod.rs:252-274`, `:479-519`; verified on 26.09.4 by `fsrs_set_deck.json`].

### 6.3 Review answers (not early) [states/review.rs]

Let `ivl = max(scheduled_days, 1)`, `late = max(elapsed_days − scheduled_days, 0)`, `ease = card ease`, `IM = interval_multiplier`.

```
hard  = ivl × hard_multiplier                    min: scheduled_days+1 if hard_multiplier > 1, else 0
good  = (ivl + late/2) × ease                    min: hard+1 (or scheduled_days+1 if hard_multiplier ≤ 1)
easy  = (ivl + late) × ease × easy_multiplier    min: good+1
each  → × IM → fuzz (§7) → clamp to [max(min,1), maximum_review_interval]
ease  : hard −0.15 (floor 1.3), good unchanged, easy +0.15
```

Each interval is computed from the *already-constrained* previous one, which is why hard < good < easy always holds.

### 6.4 Lapses (Again on a review card)

```
lapses += 1
leeched = leech_threshold_met(lapses, threshold)
new_ivl = fuzz( max(ivl,1) × lapse_multiplier ), clamped to [minimum_lapse_interval, max]
ease    = max(ease − 0.20, 1.3)
if relearn_steps non-empty → Relearning (step[0]), review part remembers new_ivl
else                       → stays Review with new_ivl
```

**Leech rule:** `lapses >= threshold && (lapses − threshold) % ceil(threshold/2) == 0` — i.e. at 8, 12, 16… for threshold 8. Threshold 0 disables. Action: tag `leech` and optionally suspend.

### 6.5 Early reviews (filtered decks with rescheduling)

When `elapsed < scheduled` [states/review.rs `passing_early_review_intervals`]:

```
hard = max(elapsed × hard_mult, scheduled × hard_mult/2)
good = max(elapsed × ease, scheduled)
easy = max(elapsed × ease, scheduled) × (easy_mult − (easy_mult−1)/2)
(no fuzz; revlog type = 3 Filtered)
```

### 6.6 Persisting a chosen state [answering/*.rs]

| New state | Card fields written |
|---|---|
| Learning | `type=1 (or 3 if relearning)`, `left=remaining`, `queue=1 & due=unix secs` (intraday) **or** `queue=3 & due=day` (interday). Remember `original_position` when leaving New. |
| Review | `type=2, queue=2, ivl=days, due=days_elapsed+days, factor=round(ease×1000), lapses, left=0`. |
| Always | `reps += 1`, `mtime`, `usn = −1`, FSRS memory state into `data`, append a revlog row; record the deck's "studied today" counters. |

---

## 7. Fuzz

**RULE** [states/fuzz.rs]. Review intervals are randomised so cards added together spread out:

```
fuzz_delta(ivl) = 0                                    if ivl < 2.5
                = 1 + 0.15×overlap(ivl, 2.5..7)
                    + 0.10×overlap(ivl, 7..20)
                    + 0.05×overlap(ivl, 20..∞)          otherwise
lower = round(ivl − delta), upper = round(ivl + delta), both clamped to [min, max]
if lower == upper && 2 < upper < max: upper = lower + 1
result = floor(lower + fuzz_factor × (1 + upper − lower))
```

`fuzz_factor ∈ [0,1)` comes from a **seeded** RNG: seed = card id + reps, so the same card in the same state always gets the same fuzz — previews and the final answer agree, and undo/redo is stable. The **load balancer** (Anki ≥ 24.11; `loadBalancerEnabled`, missing key reads as **true**: verified on 26.09.4) replaces the uniform pick with a weighted pick favouring days with fewer due cards, also honouring Easy Days percentages. Two conditions (SCHED-ANSWER; verified with real Anki 26.09.4, `load_balancer.json` `busy_*`): it moves a card away from its siblings' days **only when the preset buries review siblings** (`bury_reviews`, off by default), and it uses the preset of the card's **home deck**, so cards answered in a rescheduling filtered deck are balanced and honour Easy Days too [`tools/parity/anki-ref/rslib/src/scheduler/answering/mod.rs:243-262`].

When the balancer applies and what it counts (SCHED-ANSWER; verified with real Anki 26.09.4, `load_balancer_session.json` and `load_balancer.json` `busy_own_entry/*`, `good_90.5_days/*`) [`states/load_balancer.rs`, `answering/mod.rs:365-376`]:

- It is built with the study queues from the cards due in `[today, today + 99)`, by the preset of their **current** deck; cards in filtered decks and overdue cards are not counted. A preset with **no such card is not balanced at all**: plain fuzz, Easy Days ignored (`days_by_preset.get(..)?`, :228). A session that holds every card of its preset in a filtered deck, or only overdue cards, is the usual case.
- An answer adds the card on day `interval`, only when the card is then **in the review queue** (not a lapse in relearning, nor a suspended leech) and only to a preset that already has an entry (`get_mut`, :267-273), so the case above lasts until the queues are rebuilt. An answer removes nothing: the card also stays on the day it was due. Only an undo removes a card (`queue/undo.rs:42-54`).
- With Bury review siblings on, **the card's own entry counts as a sibling day** (`has_sibling` compares only the note, :88-90): a card due today is steered away from days 1 to 4.
- The 90-day limit is on whole days (`interval as usize > 90`, :220): 90.5 days are still balanced, 91 are not.
- **Jade note (open):** Jade also rebuilds the study queues, and so the balancer, after an undo (`undo/mod.rs`); Anki keeps both (`queue/undo.rs:42-54`). After an answer Jade keeps them too, also when it buries siblings or suspends the card (QUEUE-ORDER; Anki `queue/mod.rs:210-214`). From an undo on a preset without an entry can get one before Anki gives it one.

What is fuzzed (FSRS): a passing review fuzzes FSRS's unrounded interval; a card **leaving learning or relearning** fuzzes the interval **rounded first** (`interval.round().max(1.0)`), which gives another range about half the time (3.6 days → 3–5, not 2–5). Only the Good value that sets Easy's minimum stays unrounded [`states/relearning.rs:59, 108, 159, 190-193`; `load_balancer.json` `fsrs_relearning/*`].

Worked check values from Anki's tests: ivl 2.5 → range 2–4; ivl 7 → 5–9; ivl 17 → 14–20.

---

## 8. FSRS — the modern scheduler

**NOTE.** FSRS (Free Spaced Repetition Scheduler) has been built into Anki since 23.10 and is the recommended scheduler. Anki 26.09.4 locks the `fsrs` crate at **v6.6.2** implementing **FSRS-6 (21 parameters)**; the crate's main branch has since moved to FSRS-7 (v7.0, 34 parameters). **Pin FSRS-6 for parity with Anki** and treat FSRS-7 as a later upgrade.

### 8.1 The model: D, S, R

Each card has a memory state:
- **Stability S** (days): the interval at which recall probability falls to 90%.
- **Difficulty D** ∈ [1, 10].
- **Retrievability R** ∈ [0,1]: probability of recall *now*, derived from S and elapsed time t.

### 8.2 Equations (FSRS-6) [fsrs-rs src/model_v6.rs]

Parameters `w[0..20]`; `decay = −w[20]`; `factor = 0.9^(1/decay) − 1`; G = rating 1..4.

```
Forgetting curve   R(t,S) = (1 + factor · t/S)^decay
Next interval      I(S, DR) = S/factor · (DR^(1/decay) − 1)     (clamped 0..36500)

Initial stability  S0(G) = w[G−1]
Initial difficulty D0(G) = w4 − e^(w5·(G−1)) + 1
Next difficulty    ΔD = −w6·(G−3);  D' = D + ΔD·(10−D)/9
                   D'' = w7·D0(4) + (1−w7)·D'        (mean reversion), clamp [1,10]

Recall (G≥2)       S' = S·(e^w8 · (11−D) · S^(−w9) · (e^(w10·(1−R)) − 1) · hard · easy + 1)
                   hard = w15 if G=2 else 1;  easy = w16 if G=4 else 1
Forget (G=1)       S'f = w11 · D^(−w12) · ((S+1)^w13 − 1) · e^(w14·(1−R))
                   S' = min(S'f, S / e^(w17·w18))
Same-day review    S' = S · e^(w17·(G−3+w18)) · S^(−w19)   (never < S when G≥2)
Clamps             S ∈ [0.001, 36500] (fsrs 6.6.2 S_MIN = 0.001), D ∈ [1, 10]; t rounded to whole days. The model does not clamp the interval; the scheduler caps it at maximum interval.
```

FSRS-6 default parameters:

```
0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542
```

### 8.3 How Anki wires FSRS in

- FSRS **replaces interval and ease arithmetic** but *keeps* the learning/relearning step machinery: while steps remain, steps decide the delay; FSRS updates the memory state on every answer.
- After a lapse, FSRS supplies the new review interval (`again.interval`); fuzz is applied when the card leaves relearning.
- Passing review intervals: each button's minimum is `minimum_review_fuzz_interval(fsrs_ivl, previous scheduled_days, max_ivl)` (`rounded > prev` → prev+1; else `prev ≤ upper fuzz bound` → prev; else 0, because the interval shrank), raised to `hard ≥ 1`, `good ≥ hard+1`, `easy ≥ good+1`. Each is then fuzzed and clamped to the max interval, so fuzz never schedules below the previous interval unless FSRS's interval fell out of fuzz range. The interval modifier is **not** applied under FSRS [`tools/parity/anki-ref/rslib/src/scheduler/states/review.rs:179-218`, `states/fuzz.rs:81-98`].
- If a card has no steps and FSRS's interval is < 0.5 days, Anki can keep it as a same-day learning card ("short-term" behaviour), subject to settings. The parameters must allow it: an empty (default) set does; a set of 19 or more only when **both w17 and w18 are above 0**, a 21-parameter set included; a 17-parameter set never [`scheduler/answering/mod.rs:522-534`; `next_states.json` `fsrs_no_steps*`]. A **relearning** card that stays relearning this way keeps its review part's elapsed days; Hard and Good also keep the elapsed seconds, and Good moves the remaining steps on (0 after the last one, stored in `cards.left`). A learning card's elapsed seconds restart and Good keeps its remaining steps [`states/relearning.rs:58-71, 107-119, 158-173`; `states/learning.rs`].
- Memory state persists in `cards.data` (`s`, `d`) together with `lrt` (last review time), `dr` and `decay`.
- **Card data precision (CARD-DATA-PARITY; verified with real Anki 26.09.4).** As Anki's `convert_to_json` (rslib storage/card/data.rs:93-112), every write stores stability to 4 places, difficulty to 3, desired retention to 2 and decay to 3 (f32). A memory-state recompute sets desired retention and decay on each card it updates, and clears memory state, retention and decay when FSRS is off. A new card's last position wraps like Anki's (`as u32` / `as i32`, scheduler/new.rs:31-37, :50), so a negative due survives forget and set due date.
- `revlog.factor` stores difficulty as `((D−1)/9 + 0.1) × 1000` (range 100–1100).
- **Desired retention** (default 0.9) is per preset, overridable per deck.
- **Optimizer**: trains `w` from the revlog (per preset, optionally restricted by a search and `ignore_revlogs_before_date`). It excludes manual/rescheduled entries and cram reviews; a card reset discards earlier history. With too little data, defaults are used.
- **SM-2 → FSRS migration**: a card's stored state comes from replaying its revlog; when the usable history is incomplete (no learning step, or the learning is before `ignore_revlogs_before_date`, or a reset was followed by a graded review without learning) the replay starts from `memory_state_from_sm2` of the first review *of the usable history* (ease from the row's factor, 2500 if 0; interval max(1)), and that review is not replayed. A factor of 1100 or less was written under FSRS and is not an ease: the start then takes its difficulty from it, `(factor/1000 − 0.1) × 9 + 1`, and only its stability from SM-2 [`fsrs/memory_state.rs:552-555`]. A lone learning answer older than the cutoff, with no revlog row of any kind after it, keeps its state [`fsrs/params.rs:457-465`]. A card with **no usable revlog gets no stored state** (verified on 26.09.4: enabling FSRS leaves review cards without revlog stateless, and new cards stateless even with history). Scheduling such a card derives a state on the fly from its ease and interval (`memory_state_from_sm2`, `historical_retention`), except that a card whose interval is 0 (still in its first learning) is answered as a first review [`fsrs/memory_state.rs:409-430`]. A new card is one too, and its history isn't even read [`answering/mod.rs:490`]: old versions wrote no row for a reset, so a new card can have one.
- **Which decks a Deck Options save touches** [`tools/parity/anki-ref/rslib/src/deckconfig/update.rs:226-316`]: each normal deck is compared before and after the save. Different parameters or a different effective retention (the deck's own, else its preset's) recompute that deck's memory states; with rescheduling on, different Easy Days count too, and the decks found are recomputed and rescheduled, without their subdecks. Toggling FSRS recomputes every deck. Jade: `scheduler/fsrs/inputs.rs`. **Known difference:** removing a preset is part of Anki's one save, so its decks are recomputed and, with rescheduling on, rescheduled (`update.rs:173-176, 243-250`); in Jade the removal is an op of its own, outside Save, so it recomputes those decks' memory states but never reschedules them, also with "Update due dates" on.
- **Last review time**: `lrt`, else the last revlog row with a button 1–4 that is not cram (type 3 with factor 0) [`storage/revlog/time_of_last_review.sql`, `answering/mod.rs:503-512`]. Verified with the two bullets above on 26.09.4 by `fsrs_derived.json` and `fsrs_memory.json`.
- **Change Deck** clears `s`, `d`, `dr` and `decay` (`lrt` stays) and, with FSRS on, works them out again with the target deck's preset and retention [`card/mod.rs:201-205`, `:399-421`; verified by `fsrs_set_deck.json`]. Anki's search then also fills in other cards of the target deck that had no state; Jade fills in only the moved ones, as the others get the same state when they are answered.
- **Unusable parameters**: a set with a count other than 0, 17, 19 or 21 makes Anki refuse every card of the preset (`InvalidInput`, measured). Jade passes over such a set and uses the preset's older set or the defaults, so one damaged preset can't stop the recompute of the others. A `historical_retention` outside 0.7–0.97 reads as 0.9: Anki checks it each time it reads a preset [`deckconfig/mod.rs:309-321`, `storage/deckconfig/mod.rs:20-23`; verified by `fsrs_derived.json`], Jade where it is used, in the SM-2 conversion, so the stored value stays as it is.
- **Rescheduling** on parameter/retention change is optional; it writes revlog type 5 entries. Verified on 26.09.4: it first recomputes states from the revlog, then reschedules only **review-type cards that are not suspended** (buried ones are; learning/relearning/new are not) **and have a revlog item**. New interval = FSRS interval at the card's desired retention (capped by max interval), fuzzed with the same minimum as passing reviews, where prev = `lastIvl` of the last rated non-cram revlog row if its button > 1 (and `lastIvl ≥ 0`), else 0, and cleared by a reset [`tools/parity/anki-ref/rslib/src/scheduler/fsrs/memory_state.rs:197-230, 479-510`]; `due = today − days since the last graded review + interval` with the day count taken from the revlog (last row with a button 1–4 that is not manual/rescheduled/cram; `lrt` is ignored) and **no clamp** (an overdue card stays overdue). A filtered card's `odue` is written. Fuzz is seeded with `card_id + reps − 1` (the seed of the previous answer, `get_fuzz_seed(card, true)`) [`tools/parity/anki-ref/rslib/src/scheduler/answering/mod.rs:672-682`, used at `fsrs/memory_state.rs:220,225`]. A card whose last relevant row is a reset has no FSRS item (`reviews_for_fsrs`, `fsrs/params.rs:427-443`; `get_last_revlog_info` also clears the last review there), so it is never rescheduled. With the load balancer on (and fuzz on), the interval comes from `Rescheduler::find_interval` [`tools/parity/anki-ref/rslib/src/scheduler/fsrs/rescheduler.rs:115-182`, built at `fsrs/memory_state.rs:157-162`], seeded with the same `card_id + reps − 1`: candidates are the fuzz range, never before the days already elapsed since the last review (and none, so plain fuzz, when the card is overdue past the whole range). Candidate `ivl` lands on day `today + ivl − days_elapsed`; a day after today weighs the preset's review cards due that day (`type = 2`, not suspended, by home deck and `odue` for filtered cards), a day up to today weighs the preset's backlog plus the cards reviewed today; then interval length and the preset's Easy Days on that study day's local weekday. No sibling term and no 90-day cap, unlike the answering balancer (§7). Plain fuzz is the fallback; cards go one at a time in card-id order and each one's new due updates the counts before the next (`update_due_cnt_per_day`, `rescheduler.rs:80-100`; verified on 26.09.4 by the `lb_on` scenario of `fsrs_reschedule_fuzz.json`). Row: ease 0, `ivl` new, `lastIvl` old, `factor` = difficulty factor, time 0, type 5.
- **Training set** (`compute_fsrs_params`): same item rules as above; with a cutoff, a card whose latest learning run starts before the cutoff is dropped entirely; the first review gives no item and an item needs a last review on a later day than the previous one. The cutoff and the relearning-step count come from the request: the values on the options screen, saved or not, also with a custom search. With no custom search the cards are `preset:"…" -is:suspended`, and only relearning steps that together stay under a day count [`ts/routes/deck-options/FsrsOptions.svelte:81`, `:192-233`]. The cards come from the saved deck-to-preset links, so with another preset picked and not saved, Optimize and Check ask for a Save first [`:205-208`, `:288-291`]. Current parameters that can't be used are not compared with; the trained ones are still offered [`fsrs/params.rs:152`]. Outside training only the whole history is built [`fsrs/params.rs:528-543`]. Jade caps a training item at 512 reviews (the first 511 and the last): the trainer leaves out items over 256 (`fsrs` 6.6.2 `max_seq_len`), so the parameters stay Anki's, and only Evaluate differs, on cards with more reviews than that.
- **Workload simulator**: defaults (ratings, step transitions, costs) equal the `fsrs` crate's `SimulatorConfig::default()`, except `new_cards_ignore_review_limit`, which comes from the collection setting (default false). Results are Monte Carlo; Anki's seed isn't exposed, so compare statistically.
- **Optimizer output** (verified 26.09.4, PARITY-FSRS3, same `fsrs` 6.6.2): the training set is **sorted by the revlog time of each item's last review** (the crate weights items by recency; per-card grouping gives different weights), trained for **8 epochs** (crate default 5), `enable_short_term = true`, relearning-step count from the request; parameters then equal Anki's to 1e-3. Too little data returns an empty parameter list (Jade: defaults + `not_enough_data`).
- **Evaluate** takes `ignore_revlogs_before_ms` from the request like compute does, uses the same time-sorted set, and gives Anki's log loss / RMSE to 1e-4 (legacy evaluate with explicit params). No usable data after the cutoff is an error.
- **Simulator request mapping** (measured): `suspend_after_lapse_count` is the leech threshold when the leech action is suspend (0 would suspend everything, so it is only sent when set); `review_order` Day / DayThenDeck / DeckThenDay / RetrievabilityAscending = lowest retrievability first, RetrievabilityDescending reversed, Intervals asc/desc and Ease asc (= highest difficulty first) map to the field, and EaseDescending / RelativeOverdueness / Random / Added / ReverseAdded all give the crate's default (lowest difficulty first). **`easy_days_percentages` has no observable effect** in 26.09.4's simulate (byte-identical daily counts for flat and extreme percentages, request or preset), so Jade's simulator ignores easy days too.
- **Simulator / optimal retention**: the crate can simulate future workload to suggest a desired retention.

**Scheduled-review revlog rows (RESCHED-FACTOR-TRUNC; verified with real Anki 26.09.4).** Set due date (Manual) and FSRS reschedule (Rescheduled) write the same row through one builder, as Anki's `log_scheduled_review` (revlog/mod.rs:155-180): button 0, no answer time, and the factor is the difficulty scaled to 100–1100 and **truncated** (`as u16`, :162-165; D=3.5 → 377), else the card's ease. Answer rows round it.

### 8.4 Extra ordering keys

FSRS makes `retrievability_ascending/descending` and `relative_overdueness` meaningful review orders, and adds search properties `prop:s`, `prop:d`, `prop:r` (§16).

---

## 9. Building the daily study queue (the "v3" scheduler)

[scheduler/queue/builder/*.rs]

### 9.1 Gathering order

When a deck is selected for study:

1. **Intraday learning** cards (queue 1, due before `next_day_at`) from the selected deck and its children — *always* shown, no limit applies.
2. **Interday learning** cards (queue 3, `due <= today`) — count against the **review** limit.
3. **Reviews** (queue 2, `due <= today`) in the preset's `review_order` — count against the review limit.
4. **New** cards per `new_card_gather_priority` — count against the new limit **and** against whatever review limit remains (unless the global option "new cards ignore review limit" is on).

### 9.2 Limits are a tree

**RULE.** Each deck has new/review limits from its preset, possibly overridden for this deck or for today, minus what was already studied today (counters in `decks.common`). When studying deck X, a card can be taken only if **its own deck and every ancestor up to X** still have room; taking it decrements all of them. Limits of X's *parents* are ignored unless "apply all parent limits" is enabled. The limit counters reset when `last_day_studied != today`. An answer counts by the queue the card was in: New → new, Review **and interday learning** → review, intraday learning and previews → nothing [`scheduler/answering/mod.rs:428-434`; `answer_effects.json`].

The deck list follows the same option (QUEUE-ORDER): with it on, each deck's remaining limits are first capped by its parent's, from the top down (`decks/tree.rs:145-154`, `274-276`), so a subdeck's row shows what studying it gives. With it off, a subdeck's row uses its own and its subdecks' limits only.

### 9.3 Sorting

- New cards: gathered by priority (deck order → position, or random by note/card with a day-based salt), then sorted by `new_card_sort_order` (by template index, random, etc.).
- A **filtered deck** has no preset: its new cards are not sorted again, so they keep the order the deck was built in ("filtered decks do not space siblings", `scheduler/queue/builder/mod.rs:241-247`); the other options are the defaults (QUEUE-ORDER).
- Reviews: the SQL already orders them by `review_order`. **Under FSRS the ease orders sort by difficulty**: "ascending ease" is the highest difficulty first, "descending ease" the lowest first, and a card without a difficulty sorts as SQL NULL (last, then first) (`storage/card/mod.rs:865-876`; QUEUE-ORDER). Interday learning cards use the same order.
- Intraday learning: sorted by `(reps == 0, due)` — cards attempted before come first, then by due time.

### 9.4 Mixing

`main_queue = merge_new( merge_day_learning(reviews, interday_learning, interday_learning_mix), new, new_mix )`.

`MixWithReviews` uses an **intersperser** that spreads the shorter list evenly through the longer one: with lengths a, b and `ratio = (a+1)/(b+1)`, take from b when `(idx_b+1)·ratio < idx_a+1`, else from a. `BeforeReviews`/`AfterReviews` simply chain.

The mix is made **once, when the queues are built**: an answer only pops its entry and never rebuilds the queues, not even when it buried siblings or suspended a leech (`maybe_clear_study_queues_after_op`, `scheduler/queue/mod.rs:210-214`). Rebuilding after such an answer would start the spread again each time and push the new cards to the end of the session (QUEUE-ORDER).

### 9.5 Presentation order & learn-ahead

```
next card = first of:
  1. intraday learning cards with due <= cutoff                        ("now")
  2. the main queue (interday learning / reviews / new, mixed)
  3. intraday learning cards with cutoff < due <= cutoff + learn_ahead  ("ahead", 20 min)
```

**The cutoff is not the clock.** The queue keeps one `current_learning_cutoff` (rslib `scheduler/queue/mod.rs:37-40`): it is set to the time of the build, moved to the time of **every answer** (`update_learning_cutoff_and_count`, `learning.rs:51-67`, called from `update_queues_after_answering_card`, `mod.rs:216-229`) and moved to the clock when all three counts are zero (`mod.rs:189-195`). Time passing alone does not move it: a learning card that falls due while the reviewer is looking at a review card still waits behind the main queue ("ahead") until the next answer. "now" and "ahead" are filters over the whole intraday queue (`learning.rs:33-47`), not prefixes of it.

**`fetch_limit` (LEARN-FETCH-LIMIT).** `get_queued_cards` applies `fetch_limit` only to the whole queue (now, main, ahead: `queues.iter().take(fetch_limit)`, rslib `scheduler/queue/mod.rs:104`). With `intraday_learning_only` it returns every "now" entry and then every "ahead" entry, no main entries, and ignores `fetch_limit` (`mod.rs:97-102`, no `take`). Jade does the same (`queue/session.rs`); fixture `learning_session.json`, scenario `intraday_only_ignores_fetch_limit`.

When nothing is left but learning cards due after the learn-ahead window, the session shows "congrats" with a countdown.

After an answer, in this order (`mod.rs:223-229`): the answered entry is popped; a card still in intraday learning and due today is **requeued** with the cutoff **as the previous answer left it** (`maybe_requeue_learning_card`, `learning.rs:72-90`); then the cutoff moves to the answer time. Requeue (`requeue_learning_entry`, `learning.rs:107-126`): if the entry would be shown again immediately (`entry.due <= cutoff + learn_ahead`) and the main queue is empty, and the first intraday entry has `next.due >= entry.due` and `next.due + 1 < cutoff + learn_ahead`, the entry's due becomes `next.due + 1` (behind the next card, so the same card isn't shown twice in a row). The entry is inserted by binary search on `(reps == 0, due)` (`learning.rs:22-28, 140-150`): cards attempted before sort ahead of never-attempted ones, whatever their dues.

**Missing or changed queued card (QUEUE-MISSING-CARD).** `get_queued_cards` re-reads every fetched entry: a card missing from storage fails the whole fetch with not-found, and a card whose mtime differs from its queue entry fails it with "bug: card modified without updating queue: …" (rslib `scheduler/queue/mod.rs:106-120`; kind InvalidInput via `require!`, `error/invalid_input.rs:90-99`). Jade returns the same errors (kind Internal for the changed card, without the "bug: " prefix), then clears the cached study queues so the next fetch rebuilds them (A-QUEUE-MISSING-CARD, a deliberate deviation: Anki keeps the stale queues, so its error repeats until an op, a deck change or the day rollover clears them, `mod.rs:245-253`). Jade's counts call never fails on a missing answered card, like Anki's: it rebuilds the queues and keeps the card id, each later fetch reports one kept card (not-found), oldest first, whatever the call order, and rebuilds carry them only when rebuilt for the same deck and scope; a fetch for another deck or scope neither reports nor carries them (NOT-AT-TOP-FOLLOW-2) (an op that clears the queues drops them). Only the fetch and the counts make Anki's all-zero refresh of the learning cutoff (`counts()`, `mod.rs:186-195`); the answer's top check never moves it. `QueuedCard.answerable` exposes the not-at-top rule per fetched card (CCR-STUDY-ANSWERABLE). The answer's top check does the same.

**Answer-time queue update (QUEUE-ANSWER-NOT-AT-TOP).** Anki updates the queues inside the answer (`update_queues_after_answering_card`, `mod.rs:216-229`, only for `from_queue` answers, `answering/mod.rs:379-389`). Jade records the answer only after its op commits, with an explicit finished-preview flag, and applies it on the next queue read: pop, requeue unless it was a finished preview (`mod.rs:224-228`), then move the cutoff. A recorded answer is a committed one, so nothing is inferred from reps or mtime, and a rolled-back answer is never recorded. **Not at top:** before writing anything, an answer to a card further down the main queue than its head fails with InvalidInput "not at top of queue" (`pop_entry`, `mod.rs:164-177`). Intraday learning cards may be answered wherever they are, and the pending answers are applied first, so a prefetched next card is at the top once its predecessor is answered. While queues exist, a card with no entry in them (dropped by a rebuild, from another deck, a finished preview answered again) is refused the same way, as Anki's `pop_entry` does (A-ANSWER-NOT-QUEUED); a card gone from storage is NotFound first (`answering/mod.rs:321-324`). With no queues built any card is accepted (`mod.rs:216-235`). Jade checks before writing, so where two errors apply (a card not at the top whose current state is also stale) Jade reports "not at top of queue" where Anki reports "card was modified". The check uses whichever queues are cached and does not compare their deck with the answering session (a Study All card answered after a current-deck counts rebuild is refused; the UI restarts from the head and the next Study All fetch rebuilds). Anki has one queue set, always built for the current deck (`get_queues`, queue/mod.rs:244-251) and cleared on a deck change (decks/current.rs:32-36), so the mismatch exists only through Jade's Study All scope; kept as a documented caveat, pinned by `a_study_all_card_answered_after_a_current_deck_counts_rebuild_is_refused_then_answerable` (QUEUE-ANSWER-REFUSE-FOLLOW).

### 9.6 Counts

The three numbers shown on the deck list and study screen are **New (blue)**, **Learning (red)** and **To review (green)**. Learning counts *cards* (intraday cards with `due <= cutoff + learn_ahead`, using the learning cutoff of §9.5, plus interday ones). Anki keeps them incrementally (`learning.rs:51-67`, `mod.rs:164-195`), so they move only with the cutoff: at build, after each answer, and when every count is zero (`CardQueues::counts`, `mod.rs:186-195`). Jade derives the same number from the queue and the stored cutoff (`queue/session.rs`); it differs from Anki's only in the `saturating_sub` FIXME case of `pop_entry` (`mod.rs:167-170`, answering an intraday card that was not counted). The queue is rebuilt lazily when the day rolls over, when settings change, after a sync/undo, or after a missing/changed-card error (A-QUEUE-MISSING-CARD). Parity: `learning_session.json` (LEARN-QUEUE-PARITY).

---

## 10. Burying, suspending, flags, marks, leeches

- **Suspend** (`queue = −1`): hidden until manually unsuspended. Unsuspending restores `queue` from `type` (new→0, learn→1 or 3 depending on whether `due` looks like a timestamp, review→2).
- **Bury** (`queue = −2` sibling, `−3` manual): hidden until the next study day. Unbury happens at day rollover (Anki tracks `lastUnburied`): before the queues are built **and before the deck list is counted** (`decks/tree.rs:264-267`), because after a night with the app closed the deck list is read first. Jade also does it before the completion screen's facts, which the deck page reads next to the tree (QUEUE-ORDER).
- **Sibling burying**: when a card is answered, its siblings that are new / review / interday learning are buried if `bury_new` / `bury_reviews` / `bury_interday_learning` is on, **except siblings in a queue gathered before the answered card's** (order: intraday learning and previews, interday learning, review, new; §9.1). So answering a new card never buries reviews or interday learning, and answering a review never buries interday learning: they stay in today's queue [`scheduler/bury_and_suspend.rs:132-165`; verified with real Anki 26.09.4, `answer_effects.json`]. While *gathering*, the builder also skips a sibling if one of the same note is already queued and the bury mode says so. The skip looks only at the flag for the **later** card's own kind (`scheduler/queue/builder/gathering.rs:134-170`), so a card that an answer buries can still be queued, in ordinary set-ups. With one preset, `bury_reviews` on and `bury_new` off: a due review and its new sibling are both queued, and answering the new card again once it is in learning buries the review (`scheduler/bury_and_suspend.rs:132-165`: nothing is excluded for a card answered from intraday learning). Siblings with different presets are another way. **Jade takes the buried card out of the queues in place, and this removal must stay**; Anki leaves it queued, and the fetch that reaches it fails with "card modified without updating queue" (`scheduler/queue/mod.rs:113-118`) (QUEUE-ORDER).
- **Flags**: low 3 bits of `cards.flags`, settable in the reviewer (Ctrl/⌘+1..7) and the browser; searchable (`flag:1`).
- **Mark**: toggles the `marked` tag on the *note*.
- **Leeches**: §6.4.

---

## 11. Note types, fields and templates

### 11.1 Field config
`name, ord, sticky` (keep value after adding), `rtl, font_name, font_size, description` (placeholder), `plain_text` (no rich editor), `collapsed, exclude_from_search, prevent_deletion`, optional `tag` (used by image occlusion).

### 11.2 Template config
`name, ord, q_format, a_format, q_format_browser, a_format_browser` (optional shorter browser rendering), `target_deck_id` (deck override: cards from this template go to that deck), `browser_font_name/size`.

### 11.3 Note type config
`kind (normal|cloze), sort_field_idx, css, latex_pre, latex_post, latex_svg, reqs` (legacy card requirements), `original_stock_kind, original_id`.

**Saving a note type (P01.06, from Anki `prepare_for_update`).** Names trimmed + NFC; field names cleaned like Anki `fix_name`; duplicate field/template names get `+` (unicase); ≥1 field and ≥1 template; a cloze type keeps every stored template and only the first renders (rslib `notetype/render.rs:62`; CLOZE-TEMPLATE-TRUNCATE; Jade deviation: the user op keeps a cloze type's templates past the first as stored and checks only the first, since no editor reaches the others); sort field follows its field on reorder (if its ord matches no field, the raw index is clamped to the last field, rslib `notetype/mod.rs:347-366`; so a removed sort field keeps its old ord as a position); adding, removing or reordering fields or templates, or changing only the sort field, marks the schema modified (`notetype/schemachange.rs:76-79,102,136`); ords renumbered 0..n; only changed templates get new mtime/usn.
**Jade deviation (SORTFIELD-REORDER-IDX):** the user op `update_notetype` reads `sort_field_idx` as the sort field's position in the edited note type (what the manager sends, so a new field can be picked); the "follows its field by original `ord`" rule (rslib `notetype/mod.rs:348-366`) applies to storage and import only. A draft position out of range clamps to the last field, as Anki's clamp does (SORTFIELD-CLAMP-PARITY).
**Sort field moved by an update with the field ords unchanged** (storage `update_notetype_inner`, used by the `.apkg` import's note type update, and the `update_notetype` user op): the schema is marked modified and every note of the type gets its `sfld`/`csum` refilled, as Anki's `update_notes_for_changed_fields` does (rslib `notetype/schemachange.rs:76-94`: `if !ords_changed(..) { if nt.config.sort_field_idx != previous_sort_idx { self.set_schema_modified()?; .. for nid in nids { .. self.update_note_inner_without_cards(.. mark_note_modified: true ..) } } }`). **Jade deviation (open):** Anki's `mark_note_modified: true` also stamps each note's mtime/usn. Jade rewrites only `sfld`/`csum` and leaves the note's mtime/usn alone, in both paths.
**Out-of-range sort index (SORTFIELD-RAW-INDEX).** Sync merge (rslib `sync/collection/changes.rs:245-267`), schema11 (`notetype/schema11.rs:106`, `sort_field_idx: nt.sortf as u32`), full download and `.colpkg` store `sort_field_idx` raw; the clamp runs only in `Notetype::prepare_for_update` (`notetype/mod.rs:479-495`, via `reposition_sort_idx`), i.e. on the note type's next save, and Check Database (`dbcheck.rs:233-310`) never repairs it. Until then a note of the type gets `sfld` "" (`notes/mod.rs:209-218`: `self.fields.get(idx)` … `.unwrap_or("")`) and `csum` still comes from the first field. Jade does the same (storage `fill_sort_field_and_checksum`; the save clamps in `notetype/check.rs` `saved_sort_idx` and `schema.rs` refills `sfld`); there is no repair on read, which would deviate from Anki and force full syncs. **Jade deviation:** Anki's browser indexes the fields directly (`browser_table.rs:470-478`, `self.note.fields()[index]` and `self.notetype.fields[index].config.rtl`) and panics; Jade's sort-field cell shows the stored `sfld` (empty) with `is_rtl` false. The note type Options sort-field select shows no value until that save.

**Card types removed or reordered on save.** Cards of removed templates go, moved ones get the new ord, but only for ords `0..previous template count` (rslib `notetype/schemachange.rs:35-37`): a card whose ord had no template (an import can leave one, see the orphan cards RULE) is kept, and a template added at its ord takes it over. Jade does the same (NOTETYPE-SAFE).
**Jade deviation: an out-of-date copy is refused (NOTETYPE-SAFE).** The `ord`s in a saved note type name positions in the stored one, so saving a copy loaded before the stored type changed (undo, another window) would shift or drop fields and cards. The `update_notetype` user op compares the copy's `mtime` with the stored one and answers `Conflict` (`details.code = "notetypeChanged"`). Anki doesn't check; its note type dialogs are modal.
**Change Note Type, starting map** (rslib `notetype/notetypechange.rs:122-210`): new fields and templates first take the old one with the same name (exact match), then the ones left over take the unused old ones in order. No template map when either type is cloze. Core: `notetype_change_defaults`.
**Change Note Type, mapping and schema.** The mapping names positions, so Anki hands it out with the collection's schema stamp and refuses it once that has moved ("schema changed", rslib `notetype/notetypechange.rs:87, 216-219`); undo puts the old stamp back with the old layout. Jade does the same: `current_schema` in `notetype_change_defaults` and the request, refused with `Conflict` (`details.code = "notetypeChanged"`); the import passes the current stamp, as Anki's (`import/notes.rs:280-296`).
**Change Note Type, card types.** With a template map, only cards with an ord in `0..old template count` that the map leaves out are deleted (`TemplateMap::new`, `notetypechange.rs:46-70`). A card whose ord had no template keeps its ord and is not rewritten, in the user op and the import (NOTETYPE-SAFE).

### 11.4 Stock note types to ship
Basic; Basic (and reversed card); Basic (optional reversed card) — the reverse template wraps in `{{#Add Reverse}}`; Basic (type in the answer) — `{{type:Back}}`; Cloze — fields `Text`, `Back Extra`; Image Occlusion — fields Occlusions, Image, Header, Back Extra, Comments.

**Jade stock CSS follows the app theme (STUDY-CARD-THEME, owner 2026-12-05/06).** Field and template structure stay Anki's; the CSS is Jade's (`notetype/stock.rs`). Its five colours read `--card-X: var(--jade-card-X, <literal>)` (X = fg, bg, muted, hairline, accent) in `.card` and `.nightMode`, and Jade's card frame sets `--jade-card-*` from the theme. Anywhere those properties are unset — real Anki, AnkiDroid, AnkiMobile, an exported `.apkg` — CSS `var()` resolves to the fallback, which is byte-for-byte the old literal, so the card looks as before (`strip_theme_vars` in `notetype/stock_css_tests.rs`). A note type whose stored CSS is byte-equal to a shipped stock CSS (`stock_css_v1.css`, frozen from 8ec0bc89, alone or plus the Image Occlusion CSS) is **rendered** with the current CSS: core swaps it in `template/card.rs` where `RenderedCard.css` is filled (reviewer, editor preview, note type preview). Nothing is stored: rows, mtime, usn, `col.mod`, sync and export keep the old bytes, so real Anki gets V1, which shows the same literals. This covers old collections, `.colpkg` restores, sync and old Jade `.apkg` imports alike. Any other CSS, including every Anki-made note type, renders as stored. In dark mode the card frame then puts the night colours over a deck's `.card` colours, as Anki does (§14, CARD-BASE-CSS). The note type Styling editor shows the stored CSS.

### 11.5 Card generation **RULE** [notetype/cardgen.rs]
- **Normal note types:** a card exists for template *i* iff rendering its **front** template with the note's non-empty fields produces a non-empty question. `{{FrontSide}}` counts as empty on the front. Conditionals like `{{#Tags}}` are honoured. Generation is **additive**: editing a note can create new cards; it never deletes cards automatically (that is "Empty Cards", a separate cleanup tool).
- **Cloze note types:** one card per distinct cloze number found in **any of the note's fields** (not only those the front reads with `cloze:`; `cloze_number_in_fields(note.fields())`, rslib `notetype/cardgen.rs:160-181`, `cloze.rs:482-488`); `ord = min(n − 1, 499)` (`:170`). **Jade difference:** numbers above 500 all map to ord 499; Anki then adds one card per number, all at ord 499 (Check Database later deletes the duplicates), Jade adds one card (master, CARDGEN-PARITY-2). Cloze cards made by Jade builds before this change can sit at ord ≥ 500: Check Database now adds an ord-499 card for such notes and Empty Cards lists the old ones, as Anki would with that data. No Jade build has been released, so there is no migration.
- New cards go to: the template's deck override (normal note types only: cloze cards take `did: extracted.deck_id`, `:172-178`, so a cloze template's override is ignored) → else the deck all the note's existing cards share → else a target that depends on the path: **adding a note:** the deck chosen in the Add screen (the current deck if `addToCur`); **saving an edited note:** the note type's last deck (`_nt_<ntid>_lastDeck`), else Default (`update_note_inner`, rslib `notes/mod.rs:432-455` → `generate_cards_for_existing_note`, `cardgen.rs:243-249`); **saving a note type** (new templates): no target, so Default (`schemachange.rs:158-161` → `generate_cards_for_notetype` passes `None`, `cardgen.rs:286`); **changing a note's type:** the new type's last deck, else Default (`notetypechange.rs:265-266`). A missing or filtered target means Default (`deck_for_adding`, `cardgen.rs:346-354`); when the earlier choice (override or shared deck) is a filtered deck, the card goes straight to Default, not on to the target. Adding a note records, after its cards are made, `_nt_<ntid>_lastDeck` = the deck, `_deck_<did>_lastNotetype` = the note type and `curModel` (`notes/mod.rs:389-391`; JSON numbers, written only when changed, undone with the add). Updates, note-type changes and imports never write them; Anki's text import adds without them (`import_export/text/import.rs:372-379`). Jade: NOTE-UPDATE-LASTDECK; before it, every path but adding used the current deck, and nothing wrote the three keys. `due` = next position from `nextPos`, taken once per note when the first card needs it; each card randomises it when **its own deck's** preset insert order is Random (`due_for_deck`, `:315-342`), so siblings in decks with different presets can get different dues. An existing new sibling's position wins over both (`add_generated_cards`, `:299-313`).
- **Details (P02.05, port of Anki's `renders_with_fields` / cardgen.rs).** "Renders non-empty" means: some `{{Field}}` replacement of a key in the *non-empty set* is reached (filters count by key, so `{{text:Deck}}` is `Deck`); literal text alone never makes a card, and a template that fails to parse makes none. The non-empty set is the note's non-empty real fields plus the special fields (`SPECIAL_FIELDS`, rslib `notetype/mod.rs:71-82`) that no real field shadows (exact, case-sensitive name), except `FrontSide` (never) and `Tags` (only when the note has tags) (rslib `notetype/cardgen.rs:120-139`). So a template showing only `{{Deck}}`, `{{Card}}`, `{{CardFlag}}`, `{{Subdeck}}`, `{{Type}}` or `{{CardID}}` makes a card even when every real field is empty; `{{#Tags}}…{{/Tags}}` is true on a tagged note; a real field named `Deck` that is empty makes `{{Deck}}` empty (a field named `deck` does not shadow it); `{{FrontSide}}` and the renderer's `c<ord>` pseudo-field are empty. Conditionals and negated conditionals use the same set: `{{^X}}` is skipped when `X` is in it (rslib `template.rs:324-358`, `check_negated`). Cloze note types ignore special fields (only cloze numbers count). Empty Cards uses the same rule (rslib `notetype/emptycards.rs:26-36` calls `new_cards_required`), so it never offers a `{{Deck}}`-only card. Jade: `cardgen::nonempty_fields` (CARDGEN-SPECIAL-FIELDS; before it, Jade treated special fields as empty and Empty Cards offered such cards for deletion). Cloze numbers are read from every field and cloze cards ignore the template's deck override (CARDGEN-PARITY-2; before it Jade read only the fields used with `cloze:` on the first template, uncapped, and applied the override). When a note already has cards, new siblings go to the deck all of them share (before the requested deck; a normal template's override still wins) and reuse the first existing new card's position; otherwise one `nextPos` value is taken per note and each new card gets it, randomised by its own deck's preset when that preset inserts randomly. "First" is in **card id** order: `existing_cards.sql` has no `ORDER BY` and the lookup by note walks `ix_cards_nid`, whose equal keys go by rowid (`cardgen.rs:204-226` takes the first row with a position), so a note whose card ids are out of ord order shares the lowest-id new card's position, not ord 0's. A new card's position is `max(odue, 0)` when `odue != 0`, else `max(due, 0)` (`storage/notetype/existing_cards.sql:13-25`): the choice goes by `odue`, not `odid`, so a filtered card with `odue` 0 gives its `due`, and a negative position gives 0 (still shared, so `nextPos` is not consumed). The shared home deck is `odid` when it is set, else `did` (`:5-11`). Jade: `ExistingCardInfo::from_parts`, both paths in card id order (CARDGEN-POSITION-PARITY). The order for Anki's whole-note-type query (`nid IN (subquery)`) is inferred from SQLite's plan, not run against a real Anki (master, 2026-12-05). Random insert order uses `random_position(pos)` = `StdRng::seed_from_u64(pos).random_range(1..max(pos, 1000))`. A note that would get no cards and has none gets card 0 (Anki's `ensure_not_empty`), in the shared or requested deck: the forced card ignores the template's deck override (`did: extracted.deck_id`, `cardgen.rs:107-114`; CARDGEN-PARITY-2).

---

### 11.6 Note type / field / template names **RULE** [rslib/src/notetype/{mod,fields,templates}.rs]
Applied on every note type save (add and update), in Anki's `prepare_for_update` order. Ours: `normalize_notetype_for_save` + `Collection::unique_notetype_name`.
1. **Note type name:** remove every `"`; must be non-empty afterwards ("Empty notetype name"). Not trimmed.
2. **NFC** for the note type, field and template names.
3. **Field name (`fix_name`):** must be non-empty; remove `:` `{` `}` `"` anywhere; trim whitespace, then strip leading `#`, `/`, `^` and whitespace; must be non-empty after. Example: `"  # /^ t:e{s\"t} field name #/^  "` → `"test field name #/^"` (trailing `#/^` stays).
4. **Template name:** must be non-empty; remove `"`; must be non-empty after ("Template name contains only quotes"). Not trimmed.
5. **Uniqueness inside the note type:** templates, then fields, each case-insensitive (unicase); append `+` until unique.
6. **Note type name unique in the collection** (case-insensitive, skipping its own id): append `+`.
7. At least one field and one template.
`SPECIAL_FIELDS` (`FrontSide, Card, CardFlag, Deck, Subdeck, Tags, Type, CardID`) only matter when validating template references; they never make a field/template name invalid. Errors are `InvalidInput`.
**Jade's note types manager (SCHEMA-CHECK-CORE, `notetype/check.rs`, `notetypes_check_draft`)** is stricter than save, for renames typed in the manager only: it refuses a field name that is empty after trimming, one that save would change (`:` `{` `}` `"` or a leading `#` `/` `^`: `fixed_field_name` differs from the trimmed NFC name), a `SPECIAL_FIELDS` name (case-sensitive; **Reserved is a Jade rule**, Anki has none, and `render.rs:158-171` lets a real `Tags` field win), and a duplicate (trimmed NFC, unicase); template names get only empty and duplicate. Anki never refuses these on save (it fixes them silently and appends `+`; its Qt fields dialog refuses some, `qt/aqt/fields.py`, not in anki-ref), and neither does ours: imported note types with such names stay valid. The same check reports `schema_change` from `ord_changes`, the function save uses, so the full-sync warning can't drift from save.

**Removing a note type (NOTETYPE-DELETE-AUX).** Anki also removes its aux config: every key starting with `_nt_<id>_` (`clear_aux_config_for_notetype`, rslib/src/config/notetype.rs:57-59, called from notetype/mod.rs:786-814). The prefix match is strict (storage/config/mod.rs:59-67): the exact key `_nt_<id>_` stays, and `_nt_12_…` never matches note type 1. Jade does the same in `remove_notetype_inner` and also removes the add-on blob `athena.interop.other.notetype.<id>`, because Anki keeps that data in the note type row; undo restores both. Afterwards (mod.rs:806-812, NOTETYPE-LAST-STOCK): when no note type is left, stock Basic is added (template checks skipped) and made current; otherwise current is always reset to `get_all_notetype_names()[0]`, the first note type by name (unicase): `get_notetype_names.sql` has no ORDER BY, but SQLite answers it from the covering index `idx_notetypes_name` (storage/upgrades/schema15_upgrade.sql:27). Real Anki 26.09.4 (cached package; also seen on 26.11) gives name order (NOTETYPE-FIRST-BY-NAME; Jade writes ORDER BY name, id). This happens even when the removed one wasn't current. Both are part of the removal op, so one undo reverts them.
**Removing a deck (DECK-DELETE-AUX).** Deleting a deck (each removed deck: children, filtered, and Default's reset) clears its aux config keys `_deck_{did}_*` with a strict prefix, so the exact key `_deck_{did}_` survives (rslib/src/decks/remove.rs:35; config/deck.rs:24-26, :43-45; storage/config/mod.rs:59-67). A deleted deck's add-on data (`other`, decks.proto:70) goes with its row; Default is reset from a clone of its row (remove.rs:39), so it keeps its add-on data. Jade stores this data as `athena.interop.other.deck.<id>` and removes it only when the row is removed.


### 11.7 Template checks on save **RULE** [rslib/src/notetype/mod.rs:368-453, 479-527, 691-705; template.rs:866-909]
Anki's `check_templates`, run at the end of `prepare_for_update` (after 11.6 and after renamed/removed fields are rewritten in the templates), so before the note type name is made unique (`+`), an id is taken or anything is written. Ours: `notetype/validate.rs`, called by the user ops `add_notetype`, `update_notetype` and `clone_notetype` at that same point (after normalising and the field rewrite below, before the unique name, the id and the write), inside the op's transaction so a refused save writes nothing. The error therefore names the note type as given, and a card type problem wins over a taken id (`Conflict`).

**Renamed/removed fields first (`update_notetype`; Anki `renamed_and_removed_fields` + `update_templates_for_renamed_and_removed_fields`, mod.rs:530-608, template.rs:727-822).** When at least one field was renamed or removed (by incoming `ord`), every template side that parses (front, back and both browser formats) is rewritten: references to a renamed field (case-sensitive) take the new name, a removed field's replacements are dropped and its conditionals are replaced by their children, and the side is re-serialised with `template_to_string`, so every template is normalised even when it doesn't mention the field (`{{ Back }}` → `{{Back}}`, filters kept, a legacy `{{=<% %>=}}` template becomes `{{ }}` syntax). Then, with the first remaining field `F`: a front with no `{{…}}` replacement left (conditional keys don't count, special fields and `{{}}` do), or a cloze front with no `cloze` filter, gets `{{F}}` appended (`{{cloze:F}}` for cloze); a cloze back with no `cloze` filter gets `{{cloze:F}}`. A side that doesn't parse is left unchanged (the checks then refuse it). Examples: deleting Basic's Front → front `{{Back}}`; deleting Cloze's Text → front `{{cloze:Back Extra}}`, back `<br>\n{{Back Extra}}{{cloze:Back Extra}}`. Deleting Basic (and reversed)'s Back makes Card 2's front `{{Front}}`, a duplicate of Card 1, so that save is refused (as in Anki). Rewritten templates get `mtime = now`, `usn = -1`. **Deviation:** an empty browser format means "use the card template", so it stays empty; Anki parses `""` as an empty template and appends `{{F}}` (or `{{cloze:F}}`) to it, which changes the browser's question/answer column after any rename (owner to confirm; one `is_empty` guard in `notetype/schema.rs`).

The checks; the first problem wins, in this order:
1. **Duplicate fronts:** two card types with byte-identical raw `q_format` (after the rewrite above) → the later one is refused, naming the most recent earlier one. A front matching `\{\{\s*Card\s*\}\}` anywhere in the raw text (comments included; the match can start at any `{`, so `{{{Card}}}` matches) is exempt. `{{Front}}` vs `{{ Front }}` are different texts (allowed) until a field rename normalises both to `{{Front}}`. Note the parser drops a handle's leading `{`s (`classify_handle`), so `{{{Card}}}` is the special field `Card` followed by the text `}`.
2. **Per card type, in order:** (a) front or back doesn't parse → parse error; (b) the front's referenced names are empty → "no front field" (referenced = replacement keys incl. the empty key `{{}}`, plus conditional keys except cloze conditionals `c<u32>`; so `{{Tags}}`, `{{}}` and `{{#Front}}…{{/Front}}` all count, `{{#c1}}…{{/c1}}` and comments don't); (c) the first referenced name, front then back, that is non-empty, not a special field and not a field of the note type (case-sensitive) → "no such field". Anki iterates a `HashSet` union here, so with several unknown names its choice is arbitrary; we take the first by appearance.
3. **Cloze note types:** template 0 must use the `cloze` filter on both the front and the back → "missing cloze" (reported on template 0).
**Jade's lint (NOTETYPE-LINT-CORE, `notetype/lint.rs`, advisory).** The note types manager shows these same rules while a template is typed, through `check_notetype_draft`'s `template_issues` (no extra IPC call). The lint shares save's helpers (`same_front`, `front_has_field`, `unknown_names`, `SPECIAL_FIELDS`) and a drift test (`lint_agrees_with_save`) pins that a draft with no blocking issue saves and a refused one shows the matching issue. It differs from save only in what it reports, never in what it accepts: it lists every problem instead of the first, names every unknown field per side, flags both twins of a duplicate front (save refuses the later one) and adds one hint save never refuses, an unclosed `{{` outside comments in standard-delimiter templates (Anki renders it as text). It runs on the raw draft, so a field renamed in the draft shows its old `{{Name}}` uses as unknown until save rewrites them. Save itself is unchanged.
Browser formats are not checked. Import (.apkg/.colpkg), sync, Check Database and stock types skip the checks (`skip_checks` / `add_notetype_inner`), so an invalid note type can exist: it opens and generates/renders cards as before, but any save of it is refused until that same save fixes it.
Error: `TemplateError` with details `{ code: "cardType", reason: duplicate|noFrontField|noSuchField|templateParse|missingCloze, template (0-based), notetype (as given, before any `+`), field? (noSuchField), duplicateOf? (duplicate, 0-based), parse? (templateParse: the parse error's details) }`; the keys are documented in `notetype/validate.rs` and are the UI's translation input. Message (Anki `card-templates-*`, wording unverified: the ftl is not in anki-ref): "Card template {n} in note type '{name}' has a problem." + "The front side is identical to card template {m}." / "Expected to find a field on the front of the card template." / "Field '{field}' not found." / "See the preview for more information." / "Expected to find '{{cloze:Text}}' or similar on the front and back of the card template."

## 12. The template language

**RULE** [template.rs, template_filters.rs]. A Mustache-like language rendered by the core:

| Syntax | Meaning |
|---|---|
| `{{Field}}` | Field HTML. |
| `{{#Field}}…{{/Field}}` | Render if field non-empty. |
| `{{^Field}}…{{/Field}}` | Render if field empty. |
| `{{filter:Field}}` | Apply filter(s); filters apply **right-to-left** (the one nearest the field first): `{{text:cloze:Text}}` = cloze, then strip HTML. |
| `{{FrontSide}}` | Answer side only: the rendered question (with audio stripped to avoid replay). |
| Special fields | `{{Tags}}`, `{{Type}}` (note type name), `{{Deck}}`, `{{Subdeck}}`, `{{Card}}` (template name), `{{CardFlag}}` (`flag<n>` for the raw flag byte, so `flag0` when unflagged: rslib `notetype/render.rs:182-195`), `{{CardID}}`. A real field with the same name wins. |
| `<!-- … -->` | Comments are preserved as-is. |
| `{{=<% %>=}}` | Legacy alternate delimiters. |

Built-in filters: `text` (strip HTML), `hint` (click-to-reveal link), `type` (type-in-answer box: `{{type:Field}}`, `{{type:cloze:Text}}`, modifiers `nc` = ignore combining characters, `ci` = case-insensitive), `cloze`, `cloze-only`, `furigana`, `kana`, `kanji` (Japanese ruby: `漢字[かんじ]`), `tts` (`{{tts en_US voices=… speed=…:Field}}`). Unknown filters render the text unchanged (Anki forwards them to add-ons).

Errors (unclosed conditional, missing field) render an inline error message with a help link, not a crash. **Deviation (IMPORT-LIMITS):** so does a side that renders to more than 32 MiB, text to speak included (`outputTooLarge`; a `cloze_blank=` over 256 characters isn't used), and sections nested more than 99 deep (§3.7); Anki limits neither.

**Renderer details (P02.03).** A field counts as empty when it contains only whitespace and bare `<br>`/`<div>` tags (`&nbsp;` and `<b></b>` are *not* empty). The first unknown filter stops the filter chain and leaves the text unchanged. `{{FrontSide}}` ignores filters. Type-in placeholders are written `[[type:cloze:nc:ci:Field]]` (fixed modifier order). Open: whether `{{#cN}}` without a `cN` field is true on cloze notes (verify in P02.04).

Pseudo-field: rendering adds `c<ord>` = "1" for the card being rendered (all note types; a real field of that name wins), so `{{#c1}}` is true only on card 1 (P02.04, Anki notetype/render.rs).

**Parser details (verified against rslib/src/template.rs, P02.02).** An unclosed `{{` or `<!--` is literal text. `{{#}}` is a field named `#`. Whitespace around `:` inside a handle is not trimmed (`{{ text : F }}` has key `" F"`). An empty key (`{{}}`, `{{  }}`) **parses**; the "empty field name" error is raised only when rendering. An empty key *with* a filter (`{{tts en_US:}}`) runs the filter on empty text. Filters apply right-to-left. The answer template conventionally contains `{{FrontSide}}<hr id=answer>{{Back}}`; the reviewer scrolls to `#answer` on reveal.

---

## 13. Cloze deletions

**RULE** [cloze.rs]
- Syntax: `{{c1::answer}}`, `{{c1::answer::hint}}`, multiple ordinals `{{c1,2::x}}`, **nesting** allowed: `{{c1::outer {{c2::inner}} text}}`.
- Card *n* front: active cloze n → `<span class="cloze" data-cloze="<escaped answer>" data-ordinal="n">[...]</span>` (or `[hint]`); other clozes show their text inside `<span class="cloze-inactive" data-ordinal="m">`.
- Back: active cloze shows the answer in `<span class="cloze" data-ordinal="n">`.
- `cloze-only` renders only the active cloze answers (used by type-in).
- MathJax inside clozes is handled specially so `\(…\)` survives.
- Image occlusion reuses cloze syntax: `{{c1::image-occlusion:rect:left=.2:top=.3:width=.2:height=.1:oi=1}}` (shapes: rect, ellipse, polygon, text).

---

## 14. Card rendering environment

**NOTE.** Anki renders the card as HTML inside a web view with:
- `<body class="card card1 [nightMode night_mode] [mac|win|linux] …">` around a bare `<div id="qa" dir="auto">`; the note type CSS applies to `.card`, which is the body only, so a note's `.card` padding and max-width apply once (checked 2026-12-06, CARD-QA-CLASS: `tools/parity/anki-ref/qt/aqt/reviewer.py:338` writes `<div id="qa" dir="auto"></div>`; `:393-397` passes `theme_manager.body_classes_for_card_ord(c.ord)` to `_showQuestion`, and `ts/reviewer/index.ts:238-241` sets it as `document.body.className`). Night mode also puts `night-mode` on `<html>` (`qt/aqt/webview.py:738-752`, `:1003-1008`). Jade's card frame does the same.
- **RULE (styles under every card, CARD-BASE-CSS; `tools/parity/anki-ref/ts/reviewer/reviewer.scss`, `ts/routes/image-occlusion/review.scss`).** Before the note type's CSS, with the same selectors, so a deck wins ties: body margin 20 px and `overflow-wrap`, `img { max-width: 100% }`, `hr`, `li`, `pre`, `button`, `.replay-button` (40 px icon), `.drawing`, and the occlusion picture and canvas laid over each other in a container that the script gives the picture's `aspect-ratio` (`review.ts:142-149`). In night mode `body.nightMode` sets the background and text colour over a deck's `.card` (a deck's `.card.nightMode` still wins, and so do `--card-bg`/`--card-fg`, the names Jade's stock CSS sets in its own night block), and LaTeX images and drawings are inverted. Jade: `app/src/card-frame/frame.html`. **Differences on purpose:** no `95vh` limits (Jade's frame is as tall as its content, so a tall picture is shown at card width and Study scrolls); the night colours are the app's card colours; an `inline-block` occlusion container (Jade's own note type) keeps the picture's own size; a table or code line that would be cut off at the card's edge scrolls sideways.
- `[sound:file.mp3]` tags are pulled out of the HTML into an **audio playlist**, replaced by replay buttons; autoplay unless disabled.
- **Unclosed openers (MEDIA-NAMES).** Tags, comments, `<style>`/`<script>` blocks, `[sound:…]`/`[anki:tts]` and LaTeX tags are found by scanners that give the same result as the patterns they replace, Anki's for HTML and LaTeX (compared over every short combination of openers and closers), but once a closer of a kind is missing its later openers are not searched again, so render time grows with the size of the field. The cloze parser does the same for MathJax delimiters. The patterns read to the end of the field for each one.
- **Media tags (CORE-HARDEN-B).** `text/spans.rs` `media_tag_spans` finds exactly what Anki's `HTML_MEDIA_TAGS` (`rslib/src/text.rs:107`) finds, in one pass whatever the quotes. In that pattern a space inside `[^ >]` means nothing (verbose mode), so an unquoted value may begin with a space. **Deviation:** for the LaTeX pictures of a field with cloze numbers, Jade reads both sides of every number as Anki does, up to 32 MiB; past that it reads the field as written.
- MathJax (`\(…\)`, `\[…\]`) and LaTeX (`[latex]…[/latex]` → pre-rendered images in media) are supported.
- **LaTeX images (checked against `tools/parity/anki-ref/rslib/src/latex.rs`):** extraction, the `latex-<sha1>.png|svg` name (sha1 of the HTML-stripped, `<br>`/`<div>`-to-newline text, before the header and footer are added; cloze fields are expanded first) and the `<img class=latex alt=… src=…>` link are rslib behaviour, and Media Check treats `latex-*` files as referenced (`rslib/src/media/check.rs:450-451`, `:602-604`). rslib has the `RenderLatex` bool key (`rslib/src/config/bool.rs:28`) but not the generator. **Anki's Python layer (`tools/parity/anki-ref/pylib/anki/latex.py`, verified 2026-12-03):** images are generated at render time through the `card_did_render` hook (`latex.py:68`, `:178-179`), only when the switch is on, and it is off by default (`latex.py:104-111`); Anki has no forbidden-command list; its program arguments are at `latex.py:19-36`. Jade's command list and arguments are Jade's own (P12.04, LATEX-GEN-a).
  Jade generates images only on request (the UI calls `notes_generate_latex` after an add or save and from the missing-image hint), never inside card rendering, and only when `latexGenerationEnabled` is true (default false). It also refuses `\input`, `\include`, `\openin`, `\openout`, `\read`, `\readline` and `\write` in the note type's header and footer, which Anki does not check.
  **The forbidden-command check is a first filter, not the protection** (LATEX-GEN-a R1): TeX can build any command name without writing it (`\csname`, `^^5c` notation, catcode changes, `\scantokens`), so Jade refuses `\openin`, `\read`, `\csname`, `\scantokens`, `\InputIfFileExists`, `\makeatletter`, `\@input`-style names and `^^` in expressions, and no longer strips `\includegraphics` before matching. What stands between a shared deck and the TeX run is the containment in `latex/process.rs`: generation runs only for a recognised pdfTeX-based TeX Live whose release is inside the checked range (2024 to 2025; releases before 2024 are refused because their read restriction is not known to hold for every name, LATEX-GEN-a-FOLLOW) on a non-Windows system (the `latex --version` banner must name pdfTeX: a LuaTeX-based `latex` prints a TeX Live year too, and LuaTeX before 1.17.0 has CVE-2023-32700 and CVE-2023-32668, per the security researcher's reading of public documentation, unverified here; MiKTeX, an unknown or failed `latex --version`, an old release, a release newer than 2025 and Windows are refused with a typed `Conflict` and nothing is spawned; the newer ones because, from TeX Live 2026 on, `openin_any` has no effect and a deck's LaTeX could read any file the user can read, per the researcher's reading of kpathsea 6.4.2, owner decision A-LATEX-TL-NEW, lifted by the OS-level file sandbox LATEX-SANDBOX), with `-cnf-line` limits, `-no-shell-escape`, `-no-parse-first-line`, `-no-mktex` and `openin_any=p`/`openout_any=p`/`shell_escape=f`, `MKTEXPK`/`MKTEXTFM`/`MKTEXMF=0` in a cleared environment (a font with no pre-built metrics will not render), converter argument lists that keep PostScript specials away from Ghostscript (`dvipng --nogs --norawps -M --strict`, `dvisvgm --no-specials=ps,pdf,dvisvgm,html,em,tpic --no-mktexmf`; converter inputs named by the document are not yet confined, tracked by LATEX-SANDBOX; `\special` is also refused in expressions and, except `papersize`, in headers, as a bypassable first filter), a filtered `PATH`, a private work folder, a killed process group on timeout, size cap and cancel, and validated output. **Not verified:** every TeX Live behaviour here (the `--version` text, `-cnf-line`, the `p` semantics, the year range, the converter option names) comes from memory or from the security researcher's reading of public documentation, and no TeX program was run; the owner's manual check M1 settles it before the UI step ships.
  - Anki 26.09.4 has **no LaTeX command filter**: `pylib/anki/latex.py:121-162` writes `tmp.tex` and runs `latex -interaction=nonstopmode`; its only guard is that generation is off by default (`RENDER_LATEX`, `latex.py:104-111`; `rslib/src/config/bool.rs:58-74`). Jade's command filter and runner containment are Jade's own extra protection, not Anki behaviour (verified 2026-12-03, ANKI-REF-LATEX-PY).
- **Cards can contain JavaScript**, and Anki runs it. Shared decks rely on this. The clone must run card scripts **inside a sandboxed iframe** with a strict CSP and no access to the app's IPC (§ security in `ARCHITECTURE.md`).
- Type-in answer: on reveal, the typed text is compared with the expected answer and shown as a coloured diff (`typeGood`, `typeBad`, `typeMissed` classes).
  - **RULE (which field, `qt/aqt/reviewer.py:706-798`; Jade: `template/card.rs`, tests `typed_answer_tests.rs`, STUDY-WIRE A1).** The **first** `[[type:…]]` on the question decides for the whole card: every placeholder on the question becomes its box, and every placeholder on the answer (also through `{{FrontSide}}`) becomes its result, in that field's font and size. No type field on the question, or an empty field (`""` exactly; `<br>` is not empty): placeholders are removed. Unknown field: the question shows a warning, the answer nothing.
  - **RULE (result, `rslib/src/typeanswer.rs:31-131`).** Right: `<code id=typeans><span class=typeGood>…</span></code>`. Nothing typed: the expected text with no class. Otherwise the typed line, `<br><span id=typearrow>&darr;</span><br>`, the expected line. The typed line has one `-` per left-out character, but only where nothing was typed instead (an insertion, not a replacement). A run starting with a combining mark gets a no-break space before it (not on the `nc` expected line). Text is escaped with `htmlescape::encode_minimal`.
  - **RULE (matcher; the `difflib` crate 0.4.0, whose path is in the 26.09.4 `_rsbridge.so`).** Python's `SequenceMatcher`, except when the expected text has 200 characters or more: Python then ignores popular characters (more than `len / 100 + 1` occurrences), the crate looks up *only* those, and other characters match only next to a looked-up one. Jade: `typeanswer.rs` `opcodes`; `typed_answer_anki.tsv` holds results of the real backend (TYPED-PARITY).
  - **RULE (question box, reviewer.py:743-750).** Every placeholder on the question becomes a text input inside `<center>` with the type field's `font-family` and `font-size` (TYPED-PARITY). Jade leaves out Anki's line breaks around it, so browser cells get no extra spaces.
  - **RULE (separator, reviewer.py:758-793).** When the answer has both a placeholder and the exact text `<hr id=answer>`, every such separator is removed and one is put right before the comparison. Without a placeholder nothing moves.
  - **RULE (order).** LaTeX links are made before the placeholders are replaced (Anki: `card_did_render`, then `typeAnsFilter`), so LaTeX in a type field is compared as written (`[$]x[/$]`).
  - **Jade writes the choice into the answer HTML** as `<code id="typeans" data-expected="…" [data-nc] [data-ci] data-font="…" data-size="…"></code>`; `render_typed_answer(answer_html, typed)` replaces it with the result. Differences on purpose are in "Parity departures".
  - RULE (`nc`, rslib typeanswer.rs:198-240): both sides are NFKD (so `ﬁ`, full/half-width forms match their plain forms) and compared on base characters; typed marks are dropped, also from display; each expected mark joins the previous character for display, and a leading orphan expected mark is dropped. There is no replacement map (unlike search's `without_combining`), so `Ł`/`ø` do not match `L`/`o`. Jade: `template/typeanswer.rs` `units`/`typed_units`, test `card_tests.rs` `nc_matches_anki_non_combining` (TYPEANS-NC-ALIGN).
- **RULE (empty cards, `rslib/src/template.rs:600-672`, RENDER-EMPTY-FRONT-MSG).** After rendering the question, Anki checks whether the card is empty, with the render field map (note fields, the special fields they don't shadow, and the card's `c<ord>` = "1"; a value is empty per `field_is_empty`):
  - **Cloze note type:** if `ord + 1` is in no value of that map (`cloze_is_empty`, line 670; ordinal 0 never counts), the card is empty and shows `card-template-rendering-missing-cloze` ("Missing cloze {N}…"). This runs in the browser too.
  - **Normal note type, not browser:** if the front template reaches no non-empty field (`renders_with_fields`: literal text never counts, conditionals are followed, special fields count), the card is empty and shows `card-template-rendering-empty-front`.
  - A template error returns the error instead (no check). An empty card gets no answer render: Anki appends the message to the question and uses it as the whole answer, with `is_empty: true`.
  - Jade: `RenderedCard.empty` (`emptyFront` / `missingCloze { number }`, CCR-EMPTY-CARD); the question HTML is as rendered, `answerHtml` is empty with no answer audio, and the card frame adds the localised message on both sides (RENDER-EMPTY-FRONT-MSG-b). **Difference:** Anki's message has a "More info" link to its manual; Jade shows a hint line and no link (A-SCOPE-NONCOMMERCIAL item 2; no manual yet). **Gap:** Anki's browser table renders with `browser = true`, so a missing-cloze card's Question column shows the message text; Jade's column stays blank (core has no i18n; recorded in OPEN_QUESTIONS, master answer 4 of RENDER-EMPTY-FRONT-MSG).
- **RULE (card layout preview fills blank fields, `rslib/src/notetype/render.rs:73-80, 196-209`).** `render_uncommitted_card(fill_empty = true)` replaces each blank field (per `field_is_empty`) with `(FieldName)`, or with `card-templates-sample-cloze` ("This is a {{c1::sample}} cloze deletion.") when the card's front template uses the field with the `cloze` filter; nothing is filled if that front doesn't parse. Anki's add-screen/editor/card-layout previews pass `fill_empty` through `RenderUncommittedCard` (rslib card_rendering/service.rs:98-122, proto card_rendering.proto:107). Jade: `render_notetype_preview` (note type manager live preview) always fills; `render_note_preview` fills when `RenderOptions.fillEmpty` is true (default false, CCR-EMPTY-CARD); saved cards never fill. The sample text is English (core has no i18n). Also from `add_special_fields` (notetype/render.rs:173-176): `{{Deck}}`/`{{Subdeck}}` of a missing deck render `(Deck)`, which Jade matches on all three render paths.

---

## 15. Media

- Files live in a flat folder `collection.media/` next to the collection; **filenames are unique keys**, referenced from field HTML (`<img src="x.jpg">`, `[sound:x.mp3]`, CSS `url()`, `<object>`/`<source>`).
- Names are NFC-normalised, stripped of path separators/illegal characters and length-limited; on conflict with different content, `-<40-hex SHA-1 of the data>` is appended to the file stem, which is first cut (and the extension to 10 bytes) so the result fits in 120 bytes (`add_hash_suffix_to_file_stem`, `rslib/src/media/files.rs:212-218, 243-264`).
- **RULE (normaliser, `rslib/src/media/files.rs:32-47, 74-125, 221-283`)**, applied by Jade's `media::files::normalize_filename` to every name (add, import, restore, sync, Check Media): NFC; remove ASCII controls and `< > : " / ? * \ |` (Anki also removes `[ ] ^` and unassigned code points and turns NBSP into a space: a **deviation**, Jade keeps them, see below); a name that **starts** with `CON|PRN|AUX|NUL|COM1-9|LPT1-9` (any case) followed by `.` or the end gets `_` after the device word (`con.png` → `con_.png`, `con..png` → `con_..png`, `con.tar.gz` → `con_.tar.gz`; `con .png` and `console.txt` are kept); a name ending in a space or `.` gets `_` appended (`...` → `..._`, nothing is trimmed); a name over 120 bytes keeps ≤ 10 bytes of extension and `120 - ext - 2` bytes of stem, then the trailing-character rule again. The rule is the same on every OS. **Deviations:** Jade keeps `[ ] ^`, NBSP and unassigned code points (`a[1].png`, `x^2.png` and `a`+NBSP+`b.png` are kept where Anki gives `a1.png`, `x2.png`, `a b.png`; pinned by `media_name_parity_tests::jade_keeps_brackets_caret_and_nbsp_where_anki_changes_them`), and refuses a name that is empty, `.` or `..` after the removal (§18 row). Package media names must also be one plain path component (`filename_is_safe`, `rslib/io/src/lib.rs:313-321`).
- **Windows device names (Jade, A-COLPKG-MEDIA-ANKI-NAMES).** Windows 10 / Server 2022 read `con .png` (device word, spaces, `.`) as the console; Windows 11 / Server 2025 read it as a file. Jade asks the OS (`std::path::absolute` → `\\.\`, nothing opened) before a media file is read or written: a device name is stored as the fallback (`con_.png`: `_` after the device word, its trailing spaces dropped), `<fallback stem>-<sha1>` (cut to fit as Anki's `add_hash_suffix_to_file_stem`, `rslib/src/media/files.rs:212-218, 243-264`; **deviation:** Jade never ends it in a space or dot, so a name with no extension gets no trailing `.` and an extension that ends in spaces once cut to 10 bytes, `abcdefghi jk` → `abcdefghi `, loses them; Anki keeps both) if that name is taken by another package entry (compared case-folded, as NTFS) or by different bytes on disk, and refused if still a device; `media_file_path` refuses a device path. On a `.colpkg` restore the notes' whole media references follow the new name (mtime now, usn -1, sort field and checksum recomputed).
- **RULE (files the user adds, MEDIA-NAMES).** A file picked, pasted, dropped or recorded (`media_add_file` → `Collection::add_user_media_file`) is named as Anki names it: `[ ] ^` are removed and NBSP becomes a space before the normaliser above (`song[1].mp3` → `song1.mp3`; `rslib/src/media/files.rs:74-81, 105-113`). `[sound:…]` is read up to the first `]` and entity decoding turns `&nbsp;` into a space, so a tag could not name such a file. The lenient deviation above is for files that already have a name in notes: packages, restore, sync and Check Media. Unassigned code points are kept in both.
- **RULE (media paths on a shown card, `rslib/src/text.rs:530-600` `encode_iri_paths`; `qt/aqt/main.py:640-643`, `reviewer.py:394`).** Fields hold the plain name, so before card HTML goes to a web view the `src`/`data` values of `img`, `audio`, `video`, `object` and `source` get their controls, space, `" < > `` ` `` #` percent-encoded; `http(s)://` values, non-ASCII and existing `%20` stay. Jade: `text::encode_media_paths`, applied by the three public render functions, so Study, the previews, the browser and Insights share it; browser cells use the plain names. A `%` is never encoded: the pass also runs over card scripts that build tags, where it is an operator; web views leave a `%` that starts no escape in the URL (`50%.png`) and Jade's media protocol reads it as written. A name that ends in `src` or `data` as a word (`data-src`, which a script may read) counts when it is the first such attribute of the tag, as in Anki's `\b(?:src|data)\b=`. **Deviations:** the `#` of a character reference (`&#39;`) is left alone, the tag's own `src`/`data` is encoded also after a `data-src`, and only the value changes, where Anki also replaces the same text elsewhere in the tag (`alt`). As in Anki, a file whose real name holds an escape (`a%20b.png`) is asked for as `a b.png`.
- Rewriting references after a rename (`.apkg` import, the `.colpkg` fallback and Check Media all use `text::rewrite_media_refs`; Anki `replace_media_refs`, `rslib/src/text.rs:315-338`) changes only whole references: `con .png` → `con_.png` leaves `falcon .png` and plain text alone. The work is linear in the field: one scan, a check inside each reference's own match (at most 8 occurrences of the name per written form; a name hidden behind more entity padding than that, such as `&#xa0;`, is not rewritten), one confirming scan that also checks where each reference sits. Edits are applied in field order (a `url()` inside an `<img style>` comes before the tag's `src`). If a new name would change how a neighbouring reference reads (a `]` closing an earlier `[sound:`), only that rename is dropped and the rest are checked again (Check Media has already copied the files to their new names; it keeps any original a field still names and removes the copy if nothing was rewritten to it and nothing else names it); a clash no edit touches leaves the field unchanged. A reference written with entities other than `&amp; &lt; &gt; &quot;` (`&#99;on .png`) is not rewritten.
- Media sync with a name the normaliser no longer accepts (`con.tar.gz`, synced before Jade took Anki's rules): the scan ignores the file, so its tracked entry goes to the server as a deletion, sent by name without opening the file (Anki `gather_zip_data_for_upload`, `rslib/src/sync/media/upload.rs:36-73`); Check Media then renames the file and the new name syncs as an addition. A tracked addition under such a name is dropped from tracking (`:75-81`); any other failure to reach a file is an error and the entry stays. A batch whose entries were all dropped is not sent (Anki retries with the next batch, `rslib/src/sync/media/syncer.rs:193-211`).
- Reference extraction [text.rs `extract_media_refs`]: Anki matches `<img|audio|video|object|source>` `src`/`data` attributes and `[sound:…]` tags, entity-decoding the names; Check Media skips `http(s)://` names. Anki does **not** look at CSS `url()` in fields (only `_`-prefixed `url()`/`@import` in templates/CSS). Jade also counts field `url()` references and skips `//…` and `data:` URLs, so a file used only from an inline style is not reported as unused.
- Browser cells use `html_to_text_line(html, preserve_media_filenames = true)`: `<br>`, `<div>` and `\n` → space, `[[type:…]]` dropped, `[sound:x]` → `x`, then the stripper above, then trim.
- Files whose names start with `_` are "deck assets" (fonts, scripts) referenced only from templates/CSS; *Check Media* never reports them as unused.
- **Check Media**: scans all fields (and templates for `_` files) to report missing and unused files, and normalises bad names. A field's LaTeX pictures count as references (`rslib/src/media/check.rs:450-451, 602-609`): one on disk is used, one never drawn is missing. In a field with clozes, the names come from the question side and the answer side of every cloze number (`expand_clozes_to_reveal_latex`, `rslib/src/cloze.rs:434-446`), so `[latex]a {{c1::b::h}} c[/latex]` uses the pictures of `a [h] c` and `a b c`. **Deviation:** for a field with `{{c` but no numbered cloze (`[latex]\frac{{c}}{d}[/latex]`) Anki finds no name and lists the picture as unused; Jade reads the field as it is. Where the folder ignores case, `Cat.JPG` in a note uses `cat.jpg` (`References::Insensitive`, `:66-113`); Anki probes the folder by writing two test files, Jade asks whether the folder opens the note's spelling. **Deviation (MEDIA-CHECK-ATOMIC):** Anki removes each badly named file before the note pass and commits the reference rewrites afterwards (`rslib/src/media/check.rs:133-135`, `normalize_file` `:329-352` removes at `:347`, notes `:424-461`), so a crash, cancel or error in between leaves notes pointing at deleted files. Jade copies each file to its new name, reads the notes and commits the rewrites in one transaction (which clears undo when a note is rewritten or a file that was there before the check will be removed, even if no note changes, so undoing an earlier note delete can't bring back a note naming a removed file; a check whose renames were all declined keeps undo), then removes an original only if no field, or for `_` files no template or CSS, still names it byte for byte (a rewrite declined above keeps the old name), its bytes are unchanged since the copy, and the new name is its own directory entry. A new name the folder doesn't list was opened as an entry that already held the same bytes: first, another well-named file with those bytes whose name matches after NFC and case folding (`ab.png` for `Ab.png` on a case-insensitive folder; NFC `Café.png` for the NFC name of an NFD `café.png` on NTFS, which folds case but keeps forms apart), whose real name the notes are then rewritten to; else the original itself, when NFC of its name is the new name byte for byte (APFS shows an NFD name and its NFC form as one file; the normaliser never changes case); with neither the file keeps its name. An original that changed during the check or can't be removed (locked) stays and is listed as unused; the check still returns its report. Every reference resolves to a file at every instant; a stopped check leaves originals and copies that the next check reuses (same content, same name) and cleans up. **Deviations in the report:** a rename whose every reference was declined (and any rename of a `_` file a template names: templates are not rewritten) is left out of `renamed` (also when another note names the new name directly; that copy then stays), the original keeps its name and its copy is removed if nothing uses it and it still holds the original's bytes, also a copy a stopped check left (a file already there under the new name with those bytes is removed too: its content lives on under the old name), where Anki renames, reports it and leaves the old reference dangling (it never rewrites templates, and does not read `url()` in fields); a case-variant rename reports the other file's name, where Anki reports the new spelling (`(A:b.png, Ab.png)`, `normalize_file` `:329-351`); a bad name that normalises to a Jade write temporary (`x.athena-tmp:` → `x.athena-tmp`, a name every listing hides) keeps its name, where Anki renames it. Otherwise, without a stop, the report matches Anki's.
- Anki tracks media changes in a separate small database for media sync.

---

## 16. Search language

**RULE** [search/parser.rs → sqlwriter.rs]. Searches compile to SQL. Implicit AND between terms; `or`, `-` (negate), parentheses, quotes `"a b"`, wildcards `*` (any) and `_` (one char), escapes `\`.

| Term | Matches |
|---|---|
| `dog` | any field contains "dog" (case-insensitive, HTML ignored) |
| `field:value`, `front:*dog*`, `field:` (empty) | field-specific (wildcards; a key that isn't a known keyword is treated as a field name) |
| `deck:Name` (`deck:Name::*`, `deck:filtered`) | deck incl. children |
| `note:Type`, `card:1` / `card:Reverse` | note type; template by ord or name |
| `tag:x`, `tag:x::*`, `tag:none` | tags (hierarchical) |
| `is:new / learn / review / due / suspended / buried / buried-manually / buried-sibling` | state |
| `flag:0..7` | flag |
| `prop:ivl>=10`, `prop:due=1`, `prop:reps`, `prop:lapses`, `prop:ease`, `prop:pos`, `prop:s`, `prop:d`, `prop:r` | numeric properties |
| `added:7`, `edited:n`, `rated:n[:ease]`, `introduced:n`, `resched:n` | relative day ranges |
| `nid:`, `cid:`, `did:`, `mid:` | id lists |
| `re:` | regex; `nc:` ignore combining characters; `w:` word boundary; `sc:` strip clozes |
| `dupe:ntid,text` | duplicates |
| `preset:Name` | decks using a preset |
| `has-cd:key` | custom data present |

The Browser's search bar, filtered decks, and FSRS's preset search all use this one engine.

**States and card values (`rslib/src/search/sqlwriter.rs:398-405, 436-447, 460-497`; BROWSER-SORT).**
- `is:new`, `is:learn` and `is:review` read the card **type** (New; Learn or Relearn; Review or Relearn), so a suspended or buried card keeps its state. `is:suspended` and `is:buried` read the queue.
- `is:due` compares the **current** `due`, also in a filtered deck, where a card gathered ahead has a negative due and so is due. `prop:due` and `prop:pos` compare the original one (`odue` when it is not 0).
- `prop:r` is **false** for a new card, so `-prop:r<0.9` keeps new cards. A studied card with no memory state is `NULL` and matches neither.

**RULE (NFC, `rslib/src/search/sqlwriter.rs:118-184`).** Each term's text is NFC-normalised before it is matched, so `cafe` + U+0301 finds the stored `café`. Always (`norm()`): the field name, `card:` name, `deck:`, `note:` and `tag:` (incl. `tag:re:`). When "normalise note text" is on (`norm_note()`): unqualified text, the field value, `dupe:`, `re:`, `nc:`, `sc:` and `w:`. Not normalised: `preset:`, id lists, `prop:`, `has-cd:`. Only the search is normalised: a name stored decomposed behind the save path's back (raw SQL) is found by neither spelling. **Jade note (SEARCH-NFC-DECK-NOTE):** Jade has no "normalise note text" setting and always saves NFC, so `norm_note()` is always on (Anki's default, `rslib/src/config/bool.rs:71`); a collection imported with the setting off can hold decomposed field text that a decomposed search no longer finds. Tests: `search/nfc_tests.rs`.

**RULE (ignore accents, `rslib/src/search/sqlwriter.rs:133-156, 949-955`; `text.rs:405-450`).** The preference `ignoreAccentsInSearch` (`BoolKey::IgnoreAccentsInSearch`, default false; a missing or non-boolean value reads false) makes unqualified text, `sc:` and `w:` compare with combining marks stripped from both the term and the note text (Anki wraps `n.sfld`/`n.flds` in `process_text(…, NoCombining)`). `re:`, `field:` (including `field:re:`), `tag:` and `dupe:` are unchanged; `nc:` always strips. Stripping is Anki's `without_combining`: NFKD, drop combining marks, **no** recomposition, then a fixed replacement map for letters with no decomposition (`€ Æ Ð Ø Þ ß æ ð ø þ Đ đ Ħ ħ ı ĸ Ł ł Ŋ ŋ Œ œ Ŧ ŧ Ə ǝ ɑ` → `E AE D O TH s ae d o th D d H h i k L l N n OE oe T t E e a`; note `ß` → a single `s`). NFKD also folds compatibility forms (`ﬁ` → `fi`). So with the setting on, `cafe`, `café`, `CAFÉ` and `lodz` find `café`/`Łódź`, while `re:cafe` and `tag:cafe` still do not. **Jade note (SEARCH-IGNORE-ACCENTS):** the SQL function is `strip_combining` (`search/sqlfuncs.rs`); an ASCII term stays on `LIKE` (`strip_combining(cast(n.sfld as text)) LIKE ? OR strip_combining(n.flds) LIKE ?`), a non-ASCII one uses `regexp(?, strip_combining(n.flds))`. Jade's `sc:` does not add Anki's cloze-note-types-only clause (unchanged by this step). The setting is read once per query. Tests: `search/ignore_accents_tests.rs`.
**`sc:` and `nc:` (SEARCH-SC-CLOZE-ONLY, `rslib/src/search/sqlwriter.rs:149-156, 231-241, 243-252, 292-296`).** Both match like unqualified text: the sort field OR the fields, each with clozes stripped (`sc:`) or combining marks removed (`nc:`). `sc:` also limits the search to cloze note types. **Jade difference:** with no cloze note type, Anki writes an empty `()` (invalid SQL, the search fails); Jade writes `false` (no rows).
**Excluded fields (SEARCH-EXCLUDED-FIELDS-a, `rslib/src/search/sqlwriter.rs:254-290, 792-822`).** Fields with `excludeFromSearch` are skipped by unqualified text, `nc:` and `sc:`. Each partly excluded note type gets a positional `flds LIKE` per run of included fields, plus `sfld` unless the sort field is excluded; note types with every field excluded are left out. Non-ASCII text matches the sort field too. With no note type left, Anki writes `()` (invalid SQL); Jade writes `false`. Jade adds a plain `flds LIKE` prefilter before the positional patterns (same rows, faster).
**Excluded fields in `re:`/`w:` (SEARCH-EXCLUDED-FIELDS-b, `rslib/src/search/sqlwriter.rs:825-850, 910-946`; `rslib/src/storage/sqlite.rs:184-206`).** `re:` and `w:` skip fields with `excludeFromSearch`. Each partly excluded note type matches its included fields one by one through `regexp_fields(re, flds, ord…)`, so a pattern can't span an excluded field and `^`/`$` anchor per field. Types with no exclusion still match the whole `flds`, so a pattern can span fields as before. There is no sort-field term, and fully excluded types are left out. With no type left, Anki writes `regexp_fields(…, )` (invalid SQL); Jade writes `false`.


---

## 17. The Browser

Two modes: **cards** (one row per card) or **notes** (one row per note). Configurable columns: sort field, question, answer, deck, due, interval, ease/difficulty, stability, retrievability, reps, lapses, created, modified (card/note), note type, template, tags, position. Sorting is pushed into SQL (Anki keeps per-column ORDER BY snippets). Bulk operations on the selection: change deck, change note type (field/template mapping), set due date (`0`, `1-7`, `5!` to also set interval; see below), forget/reset, reposition new cards, suspend/bury, flag, add/remove/clear tags, find & replace (optionally regex, per field), find duplicates, export selection, delete notes, toggle mark, card info. A side panel shows the editor for the current note and a preview.

**Set due date** (SCHED-ANSWER; `rslib/src/scheduler/reviews.rs:24-86`; verified with real Anki 26.09.4, `manual_ops.json` `set_due_date_*/fsrs_*`). The card becomes a review card due that many days from today; its interval depends on whether **FSRS is on**, not on what the card stores. Off: review and relearning cards keep their interval unless `!` is given, others get the days typed, at least 1. On: a card in the new queue or with interval 0 gets interval **0** (however often it is moved), so its first answer starts from the initial stability (§8.3) and not from the days typed; a card with a last-review time gets days since then + days typed (`:44-47`, read in the source, not in the fixture); any other card's interval moves by as much as its due date. `!` makes no difference with FSRS on, and there is no minimum of 1.

**Verified against anki 26.09.4 (BROWSER-DUE-PARITY): the Due column** (`rslib/src/browser_table.rs:91-123`, `:507-522`, `:557-565`; `rslib/src/timestamp.rs:47-51`; `rslib/src/search/mod.rs:367`, `:430`).
- **Cards mode**, first match wins: a card in a filtered deck (`odid != 0`) shows "(filtered)"; a card whose type **or** queue is New shows "New #`due`"; a card with a `due_time` shows its date; anything else is empty. The text is wrapped in parentheses when `queue < 0` (suspended, sched-buried or user-buried; `:517-518` `if self.cards[0].is_undue_queue() { format!("({due})") }`), for every kind that reaches the end: "(New #n)", "(2024-03-10)" and, because the filtered text already has its own pair, "((filtered))" (a card keeps its filtered deck when suspended or buried, `rslib/src/scheduler/bury_and_suspend.rs:85-115` only sets `queue`). Only the empty case is never wrapped. Jade carries this as `hidden` on `CellValue::New`, `Filtered` and `Due` (BROWSER-DUE-HIDDEN-NEW, CCR-BROWSER-HIDDEN-1) and shows the same strings, "((filtered))" included (master, 2026-12-05: parity wins).
- **`due_time`**: the learn queue (1) gives `due` as a timestamp. A day-based due (`type != New` and `due <= 365000`, or queue DayLearn/Review, or type Review with `queue < 0`) gives `now + (due - days_elapsed) * 86400`, **not** the start of that study day. Anything else (a suspended or buried learning/relearning card, whose due is a timestamp) has none, so the cell is empty. The date is `%Y-%m-%d` in the local zone at that instant. Between local midnight and the rollover hour, and on rollover-0 DST days, this differs from the study day's start date; Jade follows Anki.
- **Notes mode**: the earliest `due_time` over the note's cards that are not filtered, not new (type or queue) and not suspended/buried, learn-queue cards included; no parentheses; empty when no card qualifies.
- **Sort**: cards mode orders by `CASE WHEN due > 1000000000 OR type = New THEN due ELSE (due - today) * 86400 + now END` (one timeline, new positions first); notes mode by the MIN of the same expression over cards with `odid = 0`, `type != 0`, `queue > 0`.
- **Notes with no due card, descending:** Anki sorts notes by Due with `(select pos from sort_order where nid = n.id) asc` (`tools/parity/anki-ref/rslib/src/search/mod.rs:401`), where `sort_order` is filled by `note_due_order.sql` (`mod.rs:431`) and holds only the notes with a due card. DESC is the same text with ` asc` replaced by ` desc` (`mod.rs:348-349`), so every note with no due card has the key `NULL`, and Anki gives no tie-break between them: their order is whatever SQLite's sorter leaves. On the bundled SQLite, a literal port of that query lists them last, in **ascending** note id order, not reversed. Jade's DESC tie-break `CASE WHEN key IS NULL THEN -n.id ELSE n.id END` reproduces that (NOTES-DUE-SORT-EXACT). This was checked against the port on the bundled SQLite only, not in Anki itself, and another SQLite build could order these ties differently.
- **The other card-value columns** (`rslib/src/search/mod.rs:355-433`, BROWSER-SORT) sort by what the cell shows. Cards mode: Stability and Difficulty by the stored value, Retrievability by `extract_fsrs_retrievability` now (`:381-388`). Notes mode, over **all** the note's cards: Reps and Lapses by the sum, Interval by the average over types 2 and 3, Ease by the average over type != 0, Card Modified by the latest, Cards by the count, Deck by the number of decks and then by the deck's name (of several decks Anki takes any, Jade the first by name) (`note_decks_order.sql`, `note_reps_order.sql`, `note_lapses_order.sql`, `note_interval_order.sql`, `note_ease_order.sql`, `card_mod_order.sql`, `note_cards_order.sql`). A note with no such card has the key `NULL`, in the order described above for Due. The notes-mode interval cell averages the same cards and is empty when there are none (`rslib/src/browser_table.rs:585-608`).
- **Jade's Ease column** is Anki's Ease and Difficulty in one: with FSRS on it shows the difficulty and sorts as Anki's Difficulty column (cards without one first ascending), otherwise as Anki's Ease. In notes mode Anki can't sort by Stability, Difficulty or Retrievability (`browser_table.rs:237-243`); Jade shows their average over the studied cards there and sorts by it.
- **Where Jade differs (on purpose):** a learn-queue card in cards mode shows Jade's Learning marker instead of the date (owner, 2026-12-05; queue 1 is never undue, so it is never wrapped). The Due sort uses Anki's key in both modes (BROWSER-DUE-SORT-PARITY), including a filtered card sorting by its raw `c.due` and a note with no qualifying card sorting first ascending and last descending. Jade adds the card or note id as the tie-break, because Anki leaves ties to SQLite's sorter. For notes with no due card under DESC, that tie-break is the ascending id order the port gives on the bundled SQLite (previous bullet). Notes mode takes the MIN over all the note's cards, as Anki does (NOTES-DUE-SORT-EXACT): for a search that filters cards, Jade groups every card of each note that has a matching card, so the key also reads the cards the search did not match. A count picks the form, and both forms give the same rows:
  - A dense search (at least 3/5 of all cards) groups every card and matches in `HAVING`.
  - A sparser one first finds the notes with a matching card (`c.nid IN (SELECT …)`), which keeps the search's index.
  - The threshold comes from the `browser_first_page` bench, and the source is in `sqlwriter.rs` `DENSE_NUM`.
- **`now` is read once per query**, so as in Anki a learning card can move one place between two queries a few seconds apart.

---

## 18. Filtered decks and Custom Study

- A filtered deck has 1–2 search terms, each with a limit and an order (oldest reviewed, random, intervals asc/desc, lapses, added, due, reverse added, retrievability asc/desc, relative overdueness).
- **Building** moves matching cards in: `odid = home deck`, `odue = original due`, `did = filtered deck`. Excluded: suspended, buried, cards already in another filtered deck.
- **Reschedule = on**: answers count normally (early reviews use §6.5).
- **Reschedule = off** ("preview"): answers do not change scheduling; Again/Hard/Good use preview delays in seconds (`preview_again_secs` / `preview_hard_secs` / `preview_good_secs`, 0 = return card to home deck immediately); cards use queue 4.
- **Emptying** restores `did = odid`, `due = odue`, clears `odid/odue`.
- **Custom Study** is a wizard producing filtered decks or temporary limit bumps: increase today's new/review limit, review forgotten cards (last n days), review ahead, preview new cards, study by state or tag.

**Verified against anki 26.09.4 (P15.07, `filtered_custom_study` parity kind).**
- Cards that enter a filtered deck get `due = position` (from −100 000, one running counter across terms) only when their `due > 0`; reviews due today or overdue and new cards at position ≤ 0 keep their due (`odue` holds the same value). Intraday learning cards (`due` = epoch seconds) are replaced too.
- **Order "due"** (backend SQL): `CASE WHEN c.due > 1000000000 THEN c.due ELSE (c.due - today) * 86400 + now END, c.ord`. Learning cards and day dues are sorted on one time line (a learning card due in a minute sorts with, and before, a review due today; new positions count as day numbers). Ties beyond `ord` are unspecified; Jade adds `c.id`.
- Filtered **build via `rebuild_filtered_deck`** with a search matching nothing succeeds with count 0; only saving through the deck-options path (`add_or_update_filtered_deck`) fails with "No cards matched the provided search…".
- **Defaults of a new filtered deck:** name `Filtered Deck HH:MM` (local time; `+` is appended if taken), two terms: `<current deck> is:due` (100 cards, random) and `<current deck> is:new` (20 cards, due order), reschedule on, preview delays 60 s / 10 min / 0.
- **Limit bump** (`new_limit_delta` / `review_limit_delta`) changes **only the target deck**: ancestors and subdecks keep their counts. With "apply all parent limits" on, every ancestor's counters get the same change (`decks/stats.rs:46-69`), otherwise a used-up parent would still block the deck (QUEUE-ORDER; the P15.07 check ran with the option off). A positive delta is remembered as the deck's `extendNew` / `extendReview` default; a negative one is not.
- **RULE (CUSTOM-STUDY-DECK):** saving a filtered deck, and so building a Custom Study session, makes that deck the current one (`curDeck`) in the same undoable operation (`rslib/src/scheduler/filtered/mod.rs:179-184`); a build that matches nothing, a limit bump and a plain rebuild leave the current deck alone. There is one session deck: a filtered deck with its name is reused, a normal one refuses the request (`custom_study.rs`, `create_custom_study_deck`). Custom Study acts on a normal deck only: its defaults fail on a filtered one (`custom_study_defaults`, `deck.normal()?`; Jade adds `details.reason = "normalDeckRequired"`) and the congrats page has no link there (`CongratsPage.svelte:67`). While a filtered deck is current, new notes and a CSV file that names no deck get the deck from `defaults_for_adding`: the reviewed card's home deck if known, else Default (`rslib/src/adding.rs:53-71`, `csv/metadata.rs:222-229`).
- **Cram searches** (`Custom Study Session`, English name; import and restore must recognise it): the kind's own term(s) first, then `deck:<name>`, then tags: `is:new deck:D (tag:a OR tag:b) -tag:c`. Include tags are grouped only when there are two or more, exclude tags likewise (`(-tag:b -tag:c)`). Forgot `rated:N:1` (random, no reschedule), review ahead `prop:due<=N` (due order, reschedule), preview `is:new added:N` (added order, no reschedule), cram new `is:new` (added, reschedule), review `-is:new` (random, reschedule), all (random, no reschedule), due `is:due` (due, reschedule). A request that matches nothing is an error.

### 18.1 Parity departures (intentional, owner-approved)

Where Jade deliberately differs from Anki 26.09.4. Each is asserted by the parity replay (`crates/testkit/tests/parity/`) or a core test, never silently ignored. `.apkg` import and export stay compatible with Anki in every case (owner standing rule).

| Area | Anki | Jade | Why | Where checked |
|---|---|---|---|---|
| Negative elapsed time of a learning card (A-Q22) | `(now - answered_at) as u32` wraps: `elapsedSecs` ≈ 4 294 966 296 (~136 years) | clamps to 0 | a wrapped value gives a nonsense interval | `next_states` kind: `*learning_answered_in_future` scenarios record the Anki value and assert ours is 0; every other field must still equal Anki's |
| Stock note type CSS | Anki's plain `.card {font-family: arial; …}` | Jade's tokenised design CSS | app design (`notetype/stock.rs`) | `renders`: only the `.card {` rule's presence is checked; question/answer HTML must equal Anki's |
| Type-in answer widget | `[[type:Field]]` left in the rendered text, the frontend replaces it | core writes the input / expected-answer element (React never renders card text) | all rendering logic lives in core | `renders`: widgets are normalised back to `[[type:Back]]` before comparing |
| `{{type:ci:Field}}` (STUDY-WIRE A1) | no such modifier: `type:ci:` acts as plain `type` (rslib `template_filters.rs:35-40`) | ignores case; the typed line keeps the user's case, the expected line the field's | Jade's own extension | `typed_answer_tests.rs` `ci_ignores_case_and_shows_each_side_as_written` |
| `type` with several modifiers, e.g. `type:cloze:nc:` (STUDY-WIRE A1) | only `type:cloze:` and `type:nc:` alone are known; more modifiers act as plain `type` (`template_filters.rs:35-40`) | modifiers combine | what the template asks for | `render_tests.rs` |
| Saving a note in an open editor after it changed elsewhere (NOTE-BASE) | the whole note is written, so the last save wins and the other change is lost (`ts/routes/editor/NoteEditor.svelte:400-416`; `rslib/src/notes/mod.rs` `update_note_inner` compares nothing) | the editor sends what it last read or saved, and core saves only what was edited since: per field and per tag; in a field changed on both sides the editor's text wins (`notes/base.rs`) | an import or another window must not lose its work to an editor that is open (§3.2) | `notes/ops_tests.rs` (NOTE-BASE), `inspector-edit.test.tsx`, `edit-note.test.tsx` |
| Font name of a type field (TYPED-PARITY) | put into `style="font-family: '…'"` as it is (reviewer.py:748, :779-785) | special characters are written as CSS escapes, and a name over 256 characters counts as none; ordinary names are unchanged | the name can come from a stranger's package and could add CSS or HTML | `typed_answer_tests.rs` `hostile_font_names_stay_a_font_name`, `an_overlong_font_name_counts_as_none` |
| Type-in box and comparison of a field with size 0 or no font (STUDY-WIRE A1) | writes `font-size: 0px` and `font-family: ''` (reviewer.py:779-785) | size 0 becomes 20 (a new field's size); an empty font name is left out | 0px hides the comparison, and Check Database's recovered note type and the legacy import can store 0 | `typed_answer_tests.rs` `missing_field_size_and_font_stay_visible` |
| Type-in answer over 2,000 characters on either side, or built so that the diff needs over 20 million lookups (TYPED-CAP, TYPED-PARITY) | always compared letter by letter (`typeanswer.rs`) | not compared: the whole typed text, the arrow, the whole expected text; equal texts are still right | the diff grows about cubically on repetitive text and a deck controls both sides, so a card could stall the app | `typed_answer_tests.rs` `huge_texts_are_shown_without_a_diff_and_quickly`, `texts_are_compared_letter_by_letter_up_to_the_limit` |
| Many type fields on one answer (TYPED-CAP) | every one shows the whole comparison (reviewer.py:795) | filled in order until the comparisons add 1 MiB; the rest stay empty; the first always shows | a template can repeat the field, so a small card could make hundreds of MB of HTML | `typed_answer_tests.rs` `many_type_fields_do_not_multiply_the_comparison`, `one_huge_expected_answer_still_shows` |
| Card edited while its answer shows (STUDY-WIRE A1) | the typed text is compared with the answer as it was when the question was shown (reviewer.py:237-242) | compared with the new text: the comparison is made from the freshly rendered answer HTML | the screen shows the current card | the reviewer's tests (STUDY-WIRE A2) |
| `{{type:cloze:Field}}` where the field has no cloze for this card (STUDY-WIRE A1) | the question shows "Please run Tools>Empty Cards" (reviewer.py:735-736) | no box and no message | Jade reports an empty card with its own message (CCR-EMPTY-CARD) | – |
| `{{hint:}}` element id | random per render | random per render (different value) | same | `renders`: ids normalised to `hintID` |
| CSS `url()` in fields (A-Q12) | not a media reference (a file used only by `url('bg.png')` is reported unused) | counts as used | never risk deleting a file still in use | media check tests; parity must not "fix" it |
| Deck names (A-Q20) | `A::::B` becomes `A::blank::B` | empty parts are dropped; imported names are normalised the same way | what the user meant; stored Anki names never have empty parts | deck tests (P01.04), import (P08.03) |
| Custom study `available_new` | own cards (`availableNew`) and subdecks' (`availableNewInChildren`) reported apart | one `available_new` for the whole tree | the contract struct has one number, and a cram reaches the whole tree | `filtered_custom_study`: compared with the sum |
| Custom study `extend_new` / `extend_review` defaults | 0 until a positive bump is stored (its own frontend picks what to show) | core returns 10 / 50 when none is stored | React must not compute defaults | `filtered_custom_study` does not compare these two numbers |
| Fixture-only | `added:N` / `rated:N` read the card id as a creation time | same | — | the `search` replay gives cards the generator's small ids, so these queries behave as in the fixture |
| Custom scheduling script (`cardStateCustomizer`) | read once per reviewer entry (`qt/aqt/reviewer.py:182`, `Reviewer.show()`), kept until the reviewer is shown again | a saved or cleared script applies at once to the card on screen and every later card; an Undo/Redo restart re-reads it; a run that timed out or was cut short is retried on the card's next showing; a script that throws or returns bad output is not run again for that card's states | owner A-CUSTOM-SCRIPT-LIVE | CUSTOM-SCRIPT-LIVE r1 tests (`app/src/features/study/session-custom.test.ts`, `custom-scheduling/index.test.ts`) |
| `.colpkg` restore of media names | Latest packages: a name that needs normalising is refused (`Corrupt`, `package/media.rs:64-79`); Legacy: renamed (`:81-94`); the normaliser removes `[ ] ^` and unassigned code points and turns NBSP into a space (`media/files.rs:74-112`); `.` → `._`; note references are never rewritten on a colpkg restore (`colpkg/import.rs:81-136`) | Anki's names (A-COLPKG-MEDIA-ANKI-NAMES: `con .png`, `...` → `..._` kept as Anki keeps them), but every package is renamed like a Legacy one, normalised until stable (a name that never settles refuses the whole restore before any write); `[ ] ^`, NBSP and unassigned code points are kept; a name empty, `.` or `..` after the removal is refused; on an OS that reads a name as a device (Windows 10: `con .png`) the name becomes `con_.png` (or `con_-<sha1>.png`) and the notes' references are rewritten (usn -1) | F-05 (nothing written outside the media folder on any OS) + A-P08.02 (real-Anki packages restore) + the owner's Windows amendment | `colpkg_media_name_tests.rs` (end-to-end Latest+Legacy, property over 7,392 names, guarantee test), `media_name_parity_tests.rs` (Jade = a port of Anki's normaliser over the 7,392 names), `colpkg_device_tests.rs` (fake probe on every OS; real probe on Windows) |

### 18.2 Error kinds (Anki → Jade)

How an error Anki 26.09.4 raises maps to Jade's `AppErrorKind` (PARITY-ERROR-KINDS). The parity replay compares the **kind** and its **discriminator** in `details`; the **message is not promised** (ARCHITECTURE §5: the UI and i18n own the text). Fixtures still record Anki's message. Sources: `proto/anki/backend.proto:24-51` (the `BackendError.Kind`s), `rslib/src/backend/error.rs:17-53` (`AnkiError` → kind), and pylib's `_backend.py:203-264` in the pinned wheel (kind → Python class; the fixtures record the class). The table lives in code as `ERROR_KINDS` (`crates/testkit/tests/parity/support.rs`), compared by `error_parity`; a test keeps it covering every backend kind.

| Anki pylib class | Backend kind(s) | Jade kind | Discriminator compared |
|---|---|---|---|
| `InvalidInput` | `INVALID_INPUT` (also invalid regex, `ParseNumError`, FSRS input errors…) | `InvalidInput` | — |
| `UndoEmpty` | `UNDO_EMPTY` | `InvalidInput` | — |
| `Interrupted` | `INTERRUPTED` | `Interrupted` | — |
| `TemplateError` | `TEMPLATE_PARSE` | `TemplateError` | — |
| `CardTypeError` | `CARD_TYPE_ERROR` | `TemplateError` | `details.code = "cardType"` (PARITY-CARDTYPE-ERRORS) |
| `BackendIOError` | `IO_ERROR` | `Io` | — |
| `DBError` | `DB_ERROR` | `Db` | — |
| `NotFoundError` | `NOT_FOUND_ERROR` | `NotFound` | — |
| `ExistsError` | `EXISTS` | `Conflict` | — |
| `FilteredDeckError` | `FILTERED_DECK_ERROR` | `InvalidInput` | `details.field = "search"` for SearchReturnedNoCards (given by the replay) |
| `SearchError` | `SEARCH_ERROR` | `SearchError` | `details.reason` = Anki's `SearchErrorKind` in camelCase; `Other{expected only digits and commas}` → `invalidIdList`, `Other{invalid 'dupe:' search}` → `invalidDupe`, `Other{None}` → `unexpected` |
| `CustomStudyError` | `CUSTOM_STUDY_ERROR` | `InvalidInput` | — |
| `BackendError` | `JSON_ERROR`, `PROTO_ERROR`, `IMPORT_ERROR`, `DELETED`, `OS_ERROR`, `SYNC_SERVER_MESSAGE`, `ANKIDROID_PANIC_ERROR`, `INVALID_CERTIFICATE_FORMAT`, `INVALID_CHECKSUM` | any error | pylib folds all of these into `BackendError` (it never builds `DeletedError`), so only "it failed" is comparable. Intended Jade kinds where they apply: import → `ImportFailed`, deleted → `NotFound` |
| `NetworkError`, `SyncError`, `SchedulerUpgradeRequired` | `NETWORK_ERROR`, `SYNC_AUTH_ERROR`, `SYNC_OTHER_ERROR`, `SCHEDULER_UPGRADE_REQUIRED` | listed exception | no replayed operation raises them (sync has its own protocol, Jade has only the v3 scheduler); a fixture holding one fails the replay |

- **Search reasons from pylib.** pylib passes only the message, so the generator (`tools/parity/generate.py`, `SEARCH_REASONS`) maps a fixed English fragment of each `SearchErrorKind` message (`rslib/src/error/search.rs:82-134`) to the reason and stops when zero or several fragments match.
- **An invalid regex is not a search error in Anki.** The `regexp` SQL function fails at run time and `error/db.rs:53-56` turns "regex parse error" into `InvalidRegex` → `INVALID_INPUT`. It needs rows to evaluate: on an empty collection `re:a[` succeeds. `deck:re:a[`, `note:re:a[`, `card:re:a[` and `nid:` with 21 digits succeed in Anki (no match) and in Jade.
- **`dupe:` note type id** is read with `parse_i64` (`search/parser.rs:680-682`): a non-number is `InvalidWholeNumber`; only a missing comma is `Other{invalid 'dupe:' search}`.
- **Open findings** (known mismatches in the replay, `Report::known_mismatch`; each goes red when fixed): PEK-1 invalid regex is `SearchError`/`invalidRegex` in Jade (`search/sqlwriter.rs` `user_regex`), Anki `InvalidInput`; PEK-2 `dupe:abc[,x]` is `invalidDupe` in Jade, Anki `invalidWholeNumber`.

---

## 19. Image Occlusion

A stock note type plus an editor: the user draws shapes (rect/ellipse/polygon/text) over an image; each shape group becomes a cloze ordinal encoded as `image-occlusion:` cloze text (§13). Coordinates are **normalised 0–1** relative to the image. Modes: "hide all, guess one" vs "hide one, guess one" — the `oi=1` property ("occlude inactive") keeps the *other* shapes masked too; without it only the active shape is hidden. Rendering draws the masks on a canvas over the image in the card.

**RULE (saving an existing note, IO-KEEP; `rslib/src/image_occlusion/imagedata.rs:149-172`).** Anki writes the Occlusion, Header and Back Extra fields and the tags, never the Image field. Jade can also replace the picture: only then does it write the Image field, and only the `src` of its first own picture, so captions, attributes and other pictures stay. **Jade deviations:** the tags stay as they are stored, because the mask editor doesn't show them (Anki's shows them and writes its own); and when the masks didn't change, the Occlusion field keeps its exact text too (Anki's editor writes it again: `<br>` after the last shape, one `oi` for all shapes, a moved polygon's points).

How a stored shape is read (`ts/routes/image-occlusion/review.ts`, `shapes/`; IO-PARITY): positions are rounded to whole canvas pixels. An **ellipse's** `left`/`top` are the corner of its box, so its centre is `left + rx`, `top + ry`. `angle` is in 1/10000 of a turn, clockwise about (`left`, `top`) (`1250` = 45°). A **polygon** lies where its `left`/`top` say: its points are shifted there, because moving a group leaves them stale; its `angle` is ignored. **Text** is Arial, `fs` × picture height (40 px without it) × `scale`, on a white box, `fill` or black, and normally `c0`, which makes no card. An inactive shape shows only with its own `oi=1`, in its own `fill` unless that is `#ffeba2`; an active shape ignores `fill`. Shapes are painted kind by kind, in stored order within each: active (with the `c0` labels), then inactive, then revealed; so an inactive mask covers a label below it. Colours and borders come from custom properties on `#image-occlusion-canvas` (`--active-`, `--inactive-`, `--highlight-shape-color` and `-border`). Where a deck sets none, Jade keeps its own look: tomato, dim grey and a dashed gold outline.

---

## 20. Import and export formats

### 20.1 `.apkg` (deck package) and `.colpkg` (whole collection) [import_export/package/*]

Both are **ZIP** files:

| Package version | Detection | Collection file | Media map | Compression |
|---|---|---|---|---|
| Legacy 1 | `meta` absent (or version 1), has `collection.anki2` | `collection.anki2` (schema 11) | `media` = JSON `{"0":"a.jpg","1":"b.mp3"}` | zip deflate |
| Legacy 2 | `meta` absent (or version 2), has `collection.anki21` | `collection.anki21` (schema 11) | JSON as above | zip deflate for the collection; media files stored |
| Latest | `meta` = protobuf `PackageMetadata{version=3}` | `collection.anki21b` (**schema 18**) | `media` = protobuf `MediaEntries{entries[{name,size,sha1}]}` | **zstd** for the collection, the media map *and* each media file; zip entries "stored" |

- Detection order: read `meta` if present (version 0/unknown → "too new" error); otherwise `collection.anki21` → Legacy 2, else Legacy 1.
- Media files are stored in the zip under numeric names `0`, `1`, `2`… matching the media map order.
- A `.colpkg` restore writes each media file atomically: a temp file in the media folder, renamed over the target, no per-file fsync (`rslib/src/import_export/package/colpkg/import.rs:127-135`, `atomic_rename(_, _, false)` in `rslib/io/src/lib.rs:255-284`), so a failed restore leaves no partial file under a final name. Jade matches it (MEDIA-RESTORE-ATOMIC), keeps skipping an identical existing file, sweeps its own leftover temps (`.athena-import-<16 hex>.athena-tmp`, regular files only) at the start of the next restore, and fsyncs the media folder once on Unix.
- Modern Anki always writes `meta` (also for its "legacy" export, with version 2) and a *dummy* `collection.anki2` containing one note telling old clients to update — so never assume `collection.anki2` is the real data when another collection file is present.
- Schema 11 collections keep note types/decks/presets as JSON in `col.models`, `col.decks`, `col.dconf`. Key JSON names: notetype `{id, name, type (0/1), mod, usn, sortf, did, tmpls[{name, ord, qfmt, afmt, bqfmt, bafmt, did, bfont, bsize, id}], flds[{name, ord, sticky, rtl, font, size, description, plainText, collapsed, excludeFromSearch, id, tag, preventDeletion}], css, latexPre, latexPost, latexsvg, req, originalStockKind, originalId}`; preset `{id, name, mod, usn, new{delays, ints[good,easy,_], initialFactor, order, perDay, bury}, rev{perDay, ease4, ivlFct, maxIvl, hardFactor, bury}, lapse{delays, mult, minInt, leechFails, leechAction}, …}`.

**Old collections RULE (verified with real Anki 26.09.4, OLD-PACKAGES; `tools/parity/gen_old_packages.py`, `packages/old_packages.json`).** Anki upgrades a schema 11 collection as it opens it, for `.apkg` and `.colpkg` alike. Beyond the table layout:
- **Clashing names.** Schema 11 has no unique constraints and names compare without case. Deck and note type names get `_` until free (storage/deck/mod.rs:377-401, storage/notetype/mod.rs:358-367), fields and templates `+` (notetype/mod.rs:271-297); an empty deck name becomes "blank" (decks/name.rs:194-207). Of tags that differ only in case and of repeated deletion records one is kept (`insert or ignore`: storage/tag/mod.rs:150-155, schema18_upgrade.sql). Anki walks decks and note types in random order; Jade goes by id. After 20 clashes on one name Jade appends a number instead of more marks.
- **Scheduler v1.** A package whose `schedVer` is not 2 and that has a card outside the new queue is converted before it is read (apkg/import/mod.rs:161-176, scheduler/upgrade.rs): in the review log, ease 2 and 3 of learning and relearning rows (type 0, 2) go up by one (v2_upgrade.sql); type review in a learning queue becomes type relearn; in a filtered deck, `left` is capped at the home preset's step count when the deck had its own steps (`delays`), and with rescheduling on a non-new card leaves the new queue, with it off new-queue cards move to the review queue and learning cards become new in the preview queue. A `.colpkg` is restored as it is and Anki won't schedule until the user runs the same upgrade; Jade runs it during the restore (and sets `schedVer` 2, a missing `creationOffset` and `scm`). Jade's own packages are not converted, whatever `schedVer` they carry: a collection restored from v1 before OLD-PACKAGES kept the old value while Jade stored v2 answers. They are recognised by the table text in Jade's stand-in `collection.anki2` (`PackageReader::written_by_jade`), and a full export now always writes `schedVer` 2.
- **Odd values.** Cards: `mod` and `ivl` are cut to whole numbers, a `due` or `odue` that is fractional or outside i32 reads as 0 (storage/card/get_card.sql, storage/card/mod.rs:84, :90). Reviews: `ivl` and `lastIvl` are cut, a fractional, negative or too large `time` and an unknown `type` read as 0 (storage/revlog/get.sql, storage/revlog/mod.rs:43-44). Any other odd column fails the import. Jade counts each fixed value in the import log (A-P08.02).
- **Deck retention.** Schema 11 stores a deck's own `desiredRetention` as an integer percentage; `90.0` reads as unset (decks/schema11.rs:138-139, serde.rs:14-21).

**Import semantics (apkg).** Notes are matched by **GUID**. Options: update existing notes *if newer* / always / never; same for note types; "merge note types" when the same original note type was modified. A note type is considered the same if id (or `original_id`) and schema match; otherwise it is copied under a new id. Verified against Anki 26.09.4: matching is by id only, never by name. A fresh collection's stock note types have other ids than a package's "Basic", so importing adds "Basic+" / "Basic (and reversed card)+" / "Cloze+" next to them (name made unique with `+`) and the notes use the copies. Decks map by name. With "include scheduling", card state and revlog come along; otherwise cards import as new. Media is deduplicated by name+checksum (renamed on conflict, with field references rewritten).

**Updating a note type that is already there (apkg, no merge; verified with real Anki 26.09.4, APKG-UPDATE-REORDER).** "Same schema" is Anki's `equal_schema` (`apkg/import/notes.rs:594-607`): the same number of fields and templates, compared **by position**, where two fields (templates) match when their config ids are equal, or, when either id is missing, their names (`notetype/merge.rs:85-107`). Jade does the same since APKG-FIELD-ID-MATCH: field and template config ids are kept from the package (proto tags 9/8, schema-11 `id`), exported, and given to new fields and templates at random as Anki's `NoteField::new` / `CardTemplate::new` (`notetype/fields.rs:41`, `templates.rs:96`); over IPC and in stored config JSON they are decimal strings (CCR-FIELD-ID). Every incoming note type records its own id as `original_id` (`notes.rs:138-150`); when its schema differs from ours, a note type an earlier import copied from it (`original_id` = its id, equal schema) is reused instead of making another copy (`get_previously_duplicated_notetype`, `notes.rs:183-192`; verified with real Anki: importing a package with an added field twice leaves two note types, not three; `tools/parity/gen_apkg_field_id.py`). **Jade difference (approved, APKG-FIELD-ID-MATCH round 1):** a copy takes the next id from the clock (Anki `add_notetype_with_remapped_id`, `notes.rs:324-331`), so it can take the id of a note type later in the same package. Anki then adds that later one through `add_or_update_notetype_with_existing_id` (`notetype/undo.rs:46-54`) and overwrites the copy; Jade adds it under a fresh id instead, so both are kept. Otherwise a different schema is copied under a new id; the same schema is updated per the option (`update_notetype`, `:213-227` -> `add_or_update_notetype_with_existing_id_inner`, `notetype/mod.rs:756-784`), which runs `update_notes_for_changed_fields` and `update_cards_for_changed_templates`:
- Field order: a package note type's ords are its positions (schema 18 rows; schema 11 is upgraded in **array order**, the JSON `ord` ignored and renumbered `0..n`: `storage/notetype/mod.rs:344-370`, `:161-173`), so on this path the ords are unchanged and only a moved sort field acts: schema marked modified, every note's `sfld`/`csum` refilled (`schemachange.rs:74-96`, see §11.3). Jade's schema-11 reader keeps the array order the same way (`foreign/schema11.rs`).
- Cards: nothing is renumbered or removed (no ord changed), but when any template **front** (`qfmt`) differs or a template was added (`should_generate_cards`, `schemachange.rs:155-183`), Anki generates the missing cards of every note of the type that has cards (`generate_cards_for_notetype`, `cardgen.rs:269-290`; a normal note with as many cards as templates is skipped). No deck is passed, so a new card goes to its template's deck, else the deck the note's cards share, else Default; the "last deck added to" is **not** used on this path. A generated card then blocks the package's card for the same (note, ord) (`apkg/import/cards.rs:47`, `:131`): this loss is intended, as in Anki. The package's card at that ord is skipped together with its scheduling and its revlog (revlog entries follow only imported cards: Anki `apkg/import/cards.rs:110-119`, Jade `import_revlog`), and the generated card stays new. A template's target deck is used as stored in the updated note type; it is **not** remapped through the package's deck map, as in Anki (a deck id unknown here, or a filtered deck, falls back as above). A CSS-only (or back-only) change generates nothing, even for a card the note is missing. Jade matches all of this (`Collection::update_notetype_inner`), including the position a new sibling shares (§11.5, CARDGEN-POSITION-PARITY).
- Reordering fields/templates happens only in **merge** mode (`notes.rs:229-254`, `merge.rs:24-80`); without merge Jade copies a different schema, as Anki. **Merge mode (verified with real Anki 26.09.4, MERGE-NOTETYPES-a, `tools/parity/gen_apkg_merge.py`):** for a same-id note type, `incoming.merge(existing)` then `existing.merge(incoming)`: each side gains the other's missing fields and templates (matched by config id, else name), a match moves to the other's position where one exists, nothing is removed. In practice the collection's field and template order wins and new ones are appended (a package with fields swapped keeps ours; a template moved first in the package lands last). The package's notes take their fields in the merged order (`reorder_fields`, `schemachange.rs:187-196`) and its cards their merged template ords (`remap_template_index`, `cards.rs:166-174`). The merged type is saved through the schema change (our notes and cards follow). The schema is marked modified (a full sync) only when fields or templates were added or moved; a merge that changes neither (re-importing the same version, or only a rename) doesn't mark it. Template checks are skipped and missing cards generated only when a front changed, into no particular deck (Jade: `update_notetype_schema(.., SchemaSave::Import)`). A cloze type merged with a normal one fails the whole import (`NotetypeKindMergeConflict`; Jade: `ImportFailed` with `details.reason = "notetypeKindMergeConflict"`). The updated type takes the package's name, made unique (`ensure_notetype_name_unique`). Folding (MERGE-NOTETYPES-b, verified with real Anki 26.09.4): before the two-way merge our type takes in its **siblings**, the copies earlier non-merge imports made of it (other id, `original_id` = its id, in id order; `merge_all`, `notes.rs:229-263`); after the save each sibling is merged with the result, its notes and cards move to our type (`change_notetype_of_notes_inner`, `notetypechange.rs:212-279`: no template checks, new cards to the type's "last deck added to", else Default; the schema marked modified), and the sibling is deleted once no note uses it (`delete_merged_unused_notetypes`, `:509-517`). A sibling's kind is **not** checked: `merge_all` folds a cloze copy into a normal type (and back) without the `NotetypeKindMergeConflict` the same-id check raises; Jade does the same. Then, before any note is imported, every note of ours whose GUID a package note has but that sits on another type is moved to the package's type (`resolve_notetype_conflicts`, `:356-403`): the two types are merged (cloze/normal → the import fails), the package's field and template maps are **chained** onto any earlier ones for that type (`combine_*_ords_maps`, `:533-555`), and our emptied type is deleted. Such a note is then updated per the option, not logged as conflicting (`maybe_update_existing_note`, `:415-427`). With one GUID on two package types, Anki's choice is unspecified (its conflicts are a HashMap keyed by type pair, `:556-575`, and it moves the note once per pair); Jade lets the first package row decide where our note goes and logs a later row on another type as conflicting, instead of writing it over the note without remapping its cards. Kind conflicts met through a GUID are refused before any media is copied, like the same-id ones (Jade: `check_merge_kinds`). **Jade difference:** siblings are read as saved when the fold runs, so a sibling the package also holds (merged earlier in the same import) brings what that merge added; Anki uses its snapshot from before the import (`target_notetypes`). Fixtures: `localPlusAdded`, `foldEarlierCopy`, `foldTwoCopies` (a second copy with Back, Front reorders the merged type to Back, Front, Extra), `guidOnOtherType`. **Jade difference (open):** Anki saves the package's type with our other type's ords and that type as the original (`:381-384`), so when that merge adds a field, the package type's own notes keep their old field count and real Anki fails the import (InvalidInput; seen with the generator). Jade saves the merged type against itself, so its notes follow the new layout and the import succeeds. Verified with real Anki 26.09.4: when our type gained a local field and the package's a different new field at the same position, both are kept ([Front, Back, Local, Extra]), as in Jade (an earlier reading that Anki drops the package's field came from pylib's stale ModelManager cache; MERGE-LOCAL-FIELD-TRACE, 2026-12-06).
- Full sync: the update marks the schema modified only when the sort field moved (or, in merge mode, ords changed); a front change alone does not.
- Kind (parity note, not a RULE; APKG-KIND-FLIP): `equal_schema` (`notes.rs:594-607`) never compares `config.kind`, so without merge a same-id note type with matching field and template ids is updated in place even when its kind differs (cloze ↔ normal; `update_or_duplicate_notetype`, `notes.rs:159-181`). Jade does the same, although its own note type save refuses a kind change (`notetype/check.rs:222`) (pinned by `apkg/kind_flip_tests.rs`: undo restores the kind and cards, Check Database keeps every note), and merge mode refuses it (`NotetypeKindMergeConflict`).
- Fixture: `crates/testkit/fixtures/parity/packages/apkg_update.json` (`tools/parity/gen_apkg_update.py`), replayed by `apkg/update_tests.rs`. **Known difference (open):** Anki reads a schema-18 package's field/template `ord` column as stored, so a crafted package with gapped ords (0, 2) reaches `update_notes_for_changed_fields` with changed ords and Anki reorders the notes' fields; Jade leaves notes as they are on that path.

**Card ords with no template (orphan cards) RULE (verified with real Anki 26.09.4, APKG-CARD-ORD-CHECK).** An `.apkg` card is imported with its `ord` as is, whether or not the note type has that template: there is no check, and ords are remapped only in merge mode (`apkg/import/cards.rs:100-108`, `:130-133`, `:166-174`; `notes.rs:144-148`, `:244`, `:302-322`). The import generates no card for the imported notes, so a note whose only card is an orphan keeps just that card. A schema-18 package with gapped template ords (0, 2) is saved renumbered 0, 1 (`storage/notetype/mod.rs:220-225`) while its card keeps ord 2, which makes it an orphan; on the update path the same gapped note type changes nothing (no card removed or moved, schema not marked) and the ord-2 card is still imported next to cards 0 and 1. A later note type save counts orphans in the card generator's fast path (`notetype/cardgen.rs:276-283`). Check Database removes non-cloze cards whose ord has no template (`dbcheck.rs:281-282`, `:376-393`; cloze cards are never removed for their ord) and then generates every note's missing cards (`update_note_inner_generating_cards`, `:298-308`). Jade matches the import and removal paths (`apkg/mod.rs` `import_cards`, `foreign/schema18.rs`, `notetype/mod.rs` card generation, `dbcheck/check.rs` missing-template pass) and the generation of missing cards for every note, including one that keeps another card (the gapped case; DBCHECK-MISSING-CARDS, see the Missing cards RULE under **Check Database details**). Fixture: `crates/testkit/fixtures/parity/packages/apkg_card_ord.json` with `apkg_card_ord_*.apkg` (`tools/parity/gen_apkg_card_ord.py`), replayed by `apkg/card_ord_tests.rs`; the `gappedCheckDatabase` scenario is replayed by `dbcheck/tests/missing_cards.rs`.

**Export options.** Scope (whole collection / deck / selected notes), with or without scheduling, deck presets, media, and **legacy format** (for compatibility with old clients).
A deck export takes every note with a card in the deck, with all its cards, their decks and review history (gather.rs:35-70, storage/card/search_cards_of_notes_into_table.sql; verified with real Anki 26.09.4, export_deck.json). Anki's Export dialog matches a card by its current deck only (DeckIdLimit → `c.did`, service.rs:118, sqlwriter.rs:540-551); Jade also takes a note whose cards sit in a filtered deck whose home is in the tree (EXPORT-DECK-ODID). Jade's CSV/text note export selects a deck the same way (EXPORT-SCOPE-MEANINGS).
Export media (verified with real Anki 26.09.4, EXPORT-MEDIA-GATHER-PARITY): a package carries the files its notes' fields reference plus their LaTeX images (`latex-<sha1>.png`, or `.svg` when the note type has latex_svg; rslib import_export/gather.rs:211-225). From each note type it carries only underscore files: CSS `@import "_x.css"`, `'_x.css'`, `url(_x)`/`url("_x")`/`url('_x')`; templates `[sound:_x]`, any quoted string starting with `_`, unquoted `src=_x`/`data=_x` (notetype/mod.rs:675-686, text.rs:170-207). Only files that exist are written (package/media.rs:289). A whole-collection export with media stops when a file's name is not in normal form (decomposed, over 120 bytes, a character like `:` or `?`) and asks for a media check (package/media.rs:217-225, :237-240; on Apple systems a decomposed name counts as its composed form, media/files.rs:131-163); Anki's check renames every such file, so its export works afterwards. **Jade difference (OLD-PACKAGES r1):** Jade's Check Media keeps a badly named file that a template, the CSS or a field still names (§15), so stopping could block full exports for good. Jade exports the rest and returns the names it left out (`export_colpkg`), and the export sheet lists them. On import, `_*` and `latex-*` files are always kept; other files only when a field uses them (apkg/import/media.rs:143-145). Jade also exports any other file its templates or CSS reference (EXPORT-MEDIA-SUPERSET).

**Export without scheduling (EXPORT-NO-SCHED-RESET; verified with real Anki 26.09.4, packages/export_nosched.json).** As Anki's `gather_data(with_scheduling=false)` (rslib import_export/gather.rs:34-68):
- Notes lose the `marked` and `leech` tags (:98-106).
- Each card becomes new at its last position, else at the next one from `nextPos`, which is read only (:170-182, scheduler/new.rs:40-60). It keeps remaining steps, desired retention, decay, last review time and custom data, and loses flags, memory state and `pos`. A card in a filtered deck stays there, and that deck travels as a normal deck on preset 1.
- The decks are the cards' decks and their parents, in every scope, without the source's Default; the package holds a blank Default (both collapsed). Every deck's study info, limits and extend amounts are reset; the description is kept (:108-141, :258-273).
- Presets: only those the decks use (with deck configs), with FSRS parameters cleared; preset 1 is a fresh default unless a deck uses it (:312-331).
- Add-on data of decks and of a fresh preset 1 doesn't travel.

**Export with scheduling (EXPORT-GATHER-SMALLS; verified with real Anki 26.09.4, packages/export_sched_raw.json).** The source's Default deck travels only when an exported card's deck or original deck is Default or under it, and preset 1 only when an exported deck uses it; otherwise the package holds a blank Default (both collapsed) and a fresh preset 1 (gather.rs:258-273, :312-331; the package is a new_minimal collection, apkg/export.rs:88-102). Without deck configs, only that fresh preset 1. Jade difference EXPORT-WHOLE-EMPTY-DECKS: a whole-collection export also carries empty decks. A collection without nextPos numbers new positions from 0. The dummy collection.anki2's Default is collapsed.

**Notes without cards (BACKUP-CARDLESS-NOTES; verified with real Anki 26.09.4, packages/export_cardless.json).** As Anki's `gather_notes` (rslib import_export/gather.rs:236-246), the whole-collection and notes scopes take their notes from the notes themselves, so a note without cards travels in `.colpkg`, every backup and those `.apkg` exports, and imports with no card; a deck export finds its notes through the cards, so it doesn't carry one.

Export dummy (verified with real Anki 26.09.4, EXPORT-DUMMY-NOTE): every `.apkg` (latest and legacy) and `.colpkg` holds `collection.anki2` zip-stored, page size 512, journal delete, `ver` 11, with one note on "Basic" in deck 1 whose first field is `tr.exporting_colpkg_too_new` ("Please update to the latest Anki version, then import the .colpkg/.apkg file again."), field 1 empty, no tags, and its new card (ord 0, type 0, queue 0, due 1) (rslib import_export/package/colpkg/export.rs:173-205; `.apkg` writes it too via apkg/export.rs:55). Anki's dummy is a full fresh collection with all stock note types; Jade's holds only Basic (EXPORT-DUMMY-STOCK).

**Update rule for a matched note (apkg; verified with real Anki 26.09.4, APKG-MTIME-PARITY).** The decision uses mtimes only, never content (`rslib/src/import_export/package/apkg/import/notes.rs:416-428`, `should_update` `:521-531`): IfNewer writes when `existing < incoming`, Always when `existing != incoming` (an equal mtime is a duplicate, and an older incoming note lowers the stored mtime), Never never. A write calls `update_note_inner_without_cards` with `mtime: Some(incoming)` (`:461-482`, `notes/mod.rs:481-506`): tags canonified, derived columns recomputed, `mtime` = the incoming note's, `usn` = the import's (-1). It happens even when the content is identical, and the note is logged **updated**; no card is touched. Importing the same package twice is a no-op (equal mtimes). Jade matches it (`apkg/mod.rs`, `should_update_note`); an import that only bumps mtimes reports `OpChanges{notes, browser_table, note_text, mtime}`, is one `Op::Import` undo entry, and the bumped notes sync on the next sync. Anki also stores the import options in the collection config (`apkg/import/mod.rs:62-66`); Jade does not (not a note-data difference). Fixture: `crates/testkit/fixtures/parity/apkg_mtime.json` (`tools/parity/gen_apkg_mtime.py`), replayed by `tests/parity/apkg_mtime.rs` and `mtime_tests::apkg_mtime_matches_real_anki`. Still different (see OPEN_QUESTIONS): no NFC normalisation on update; the duplicate preview shows the target's text.
**Note type rule (apkg, non-merge; verified with real Anki 26.09.4, APKG-NOTETYPE-ALWAYS-MTIME).** A same-id, equal-schema note type is rewritten per `should_update` (notes.rs:174-178, 521-531): IfNewer when `existing < incoming`, Always when the mtimes differ (an older package lowers the mtime), Never never. An add or a non-merge update stores the package's note type and template mtimes, with usn -1 (`add_notetype` / `update_notetype(.., false)`, :204-227). So a later shared-deck version made before the user's first import still counts as newer. A merge always writes the merged type with mtime = now (`update_notetype(.., true)`). Jade matches (`should_update`, `SaveMtime::Package`). Fixture: `apkg_mtime.json` `notetypeScenarios`, replayed by `mtime_tests::apkg_notetype_mtime_matches_real_anki`. Merge mode (verified with real Anki 26.09.4, APKG-MERGE-NOTETYPE-REWRITE, `notetypeScenarios` `*+merge`): `update_or_merge_notetype` saves the merged type with `update_notetype(.., true)` in every update mode (IfNewer, Always, Never), whether or not anything changed or was taken from the package (apkg/import/notes.rs:228-253; the conflict resolution does the same, :381-384). The note type gets mtime = now and usn = the import's (−1). The templates keep the mtime and usn of the struct saved, unstamped: the package's when its version is taken (IfNewer with a newer package, or Always), else ours. Parity consequence: every merge import rewrites each merged note type with usn −1, so each merged type uploads on the next sync, even when the import changed nothing, as in Anki. Jade matches (`SaveMtime::Merged`, only for the import's `SchemaSave::Import` save). The user's own save of an unchanged note type still writes nothing.
Decks (apkg/import/decks.rs:55-197, verified with real Anki 26.09.4, `tools/parity/gen_apkg_decks.py`): decks are imported parents first. Each normal package deck first has its today-limits corrected (`maybe_correct_day_limits` :88-107): a limit whose `today` is the source collection's today moves to the target's today. Any other limit becomes min(today, target_today − 1), and on a target at day 0 it is dropped. A deck of the same name and kind already in the collection is then updated unconditionally: no update option and no mtime check, so Never and IfNewer don't protect it (:126-138). A normal deck takes the package's description and Markdown flag when the package's description is non-empty, its preset when that is not the default (id 1), and each of review/new limit and their today versions that the package sets (`package.or(ours)`, :186-197). A filtered deck takes the package's filtered settings whole. The deck is saved with mtime now and usn −1, and is not written if nothing changed. Imported without scheduling, the package's limits are reset first; imported without deck configs, its preset is reset to 1 (gather.rs:108-141). So those parts of ours are kept.
Presets (APKG-PRESET-KEEP-OURS; verified with real Anki 26.09.4): with deck configs, a preset whose id is missing here is added with the package's options; an existing one, the Default preset (id 1) included, keeps our name, options and add-on data even when the package's copy is newer (apkg/import/decks.rs:44-50 → deckconfig/undo.rs:47-52, INSERT OR IGNORE in storage/deckconfig/add_if_unique.sql). Jade only (IMPORT-PRESET-NONFINITE): a package preset option holding NaN or an infinity takes its §3.6 default (a list: the whole list), for .apkg and .colpkg, because Jade stores presets as JSON, which has no such numbers.
Imported without scheduling, the package's limits, study counts and collapsed state (the whole deck `common`, including unknown legacy keys, which Jade keeps as the deck's add-on blob) are reset first for every package deck, a filtered one too, which then arrives as a normal deck with the default preset and no description (`NormalDeck { config_id: 1, ..Default }`, gather.rs:113-136); this reaches only decks the import adds, an existing deck keeps its own. With scheduling the study info is copied as-is (last_day_studied is not moved to the target's day).

**Import without scheduling (APKG-NOSCHED-IMPORT-POSITIONS; verified with real Anki 26.09.4, packages/apkg_nosched_import.json).** Anki resets the package as its no-scheduling export does (`gather_data(with_scheduling=false)` over the package, apkg/import/mod.rs:126-145): every package card, a skipped one included, becomes new at its last position, else at the next one from the PACKAGE's nextPos (missing = 0), in card-id order, with remaining steps and custom/FSRS data kept and flags cleared. The marked/leech tags go from added and updated notes. No offset into the collection; its nextPos is unchanged (cards.rs:96-150).
Deck set (import_export/gather.rs:48, :261-300, apkg/import/cards.rs:157-163; verified, apkg_decks.json deckSetScenarios s1–s3): Anki reads only the package decks holding its cards (with scheduling also their original decks) and their parents; empty package decks are never imported. Without scheduling the package's Default (id 1) is skipped too: its cards keep deck id 1 and land in our Default whatever the current deck, and our Default keeps its own description and limits. With scheduling the package's Default updates ours like any same-name deck. Jade matches in both modes (decks_to_import).
Deck kind clash on .apkg import (decks.rs:28, :63-88, :119-124, :148-173): a package deck whose name is taken by a deck of the other kind (normal vs filtered; a filtered package deck imported without scheduling counts as normal) is named '<name> <suffix>', where the suffix is the import's time in whole seconds, one per import. Its subdecks follow through a native-name prefix replace ('renamed_parents', first match, case-sensitive). A deck whose closest existing ancestor is filtered goes under a new normal deck '<ancestor> <suffix>'. If '<name> <suffix>' already exists, add_deck_inner appends '+', but the children still go under the existing '<name> <suffix>'. Verified with real Anki: apkg_decks.json clashScenarios k1–k8. Jade takes the suffix from the collection clock.
Jade derives the source collection's today, used for today-limit correction and the review-day shift, as Anki does: from the package collection's own crt, creationOffset and rollover (missing → 4), with the local offset now. A v1 package with scheduled cards counts as upgraded to v2, so a missing creationOffset becomes the local offset at crt (apkg/import/mod.rs:161-176, scheduler/upgrade.rs:110-122). The exporter copies only crt and creationOffset (apkg/export.rs:87-91), so an Anki-made package always counts with rollover 4, whatever the exporting collection used. Verified with real Anki 26.09.4, `tools/parity/gen_apkg_timing.py`. Gap: a v1 package without scheduled cards keeps v1 timing (whole days since crt) in Anki; Jade has no v1 mode and treats it as upgraded.
Note type update, name (APKG-NOTETYPE-UPDATE-NAME, real Anki 26.09.4 `apkg_mtime.json` `notetypeNameScenarios`): when a non-merge update rewrites a note type (per the update rule), the stored name is the package's, not ours, made unique with '+' (`update_notetype` -> `ensure_notetype_name_unique`, apkg/import/notes.rs:213-227, notetype/mod.rs:721-738). Adding '+' also marks the note type modified (mtime = now), but leaves the template mtimes alone. With no update (Never, or IfNewer with an equal mtime) our name is kept. A merge update also takes the package's name.

### 20.2 Text (CSV/TSV)
**GUID map is read once (apkg and CSV; verified with real Anki 26.09.4, PERF-IMPORT-GUID).** `ImportContext::import_notes` builds `note_guid_map()` (`SELECT guid, id, mod, mid FROM notes` into a HashMap, `rslib/src/storage/note/mod.rs:358-363`) once before the loop and looks each incoming note up with `existing_guids.get(&note.guid)` (`rslib/src/import_export/package/apkg/import/notes.rs:338,347`). The map is never updated, so: (1) two package notes with the same *new* guid are **both added**; (2) when the target holds the guid, **every** incoming note with it is matched against that one target note, using the map's frozen `mtime` and `mid` (`maybe_update_existing_note`), so both can be applied in turn (the later one wins); (3) a guid held by several target notes resolves to the **last row scanned** (highest id; HashMap insert overwrites). The CSV importer does the same with `all_notes_by_guid()` (`rslib/src/import_export/text/import.rs:205,331`). Real-Anki outcomes are committed in `crates/testkit/fixtures/parity/packages/dup_guid.{apkg,json}` (`tools/parity/gen_dup_guid.py`); Jade builds the map once too (`Collection::note_guid_map`, `ORDER BY id`), which also removes a query per incoming note (30k-note import).

**CSV rows with a guid (verified with real Anki 26.09.4, CSV-GUID-PARITY).** The matching key is chosen by the *guid cell*, never by "guid first, then first field" (`rslib/src/import_export/text/import.rs`):

> `if note.guid.is_empty() { if let Some(nids) = note.checksum().and_then(|csum| self.existing_checksums.get(notetype.id, csum, deck_id)) { return self.get_first_field_dupes(note, nids); } } else if let Some(nid) = self.existing_guids.get(&note.guid) { return self.get_guid_dupe(*nid, note)...; } Ok(Vec::new())` (`find_duplicates`, lines 318-335)

An unknown non-empty guid finds no duplicate and `import_note` adds the row (`_ if ctx.dupes.is_empty() => self.add_note(ctx, log)?`, line 356) with that guid, whatever the duplicate option and even when another note has the same first field. The result per row (what each option logs; "existing" = the note found, shown as it was before the update):

| Row | Update | Preserve ("keep current") | Duplicate ("keep both") |
|---|---|---|---|
| guid known, same note type, content changed | existing note updated (mtime written); log `updated` | not touched; log `first_field_match` | not touched; log `duplicate` |
| guid known, same note type, content identical | not written (mtime kept); log `duplicate` | `first_field_match` | `duplicate` |
| guid known, other note type | not touched; log `conflicting` | `first_field_match` | `duplicate` |
| guid unknown (first field may equal another note's) | added with the guid; log `new` | `new` | `new` |
| guid empty, first field matches | updated; log `first_field_match` (identical: `duplicate`) | `first_field_match` | added; log `first_field_match` |

The quotes behind the table: `DupeResolution::Duplicate if ctx.is_guid_dupe() => log.duplicate.push(...)` and `DupeResolution::Preserve => log.first_field_match.push(...)` (`import_note`, 354-370); `if dupe.note.notetype_id != ctx.notetype.id { update_result.update(DuplicateUpdateResult::Conflicting(dupe)); continue; }` and `if dupe.identical { ...Identical(dupe) } else { ...update_note_undoable... Update(dupe) }` (`update_with_note`, 401-428); `Update(dupe) if dupe.first_field_match => log.first_field_match` else `log.updated` (`DuplicateUpdateResult::log`, 486-499). So a note-type mismatch is `conflicting` only for Update. The outcomes are committed in `crates/testkit/fixtures/parity/csv_guid.json` (`tools/parity/gen_csv_guid.py`, every row x every option) and replayed by `csv_guid_matches_real_anki` in `crates/core/src/import_export/text/tests.rs`. Jade matches all of it. **Known differences left (not fixed):** (a) a first-field match with several notes: Anki updates **all** of them (`for dupe in ctx.dupes`) and logs the highest-priority result; Jade updates the first match only. (b) Anki's `identical` (`equal_fields_and_tags`, line 617) compares tags only when the row has a tags column (`self.tags.as_ref().map_or(true, ...)`), and the `#tags:` global tags are not part of the row (`gather_tags`, `csv/import.rs:163`); so a row with identical fields whose note lacks the global tag is logged `duplicate` and the tag is **not** added, while Jade adds the tag and logs `updated`. Both are recorded in the report and in the OPEN_QUESTIONS entry.
**Text import update (TEXT-IMPORT-UPDATE-DECK).** Updating a note (dupe resolution Update, matched by guid or first field): the note is written only if its fields or tags differ. Either way, the note's missing cards are then generated into the row's deck (template override and shared sibling deck still first), so a row identical to its note can still add cards, and is logged `duplicate` (rslib/src/import_export/text/import.rs:401-428, :445-457, :486-499).
**Text import deck lookup (TEXT-IMPORT-DECK-ID).** A row's deck cell or the `#deck:` header is parsed with `NameOrId::parse` (an i64 is an id; csv/metadata.rs:599-607). It is looked up among normal decks only (text/import.rs:149-160): an id first, then a deck named that number, else by name, unicase (:174-184). If not found: a name is created as a normal deck, made unique with `+`, so a filtered deck's name gives a new normal deck "F+" (:276-290, decks/name.rs:153-165). A row id is not created: the row is skipped and logged in `missing_deck` (:257-267). The header value is always created by name, even a number (:161-167). Jade matches this, except that it reuses one "F+" for repeated rows where Anki makes "F++".
On Update, only mapped cells that are present in the row overwrite the existing note's fields. A field with no mapped column, or one past a short row's end, keeps its value. An explicitly empty mapped cell clears the field. A new note gets "" for such fields (rslib csv/import.rs:172-186, text/import.rs:401-428, :587-594).
CSV row with no first field (unmapped, or the row ends before it): Anki skips only a present, literally empty first cell (text/import.rs:252-254, :602-604). A None first field with a guid that exists follows the guid path in every mode (:318-335, :354-370): Update overlays the note and keeps its first field, Preserve gives first_field_match, Duplicate gives duplicate, and a different note type gives conflicting. Jade matches this. Jade difference (owner decision pending, CSV-FIRST-FIELD-ADD): a row that would add a note with an empty, whitespace-only or HTML-only first field (None with no guid or an unknown guid, "   ", "<br>") is skipped as empty_first_field, where Anki adds it (checksum :633-638 is None for a None field, so no dupes, so add_note). A literal "" is skipped by both, also with a known guid.


Header lines like `#separator:Tab`, `#html:true`, `#notetype column:1`, `#deck column:2`, `#tags column:5`, `#guid column:…`; duplicate resolution: update / keep both / skip; field mapping UI.

---

## 21. Undo, integrity checks and backups

- **Undo** is operation-based: every user-level op (answer card, edit note, delete, bulk change) records reversible row changes; Undo/Redo apply them and emit "what changed" so the UI refreshes only affected views. Answering a card is undoable even mid-session; the queue state is restored too. Each step has a number from a counter (`rslib/src/undo/mod.rs:43,199`; a redone step gets a new one); Jade's toasts use it to undo only their own op. Config writes are not undoable unless the caller asks (`rslib/src/config/mod.rs:85-95`). **Deviation (UNDO-STEP):** Anki's non-undoable config write clears both stacks (`begin_step(None)`); Jade's leaves them.
- **Check Database**: fixes invalid properties (e.g. bad due values, missing decks/note types, duplicate ordinals, cards with no note), rebuilds the tag list, reports what changed.
- **Check Database details** (Anki 26.09.4, `tools/parity/anki-ref/rslib/src/`; owner answer A-DBCHECK):
  - **`nextPos`**: set silently on every run, `0` without new cards, never reported (§3.5 `nextPos`).
  - **`last_review_time`**: the last statement of `storage/card/mod.rs` `fix_card_properties`. From the whole revlog in `order by cid, id` order, `scheduler/fsrs/memory_state.rs` `get_last_revlog_info` walks each card's entries: an entry with `ease > 0` that is not cramming (`type = 3` with `factor = 0`) sets the card's last reviewed time to `id / 1000`; a Manual entry (`type = 4`) with `factor = 0` (a reset) clears it; others are ignored. For every card whose `type` is not new and whose `data.lrt` differs, `lrt` is rewritten through `update_card` (so `mod` and `usn` are not touched and the rest of `data` is re-serialised) and counted; any fix marks the schema modified (`dbcheck.rs` `check_card_properties`, one-way sync). Cards without revlog entries and new cards are left alone. Jade: `dbcheck/check.rs` `fix_last_review_times`, reported as `dbcheck.lastReviewTimeFixed`.
  - **Cards of cloze note types are never deleted for their `ord`**: `dbcheck.rs` `remove_cards_without_template` returns `Ok(0)` for `NotetypeKind::Cloze` (`ord` is clamped to 0..=30000 by `fix_ordinal.sql`, nothing more). Jade used to delete cloze cards with `ord > 499`; that is removed.
  - **Original-deck repair: a deliberate, owner-approved difference (A-DBCHECK item 2).** Anki's `check_filtered_cards` only looks at cards with `odid > 0` whose current deck exists and is not filtered, and sets `odid = 0`, `odue = 0` without restoring `due`. Jade also repairs a card whose original deck is missing (or equals its current deck) and restores `due` from `odue` before clearing `odid`/`odue`, so a card that was borrowed by a filtered deck does not keep a placeholder due (negative, or a position) when it goes home. Jade keeps this because it protects the card's schedule.
  - **Jade-only**: an invalid card `type` or `queue` is reset (new card at the end of the new queue, or the queue matching its type); Anki cannot load such a card.
  - **Missing cards RULE (DBCHECK-MISSING-CARDS).** After the card repairs (duplicate ords and non-cloze cards with no template are removed), every note gets the cards it is missing: `dbcheck.rs:242-308` ends each note with `update_note_inner_generating_cards` → `generate_cards_for_existing_note` (`notetype/cardgen.rs:243-250`), which adds each required ord the note has no card for (normal: the front renders with the note's non-empty fields; cloze: one per cloze number), and card 0 when the note has no card and would get none (`ensure_not_empty`). Deck per new card: the template's deck override (normal note types only: cloze cards and the forced card 0 ignore it, `cardgen.rs:107-114`, `:172-178`) → the deck all the note's existing cards share (home deck: `odid` if set, else `did`) → the note type's last deck, config key `_nt_<ntid>_lastDeck` (`config/notetype.rs:61-64`, read once per note type) → Default; a missing or filtered deck means Default (`cardgen.rs:345-354`). Position: an existing new card's position, as is even under Random insert order (`cardgen.rs:301-306`); otherwise one `nextPos` is taken per note and randomised for a Random-order preset (`due_for_deck`, `:315-342`). Notes go note type by note type, in note id order. Anki reports no count for it (`CheckDatabaseOutput`, `dbcheck.rs:31-45`). Jade: `dbcheck/check.rs` `check_missing_cards` (via `cardgen`'s `generate_cards_for_note_with`; a normal note with as many cards as templates is skipped without reading it, as Anki's `generate_cards_for_notetype`), inside the `Op::CheckDatabase` transaction (one undo), and the op reports `cards`, `study_queues` and `browser_table` changes when it added a card. **Jade-only report line:** a note that had no card at all is still counted as `dbcheck.notesWithoutCards` (master, 2026-12-05; removing it needs the owner); generating a sibling for a note that keeps a card is silent, as in Anki. Jade reads only Anki's `_nt_<ntid>_lastDeck`, not its own Add screen's deck memory; the Add path writing Anki's key is queued (ADD-LASTDECK-WRITE). **Jade-only:** a note type whose rows, or whose notes' card rows, don't decode is skipped (its notes get no missing cards), as the other note type passes skip it, and counted as `dbcheck.notetypesSkipped`, so the rest of the check still commits; Anki's `?` stops the whole check there. A real database error (the same rows can't be re-read as plain SQLite values) still stops the check (`skip_if_decode_error`); a normal note type with no templates gets card 0 for a note without cards. Card generation itself (cloze numbers from every field, ord cap 499, cloze and forced-card-0 decks, per-card insert order) follows Anki since CARDGEN-PARITY-2; see §11.5.
  - **Revlog properties RULE (DBCHECK-REVLOG-FIXPROPS).** After the missing cards and before `nextPos`, `dbcheck.rs:421-428` `check_revlog` runs `storage/revlog/fix_props.sql:1-22` once over the whole revlog: `ivl` and `lastIvl` become `min(max(round(x), -2147483648), 2147483647)`, `time` becomes `min(max(round(time), 0), 2147483647)`, and `type` becomes 5 (Rescheduled) when `type = 0 AND time = 0 AND ease = 0`. Every expression reads the old values (an SQL `UPDATE`), so a `time` of 0.3 is rounded to 0 but the row keeps type 0. Only rows where one of the four values changes are written; `usn`, `cid`, `ease` and `factor` are untouched (there is no `mod` column). When any row changed, the schema is marked modified (one-way sync on the next sync) and the count is reported (`revlog_properties_invalid`, `dbcheck.rs:94-95`; Anki's test `dbcheck.rs:547-568`). A repaired type-0 row stops counting as a learning answer in the Today, Reviews and Hours graphs (`type IN (0, 1, 2, 3)`). Anki reports a History progress phase first (`dbcheck.rs:148-151`). Jade: `dbcheck/check.rs` `check_revlog`, after the `dbcheck.progress.history` phase (SQLite computes the new values with Anki's expressions, cast to INTEGER as the integer column stores them; each changed row is read once and written back through `put_row`, so the repair is part of the one `Op::CheckDatabase` undo), reported as `dbcheck.revlogPropertiesFixed`; a revlog-only fix reports `cards` and `study_queues` changes, not `notes` or `browser_table`. Tests: `dbcheck/tests/revlog.rs`.
- **Empty Cards**: lists cards whose template now renders an empty question and lets the user delete them.
- **Backups**: periodic while open (at least `backups.minimum_interval_mins` apart, default 30) plus on close; today's and yesterday's are all kept, the older ones thinned to `backups.daily`, `weekly` and `monthly` (12, 10 and 9 by default; `collection/backup.rs:36-37`, `is_recent`). **A deliberate difference (BACKUP-SETTINGS):** Anki thins after a forced backup too; Jade's forced ones (before a restore, an import or a full download, and Back Up Now) delete nothing, because Jade backs up before a restore and the file to restore may be one the counts would drop. The next automatic backup thins. A backup is a `.colpkg`.
- **Reading the open collection file: a deliberate difference (STORAGE-FD-LOCKS).** Anki's backup checkpoints and then reads the live file with a second descriptor (`collection/backup.rs:41-42`, `read_locked_db_file`). On POSIX systems closing any descriptor to a file drops every fcntl lock the process holds on it, and in WAL mode SQLite never re-takes its SHARED lock on the main file (`pager_unlock` leaves WAL-mode locks alone, `sqlite3.c` 60849), so after the first backup another process could checkpoint and delete `-wal`/`-shm` under the open collection (sqlite.org/howtocorrupt.html §2.2). Anki's full upload closes the collection first and reads the file afterwards (`sync/collection/upload.rs:46-47`), which is safe. Jade keeps the collection open for both and copies it with SQLite's online backup API instead (`SqliteStorage::copy_to`: one read transaction on the open connection, WAL pages included): the backup still checkpoints first and copies into its snapshot file; the full upload copies into a private temporary file and sends that, with no checkpoint, so it no longer fails with "collection busy". The bytes sent are an equivalent database, not a byte copy of the file.

---

## 22. Statistics
**Added graph span** (STATS-ADDED-SPAN): rslib sends every card's added day, `ceil((card secs − next_day_start)/86400)` (today 0, yesterday −1; rslib/src/stats/graphs/added.rs:9-20). The graph starts at `xMin` = −31 for a month, −90 for three months, −365 for a year and the oldest day for all time (no floor), and bins over `[xMin, 1]` (ts/routes/graphs/added.ts:49-75). So a month shows days −31..0 (32 days). Jade's core applies the same first day (`added_first_day`, stats/graphs.rs). A card added exactly on a day start counts for the day before (ceil; STATS-ADDED-DAY-BOUNDARY).

Anki's stats page (per deck or collection, period 1 month / 1 year / all):

Today (studied count, time, again count, correct %, learn/review/relearn/filtered split) · Future Due (forecast histogram, with backlog) · Calendar heatmap · Reviews (count & time per day, stacked by type) · Card Counts (new/learning/relearning/young/mature/suspended/buried) · Review Intervals histogram · Ease (SM-2) **or** Card Difficulty / Stability / Retrievability (FSRS) · Hourly Breakdown · Answer Buttons · Added · **True Retention** table (pass rate of young/mature reviews by period). Young = interval < 21 days, mature ≥ 21.

**RULE (true retention rows):** a revlog row counts toward true retention when it has a rating (`ease > 0`), is not cramming (not a filtered-deck row with `factor = 0`), and the card's previous interval was at least a day: `type = 1` (review), or `lastIvl ≥ 1` (days), or `lastIvl ≤ −86400` (seconds). So a learn or relearn answer whose previous interval was a day or more counts, and so does a non-cram filtered review; a 10-minute step (`lastIvl = −600`) does not. Pass = button > 1, fail = Again; young/mature split on `lastIvl < 21` (negative values are young). Source: `tools/parity/anki-ref/rslib/src/stats/graphs/retention.rs:55-72`, `rslib/src/revlog/mod.rs:115-131`. Jade applies it in `TRUE_RETENTION_ROWS` (`crates/core/src/stats/graphs.rs`), used by the Stats true-retention table and the Insights retention; it keeps Jade's `ANSWERS` bound (`type` 0–3, `ease` 1–4) in place of `ease > 0`, which differs only on malformed rows (the FSRS-MALFORMED-ROWS precedent). Periods end at the next day start: today, yesterday, the last 7, 30 and 365 days, and all time (within the graphs' revlog window, see L4) (`retention.rs:17-45`).

**RULE (Stats graphs, revlog).** Anki builds the revlog graphs from one revlog load and per-graph row filters. Source paths are under `tools/parity/anki-ref/rslib/src/`. Jade's version is `crates/core/src/stats/graphs.rs`.
- **L1 Today, mature.** A Today answer counts as mature when `lastIvl ≥ 21`, whatever its kind (learn, review, relearn or filtered), not only review rows (`stats/graphs/today.rs:29-35`).
- **L2 Hourly Breakdown.** Skips filtered rows (type 3), as well as manual and rescheduled ones (`stats/graphs/hours.rs:32-40`).
- **L3 Answer Buttons.** Learn, relearn *and* filtered rows go in Learning. Only review rows split into young and mature on `lastIvl` (`stats/graphs/buttons.rs:72-76`).
- **L4 True retention window.** With a range of `days > 0`, the graphs' revlog starts at `next_day_at − (days + 1) × 86400` s. With `days = 0` it starts at 0 (`stats/graphs/mod.rs:43-57`, `storage/revlog/mod.rs:122-133, 175-180`). True retention sees only those rows, so in a ranged view "all time" (and any period longer than the window) covers just the window (`retention.rs:16-45`).
- **L5 True retention end.** Every true-retention period ends at the next day start, so rows dated after today count nowhere (`retention.rs:63-64`). Today's own stats have no upper bound (`today.rs:12-16`).
- **L6 NULL `lastIvl`.** Anki's schema forbids it (`storage/schema11.sql:57`), and so does ours. A damaged file could still hold one, so Jade reads it as young everywhere, as the Insights tree does: `COALESCE(lastIvl, 0)` in the Reviews and True Retention splits, Today's mature totals skip it (`TOTAL` ignores NULL), and Answer Buttons put a review row with it in Young (the `CASE` falls to its `ELSE`). A NULL there must never fail the whole call.
- **L7 Row filter.** Today, Reviews and Hourly Breakdown filter rows on their kind only (`type` 0–3), so a learn, review, relearn or filtered row with no button (`ease` 0) still counts as an answer (and as not correct) (`stats/graphs/today.rs:17-22`, `reviews.rs:13-17`, `hours.rs:33-40`). Answer Buttons also need a button 1–4 (`buttons.rs:36-38, 86-92`). Jade uses `ANSWER_KINDS` for the first three and `ANSWERS` for Buttons.
- **Range window, Hours and Buttons.** Hourly Breakdown and Answer Buttons in a range of `days` count rows from exactly `days` × 86400 s before the next day start: Anki loads a day more (L4), but its period buckets skip a row only when it is earlier than `next_day_start − days × 86400` (`hours.rs:18-31, 44-49`, `buttons.rs:18-31, 41-45`). A row at that stamp counts, one a second earlier does not.
- **L8 Reviews day and window.** Anki's Reviews day is `(secs − next_day_start) / 86400` truncated toward zero (`reviews.rs:18`), not the floor-plus-one day the other revlog series use: a row at exactly the start of today is day −1, a row in the middle of yesterday is day −1, and a row just after the next day start is day 0. With a range, Anki loads the revlog from `next_day_start − (days + 1)` days (L4) and the graph starts at day −30 for a month, −89 for three months and −364 for a year (`ts/routes/graphs/reviews.ts:97-110`). So a month shows a row a second before `next_day_start − 30` days (day −30) but not one at `next_day_start − 31` days (day −31). Jade's `review_days` returns those days (`reviews_first_day`; any other range starts at `−days`). How many bars the month draws (30 or 31) is a UI matter, left to STATS-REVIEWS-31-BARS.
- **Hours.** Anki's hour is the local clock hour of the review at today's UTC offset, `((secs + offset) / 3600) % 24` (`hours.rs:42`). Jade takes the hours since the study day start and adds the rollover hour; the study day starts at the rollover hour local time, so both give the same hour, half-hour offsets included (pinned by a test at UTC+5:30).

**RULE (Stats graphs, cards).** Anki builds the card graphs from the searched cards in Rust (`stats/graphs/*.rs`). Jade's version is `crates/core/src/stats/graphs.rs`.
- **C1 Review Intervals.** Count review *and* relearning cards (`type` 2 or 3), by `ivl` (`stats/graphs/intervals.rs:12-18`).
- **C2 Ease (SM-2).** Counts review and relearning cards that have no FSRS memory state, by `factor / 10`. A card has a memory state when `cards.data` holds both `s` and `d` (`stats/graphs/eases.rs:16-30`, `storage/card/data.rs:81-91`).
- **C3 Difficulty, Stability, Retrievability (FSRS).** Count every card with a memory state, whatever its type, new and learning cards included. Difficulty `(d − 1) / 9 × 100` and retrievability `R × 100` floor into 1-wide bins, with 100 % in bin 99 (`percent_to_bin`, `eases.rs:88-95`, `retrievability.rs:38-41`). Stability rounds to whole days (`intervals.rs:29`). Jade reads retrievability with `card_retrievability` (last review time, else estimated from due and interval), Anki's `seconds_since_last_review` (`browser_table.rs:131-143`).
- **C4 Future Due.** Skips new cards (by `type`, so a buried new card too) and suspended cards. The due is the home due of a card in a filtered deck. A due above 1,000,000,000 is a timestamp: its day is `(due − next_day_start) / 86400`, truncated toward zero, so a learning card due an hour into tomorrow is on day 0 and one due exactly a day before the next day start is on day −1. Otherwise the day is `due − today`. A buried card counts unless its day is 0 or earlier (`stats/graphs/future_due.rs:18-41`, `scheduler/timing.rs:182-184`). Intended difference: Jade reads the home due only when `odid != 0 AND odue != 0` (a filtered card with `odue` 0 keeps its own due), the guard Jade uses everywhere for the original due.
- **Malformed rows.** Ease and the FSRS graphs share one memory-state check, `CardData::from_json` + `memory_state()`, so every review or relearning card lands in exactly one of them. A `cards.data` that is not text (blob, NULL, number) is no data, as Anki's `CardData` FromSql (`storage/card/data.rs:115-123`), and never fails the call. Unreadable JSON, a non-number `s`/`d`, or a value infinite as `f32` (such as `1e39`) is no memory state.
- **Insights forecast (Jade only).** The Insights tree's 7/30-day forecast keeps Jade's own convention (queues 1–4, learning dues floored to a study day) and is not Anki's Future Due; Anki has no Insights.

**Insights terms (Jade only; Anki has no Insights).** A *counted answer* is a revlog row in `ANSWERS` (`type` 0 to 3, `ease` 1 to 4, `crates/core/src/stats/graphs.rs`); manual (4) and rescheduled (5) rows and ease 0 never count. *Right* = Hard, Good or Easy; *wrong* = Again, as in Anki's Answer Buttons graph. The per-card tally and the card map count every counted answer, learning steps and cram included (the owner's "how many times you got this question right/wrong"). Insights' True retention counts only the rows of the RULE above (`TRUE_RETENTION_ROWS`), so it matches the Stats true-retention table. *Last result* = the ease of the card's newest counted answer; "Wrong only" filters on it (A-INSIGHTS-WRONG-ONLY). Windows are study days with the day rollover: week = days −6..0, month = days −29..0, and the previous window is the same length just before it. A card in a filtered deck counts in its home deck (`odid`), and filtered decks never appear in the tree. The deck streak (off unless Settings turns it on) is the run of study days with a counted answer on a card whose home deck is in the subtree; it ends today, or yesterday when today has none yet, and days after today don't count. The revlog pass looks up each row's card in `cards`, so answers of deleted cards never count: the rule A-STREAK-ORPHANS set for the collection streak (`stats/insights_tree.rs`, `revlog_pass_sql` and `streaks`).

All stats are computed from `revlog` + `cards`. Card Info shows one card's full history and FSRS state.

---

## 23. Anki's sync (context only)

Anki sync is client-server with **USN-based incremental sync**: each sync, the server's USN increments; locally changed rows carry `usn = −1` and are stamped with the new server USN when sent. A **schema change** (`col.scm` modified — e.g. editing a note type's fields or templates, or changing only its sort field, `notetype/schemachange.rs:76-79`) forces a **one-way full sync** (upload or download). Media syncs separately. Third-party access to AnkiWeb is prohibited by its terms, so **the clone ships its own sync server** (see `SYNC_PROTOCOL.md`), reusing the same *concepts* (usn, mtime, graves, schema-change → full sync).

---

## 24. Legal constraints for a clone

- **Code:** Anki is AGPL-3.0-or-later (with some BSD-3 portions). Copying or porting its code makes the clone AGPL. The kit defaults the project to **AGPL-3.0-or-later**, which also allows consulting Anki's `.proto` definitions for import/export interop. If a different license is wanted, Claude Code must implement purely from this spec and never copy Anki code.
- **Name:** "Anki" is a registered trademark of Ankitects Pty Ltd. The clone must **not** use "Anki" in its name, icon or marketing beyond factual compatibility statements ("imports .apkg files").
- **Services:** do not call AnkiWeb or scrape shared decks/add-ons; users import files they downloaded themselves.
- **Fonts & icons:** Apple's SF Pro and SF Symbols are licensed only for apps on Apple platforms — **don't bundle them**. Use system font stacks (which resolve to SF on macOS) plus an open font (Inter) elsewhere, and an open icon set.
- **FSRS crate:** BSD-3-Clause — fine for any license.

---

## 25. The 30 things a clone most often gets wrong

1. Treating notes and cards as one thing.
2. Calendar days instead of rollover-based study days.
3. Storing review `due` as a timestamp instead of a day number.
4. Forgetting that `left % 1000` is the remaining-step count.
5. Missing the Hard-on-first-step special case.
6. Computing Hard/Good/Easy independently (they must chain with min constraints).
7. Applying the interval modifier under FSRS.
8. Unseeded (non-deterministic) fuzz — previews then disagree with results.
9. Fuzzing intervals < 2.5 days.
10. Not converting long learning steps into interday (queue 3) cards.
11. Limits applied per deck instead of per deck *tree*.
12. New cards not respecting the remaining review limit.
13. Showing learning cards ahead of time without the learn-ahead rule.
14. Instant repeat of a just-failed learning card when it's the only card left.
15. Not unburying at rollover.
16. Unsuspend restoring the wrong queue.
17. Deleting cards when a template stops matching (should be additive).
18. `{{FrontSide}}` treated as non-empty during card generation.
19. Filters applied left-to-right.
20. Nested clozes and `c1,2` not supported.
21. Running card JavaScript with access to the app.
22. Media filename collisions silently overwriting files.
23. Tag storage without the padding spaces (breaks `tags like '% x %'` queries).
24. Case-sensitive deck/tag/note-type names.
25. Deck names stored with `::` in schema 18 (must be `\x1f`).
26. Not reading zstd-compressed Latest `.apkg` files.
27. Importing by note id instead of GUID.
28. Revlog `ivl` sign convention (negative = seconds).
29. Recording answer time uncapped.
30. Undo that restores the card but not the queue / counts.
