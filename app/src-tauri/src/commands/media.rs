//! `media_*` commands. Owner: core-storage. Bodies are thin adapters over `jade-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use jade_core::AppError;
use tauri::State;

use crate::profile::{AppState, JobRegistry, mutate, mutate_job, with_col};

/// Adds a file (paste/drop); returns the final name. (core step P07.01)
#[tauri::command]
#[specta::specta]
pub async fn media_add_file(
    state: State<'_, AppState>,
    desired_name: String,
    data: Vec<u8>,
) -> Result<String, AppError> {
    with_col(&state, move |col| {
        col.add_user_media_file(&desired_name, &data)
    })
    .await
}

/// Check Media. (core step P07.02) A check that rewrites notes broadcasts `op_changes`, so the
/// other windows and the Undo label refresh (MEDIA-CHECK-OPCHANGES).
#[tauri::command]
#[specta::specta]
pub async fn media_check(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    job_id: u32,
) -> Result<jade_core::ops::OpOutput<jade_core::media::MediaCheckOutput>, AppError> {
    mutate_job(&window, &state, &jobs, job_id, |col, job| {
        col.check_media(job)
    })
    .await
}

/// Moves unused files to the trash. (core step P07.02)
#[tauri::command]
#[specta::specta]
pub async fn media_trash_unused(
    window: tauri::Window,
    state: State<'_, AppState>,

    names: Vec<String>,
) -> Result<jade_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| col.trash_unused_media(&names)).await
}

/// Restores trashed files. (core step P07.02)
#[tauri::command]
#[specta::specta]
pub async fn media_restore_trash(state: State<'_, AppState>) -> Result<u32, AppError> {
    with_col(&state, |col| col.restore_media_trash()).await
}

/// Deletes trashed files. (core step P07.02)
#[tauri::command]
#[specta::specta]
pub async fn media_empty_trash(state: State<'_, AppState>) -> Result<u32, AppError> {
    with_col(&state, |col| col.empty_media_trash()).await
}

/// Tags notes with missing media. (core step P07.02)
#[tauri::command]
#[specta::specta]
pub async fn media_tag_missing(
    window: tauri::Window,
    state: State<'_, AppState>,

    output: jade_core::media::MediaCheckOutput,
) -> Result<jade_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| col.tag_missing_media(&output)).await
}

#[cfg(test)]
mod tests {
    //! The command bodies run these core calls through `with_col` against a temp profile.
    use crate::profile::{AppState, ProfileStore, store::tests::TempDir, with_col};
    use jade_core::time::{FixedClock, TimestampMillis};
    use std::sync::Arc;

    #[test]
    fn add_file_returns_stored_name_and_trash_is_empty() {
        let dir = TempDir::new("wire-media");
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000))),
        );
        st.open_on_launch().unwrap();
        tauri::async_runtime::block_on(async {
            let name = with_col(&st, |col| col.add_media_file("a.png", b"png-bytes"))
                .await
                .unwrap();
            assert_eq!(name, "a.png");
            assert_eq!(
                with_col(&st, |col| col.restore_media_trash())
                    .await
                    .unwrap(),
                0
            );
            assert_eq!(
                with_col(&st, |col| col.empty_media_trash()).await.unwrap(),
                0
            );
        });
    }

    use crate::profile::{JobRegistry, jobs::run_job};
    use jade_core::notetype::StockNotetypeKind;

    fn open(dir: &TempDir) -> AppState {
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000))),
        );
        st.open_on_launch().unwrap();
        st
    }

    /// Stock Basic note type id; sets its CSS when given.
    async fn basic(st: &AppState, css: Option<&'static str>) -> jade_core::ids::NotetypeId {
        with_col(st, move |col| {
            let name = col.stock_notetype(StockNotetypeKind::Basic)?.name;
            let mut nt = col
                .get_notetype_by_name(&name)?
                .expect("stock Basic exists");
            if let Some(css) = css {
                nt.config.css = css.into();
                col.update_notetype(nt.clone())?;
            }
            Ok(nt.id)
        })
        .await
        .unwrap()
    }

    async fn add_note(
        st: &AppState,
        nt: jade_core::ids::NotetypeId,
        front: &'static str,
    ) -> jade_core::ids::NoteId {
        with_col(st, move |col| {
            let mut n = col.new_note(nt)?;
            n.fields = vec![front.into(), "b".into()];
            let deck = col.add_deck("Media")?.output;
            col.add_note(&mut n, deck)
        })
        .await
        .unwrap()
        .output
    }

    /// The core call `media_check` runs (its `mutate_job` broadcasts what this returns).
    async fn check_op(
        st: &AppState,
        id: u32,
    ) -> jade_core::ops::OpOutput<jade_core::media::MediaCheckOutput> {
        run_job(
            st,
            &JobRegistry::new(),
            id,
            |_| {},
            |col, job| col.check_media(job),
        )
        .await
        .unwrap()
    }

    async fn check(st: &AppState, id: u32) -> jade_core::media::MediaCheckOutput {
        check_op(st, id).await.output
    }

    #[test]
    fn a_rewriting_check_broadcasts_op_changes_and_a_clean_one_does_not() {
        // MEDIA-CHECK-OPCHANGES: the rewrite clears undo, so the other windows and the Undo
        // label must hear about it; a clean second check changes nothing and stays quiet.
        use crate::profile::ops::op_changes_event;
        let dir = TempDir::new("test-media-opchanges");
        let st = open(&dir);
        tauri::async_runtime::block_on(async {
            // Windows cannot store `a:b.png`. An NFD name would not do either: fields are
            // NFC-normalised on save, so the note would already name the new file and nothing
            // would be rewritten (core `check_tests::bad_pair`).
            let (bad, good, field): (&'static str, &'static str, &'static str) = if cfg!(windows) {
                ("con.tar.gz", "con_.tar.gz", "<img src=\"con.tar.gz\">")
            } else {
                ("a:b.png", "ab.png", "<img src=\"a:b.png\">")
            };
            let nt = basic(&st, None).await;
            add_note(&st, nt, field).await;
            // The bad name can't go through `add_media_file` (it normalises), so write it beside
            // a valid name's path.
            let good_path = with_col(&st, move |col| col.media_file_path(good))
                .await
                .unwrap();
            let folder = good_path.parent().expect("a media path has a folder");
            std::fs::create_dir_all(folder).unwrap();
            std::fs::write(folder.join(bad), b"img").unwrap();

            let out = check_op(&st, 6).await;
            assert_eq!(
                out.output.renamed,
                vec![(bad.to_string(), good.to_string())]
            );
            let event = op_changes_event(&out, "main").expect("a rewrite broadcasts");
            assert_eq!(event.op, jade_core::Op::SkipUndo);
            assert!(
                event.changes.notes && event.changes.mtime,
                "{:?}",
                event.changes
            );
            let undo = with_col(&st, |col| Ok(col.undo_status())).await.unwrap();
            assert_eq!(undo.undo, None, "the rewrite cleared undo");

            let again = check_op(&st, 7).await;
            assert!(op_changes_event(&again, "main").is_none());

            // r1: a badly named file no note names is copied and its original removed; the
            // transaction writes no row but clears undo, so it still broadcasts.
            let orphan = if cfg!(windows) {
                "orphe\u{301}.png"
            } else {
                "c:d.png"
            };
            std::fs::write(folder.join(orphan), b"orphan").unwrap();
            let only_undo = check_op(&st, 8).await;
            let event = op_changes_event(&only_undo, "main").expect("clearing undo broadcasts");
            assert_eq!(event.op, jade_core::Op::SkipUndo);
            assert!(event.changes.mtime, "{:?}", event.changes);
        });
    }

    #[test]
    fn check_reports_missing_unused_and_field_style_url_counts_as_used() {
        let dir = TempDir::new("test-media-check");
        let st = open(&dir);
        tauri::async_runtime::block_on(async {
            // A-Q12: bg.png is referenced only from a field's inline-style `url()`; it is used.
            let nt = basic(&st, None).await;
            add_note(
                &st,
                nt,
                "<div style=\"background:url('bg.png')\"></div><img src=\"gone.png\">",
            )
            .await;
            for (name, data) in [("bg.png", &b"bg"[..]), ("junk.jpg", b"junk")] {
                with_col(&st, move |col| col.add_media_file(name, data))
                    .await
                    .unwrap();
            }
            let out = check(&st, 1).await;
            assert_eq!(out.missing, vec!["gone.png".to_string()]);
            assert_eq!(
                out.unused,
                vec!["junk.jpg".to_string()],
                "CSS url() file is used"
            );
            assert_eq!(out.missing_media_notes.len(), 1);
            assert_eq!(out.trash_count, 0);
        });
    }

    #[test]
    fn plain_file_only_in_notetype_css_is_unused_but_underscore_asset_is_kept() {
        // ANALYSIS §15 parity: A-Q12 covers `url()` in FIELD HTML only. Notetype CSS and
        // templates keep just `_`-prefixed deck assets, so a plain file used only there is unused.
        let dir = TempDir::new("test-media-css");
        let st = open(&dir);
        let out = tauri::async_runtime::block_on(async {
            basic(
                &st,
                Some(".a{background:url('bg.png')} .b{background:url(_k.png)}"),
            )
            .await;
            for (name, data) in [("bg.png", &b"bg"[..]), ("_k.png", b"k")] {
                with_col(&st, move |col| col.add_media_file(name, data))
                    .await
                    .unwrap();
            }
            check(&st, 5).await
        });
        assert_eq!(out.unused, vec!["bg.png".to_string()]);
    }

    #[test]
    fn trash_unused_then_restore_and_tag_missing() {
        let dir = TempDir::new("test-media-trash");
        let st = open(&dir);
        tauri::async_runtime::block_on(async {
            let nt = basic(&st, None).await;
            let note = add_note(&st, nt, "<img src=\"gone.png\">").await;
            with_col(&st, |col| col.add_media_file("junk.jpg", b"junk"))
                .await
                .unwrap();
            let out = check(&st, 2).await;
            let o = out.clone();
            let n = with_col(&st, move |col| col.tag_missing_media(&o))
                .await
                .unwrap();
            assert_eq!(n.output, 1);
            let tags = with_col(&st, move |col| col.get_note(note))
                .await
                .unwrap()
                .unwrap()
                .tags;
            assert_eq!(tags, vec!["missing-media".to_string()]);
            let names = out.unused.clone();
            let trashed = with_col(&st, move |col| col.trash_unused_media(&names))
                .await
                .unwrap();
            assert_eq!(trashed.output, 1);
            let after = check(&st, 3).await;
            assert!(after.unused.is_empty());
            assert_eq!(after.trash_count, 1);
            assert_eq!(
                with_col(&st, |col| col.restore_media_trash())
                    .await
                    .unwrap(),
                1
            );
            assert_eq!(check(&st, 4).await.unused, vec!["junk.jpg".to_string()]);
        });
    }
}
