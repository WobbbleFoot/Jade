# IPC contract (Tauri commands and events)

_Owner: master. Generated at P00.07 together with the stubs in `app/src-tauri/src/commands/<file>.rs`; the TypeScript source of truth is `app/src/ipc/bindings.ts` (`just bindings`, master only). Changing a signature is a CCR._

## Conventions

- Commands are `async`, grouped by feature prefix, and return `Result<T, AppError>`. In TypeScript each returns `{ status: "ok", data: T } | { status: "error", error: AppError }` (tauri-specta `ErrorHandlingMode::Result`). Framework failures (unknown command, bad arguments) reject the promise instead.
- Mutations return `OpOutput<T> { output, changes: OpChanges, op, undo_step: Option<u32> }` (`undoStep`: the op's own undo entry, null when it left none). The UI maps `changes` to query invalidations (P09.02 `invalidateFor`); the shell also emits `op_changes` to all windows.
- **Long jobs** take a `jobId: number` issued by `jobs_new_id` (unique per process; ids below 2^20 are a legacy range accepted until JOBID-STRICT, CCR-JOBID-1; cancel scoping protects UI jobs once JOBID-UI switches the app to issued ids), emit `progress { jobId, progress }` while running, resolve with the final result and can be cancelled with `jobs_cancel(jobId)` (P09.03).
- **Bodies** are thin adapters over `jade-core`, run on `spawn_blocking` with the collection lock (ADR-0007). The feature owner wires a body once both its core step and P09.02 (collection-access helper) are merged; anything merged earlier is wired by platform in P09.02.
- **Whose collection.** A command is for the collection that was open when it was sent. If a profile switch or a restore opens another one while it waits, it is refused before it reads or writes anything: `Conflict` with `details.reason = "anotherCollection"` (RECOVERY-SEAMS-r1). A profile that is only renamed, or whose restore changed nothing, stays the same collection. The page sends every command through `app/src/ipc/invoke.ts`: after such a refusal it sends no other command that needs the collection until it has heard `profile_switched`. A new command is held back like that unless it is on the list there.
- i64 values (ids, timestamps) are TS `number` (OPEN_QUESTIONS Q6). Field names are camelCase. Paths are strings validated by the shell.
- **Registering a command (PER-COMMAND-CAPS).** A command is callable only when it is in the registry (`commands/mod.rs`, master) **and** in a `cmds-*` set in `app/src-tauri/permissions/command-groups.toml` (platform's file; the master edits it at registration). The lock test `shell/capability_lock.rs` fails the build for a command in no set, a stale set entry, or a window without a command capability. Secondary windows get only the sets their screens call.
- **Mock IPC (P00.08).** `app/src/ipc/mock/base.ts` (master) implements every command over an in-memory store seeded by `fixtures.ts`; the type `MockCommandHandlers` makes a missing command a compile error. Feature owners refine behaviour in `scenarios/<feature>.ts` (registry in `scenarios/index.ts`, master-owned). Run `just dev-mock` (or `VITE_IPC=mock`), choose data with `?dataset=typical|empty` and simulate slowness with `?latency=<ms>`. Mocks fail with `fail(kind, message)` to return typed `AppError`s. Playwright (`just test-e2e`) runs against the mock.

## Events (Rust → UI)

| Event | Payload | Emitted by |
|---|---|---|
| `progress` | `ProgressEvent { jobId, progress: { label, current, total? } }` | platform job runner (P09.03) |
| `op_changes` | `OpChangesEvent { changes, op, originWindow }` | platform command layer after every mutation (P09.02) |
| `collection_health` | `CollectionHealth { openProblem, switchProblem, backupTrouble }` | platform, whenever a command may have changed whether a profile is open, and when automatic backups begin to fail or work again (DAMAGED-WAY-OUT 5, 6) |
| `day_rolled_over` | `DayRolledOverEvent { daysElapsed }` | platform timer (P09.07) |
| `sync_state` | `SyncStateEvent { status }` | sync (P13.06/P13.07) |
| `deep_link` | `DeepLinkEvent { url }` | platform (P09.06); `shell/open.rs`. Import links name importable files only. While no main page listens, or a window is being built, every file and the newest study link wait for `app_take_deep_links` (START-LINKS) |
| `media_changed` | `MediaChangedEvent { changed }` | sync media tracking (P07.03) |
| `files_dropped` | `FilesDroppedEvent { dropId, names, x, y }`: names only, never paths | platform `shell/dropped.rs`, to the window a drop landed on, for every dropped path Import can't open (Import opens packages, `.csv`, `.tsv` and `.txt`; the page says so when no field takes the drop); `x`, `y` from the webview's top left, physical pixels on Windows and logical ones elsewhere (DROP-MEDIA, START-LINKS) |
| `close_sync_reopened` | `CloseSyncReopenedEvent` (no payload: `null`) — to main only | platform `shell/close.rs`, when main is shown again (second launch, Dock, menu, a new main) while it is hidden for a background close sync; the page cancels the close and keeps the window (SYNC-CLOSE-BG-b-r1 D1, CCR-SYNC-CLOSE-BG-1) |
| `window_target_changed` | no payload (`null`) — to that window only | platform `windows_open` on an open window (OPTIONS-WINDOW b) |
| `menu_action` | `MenuActionEvent { action: MenuAction }` (57 actions, `app/src/platform/actions.json`) — to the focused window only | platform native menu (P09.05, CCR-1) |

## Commands

`app_info() → AppInfo` (platform, P00.05) is implemented.

### `profiles_*` — `commands/profiles.rs` — owner: platform

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `profiles_list` | — | `Vec<ProfileInfo>` | P09.01 | All profiles, last used first. |
| `profiles_current` | — | `Option<String>` | P09.01 | Name of the open profile. |
| `profiles_health` | — | `CollectionHealth { openProblem, switchProblem, backupTrouble }` | DAMAGED-WAY-OUT 5, 6 (CCR-COLLECTION-HEALTH) | `backupTrouble { profile, cause }`: the last automatic backup of the open profile failed, over something in the collection (`data`) or the disk or folder (`disk`); null once one works. `openProblem`: null while a profile is open; else which profile failed to open and the reason, as in `profiles_open`, with its backups (null when the backups folder can't be read). `switchProblem`: the same for the profile the user last tried to switch to while another one stayed open; it can be restored too (`import_colpkg`). Main window only. |
| `profiles_open` | name: String | `()` | P09.01 | Closes the current collection (with backup) and opens this profile. A collection that can't be opened is left as it is, and the error says why in `details.reason`: `missing`, `damaged`, `inUse`, `newer` or `unreadable` (DAMAGED-WAY-OUT). |
| `profiles_create` | name: String | `()` | P09.01 | Creates an empty profile. |
| `profiles_rename` | old_name: String, new_name: String | `()` | P09.01 | Renames a profile. Refused while another process has it open (`details.reason` `inUse`), as `profiles_remove` is. |
| `profiles_remove` | name: String | `()` | P09.01 | Deletes a profile and its data (UI confirms first). |

### `jobs_*` — `commands/jobs.rs` — owner: platform

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `jobs_new_id` | — | `u32` | JOBID-CROSS-WINDOW | Issues a job id for the calling window, unique per process (CCR-JOBID-1). |
| `jobs_cancel` | job_id: u32 | `()` | P09.03 | Requests cooperative cancellation of a running job. Only the window that was issued the id (or anyone, for legacy ids below 2^20 and Rust-owned system ids) can cancel; otherwise a silent no-op (CCR-JOBID-1). An issued id not yet started is cancelled on arrival: its command returns Interrupted before any work (JOB-CANCEL-EARLY). |

### `collection_*` — `commands/collection.rs` — owner: core-storage

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `collection_undo` | refuse_op: Option<Op> (TS `refuseOp: Op \| null`, required), only_step: Option<u32> (TS `onlyStep: number \| null`, required) | `OpOutput<()>` | P01.10; UNDO-MENU (CCR-UNDO-REFUSE-1); UNDO-STEP (CCR-UNDO-STEP) | Undoes the last op; result carries changes and the op label. When the top entry is `refuse_op`, nothing changes and the result is `Conflict` with `details.reason = "refusedOp"` (secondary windows pass `answerCard`, the main window `null`). With `only_step`, an entry of any other number (or an empty stack) is refused the same way with `"notLatest"`: a toast passes the `undoStep` of its own op, Edit > Undo passes `null`. `refuse_op` is checked first. |
| `collection_redo` | refuse_op: Option<Op> (TS `refuseOp: Op \| null`, required) | `OpOutput<()>` | P01.10; UNDO-MENU (CCR-UNDO-REFUSE-1) | Redoes the last undone op; `refuse_op` as for `collection_undo`. |
| `collection_undo_status` | — | `UndoStatus` | P01.10 | Labels for the Undo/Redo menu items. |
| `menu_set_undo_labels` | undo: String, redo: String | `()` | UNDO-MENU-LABEL | Main window only (cmds-main-shell); labels sanitized (≤ 120 chars), deduplicated; "" = catalogue title; no-op without a native menu bar. |

### `decks_*` — `commands/decks.rs` — owner: core-storage

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `decks_get` | id: DeckId | `Option<Deck>` | P01.04 | A deck. |
| `decks_get_all` | — | `Vec<Deck>` | P01.04 | All decks, as `Deck::listed()`: a filtered deck's searches are empty here. |
| `decks_tree` | — | `DeckTreeNode` | P01.04 | Hierarchy without counts (pickers). Joining `name` along the tree with `::` gives the full name, also for a deck past the nesting limit, whose `name` has several levels (IMPORT-LIMITS). |
| `decks_add` | name: String | `OpOutput<DeckId>` | P01.04 | Adds a deck (parents created). |
| `decks_update` | deck: Deck, base: Deck | `OpOutput<()>` | P01.04 | Saves the deck settings that differ from `base` (the deck as the screen read it), then runs a pending FSRS recompute. |
| `decks_rename` | id: DeckId, new_name: String | `OpOutput<()>` | P01.04 | Renames a deck (children move). |
| `decks_reparent` | ids: Vec<DeckId>, new_parent: Option<DeckId> | `OpOutput<u32>` | P01.04 | Drag & drop in the deck list. |
| `decks_remove` | ids: Vec<DeckId>, cards: RemoveDeckCards | `OpOutput<u32>` | P01.04 | Removes decks. |
| `decks_set_current` | id: DeckId | `OpOutput<()>` | P01.04 | Selects the deck to study. |
| `decks_set_collapsed` | id: DeckId, collapsed: bool, browser: bool | `OpOutput<()>` | P01.04 | Collapses a deck in the list or browser sidebar. |
| `decks_config_all` | — | `Vec<DeckConfigWithUse>` | P01.05 | All presets with use counts. |
| `decks_config_for_deck` | deck_id: DeckId | `DeckConfig` | P01.05 | The preset governing a deck. |
| `decks_config_add` | name: String | `OpOutput<DeckConfigId>` | P01.05 | Adds a preset with defaults. |
| `decks_config_update` | config: DeckConfig, base: DeckConfig | `OpOutput<()>` | P01.05 | Saves the preset options that differ from `base` (the preset as the screen read it), then runs a pending FSRS recompute. |
| `decks_save_options` | save: DeckOptionsSave | `OpOutput<()>` | OPTIONS-ONE-SAVE | Saves the Deck Options screen as one operation (removed presets, new and edited presets, the deck, its subdecks), then runs a pending FSRS recompute. If anything fails, nothing is saved. |
| `decks_config_remove` | id: DeckConfigId | `OpOutput<()>` | P01.05 | Removes a preset (decks fall back to Default), then runs a pending FSRS recompute. |

### `config_*` — `commands/config.rs` — owner: core-storage

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `config_get_preferences` | — | `Preferences` | P01.03 | Settings window values. |
| `config_set_preferences` | prefs: Preferences, base: Preferences | `OpOutput<()>` | P01.03 | Saves the settings window values that differ from `base` (what the window showed), then runs a pending FSRS recompute. |
| `config_get_bool` | key: BoolKey | `bool` | P01.03 | A boolean setting. |
| `config_set_bool` | key: BoolKey, value: bool | `OpOutput<()>` | P01.03 | Sets a boolean setting. |
| `config_get_json` | key: String | `Option<Json>` | P01.03 | A raw JSON value (UI-only keys like savedSearches). |
| `config_set_json` | key: String, value: Json, undoable: bool | `OpOutput<()>` | P01.03; UNDO-STEP (CCR-UNDO-STEP) | Sets a raw JSON value. `undoable = false` (the Add window's pins) leaves no undo entry and keeps the Undo and Redo stacks; other windows still get `op_changes`. |

### `tags_*` — `commands/tags.rs` — owner: core-storage

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `tags_all` | — | `Vec<Tag>` | P01.08 | All tags. |
| `tags_tree` | — | `Vec<TagTreeNode>` | P01.08 | Tag hierarchy for the sidebar. Names past 1,000 characters are shortened; all names together stay within 64 MiB. |
| `tags_rename` | old_name: String, new_name: String | `OpOutput<u32>` | P01.08 | Renames a tag and its children. |
| `tags_reparent` | tags: Vec<String>, new_parent: Option<String> | `OpOutput<u32>` | P01.08 | Moves tags under a parent. |
| `tags_remove` | tags: Vec<String> | `OpOutput<u32>` | P01.08 | Removes tags everywhere. |
| `tags_clear_unused` | — | `OpOutput<u32>` | P01.08 | Drops unused tags. |
| `tags_set_collapsed` | tag: String, collapsed: bool | `OpOutput<()>` | P01.08 | Collapses a tag in the sidebar. |

### `media_*` — `commands/media.rs` — owner: core-storage

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `media_add_file` | desired_name: String, data: Vec<u8> | `String` | P07.01 | Adds a file (paste/drop); returns the final name. |
| `editor_add_dropped_media` (`shell/dropped.rs`) | drop_id: u32, indexes: Vec<u32> | `Vec<DroppedMedia>` | DROP-MEDIA; DROP-WORDS | Main, Add and Browse only. Stores files of the calling window's last drop (`files_dropped`), by index, once. One answer per index: `{ kind: "stored", name }`, `{ kind: "tooLarge" }` (over `MAX_MEDIA_FILE_BYTES`) or `{ kind: "failed" }`. |
| `media_check` | job_id: u32 | `OpOutput<MediaCheckOutput>` | P07.02, MEDIA-CHECK-OPCHANGES | Check Media; a rewrite or an undo clear broadcasts `op_changes`. |
| `media_trash_unused` | names: Vec<String> | `OpOutput<u32>` | P07.02 | Moves unused files to the trash. |
| `media_restore_trash` | — | `u32` | P07.02 | Restores trashed files. |
| `media_empty_trash` | — | `u32` | P07.02 | Deletes trashed files. |
| `media_tag_missing` | output: MediaCheckOutput | `OpOutput<u32>` | P07.02 | Tags notes with missing media. |

### `maintenance_*` — `commands/maintenance.rs` — owner: core-storage

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `maintenance_check_database` | job_id: u32 | `OpOutput<CheckDatabaseOutput>` | P12.07a; CHECK-DB-BACKUP | Check Database. Makes a normal backup first, or a raw copy of the file when that fails (`rawCopyPath`). A damaged file that can't be copied is left alone, and `noCopyCause` says why (`diskFull`, `notWritable`, `other`). After a rebuild, Cancel no longer stops it. |
| `maintenance_empty_cards_report` | — | `Vec<EmptyCardsNote>` | P12.07a | Cards whose question is now empty. |
| `maintenance_remove_empty_cards` | card_ids: Vec<CardId> | `OpOutput<u32>` | P12.07a | Deletes empty cards. |

### `notes_*` — `commands/notes.rs` — owner: templates

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `notes_new` | notetype_id: NotetypeId | `Note` | P02.07 | A blank note (sticky fields kept). |
| `notes_defaults_for_adding` | home_deck_id: Option<DeckId> | `DeckAndNotetype` | ADD-DEFAULTS-CORE | The Add screen's default deck and note type. |
| `notes_draft_load` | — | `KeptDraft` | QUIT-KEEPS | Add's unsaved draft in this profile (a file, not collection data), marked as being restored until the next save, and the opening it is from. Never waits for the collection. |
| `notes_draft_save` | opening: u32, draft: AddDraft | `()` | QUIT-KEEPS | Keeps the draft. `Conflict` (`anotherCollection`) once `opening` is over; `InvalidInput` over 10 MB. |
| `notes_draft_clear` | opening: u32 | `()` | QUIT-KEEPS | Removes the draft. |
| `notes_default_deck_for_notetype` | notetype_id: NotetypeId | `Option<DeckId>` | ADD-DEFAULTS-CORE | The note type's last normal deck, if any. |
| `notes_get` | id: NoteId | `Option<Note>` | P01.07 | A note. |
| `notes_card_ids` | id: NoteId | `Vec<CardId>` | P01.07 | A note's cards. |
| `notes_add` | note: Note, deck_id: DeckId, fieldNames: string[] | `OpOutput<NoteId>` | P02.07, NOTE-ADD-LAYOUT-GUARD | Adds a note and its cards; a stale field layout is refused (Conflict). From the Add window it also removes the draft file (QUIT-KEEPS). |
| `notes_update` | note: Note, fieldNames: string[], base: NoteContent \| null | `OpOutput<()>` | P02.07, NOTE-UPDATE-LAYOUT-GUARD, CCR NOTE-BASE | Saves a note; a stale field layout is refused (Conflict). `base` (`{ fields, tags }`) is what the editor last read or saved: only what was edited since is saved, on top of the note as it is stored now, per field and per tag (the editor wins in a field changed on both sides). `null` writes the whole note. After a save the next base is what was sent. |
| `notes_remove` | ids: Vec<NoteId> | `OpOutput<u32>` | P02.07 | Deletes notes. |
| `notes_fields_check` | note: Note | `NoteFieldsState` | P02.07 | Empty/duplicate/cloze warnings. |
| `notes_find_duplicates` | notetype_id: NotetypeId, field_name: String, search: String | `Vec<DuplicateGroup>` | P02.07 | Find Duplicates. |
| `notes_add_image_occlusion` | note: ImageOcclusionNote, deck_id: DeckId | `OpOutput<NoteId>` | P12.03a | Creates an IO note. |
| `notes_get_image_occlusion` | id: NoteId | `ImageOcclusionNote` | P12.03a | Loads an IO note for editing. |
| `notes_update_image_occlusion` | id: NoteId, note: ImageOcclusionNote, base: Option\<ImageOcclusionNote\> | `OpOutput<()>` | P12.03a | Saves what was edited in an IO note since `base`, the note as it was read (IO-KEEP); a shape's `raw` goes back as it came. `note.tags` is ignored: the stored tags stay. |
| `notes_generate_latex` | note_ids: Vec<NoteId>, job_id: u32 | `LatexOutput` | P12.04 | Generates LaTeX images. |

### `notetypes_*` — `commands/notetypes.rs` — owner: templates

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `notetypes_get` | id: NotetypeId | `Option<Notetype>` | P01.06 | A note type. |
| `notetypes_names` | — | `Vec<NotetypeNameIdUse>` | P01.06 | Note types with use counts. |
| `notetypes_stock` | kind: StockNotetypeKind | `Notetype` | P02.06 | A fresh stock note type (for Add Note Type). |
| `notetypes_add` | notetype: Notetype | `OpOutput<NotetypeId>` | P02.08 | Adds a note type. |
| `notetypes_update` | notetype: Notetype | `OpOutput<()>` | P02.08; NOTETYPE-SAFE | Saves fields/templates/CSS. `Conflict` (`details.code = "notetypeChanged"`) when the stored note type's `mtime` differs from the one sent: load it again. |
| `notetypes_card_removals` | notetype: Notetype | `u32` | P02.08 | Cards a save would delete. |
| `notetypes_clone` | id: NotetypeId, new_name: String | `OpOutput<NotetypeId>` | P02.08 | Clones a note type. |
| `notetypes_remove` | id: NotetypeId | `OpOutput<()>` | P02.08 | Deletes a note type and its notes. |
| `notetypes_change` | request: ChangeNotetypeRequest | `OpOutput<()>` | P02.08; NOTETYPE-SAFE | Change Note Type with mapping. `request.currentSchema` is the one from `notetypes_change_defaults`; `Conflict` (`details.code = "notetypeChanged"`) once the schema has changed since: load the mapping again. |
| `notetypes_change_defaults` | old_notetype_id: NotetypeId, new_notetype_id: NotetypeId | `NotetypeChangeDefaults` | NOTETYPE-SAFE | The mapping Change Note Type starts from (`{ currentSchema, newFields, newTemplates }`, as in the request): same names, then the rest in order. `newTemplates` is `null` when either type is cloze. |
| `notetypes_check_draft` | original: Notetype, draft: Notetype | `NotetypeDraftCheck` | SCHEMA-CHECK-CORE (CCR-SCHEMA-1); NOTETYPE-LINT-CORE (CCR-LINT-1); LINT-INVERTED-SIGIL (CCR-LINT-SIGIL) | Schema change, per-item name problems and the template lint for an unsaved draft (pure, no collection lock). `NameProblem` = `"empty"\|"characters"\|"reserved"\|"duplicate"`. `templateIssues: CardTypeIssues[]` is index-aligned with `draft.templates` (a cloze draft's card types past the first get none); `CardTypeIssues = { front: TemplateIssue[], back: TemplateIssue[] }`; `TemplateIssue` is tagged by `kind`: `unknownField {name}`, `unclosedSection {name, sigil: "#"\|"^"}` (the opener as written; LINT-INVERTED-SIGIL, CCR-LINT-SIGIL), `unexpectedClose {name, expected: string\|null}`, `sectionsTooDeep {limit}` (IMPORT-LIMITS), `unclosedTag`, `noFrontField`, `noCloze`, `duplicateFront {other}` (0-based card type index). Advisory: save still runs Anki's checks (ANALYSIS §11.7). The bindings also export the constant `SPECIAL_FIELDS` (the 8 template keywords that aren't note fields). |

### `render_*` — `commands/render.rs` — owner: templates

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `render_card` | card_id: CardId, options: RenderOptions | `RenderedCard` | P02.09 | Renders a card for the card frame. |
| `render_card_sound` | filename: String | `SoundBytes` (raw bytes, `ArrayBuffer` in the page) | SOUND-UBUNTU | One sound directly in the media folder, at most 16 MiB, for the app page to play when the web view can't play a card's sound (Linux, WebKitGTK before 2.54.5). InvalidInput on engines that play it in the card and over the limit, else NotFound. Main, Add, Browse, Note Types; never a card. |
| `render_note_preview` | note: Note, template_idx: u16, options: RenderOptions | `RenderedCard` | P02.09 | Renders an unsaved note. |
| `notetypes_render_preview` | notetype: Notetype, note: Note, template_idx: u32, options: RenderOptions | `RenderedCard` | CCR-20 | Renders a card from an unsaved note type (no writes). |
| `render_typed_answer` | answer_html: String, typed: String | `TypedAnswer` | P02.09; STUDY-WIRE (CCR-TYPED-ANSWER, replaces `render_compare_answer`); TYPED-CAP | Fills the type-in comparison into a rendered card's answer HTML (card frame only) and returns it as plain text runs too. `typed` is untrusted text. Over 2,000 characters on either side: both texts whole, not letter by letter. |

### `scheduler_*` — `commands/scheduler.rs` — owner: scheduler

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `scheduler_answer_card` | answer: CardAnswer | `OpOutput<AnswerResult>` | P03.07, CCR-12 | Answers a card; `leeched` drives the leech toast. |
| `scheduler_states` | card_id: CardId | `SchedulingStates` | P03.06 | Current state and outcomes. |
| `scheduler_bury_or_suspend` | card_ids: Vec<CardId>, mode: BuryOrSuspendMode | `OpOutput<u32>` | P03.08 | Bury or suspend cards. |
| `scheduler_bury_notes` | note_ids: Vec<NoteId> | `OpOutput<u32>` | P03.08 | Bury notes. |
| `scheduler_unsuspend` | card_ids: Vec<CardId> | `OpOutput<u32>` | P03.08 | Unsuspend cards. |
| `scheduler_unbury_deck` | deck_id: DeckId, mode: UnburyDeckMode | `OpOutput<u32>` | P03.08 | Unbury a deck. |
| `scheduler_set_due_date` | card_ids: Vec<CardId>, days: String | `OpOutput<u32>` | P03.08 | Set due date (`0`, `1-7`, `5!`). |
| `scheduler_forget` | card_ids: Vec<CardId>, options: ForgetOptions | `OpOutput<u32>` | P03.08 | Reset to new. |
| `scheduler_reposition` | card_ids: Vec<CardId>, options: RepositionOptions | `OpOutput<u32>` | P03.08 | Reposition new cards. |
| `scheduler_set_flag` | card_ids: Vec<CardId>, flag: Flag | `OpOutput<u32>` | P03.08 | Set flag. |
| `scheduler_filtered_get` | deck_id: DeckId | `FilteredDeckForUpdate` | P12.01 | Filtered deck settings (0 = defaults for new). |
| `scheduler_filtered_save` | deck: FilteredDeckForUpdate | `OpOutput<DeckId>` | P12.01 | Saves and builds a filtered deck. |
| `scheduler_filtered_rebuild` | deck_id: DeckId | `OpOutput<u32>` | P12.01 | Rebuilds a filtered deck. |
| `scheduler_filtered_empty` | deck_id: DeckId | `OpOutput<()>` | P12.01 | Empties a filtered deck. |
| `scheduler_custom_study_defaults` | deck_id: DeckId | `CustomStudyDefaults` | P12.01 | Custom Study sheet defaults. |
| `scheduler_custom_study` | deck_id: DeckId, request: CustomStudyRequest | `OpOutput<()>` | P12.01 | Applies Custom Study. |
| `scheduler_fsrs_compute_params` | request: FsrsTrainingRequest, job_id: u32 | `ComputeParamsResponse` | P04.03 | Optimise FSRS parameters from what the options screen shows (not saved). |
| `scheduler_fsrs_evaluate` | request: FsrsTrainingRequest, params: Vec<f32>, job_id: u32 | `FsrsEvaluation` | P04.03 | Evaluate parameters on the same history. |
| `scheduler_fsrs_inputs` | — | `Vec<DeckFsrsInputs>` | OPTIONS-WINDOW C4 | What FSRS reads for each normal deck; read before a save, handed to `scheduler_fsrs_reschedule` after. |
| `scheduler_fsrs_recompute` | scope: FsrsScope, job_id: u32 | `OpOutput<u32>` | P04.02 | Recompute memory states. |
| `scheduler_fsrs_reschedule` | before: Vec<DeckFsrsInputs>, job_id: u32 | `OpOutput<u32>` | P04.04 | Reschedule the decks whose FSRS inputs are no longer `before`. |
| `scheduler_fsrs_simulate` | request: SimulateWorkloadRequest, job_id: u32 | `Vec<WorkloadPoint>` | P04.04 | Workload simulation. |
| `scheduler_custom_script_get` | — | `String` | P14.02 | Custom scheduling script. |
| `scheduler_custom_script_set` | script: String | `OpOutput<()>` | P14.02 | Saves the custom scheduling script. |
| `scheduler_today` | — | `u32` | CCR-8 | Today's day number. |
| `scheduler_steps_preview` | config: DeckConfigInner | `StepsPreview` | CCR-9 | A new card's answer-button labels under a preset. |

### `study_*` — `commands/study.rs` — owner: queues-search

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `study_queued_cards` | scope: StudyScope, fetch_limit: u32, intraday_learning_only: bool | `QueuedCards` | P05.04 | Next cards for the scope (`StudyScope` = `"currentDeck"` \| `"collection"`; collection is "Study All", A-P11.01, CCR-29). With `intraday_learning_only` the result is every now and ahead learning card and `fetch_limit` is ignored, as in Anki (LEARN-FETCH-LIMIT). |
| `study_counts` | scope: StudyScope | `QueueCounts` | P05.04 | Counts for the scope (CCR-29). |
| `study_deck_tree` | — | `DeckTreeNodeWithCounts` | P05.05 | Deck list with counts, `estimatedSecs` and `totalCards` (subtree, all queues; CCR-22). |
| `study_congrats_info` | deck_id: Option<DeckId> | `CongratsInfo` | P05.05 | Congrats screen info; `None` = current deck, `Some` leaves the current deck unchanged (CCR-22). `nextDayWhen` = "today"/"tomorrow" for `nextDayAt` in local dates at the real offset (CCR-DAY-1). |

### `search_*` — `commands/search.rs` — owner: queues-search

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `search_normalize` | text: String | `String` | P06.01 | Normalises a search (errors carry position). |
| `search_build` | terms: Vec<SearchTerm>, joiner: SearchJoiner | `String` | P06.01 | Builds search text from structured terms. |
| `search_cards` | text: String, order: SearchOrder | `Vec<CardId>` | P06.02 | Matching card ids. |
| `search_notes` | text: String, order: SearchOrder | `Vec<NoteId>` | P06.02 | Matching note ids. |

### `browser_*` — `commands/browser.rs` — owner: queues-search

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `browser_columns` | — | `Vec<BrowserColumnInfo>` | P06.03 | Column metadata. |
| `browser_search` | text: String, mode: BrowserMode, column: BrowserColumn, reverse: bool | `Vec<i64>` | P06.03 | Sorted ids. |
| `browser_search_page` | search: String, mode: BrowserMode, column: BrowserColumn, reverse: bool, offset: u32, limit: u32 | `BrowserPage { ids, total }` | P15.01b (CCR-25) | One page of sorted ids plus the total match count; the UI loads rows with `browser_rows`. |
| `browser_index_of` | search: String, mode: BrowserMode, column: BrowserColumn, reverse: bool, ids: Vec<i64> | `BrowserPositions { positions, total }` | BROWSER-INDEX-OF (CCR-BROWSER-INDEX-OF-1) | Positions of ids in the sorted search, plus the match count, without sending the id list. |
| `browser_rows` | ids: Vec<i64>, mode: BrowserMode, columns: Vec<BrowserColumn> | `Vec<BrowserRow>` | P06.03 | Rows for visible ids. New/Filtered/Due cells carry `hidden` (suspended/buried, CCR-BROWSER-HIDDEN-1). |
| `browser_card_ids_of_notes` | note_ids: Vec<NoteId> | `Vec<CardId>` | REPOSITION-NOTES-ORDER | Card ids of notes, note by note in the given order (each note's cards by id), as Anki's `card_ids_of_notes`; notes-mode Reposition/Forget keep the table order. |
| `browser_set_deck` | card_ids: Vec<CardId>, deck_id: DeckId | `OpOutput<u32>` | P06.04 | Change Deck. |
| `browser_add_tags` | note_ids: Vec<NoteId>, tags: String | `OpOutput<u32>` | P06.04 | Add tags. |
| `browser_remove_tags` | note_ids: Vec<NoteId>, tags: String | `OpOutput<u32>` | P06.04 | Remove tags. |
| `browser_clear_tags` | note_ids: Vec<NoteId> | `OpOutput<u32>` | P06.04 | Clear tags. |
| `browser_find_replace_tag` | note_ids: Vec<NoteId>, search: String, replacement: String, regex: bool, match_case: bool | `OpOutput<u32>` | P06.04 | Find & replace in tags. |
| `browser_toggle_mark` | note_ids: Vec<NoteId> | `OpOutput<u32>` | P06.04 | Toggle Mark. |
| `browser_find_and_replace` | request: FindReplaceRequest | `OpOutput<u32>` | P06.04 | Find & replace in fields. |

### `stats_*` — `commands/stats.rs` — owner: queues-search

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `stats_graphs` | search: String, days: u32 | `GraphsData` | P06.05 | Statistics screen data (home heatmap uses it too). `todayDate` = "YYYY-MM-DD" on which the current study day began, day 0 of `futureDue` (CCR-DAY-1). |
| `stats_card` | card_id: CardId | `CardStats` | P06.05 | Card Info. |
| `stats_insights_tree` | period: InsightsPeriod | `InsightsTree` | P18.01 | Insights dashboard tree (phase 18). Wired (CCR-30). |
| `stats_insights_deck` | deck_id: DeckId, period: InsightsPeriod, include_streak: bool | `DeckInsights` | P18.01 | Insights deck screen KPIs + series. Wired (CCR-30). |
| `stats_trouble_spots` | deck_id: DeckId | `TroubleSpots` | P18.02 | Leeches, hardest cards, hardest tags (with Browser search strings). |
| `stats_deck_map` | deck_id: DeckId | `DeckMap` | P18.02 | Columnar card map (right/wrong/last result/state/due). |
| `stats_card_insights` | card_id: CardId | `CardInsights` | P18.02 | Per-card right/wrong tally, streak, last answered, avg time. |

Insights types (`crates/core/src/stats/insights.rs`, CCR approved 2026-11-28 by owner via master; exact field lists in `prompts/phase-18-insights.md` §6): `InsightsPeriod {Week, Month}`, `MasteryMethod {Fsrs, Maturity}`, `LastResult {None, Wrong, Right}`, `CardState {Active, Suspended, Buried}` (exported to TypeScript as `MapCardState`, CCR-33), `RetentionKpi`, `InsightsNode`, `InsightsTree`, `DailySeries`, `DeckInsights`, `TroubleItem`, `TroubleSpots`, `DeckMap` (columnar, equal-length vecs), `CardInsights`. Ids use `CardId`/`DeckId` newtypes (VERIFY-5). Bodies stay stubs until P09.02 + P18.03.

### `import_*` — `commands/import.rs` — owner: interop-parity

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `import_inspect_package` | path: String | `PackageVersion` | P08.01 | Detects package version. |
| `import_apkg` | path: String, options: ImportAnkiPackageOptions, job_id: u32 | `OpOutput<ImportLog>` | P08.03 | Imports an .apkg. |
| `import_csv_metadata` | path: String, delimiter: Option<CsvDelimiter>, notetype_id: Option<NotetypeId>, columns: Option<CsvRoleColumns> | `CsvMetadata` | P08.06; IMPORT-SAFETY (CCR-CSV-COLUMNS) | CSV header, preview and proposed mapping. `columns` (tags, deck, note type, ID; from 1) replace the header's special columns, and the fields are mapped around them. |
| `import_csv` | path: String, metadata: CsvMetadata, job_id: u32 | `OpOutput<ImportLog>` | P08.06; IMPORT-SAFETY | Imports a CSV, after a backup made under the same hold of the collection; a failed backup stops the import. |
| `import_colpkg` | path: String, profile: String, job_id: u32 | `RestoreResult { mediaFiles, rawCopyPath, fixedValues, droppedOther }` | P08.05; DAMAGED-WAY-OUT 4; RESTORE-TELLS | Replaces the collection of `profile`: the open one, or the last one that could not be opened because its collection is damaged or missing (`openProblem`, `switchProblem`). The latter is the open one afterwards; another one that was open is closed only then. A safety copy comes first: a normal backup, else the file copied as it is (`rawCopyPath`). Nothing is replaced when neither works (`details.reason` `noCopy`), when another profile is open (`otherProfile`), when another program holds the collection (`inUse`), or when the collection failed to open for another reason (`inUse`, `newer`, `unreadable`). A collection that failed to open is tried once more first: if it opens, it is the open one and nothing is replaced (`opensAgain`). `replacedNotOpened` is the one error after the replacement: the new collection is in place but doesn't open (`details.rawCopyPath`, `fixedValues` and `droppedOther` as above). `fixedValues` and `droppedOther` count what was corrected and dropped while reading the package, as in `ImportLog`. `changedMeanwhile`: another program changed the file or put one there during the restore, so that file was left; media may be restored by then. `notPutBack`: nothing was replaced, but the old `-wal` could not be put back, so the profile stays closed until it is opened again, which does it. |

### `export_*` — `commands/export.rs` — owner: interop-parity

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `export_apkg` | out_path: String, options: ExportAnkiPackageOptions, job_id: u32 | `u32` | P08.04 | Exports an .apkg. |
| `export_colpkg` | out_path: String, include_media: bool, legacy: bool, job_id: u32 | `Vec<String>` | P08.05; OLD-PACKAGES r1 | Exports a .colpkg; returns the media files left out because a package can't carry their names. |
| `export_note_csv` | out_path: String, options: ExportNoteCsvOptions, job_id: Option<u32> | `u32` | P08.06 | Exports notes as TSV (progress + cancel with a job id, CCR-17). |
| `export_backup_now` | — | `Option<String>` | P08.05 | Forces a backup; returns its path. |
| `export_list_backups` | — | `Vec<BackupInfo>` | P08.05 | Backups of the open profile, or with none open, of the one that failed to open (DAMAGED-WAY-OUT 5). |

### `sync_*` — `commands/sync.rs` — owner: sync

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `sync_login` | endpoint: String, username: String, password: String | `()` | P13.06 | Logs in; tokens go to the OS keychain. |
| `sync_logout` | — | `()` | P13.06 | Forgets tokens. |
| `sync_status` | — | `SyncStatus` | P13.06 | Toolbar status. |
| `sync_collection` | job_id: u32 | `SyncOutcome` | P13.06 | Incremental sync. |
| `sync_full` | direction: FullSyncDirection, job_id: u32 | `()` | P13.06 | One-way full sync after user choice. |
| `sync_media` | job_id: u32 | `()` | P13.06 | Media sync. |
| `sync_register` | server_url: String, username: String, password: String | `()` | SYNC-API | Create an account on the user's server and sign in (CCR-27). |
| `sync_whoami` | — | `Option<SyncIdentity>` | SYNC-API | Signed-in server/username; never secrets (CCR-27). |
| `sync_full_sync_summary` | — | `FullSyncSummary` | SYNC-API | Local vs server counts and times for the full-sync dialog (CCR-27). |

### `windows_*` — `commands/windows.rs` — owner: platform (CCR-1)

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `windows_open` | window: WindowKind, deck: Option<DeckId>, suggested: bool | `()` | P09.05; OPTIONS-WINDOW b (CCR-WINDOW-TARGET, CCR-WINDOW-TARGET-2) | Opens or focuses main/add/browse/note-types/settings/card-info/deck-options/stats (`index.html?window=<label>`). `deck` is the deck Add and Deck Options open for; other windows ignore it, and it is forgotten when another collection opens. `suggested` says the deck is only the one on show (a plain Add), not one the user named: it stands in for the current deck, and nothing typed moves to it. |
| `windows_target` | — | `Option<WindowTarget>` | OPTIONS-WINDOW b (CCR-WINDOW-TARGET-2) | The deck this window was last opened for and whether it was only suggested (`{ deck, suggested }`), or null. Listen for `window_target_changed` before the first call. |
| `windows_user_gesture` | — | `()` | TYPE-FOCUS (CCR-USER-GESTURE) | Fires the DOM event `jade-user-gesture` on the calling window's page from the native side, which WebKit counts as the user's own act. The page then moves the focus into the card's type-in box, so input methods and dead keys work in it. Main window only (`cmds-study`). |
| `windows_cancel_quit` | — | `()` | ASK-BEFORE-LOSING (CCR-CANCEL-QUIT) | "Keep Editing": a quit that waits for this window's close is dropped. |
| `windows_close_sync_background` | background: bool | `bool` | SYNC-CLOSE-BG-b (CCR-SYNC-CLOSE-BG-1) | Main window only (`cmds-main-shell`). `true`: hide main (window-level hide only) so its incremental close sync finishes in the background; returns `true` only when main is now hidden (false off main, on an OS that keeps the overlay, or if hiding failed). Main is destroyed 45 s later if still hidden (no job cancel). `false`: show main again (a full sync started, or destroy failed); returns `false`. |

### `plugins_*` — `protocols/plugin_commands.rs` — owner: platform (CCR-26)

Registered by the master on 2026-12-01. The package path always comes from the user's own file dialog (Settings window only, capability `settings-dialogs`), never from a plugin.

| Command | Arguments | Returns | Core step | Purpose |
|---|---|---|---|---|
| `plugins_list` | — | `PluginInfo[]` | P14.01b | Installed plugins for the open profile, with enabled state and approved permissions. |
| `plugins_inspect` | path: string | `InstallPlan` | P14.01b | Validates a `.jadeplugin` package (size, zip-slip, symlinks, manifest) and lists the permissions it asks for, without installing. |
| `plugins_install` | path: string, approved: Permission[] | `PluginInfo` | P14.01b | Installs the package with the permissions the user approved. |
| `plugins_approve` | id: string, approved: Permission[] | `PluginInfo` | P14.01b | Records approval for new permissions after an update. |
| `plugins_set_enabled` | id: string, enabled: boolean | `PluginInfo` | P14.01b | Turns a plugin on or off for this profile. |
| `plugins_uninstall` | id: string | `()` | P14.01b | Removes the plugin and its state. |

## CCR-STUDY-SUMMARY (2026-11-30, additive; read-only)
- `stats_study_streak() -> StudyStreak { days: u32 }`: the collection-wide current study streak in core study days (0 = hide).
- `study_session_mark() -> SessionMark { sinceMs: i64 }`: the Clock's now in ms, taken when Study opens.
- `study_session_summary(sinceMs: i64) -> SessionSummary { timeSecs: u32, answered: u32, cards: u32, remembered: u32 }`: answers with `sinceMs < id <= now`; `InvalidInput` naming "session mark" outside ±(2^53−1).
