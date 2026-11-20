//! Check Media (P07.02, ANALYSIS §15): missing/unused/badly named files, the media trash and
//! tagging notes with missing media.

use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::Path;

use unicase::UniCase;

use super::files::{self, normalize_filename};
use super::{DECK_ASSET_PREFIX, MediaCheckOutput};
use crate::collection::Collection;
use crate::error::Result;
use crate::ids::NoteId;
use crate::notes::{FIELD_SEPARATOR, Note};
use crate::ops::{Op, OpOutput};
use crate::progress::JobContext;
use crate::ids::Usn;
use crate::text::extract_media_refs;

/// Tag added to notes that reference missing files (Anki's `missing-media`).
pub(crate) const MISSING_MEDIA_TAG: &str = "missing-media";

/// How often (in notes) progress is reported.
const PROGRESS_INTERVAL: usize = 100;

/// Regular files in `folder` with UTF-8 names (temp files skipped). Missing folder → empty.
pub(crate) fn list_files(folder: &Path) -> Result<Vec<String>> {
    let entries = match fs::read_dir(folder) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.into()),
    };
    let mut names = Vec::new();
    for entry in entries {
        let entry = entry?;
        if !entry.file_type()?.is_file() {
            continue;
        }
        let Ok(name) = entry.file_name().into_string() else {
            // Non-UTF-8 names can't be referenced from notes; leave them alone.
            continue;
        };
        if name.ends_with(".athena-tmp") {
            continue;
        }
        names.push(name);
    }
    names.sort();
    Ok(names)
}

/// Minimal HTML escaping, for references written with entities (`&amp;`).
fn html_escape(name: &str) -> String {
    name.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Rewrites references to renamed files in one field. Returns `None` if nothing changed.
fn rewrite_field(field: &str, renamed: &HashMap<String, String>) -> Option<String> {
    let mut out = field.to_string();
    let mut changed = false;
    for media in extract_media_refs(field) {
        if let Some(new) = renamed.get(&media.fname) {
            for (from, to) in [
                (media.fname.clone(), new.clone()),
                (html_escape(&media.fname), html_escape(new)),
            ] {
                if from != to && out.contains(&from) {
                    out = out.replace(&from, &to);
                    changed = true;
                }
            }
        }
    }
    changed.then_some(out)
}

impl Collection {
    pub(crate) fn check_media_inner(&mut self, job: &JobContext) -> Result<MediaCheckOutput> {
        let folder = self.media_folder()?;
        job.report("media.check.files", 0, None);

        // 1. Rename badly named files on disk (content-deduplicated).
        let mut renamed: HashMap<String, String> = HashMap::new();
        for name in list_files(&folder)? {
            job.check_cancelled()?;
            let normalized = normalize_filename(&name);
            if normalized.as_deref() == Some(name.as_str()) {
                continue;
            }
            let data = fs::read(folder.join(&name))?;
            let desired = normalized.unwrap_or_else(|| "media".to_string());
            let new_name = files::add_data_to_folder_uniquely(&folder, &desired, &data)?;
            if new_name != name {
                fs::remove_file(folder.join(&name))?;
                renamed.insert(name, new_name);
            }
        }
        let present: BTreeSet<String> = list_files(&folder)?.into_iter().collect();

        // 2. Notes: rewrite renamed references, collect referenced names.
        let rows: Vec<(i64, String)> = {
            let mut stmt = self
                .storage
                .db()
                .prepare("SELECT id, flds FROM notes ORDER BY id")?;
            let mapped = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
            mapped.collect::<std::result::Result<_, _>>()?
        };
        let total = u32::try_from(rows.len()).unwrap_or(u32::MAX);
        let mut referenced: BTreeSet<String> = BTreeSet::new();
        let mut missing: BTreeSet<String> = BTreeSet::new();
        let mut missing_notes: Vec<NoteId> = Vec::new();
        let mut rewrites: Vec<(NoteId, Vec<String>)> = Vec::new();
        for (i, (id, flds)) in rows.iter().enumerate() {
            if i % PROGRESS_INTERVAL == 0 {
                job.check_cancelled()?;
                job.report(
                    "media.check.notes",
                    u32::try_from(i).unwrap_or(u32::MAX),
                    Some(total),
                );
            }
            let mut fields: Vec<String> = flds.split(FIELD_SEPARATOR).map(String::from).collect();
            let mut note_changed = false;
            if !renamed.is_empty() {
                for field in &mut fields {
                    if let Some(new) = rewrite_field(field, &renamed) {
                        *field = new;
                        note_changed = true;
                    }
                }
            }
            let mut note_missing = false;
            for field in &fields {
                for media in extract_media_refs(field) {
                    if present.contains(&media.fname) {
                        referenced.insert(media.fname);
                    } else {
                        note_missing = true;
                        missing.insert(media.fname);
                    }
                }
            }
            if note_missing {
                missing_notes.push(NoteId(*id));
            }
            if note_changed {
                rewrites.push((NoteId(*id), fields));
            }
        }

        // 3. Templates and CSS: `_` deck assets only (ANALYSIS §15).
        for nt in self.storage.get_notetype_names_with_use()? {
            let Some(notetype) = self.storage.get_notetype(nt.id)? else {
                continue;
            };
            let mut sources = vec![notetype.config.css.clone()];
            for template in &notetype.templates {
                sources.push(template.config.q_format.clone());
                sources.push(template.config.a_format.clone());
            }
            for source in sources {
                for media in extract_media_refs(&source) {
                    if media.fname.starts_with(DECK_ASSET_PREFIX) {
                        referenced.insert(media.fname);
                    }
                }
            }
        }

        // 4. Persist the reference rewrites (one undoable-free op: file renames can't be undone).
        if !rewrites.is_empty() {
            self.transact(Op::SkipUndo, |col| {
                let now = col.now_secs();
                for (id, fields) in rewrites {
                    if let Some(mut note) = col.storage.get_note(id)? {
                        note.fields = fields;
                        note.mtime = now;
                        note.usn = Usn::PENDING;
                        col.update_note_only(&note)?;
                    }
                }
                Ok(())
            })?;
        }

        let unused: Vec<String> = present
            .iter()
            .filter(|name| !name.starts_with(DECK_ASSET_PREFIX) && !referenced.contains(*name))
            .cloned()
            .collect();
        let mut renamed: Vec<(String, String)> = renamed.into_iter().collect();
        renamed.sort();
        let trash_count = u32::try_from(list_files(&files::trash_folder(&folder))?.len())
            .unwrap_or(u32::MAX);
        job.report("media.check.notes", total, Some(total));
        Ok(MediaCheckOutput {
            missing: missing.into_iter().collect(),
            unused,
            renamed,
            missing_media_notes: missing_notes,
            trash_count,
        })
    }

    pub(crate) fn trash_unused_media_inner(&mut self, names: &[String]) -> Result<u32> {
        let folder = self.media_folder()?;
        let count = names
            .iter()
            .filter(|n| files::validate_filename(n).is_ok() && folder.join(n).is_file())
            .count();
        files::trash_files(&folder, names)?;
        Ok(u32::try_from(count).unwrap_or(u32::MAX))
    }

    pub(crate) fn restore_media_trash_inner(&mut self) -> Result<u32> {
        let folder = self.media_folder()?;
        let trash = files::trash_folder(&folder);
        let mut restored = 0u32;
        for name in list_files(&trash)? {
            let src = trash.join(&name);
            let data = fs::read(&src)?;
            files::add_data_to_folder_uniquely(&folder, &name, &data)?;
            fs::remove_file(&src)?;
            restored = restored.saturating_add(1);
        }
        Ok(restored)
    }

    pub(crate) fn empty_media_trash_inner(&mut self) -> Result<u32> {
        let folder = self.media_folder()?;
        let trash = files::trash_folder(&folder);
        let mut removed = 0u32;
        for name in list_files(&trash)? {
            fs::remove_file(trash.join(&name))?;
            removed = removed.saturating_add(1);
        }
        Ok(removed)
    }

    /// Adds `missing-media` to each note; returns how many notes changed. Call inside an op.
    pub(crate) fn tag_missing_media_inner(&mut self, notes: &[NoteId]) -> Result<u32> {
        let mut changed = 0u32;
        let now = self.now_secs();
        for &id in notes {
            let Some(mut note) = self.storage.get_note(id)? else {
                continue;
            };
            if has_tag(&note, MISSING_MEDIA_TAG) {
                continue;
            }
            let Some((canonical, _)) = self.register_tag_inner(MISSING_MEDIA_TAG, false)? else {
                continue;
            };
            note.tags.push(canonical);
            note.mtime = now;
            note.usn = Usn::PENDING;
            self.update_note_only(&note)?;
            changed = changed.saturating_add(1);
        }
        Ok(changed)
    }
}

fn has_tag(note: &Note, tag: &str) -> bool {
    let wanted = UniCase::new(tag);
    note.tags.iter().any(|t| UniCase::new(t.as_str()) == wanted)
}
