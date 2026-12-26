//! Check Media (P07.02, ANALYSIS §15): missing/unused/badly named files, the media trash and
//! tagging notes with missing media.

use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::Path;

use unicase::UniCase;
use unicode_normalization::UnicodeNormalization;

use super::files::{self, normalize_filename};
use super::{DECK_ASSET_PREFIX, MediaCheckOutput};
use crate::collection::Collection;
use crate::error::Result;
use crate::ids::{NoteId, NotetypeId, Usn};
use crate::latex::{contains_latex, latex_of_field};
use crate::notes::{DraftFile, FIELD_SEPARATOR, Note};
use crate::ops::{Op, OpChanges, OpOutput};
use crate::progress::JobContext;
use crate::text::{
    MediaRefKind, extract_media_refs, normalize_to_nfc, opened_name, rewrite_media_refs,
};

/// Tag added to notes that reference missing files (Anki's `missing-media`).
pub(crate) const MISSING_MEDIA_TAG: &str = "missing-media";

/// The id of Add's draft among the notes' rows.
const DRAFT_ROW: i64 = 0;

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
        if is_temp_name(&name) {
            continue;
        }
        names.push(name);
    }
    names.sort();
    Ok(names)
}

/// Jade's write temporaries (`files::write_atomically`), which [`list_files`] hides.
fn is_temp_name(name: &str) -> bool {
    name.ends_with(".athena-tmp")
}

/// Points in Check Media where a test hook runs (MEDIA-CHECK-ATOMIC): a hook that returns an
/// error stops the check there, as a crash, a cancel or an I/O error would.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CheckStage {
    /// The bad names have been copied; the folder is listed again right after this, and no
    /// note has been read yet.
    BeforeNotes,
    /// The note rewrites are committed; no original has been removed yet.
    BeforeCleanup,
}

impl Collection {
    /// Check Media. The order differs from Anki's (`rslib/src/media/check.rs:133-135`, which
    /// removes each badly named file before the note pass, `:329-352`) so that every reference
    /// resolves to a file at every instant (MEDIA-CHECK-ATOMIC):
    /// 1. copy each badly named file to its new name (the original stays);
    /// 2. list the folder again and settle where each copy lives ([`settle_copies`]);
    /// 3. read the notes, templates and CSS and compute the rewrites (cancellable; nothing is
    ///    written yet);
    /// 4. commit the rewrites in one transaction, which also clears undo;
    /// 5. remove each original nothing still names, if its bytes are unchanged, and each copy of
    ///    a declined pair that nothing uses and that still holds the original's bytes (also one a
    ///    stopped check left).
    ///
    /// "Still names" is a byte-exact match on the old name, as Anki matches references: in a
    /// field, or, for `_` deck assets only, in a template or the CSS; a field name in another case
    /// or form that the folder opens counts as naming the file it opens. A rewrite that would change
    /// a neighbouring reference is declined (ANALYSIS §15) and the field keeps the old name.
    ///
    /// A stop before 4 leaves the originals and some copies (the next check reuses them: same
    /// content, same name, or removes them as above); a stop during 5 leaves originals that the
    /// next check removes.
    pub(crate) fn check_media_inner(
        &mut self,
        job: &JobContext,
        hook: &mut dyn FnMut(CheckStage) -> Result<()>,
    ) -> Result<OpOutput<MediaCheckOutput>> {
        let folder = self.media_folder()?;
        job.report("media.check.files", 0, None);

        // 1. Copy badly named files to their new names (content-deduplicated).
        let before: BTreeSet<String> = list_files(&folder)?.into_iter().collect();
        let mut renamed: HashMap<String, String> = HashMap::new();
        // SHA-1 of each original as copied: step 5 removes it only if it still holds these bytes.
        let mut copied_hash: HashMap<String, String> = HashMap::new();
        for name in &before {
            job.check_cancelled()?;
            let normalized = normalize_filename(name);
            if normalized.as_deref() == Some(name.as_str()) {
                continue;
            }
            let data = fs::read(folder.join(name))?;
            let desired = normalized.unwrap_or_else(|| "media".to_string());
            if is_temp_name(&desired) {
                // A copy there would be hidden from every listing, so never used or removed
                // (MEDIA-CHECK-ATOMIC-r2 finding 6). The file keeps its name.
                continue;
            }
            let new_name = files::add_data_to_folder_uniquely(&folder, &desired, &data)?;
            if new_name != *name {
                copied_hash.insert(name.clone(), files::sha1_hex(&data));
                renamed.insert(name.clone(), new_name);
            }
        }
        hook(CheckStage::BeforeNotes)?;

        // 2. Settle where each copy lives.
        let after_copy: BTreeSet<String> = list_files(&folder)?.into_iter().collect();
        let same_file = settle_copies(&folder, &after_copy, &mut renamed, &copied_hash);
        // Names a reference resolves against while the originals are still on disk.
        let mut resolvable = after_copy.clone();
        resolvable.extend(renamed.values().cloned());

        // The same entries by name without case and form, for a folder that ignores them.
        let mut by_folded_name: HashMap<UniCase<String>, Vec<&String>> = HashMap::new();
        for name in &after_copy {
            by_folded_name.entry(folded(name)).or_default().push(name);
        }

        let mut notetypes = HashMap::new();
        for nt in self.storage.get_notetype_names_with_use()? {
            if let Some(notetype) = self.storage.get_notetype(nt.id)? {
                notetypes.insert(nt.id, notetype);
            }
        }

        // 3a. Notes: rewrite renamed references, collect referenced names.
        let mut rows: Vec<(i64, NotetypeId, String)> = {
            let mut stmt = self
                .storage
                .db()
                .prepare("SELECT id, mid, flds FROM notes ORDER BY id")?;
            let mapped = stmt.query_map([], |row| {
                Ok((row.get(0)?, NotetypeId(row.get(1)?), row.get(2)?))
            })?;
            mapped.collect::<std::result::Result<_, _>>()?
        };
        let total = u32::try_from(rows.len()).unwrap_or(u32::MAX);
        // Add's unsaved draft uses its files too (QUIT-KEEPS). It is no note: it comes last, with
        // the id no note has, is never rewritten and misses nothing.
        let profile = self.paths().collection.parent();
        if let Some(Ok(Some(draft))) = profile.map(|dir| DraftFile::new(dir).read()) {
            let fields = draft.fields.join(&FIELD_SEPARATOR.to_string());
            rows.push((DRAFT_ROW, draft.notetype_id, fields));
        }
        let mut referenced: BTreeSet<String> = BTreeSet::new();
        // Whether every LaTeX picture the notes use is known.
        let mut latex_complete = true;
        let mut missing: BTreeSet<String> = BTreeSet::new();
        let mut missing_notes: Vec<NoteId> = Vec::new();
        let mut rewrites: Vec<(NoteId, Vec<String>)> = Vec::new();
        // Originals at least one reference was rewritten away from.
        let mut rewritten: BTreeSet<String> = BTreeSet::new();
        for (i, (id, ntid, flds)) in rows.iter().enumerate() {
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
            if !renamed.is_empty() && *id != DRAFT_ROW {
                for field in &mut fields {
                    if let Some(new) = rewrite_media_refs(field, &renamed) {
                        // A rewrite only swaps a renamed reference for its new name, and new names
                        // are never bad names, so a renamed name whose count drops was rewritten.
                        let after = ref_counts(&new);
                        for (name, count) in ref_counts(field) {
                            if after.get(&name).copied().unwrap_or(0) < count
                                && renamed.contains_key(&name)
                            {
                                rewritten.insert(name);
                            }
                        }
                        *field = new;
                        note_changed = true;
                    }
                }
            }
            let mut note_missing = false;
            let svg = notetypes.get(ntid).is_some_and(|nt| nt.config.latex_svg);
            let mut uses = |name: &str| {
                if resolvable.contains(name) {
                    referenced.insert(name.to_owned());
                    true
                } else if let Some(entries) = by_folded_name.get(&folded(name))
                    && folder.join(name).is_file()
                {
                    // The folder opens `Cat.JPG` as its `cat.jpg`: that file is used.
                    referenced.extend(entries.iter().map(|e| (*e).clone()));
                    true
                } else {
                    false
                }
            };
            // `url`: the page opens the file through the media address. A sound's name is read as
            // it is.
            let mut refer = |fname: String, url: bool| {
                let mut found = uses(&fname);
                // Also when a file has the name as written: the page opens this one.
                if let Some(opened) = url.then(|| opened_name(&fname)).flatten() {
                    found |= uses(&opened);
                }
                found = found
                    || uses(&normalize_to_nfc(&fname))
                    || normalize_filename(&fname).is_some_and(|cleaned| uses(&cleaned));
                if !found && *id != DRAFT_ROW {
                    note_missing = true;
                    missing.insert(fname);
                }
            };
            for field in &fields {
                for media in extract_media_refs(field) {
                    refer(media.fname, media.kind != MediaRefKind::Sound);
                }
                // LaTeX pictures too, as Anki (`rslib/src/media/check.rs:450-451`). They can take
                // long, so a stop is looked for first.
                if contains_latex(field) {
                    job.check_cancelled()?;
                }
                latex_complete &= latex_of_field(field, svg, &mut |latex| {
                    refer(latex.fname, false);
                });
            }
            if note_missing {
                missing_notes.push(NoteId(*id));
            }
            if note_changed {
                rewrites.push((NoteId(*id), fields));
            }
        }

        // 3b. Templates and CSS: `_` deck assets only (ANALYSIS §15). They are never rewritten.
        for notetype in notetypes.values() {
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

        // Originals a field, template or the CSS still names after the rewrites: they stay.
        let still_used: BTreeSet<String> = renamed
            .keys()
            .filter(|old| referenced.contains(*old))
            .cloned()
            .collect();
        // Pairs nothing was rewritten to (every reference to the old name was declined): not
        // reported as renamed, and their copies are not kept.
        let declined: BTreeSet<String> = still_used
            .iter()
            .filter(|old| !rewritten.contains(*old))
            .cloned()
            .collect();
        let kept_copies: BTreeSet<&str> = renamed
            .iter()
            .filter(|(old, _)| !declined.contains(*old))
            .map(|(_, new)| new.as_str())
            .collect();
        // What step 5 removes, each with the SHA-1 it must still hold: originals nothing names
        // any more, and copies of declined pairs that nothing uses, whether this check made them
        // or a stopped one did (a copy holding the original's bytes adds nothing). A same-file
        // pair's new name is the original itself.
        //
        // Each is the file to remove, the one that stays, and the SHA-1 both must have.
        let mut removals: Vec<(&str, &str, &str)> = Vec::new();
        for (old, new) in &renamed {
            let Some(hash) = copied_hash.get(old) else {
                continue;
            };
            if same_file.contains(old) {
                continue;
            }
            if declined.contains(old) {
                if !referenced.contains(new) && !kept_copies.contains(new.as_str()) {
                    removals.push((new, old, hash));
                }
            } else if !still_used.contains(old) {
                removals.push((old, new, hash));
            }
        }

        // 4. Commit the rewrites. `SkipUndo` clears the undo stack: undoing an earlier op (a note
        //    delete) after step 5 could bring back a note naming a file step 5 removed, so this
        //    also runs when no note changes but a file that was there before the check will go.
        //    A copy this check made and removes leaves the folder as it was: undo stays.
        //    Its changes and op are what the check returns, so the other windows and the Undo
        //    label refresh (MEDIA-CHECK-OPCHANGES); with no transaction nothing changed.
        let (mut changes, mut op) = (OpChanges::none(), Op::CheckMedia);
        if !rewrites.is_empty() || removals.iter().any(|(name, ..)| before.contains(*name)) {
            let committed = self.transact(Op::SkipUndo, |col| {
                // The transaction clears undo even when it writes no row (the only removal is an
                // original nothing names, or every rewritten note is gone): mark `mtime` so the
                // result is never empty and the clear is broadcast (MEDIA-CHECK-OPCHANGES r1).
                col.mark_changes(&OpChanges {
                    mtime: true,
                    ..OpChanges::none()
                });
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
            (changes, op) = (committed.changes, committed.op);
        }
        hook(CheckStage::BeforeCleanup)?;

        // 5. Remove what nothing names any more (not cancellable: the notes are committed). A
        //    file that changed since it was copied, whose other copy did, or that can't be removed
        //    (locked), stays; the listing below shows it.
        for (name, stays, hash) in removals {
            remove_if_both_unchanged(&folder.join(name), &folder.join(stays), hash);
        }

        let mut on_disk: BTreeSet<String> = list_files(&folder)?.into_iter().collect();
        // An original that is the same file as its new name is listed under the new name.
        for old in &same_file {
            if let Some(new) = renamed.get(old)
                && !still_used.contains(old)
            {
                on_disk.remove(old);
                on_disk.insert(new.clone());
            }
        }

        let unused: Vec<String> = on_disk
            .iter()
            .filter(|name| !name.starts_with(DECK_ASSET_PREFIX) && !referenced.contains(*name))
            // Any of these may be one that wasn't found.
            .filter(|name| latex_complete || !name.starts_with("latex-"))
            .cloned()
            .collect();
        let mut renamed: Vec<(String, String)> = renamed
            .into_iter()
            .filter(|(old, _)| !declined.contains(old))
            .collect();
        renamed.sort();
        let trash_count =
            u32::try_from(list_files(&files::trash_folder(&folder))?.len()).unwrap_or(u32::MAX);
        job.report("media.check.notes", total, Some(total));
        Ok(OpOutput {
            output: MediaCheckOutput {
                missing: missing.into_iter().collect(),
                unused,
                renamed,
                missing_media_notes: missing_notes,
                trash_count,
            },
            changes,
            op,
            undo_step: None,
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
        // A file that can't be flushed (on Windows a read-only one) keeps its trashed copy and
        // doesn't stop the rest.
        let mut unflushed = None;
        for name in list_files(&trash)? {
            let src = trash.join(&name);
            let data = fs::read(&src)?;
            let stored = files::add_data_to_folder_uniquely(&folder, &name, &data)?;
            if let Err(err) = files::flush(&folder.join(stored)) {
                unflushed.get_or_insert(err);
                continue;
            }
            fs::remove_file(&src)?;
            restored = restored.saturating_add(1);
        }
        unflushed.map_or(Ok(restored), Err)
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

/// Settles where each copy from step 1 of Check Media lives, from the listing taken after the
/// copies (MEDIA-CHECK-ATOMIC-r1). A new name the listing shows is a copy of its own. A new name
/// it doesn't show was opened as an entry that already held the same bytes, so nothing was
/// written. That entry is:
/// - another well-named file holding the same bytes whose name equals the new one after NFC and
///   case folding (`ab.png` opened for `Ab.png` on a case-insensitive folder; NFC `Café.png` for
///   the NFC name of an NFD `café.png` on NTFS, which folds case but keeps forms apart): the pair
///   is pointed at that entry's real name, so the notes name a file every later check lists and
///   nothing reports it unused. This is looked for first: on NTFS the original's NFC form is
///   another name (MEDIA-CHECK-ATOMIC-r2 finding 1);
/// - otherwise the original itself, when NFC of its name is the new name byte for byte (APFS
///   shows an NFD name and its NFC form as one file; the normaliser never changes case): the
///   pair is returned as the same file.
///
/// With neither, the pair is dropped: the original keeps its name and the notes stay as they
/// are.
fn settle_copies(
    folder: &Path,
    after_copy: &BTreeSet<String>,
    renamed: &mut HashMap<String, String>,
    copied_hash: &HashMap<String, String>,
) -> BTreeSet<String> {
    let mut same_file = BTreeSet::new();
    let mut unplaced = Vec::new();
    for (old, new) in renamed.iter_mut() {
        if after_copy.contains(new.as_str()) {
            continue;
        }
        let holder = after_copy.iter().find(|entry| {
            *entry != old
                && same_name_ignoring_case_and_form(entry, new)
                && normalize_filename(entry).as_deref() == Some(entry.as_str())
                && matches!(
                    (files::file_sha1(&folder.join(entry.as_str())), copied_hash.get(old)),
                    (Ok(Some(now)), Some(copied)) if now == *copied
                )
        });
        match holder {
            Some(holder) => new.clone_from(holder),
            None if old.nfc().eq(new.chars()) => {
                same_file.insert(old.clone());
            }
            None => unplaced.push(old.clone()),
        }
    }
    for old in unplaced {
        renamed.remove(&old);
    }
    same_file
}

/// Whether a case- and normalisation-insensitive folder (APFS) opens `a` and `b` as one entry.
fn same_name_ignoring_case_and_form(a: &str, b: &str) -> bool {
    folded(a) == folded(b)
}

/// `name` as a case- and normalisation-insensitive key.
fn folded(name: &str) -> UniCase<String> {
    UniCase::new(name.nfc().collect())
}

/// How many references in `field` name each file.
fn ref_counts(field: &str) -> HashMap<String, usize> {
    let mut counts = HashMap::new();
    for media in extract_media_refs(field) {
        *counts.entry(media.fname).or_insert(0) += 1;
    }
    counts
}

/// Removes `path` if it and `stays` both still hold the bytes with SHA-1 `hash`, so the last file
/// with them is never removed. A file that changed, is gone, can't be read or can't be removed (locked on Windows) stays where it is: Check Media lists
/// the folder afterwards, so it is shown in the report, and the next check deals with it. Core
/// has no logger, so the report is where a leftover shows.
fn remove_if_both_unchanged(path: &Path, stays: &Path, hash: &str) {
    let unchanged = |path| matches!(files::file_sha1(path), Ok(Some(now)) if now == hash);
    if unchanged(path) && unchanged(stays) {
        // Ignored on purpose (see above): the commit is done and a leftover is safe.
        let _ = fs::remove_file(path);
    }
}

fn has_tag(note: &Note, tag: &str) -> bool {
    let wanted = UniCase::new(tag);
    note.tags.iter().any(|t| UniCase::new(t.as_str()) == wanted)
}
