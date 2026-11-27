//! `media_*` commands. Owner: core-storage. Bodies are thin adapters over `athena-core`
//! (ARCHITECTURE §5): wired by the owner once P09.02's collection-access helper exists.
//! Signatures are contract (`docs/contracts/ipc.md`); changing one is a CCR.

use athena_core::AppError;
use tauri::State;

use crate::profile::{AppState, JobRegistry, mutate, with_col, with_col_job};

/// Adds a file (paste/drop); returns the final name. (core step P07.01)
#[tauri::command]
#[specta::specta]
pub async fn media_add_file(
    state: State<'_, AppState>,
    desired_name: String,
    data: Vec<u8>,
) -> Result<String, AppError> {
    with_col(&state, move |col| col.add_media_file(&desired_name, &data)).await
}

/// Check Media. (core step P07.02)
#[tauri::command]
#[specta::specta]
pub async fn media_check(
    window: tauri::Window,
    state: State<'_, AppState>,
    jobs: State<'_, JobRegistry>,
    job_id: u32,
) -> Result<athena_core::media::MediaCheckOutput, AppError> {
    with_col_job(&window, &state, &jobs, job_id, |col, job| {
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
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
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

    output: athena_core::media::MediaCheckOutput,
) -> Result<athena_core::ops::OpOutput<u32>, AppError> {
    mutate(&window, &state, move |col| col.tag_missing_media(&output)).await
}

#[cfg(test)]
mod tests {
    //! The command bodies run these core calls through `with_col` against a temp profile.
    use crate::profile::{AppState, ProfileStore, store::tests::TempDir, with_col};
    use athena_core::time::{FixedClock, TimestampMillis};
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
    use athena_core::notetype::StockNotetypeKind;

    fn open(dir: &TempDir) -> AppState {
        let st = AppState::new(
            ProfileStore::new(dir.path()).unwrap(),
            Arc::new(FixedClock::new(TimestampMillis(1_700_000_000_000))),
        );
        st.open_on_launch().unwrap();
        st
    }

    /// Stock Basic note type id; sets its CSS when given.
    async fn basic(st: &AppState, css: Option<&'static str>) -> athena_core::ids::NotetypeId {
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
        nt: athena_core::ids::NotetypeId,
        front: &'static str,
    ) -> athena_core::ids::NoteId {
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

    async fn check(st: &AppState, id: u32) -> athena_core::media::MediaCheckOutput {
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
