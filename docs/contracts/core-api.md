# Core API contract (`athena-core`)

_Owner: master. Generated at P00.07 from the skeleton; the source of truth is the code (`cargo doc -p athena-core --all-features`). Public signatures change only through an approved CCR (ORCHESTRATION §4); gate G5 diffs the public API._

## Conventions

- **Methods live with their owner.** Each feature module adds `impl Collection { … }` blocks in its own files, so agents rarely edit the same file. Owners may add *private* submodules inside their directories; the crate-root module list (`lib.rs`) is master-owned.
- **Raw storage vs domain ops.** Row-level CRUD lives in `storage/<table>.rs` (core-storage). Domain operations live in the feature module. Example: note *storage* (`get_note`, `add_note_only`) is P01.07 (core-storage); note *operations* (`add_note`, `update_note`) are P02.07 (templates).
- **Every mutation** is a `Collection` method returning `OpOutput<T>` built with `col.transact(Op::…, |col| …)`. Helpers documented as "call inside `transact`" never open their own transaction.
- **Stubs.** `stub!("Pxx.yy", args…)` returns `AppErrorKind::NotImplemented` with `details.step`; replace the whole call when implementing. Infallible placeholders are marked `// STUB(Pxx.yy)` and must not be relied on before that step merges. Both are counted at checkpoints.
- **Internal design is the owner's.** Algorithm internals (learning steps, fuzz math, `StateContext`, limit tree, search AST, parse trees) are not contract; only the items below are.
- **Time** comes from `col.clock()` (ADR-0004); **errors** are `AppError` kinds (ARCHITECTURE §5); **IPC types** derive `specta::Type` behind the `specta` feature and serialise camelCase.
- **Tests** use `Collection::new_in_memory(FixedClock::…)` (fuzz off).

## Shared contract files (master)

`brand.rs`, `error.rs`, `ids.rs`, `ops.rs`, `progress.rs`, `time.rs`, `lib.rs`. Agents propose changes through a CCR.

## Modules → owner → public items

| Module | Owner | Public items (fn: implementing step) |
|---|---|---|
| `backup` | interop-parity | `BackupInfo`, `maybe_backup()` P08.05, `list_backups()` P08.05 |
| `brand` | master | `APP_NAME`, `APP_ID`, `PROJECT_NAME` |
| `browser` | queues-search | `BrowserMode`, `BrowserColumn`, `BrowserColumnInfo`, `RowState`, `BrowserCell`, `BrowserRow`, `FindReplaceRequest`, `browser_columns()` P06.03, `browser_search()` P06.03, `browser_rows()` P06.03, `set_deck()` P06.04, `add_tags_to_notes()` P06.04, `remove_tags_from_notes()` P06.04, `clear_note_tags()` P06.04, `find_and_replace_tag()` P06.04, `toggle_mark_notes()` P06.04, `find_and_replace()` P06.04 |
| `cardgen` | templates | `CardToGenerate`, `cards_required()` P02.05, `generate_cards_for_note()` P02.05 |
| `cards` | core-storage | `CardType`, `CardQueue`, `Flag`, `FsrsMemoryState`, `CardData`, `from_json()` P01.07, `to_json()` P01.07, `memory_state()`, `Card`, `flag()`, `home_deck_id()`, `get_card()` P01.07, `get_cards_of_note()` P01.07, `add_card()` P01.07, `update_card()` P01.07, `remove_cards()` P01.09 |
| `cloze` | templates | `cloze_ordinals()` P02.04, `render_cloze_question()` P02.04, `render_cloze_answer()` P02.04, `cloze_only()` P02.04 |
| `collection` | core-storage | `CollectionPaths`, `beside()`, `CollectionBuilder`, `new()`, `in_memory()`, `paths()`, `clock()`, `fuzz()`, `build()` P01.02, `Collection`, `open()`, `new_in_memory()`, `close()` P01.02, `clock()`, `now_millis()`, `now_secs()`, `paths()`, `fuzz_mode()`, `creation_stamp()` P01.02, `schema_modified()` P01.02, `set_schema_modified()` P01.02, `modified()` P01.02 |
| `config` | core-storage | `ConfigKey`, `as_str()`, `BoolKey`, `as_str()`, `BackupLimits`, `Preferences`, `get_config_json()` P01.03, `set_config_json()` P01.03, `remove_config()` P01.03, `get_config()` P01.03, `set_config()` P01.03, `get_bool()` P01.03, `set_bool()` P01.03, `rollover_hour()` P01.03, `learn_ahead_secs()` P01.03, `current_deck_id()` P01.03, `current_notetype_id()` P01.03, `next_new_card_position()` P01.03, `backup_limits()` P01.03, `get_preferences()` P01.03, `set_preferences()` P01.03 |
| `dbcheck` | core-storage | `CheckDatabaseOutput`, `EmptyCardsNote`, `check_database()` P12.07a, `empty_cards_report()` P12.07a, `remove_empty_cards()` P12.07a |
| `deckconfig` | core-storage | `NewCardInsertOrder`, `NewCardGatherPriority`, `NewCardSortOrder`, `ReviewCardOrder`, `ReviewMix`, `LeechAction`, `QuestionAction`, `AnswerAction`, `DeckConfigInner`, `DeckConfig`, `DeckConfigWithUse`, `get_deck_config()` P01.05, `get_deck_configs()` P01.05, `add_deck_config()` P01.05, `update_deck_config()` P01.05, `remove_deck_config()` P01.05, `config_for_deck()` P01.05 |
| `decks` | core-storage | `DECK_NAME_SEPARATOR`, `NATIVE_DECK_NAME_SEPARATOR`, `NativeDeckName`, `from_human_name()` P01.04, `human_name()`, `components()`, `parent()`, `DeckCommon`, `NormalDeck`, `DayLimit`, `FilteredSearchOrder`, `FilteredSearchTerm`, `FilteredDeck`, `DeckKind`, `Deck`, `is_filtered()`, `DeckTreeNode`, `RemoveDeckCards`, `get_deck()` P01.04, `get_deck_by_name()` P01.04, `get_all_decks()` P01.04, `add_deck()` P01.04, `get_or_create_normal_deck()` P01.04, `update_deck()` P01.04, `rename_deck()` P01.04, `reparent_decks()` P01.04, `remove_decks()` P01.04, `deck_tree()` P01.04, `deck_and_child_ids()` P01.04, `set_current_deck()` P01.04, `set_deck_collapsed()` P01.04, `update_deck_studied_counts()` P01.04, `StudiedDelta` |
| `error` | master | `Result`, `AppErrorKind`, `AppError`, `new()`, `with_details()`, `not_found()`, `invalid_input()`, `conflict()`, `db()`, `io()`, `import_failed()`, `template()`, `search()`, `sync_auth()`, `sync_conflict()`, `interrupted()`, `internal()`, `not_implemented()` |
| `ids` | master | `DEFAULT`, `DEFAULT`, `Usn`, `PENDING`, `is_pending_sync()`, `IdGenerator`, `new()`, `next()` |
| `image_occlusion` | templates | `OcclusionShape`, `Occlusion`, `ImageOcclusionNote`, `add_image_occlusion_note()` P12.03a, `get_image_occlusion_note()` P12.03a, `update_image_occlusion_note()` P12.03a |
| `import_export` | interop-parity | `PackageVersion`, `UpdateCondition`, `ImportAnkiPackageOptions`, `LogNote`, `ImportLog`, `ExportScope`, `ExportAnkiPackageOptions`, `CsvDelimiter`, `CsvDupeResolution`, `CsvMetadata`, `ExportNoteCsvOptions`, `inspect_package()` P08.01, `import_apkg()` P08.03, `export_apkg()` P08.04, `export_colpkg()` P08.05, `get_csv_metadata()` P08.06, `import_csv()` P08.06, `export_note_csv()` P08.06, `import_colpkg()` P08.05 |
| `latex` | templates | `LatexOutput`, `generate_latex_images()` P12.04 |
| `media` | core-storage | `DECK_ASSET_PREFIX`, `MediaCheckOutput`, `add_media_file()` P07.01, `trash_media_files()` P07.01, `media_file_path()` P07.01, `check_media()` P07.02, `trash_unused_media()` P07.02, `restore_media_trash()` P07.02, `empty_media_trash()` P07.02, `tag_missing_media()` P07.02 |
| `media_sync` | sync | `MediaChanges`, `register_media_changes()` P07.03, `dirty_media_count()` P07.03 |
| `notes` | templates (ops) · core-storage (model, raw CRUD, guid/checksum P01.07) | `FIELD_SEPARATOR`, `Note`, `GUID_ALPHABET`, `new_guid()` P01.07, `field_checksum()` P01.07, `join_fields()`, `split_fields()`, `join_tags()`, `split_tags()`, `NoteFieldsState`, `DuplicateGroup`, `AddNoteRequest`, `get_note()` P01.07, `card_ids_of_note()` P01.07, `add_note_only()` P01.07, `update_note_only()` P01.07, `new_note()` P02.07, `add_note()` P02.07, `add_notes()` P02.07, `update_note()` P02.07, `remove_notes()` P02.07, `note_fields_check()` P02.07, `find_duplicates()` P02.07 |
| `notetype` | templates (P02.06/P02.08) · core-storage (storage P01.06) | `NotetypeKind`, `StockNotetypeKind`, `NoteFieldConfig`, `NoteField`, `CardTemplateConfig`, `CardTemplate`, `NotetypeConfig`, `Notetype`, `is_cloze()`, `NotetypeNameIdUse`, `ChangeNotetypeRequest`, `get_notetype()` P01.06, `get_notetype_by_name()` P01.06, `get_notetype_names()` P01.06, `add_notetype_inner()` P01.06, `update_notetype_inner()` P01.06, `add_stock_notetypes()` P02.06, `stock_notetype()` P02.06, `add_notetype()` P02.08, `update_notetype()` P02.08, `notetype_update_card_removals()` P02.08, `clone_notetype()` P02.08, `remove_notetype()` P02.08, `change_notetype()` P02.08 |
| `ops` | master | `Op`, `label_key()`, `is_undoable()`, `OpChanges`, `none()`, `is_empty()`, `merged()`, `OpOutput`, `map()`, `UndoStatus` |
| `progress` | master | `Progress`, `CancellationToken`, `new()`, `cancel()`, `is_cancelled()`, `JobContext`, `none()`, `new()`, `report()`, `check_cancelled()`, `token()` |
| `revlog` | core-storage | `RevlogReviewKind`, `RevlogEntry`, `interval_secs()`, `last_interval_secs()`, `add_revlog_entry()` P01.09, `get_revlog_for_card()` P01.09 |
| `scheduler/answering` | scheduler | `CardAnswer`, `answer_card()` P03.07 |
| `scheduler/custom` | scheduler | `custom_scheduling_script()` P14.02, `set_custom_scheduling_script()` P14.02 |
| `scheduler/filtered` | scheduler | `FilteredDeckForUpdate`, `CustomStudyRequest`, `CramKind`, `CustomStudyCram`, `CustomStudyDefaults`, `get_or_create_filtered_deck()` P12.01, `add_or_update_filtered_deck()` P12.01, `rebuild_filtered_deck()` P12.01, `empty_filtered_deck()` P12.01, `custom_study_defaults()` P12.01, `custom_study()` P12.01 |
| `scheduler/fsrs` | scheduler | `DEFAULT_PARAMS`, `FsrsScope`, `ComputeParamsResponse`, `FsrsEvaluation`, `SimulateWorkloadRequest`, `WorkloadPoint`, `memory_state_for_card()` P04.01, `current_retrievability()` P04.04, `recompute_memory_states()` P04.02, `compute_fsrs_params()` P04.03, `evaluate_fsrs_params()` P04.03, `reschedule_cards_on_change()` P04.04, `simulate_workload()` P04.04 |
| `scheduler/fuzz` | scheduler | `FuzzMode` |
| `scheduler/manual` | scheduler | `BuryOrSuspendMode`, `UnburyDeckMode`, `ForgetOptions`, `RepositionOptions`, `bury_or_suspend_cards()` P03.08, `bury_notes()` P03.08, `unsuspend_cards()` P03.08, `unbury_deck()` P03.08, `unbury_if_day_rolled_over()` P03.08, `set_due_date()` P03.08, `forget_cards()` P03.08, `reposition_new_cards()` P03.08, `set_card_flag()` P03.08 |
| `scheduler` | scheduler |  |
| `scheduler/queue` | queues-search | `QueueEntryKind`, `QueueCounts`, `QueuedCard`, `QueuedCards`, `CardQueues`, `DeckTreeNodeWithCounts`, `CongratsInfo`, `get_queued_cards()` P05.04, `queue_counts()` P05.04, `clear_study_queues()`, `deck_tree_with_counts()` P05.05, `congrats_info()` P05.05 |
| `scheduler/states` | scheduler | `NewState`, `LearnState`, `ReviewState`, `RelearnState`, `NormalState`, `PreviewState`, `ReschedulingFilterState`, `FilteredState`, `CardState`, `SchedulingStates`, `Rating`, `get_scheduling_states()` P03.06, `answer_button_intervals_secs()` P03.06 |
| `scheduler/preview` | scheduler | `TimeUnit`, `IntervalLabel`, `StepsPreview`, `scheduler_today()`, `steps_preview()` CCR-8/9 |
| `scheduler/timing` | scheduler | `SchedTimingToday`, `timing_today()` P03.01, `timing_for_timestamp()` P03.01 |
| `search` | queues-search | `SearchOrder`, `StateSearch`, `SearchTerm`, `SearchJoiner`, `normalize_search()` P06.01, `build_search()` P06.01, `search_cards()` P06.02, `search_notes()` P06.02 |
| `stats` | queues-search | `TodayStats`, `DayCount`, `ReviewDay`, `CardCounts`, `HistogramBucket`, `HourStat`, `ButtonCounts`, `RetentionCell`, `TrueRetentionRow`, `TrueRetentionTable`, `GraphsData`, `CardStats`, `graphs()` P06.05, `card_stats()` P06.05 |
| `storage` | core-storage | `SCHEMA_VERSION`, `SCHEMA_MIN_READ`, `APP_SCHEMA_VERSION`, `SqliteStorage`, `GraveKind` |
| `sync_client` | sync | `SyncAuth`, `SyncStatus`, `FullSyncReason`, `SyncOutcome`, `FullSyncDirection`, `sync_collection()` P13.06, `full_sync()` P13.06, `sync_media()` P13.06 |
| `tags` | core-storage | `MARKED_TAG`, `LEECH_TAG`, `MISSING_MEDIA_TAG`, `Tag`, `TagTreeNode`, `all_tags()` P01.08, `tag_tree()` P01.08, `register_tags()` P01.08, `rename_tag()` P01.08, `reparent_tags()` P01.08, `remove_tags()` P01.08, `clear_unused_tags()` P01.08, `set_tag_collapsed()` P01.08 |
| `template` | templates | `RenderContext`, `render_template()` P02.03, `template_field_refs()` P02.02, `AvTag`, `RenderedCard`, `RenderOptions`, `DiffToken`, `TypeAnswerOptions`, `compare_typed_answer()` P02.09, `render_card()` P02.09, `render_note_preview()` P02.09 |
| `text` | templates | `MediaRefKind`, `MediaRef`, `strip_html()` P02.01, `strip_html_preserving_media_filenames()` P02.01, `decode_entities()` P02.01, `normalize_to_nfc()` P02.01, `normalize_field()` P02.01, `extract_media_refs()` P02.01, `html_to_text_line()` P02.01 |
| `time` | master | `TimestampSecs`, `TimestampMillis`, `DAY`, `as_millis()`, `adding_secs()`, `elapsed_since()`, `as_secs()`, `adding_millis()`, `SystemClock`, `FixedClock`, `new()`, `with_offset()`, `at_secs()`, `set()`, `advance_millis()`, `advance_secs()`, `advance_days()`, `set_offset_mins()` |
| `undo` | core-storage | `UNDO_LIMIT`, `UndoManager`, `transact()` P01.10, `transact_no_undo()` P01.10, `undo()` P01.10, `redo()` P01.10, `undo_status()` P01.10, `clear_undo()` P01.10, `mark_changes()` P01.10 |
