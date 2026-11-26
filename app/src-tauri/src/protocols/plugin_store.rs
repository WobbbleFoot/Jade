//! Plugin install, uninstall and per-profile approval state (P14.01b, docs/PLUGINS.md §5).
//!
//! Files live in `<app data>/plugins/<id>/` and are shared by all profiles. What a profile has
//! *approved* and whether a plugin is *enabled* lives in that profile's `plugins.json`, so one
//! profile's approval never grants anything in another. Everything in a package is untrusted:
//! [`read_package`] validates the central directory ([`PackageLimits::check`]: zip-slip names,
//! symlinks, duplicates, declared sizes, ratio) and then enforces the same byte caps while
//! actually decompressing, because declared sizes can lie.

use std::collections::BTreeMap;
use std::io::{Cursor, Read};
use std::path::{Component, Path, PathBuf};

use athena_core::{AppError, AppErrorKind};
use serde::{Deserialize, Serialize};

use super::plugin_manifest::{
    EntryMeta, Manifest, ManifestError, PackageLimits, Permission, parse_manifest, valid_id,
};

/// Largest `.athenaplugin` file the installer will read into memory.
pub const MAX_PACKAGE_BYTES: u64 = 25 * 1024 * 1024;
/// Per-profile approval file name.
pub const STATE_FILE: &str = "plugins.json";
/// Written by the installer (a leading `.` makes it unservable and unpackable by a package).
const STAMP_FILE: &str = ".install";

/// A validated, fully read package.
#[derive(Debug)]
pub struct Package {
    pub manifest: Manifest,
    /// `(relative path, bytes)`; includes `manifest.json`.
    pub files: Vec<(String, Vec<u8>)>,
}

/// Reads at most `cap` bytes; more is an error (the declared size lied).
pub fn read_capped(r: &mut impl Read, cap: u64) -> Result<Vec<u8>, ManifestError> {
    let mut buf = Vec::new();
    r.take(cap.saturating_add(1))
        .read_to_end(&mut buf)
        .map_err(|e| ManifestError::Package(format!("cannot read entry: {e}")))?;
    if buf.len() as u64 > cap {
        return Err(ManifestError::Package(
            "an entry is larger than it declares or than allowed".into(),
        ));
    }
    Ok(buf)
}

/// Validates and reads a package entirely into memory (bounded by `limits`).
pub fn read_package(bytes: &[u8], limits: PackageLimits) -> Result<Package, ManifestError> {
    if bytes.len() as u64 > MAX_PACKAGE_BYTES {
        return Err(ManifestError::Package("package file is too large".into()));
    }
    let bad = |e: zip::result::ZipError| ManifestError::Package(e.to_string());
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(bad)?;
    if zip.len() > limits.max_files {
        return Err(ManifestError::Package("too many files".into()));
    }
    let mut metas = Vec::with_capacity(zip.len());
    for i in 0..zip.len() {
        let f = zip.by_index_raw(i).map_err(bad)?;
        metas.push(EntryMeta {
            name: f.name().map_err(bad)?.into_owned(),
            compressed: f.compressed_size(),
            uncompressed: f.size(),
            is_dir: f.is_dir(),
            is_symlink: f.is_symlink(),
        });
    }
    limits.check(&metas)?;

    let mut files = Vec::new();
    let mut total = 0u64;
    for (i, meta) in metas.iter().enumerate() {
        if meta.is_dir {
            continue;
        }
        let mut f = zip.by_index(i).map_err(bad)?;
        let cap = limits
            .max_file_bytes
            .min(limits.max_total_bytes.saturating_sub(total));
        let data = read_capped(&mut f, cap)?;
        total += data.len() as u64;
        files.push((meta.name.clone(), data));
    }
    let manifest_bytes = files
        .iter()
        .find(|(n, _)| n == "manifest.json")
        .map(|(_, b)| b.as_slice())
        .ok_or_else(|| ManifestError::Package("manifest.json is missing".into()))?;
    let manifest = parse_manifest(manifest_bytes)?;
    if !files.iter().any(|(n, _)| *n == manifest.entry) {
        return Err(ManifestError::BadEntry);
    }
    Ok(Package { manifest, files })
}

/// What the profile has approved for one plugin, and whether it runs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluginEntry {
    pub enabled: bool,
    pub approved: Vec<Permission>,
    /// Must equal the install stamp on disk; a reinstall after uninstall gets a new stamp, so a
    /// stale approval in another profile never applies to a different package with the same id.
    pub stamp: String,
}

/// `plugins.json` of one profile.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PluginState {
    pub plugins: BTreeMap<String, PluginEntry>,
}

impl PluginState {
    /// Missing or corrupt state means "nothing approved, nothing enabled".
    pub fn load(path: &Path) -> Self {
        std::fs::read(path)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> Result<(), AppError> {
        let tmp = path.with_extension("json.tmp");
        let json = serde_json::to_vec_pretty(self)
            .map_err(|e| AppError::internal(format!("cannot encode plugin state: {e}")))?;
        std::fs::write(&tmp, json)?;
        std::fs::rename(&tmp, path)?;
        Ok(())
    }
}

/// Declared permissions that the profile has not approved (all of them if the stamp differs or
/// there is no entry). Non-empty means the user must be (re-)prompted.
pub fn missing_approval(
    manifest: &Manifest,
    entry: Option<&PluginEntry>,
    stamp: &str,
) -> Vec<Permission> {
    match entry {
        Some(e) if e.stamp == stamp => manifest
            .permissions
            .iter()
            .copied()
            .filter(|p| !e.approved.contains(p))
            .collect(),
        _ => manifest.permissions.clone(),
    }
}

/// The permissions a running plugin gets: `Some(all declared)` only if it is enabled and every
/// declared permission is approved. Never more than declared and approved.
pub fn granted(
    manifest: &Manifest,
    entry: Option<&PluginEntry>,
    stamp: &str,
) -> Option<Vec<Permission>> {
    let e = entry?;
    (e.enabled && e.stamp == stamp && missing_approval(manifest, entry, stamp).is_empty())
        .then(|| manifest.permissions.clone())
}

/// Everything the install prompt shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct InstallPlan {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: String,
    /// Version currently installed, if this is an update.
    pub installed_version: Option<String>,
    pub permissions: Vec<Permission>,
    /// Permissions the user has not approved yet (all of them on a fresh install).
    pub new_permissions: Vec<Permission>,
    pub high_risk: Vec<Permission>,
}

/// An installed plugin as the settings tab shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PluginInfo {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: String,
    pub permissions: Vec<Permission>,
    pub high_risk: Vec<Permission>,
    /// The user switched it on in this profile.
    pub enabled: bool,
    /// Approval missing or outdated: the plugin does not run until the user approves.
    pub needs_approval: bool,
    /// Runs now: enabled and fully approved. The UI starts a sandbox only for these.
    pub running: bool,
}

fn high_risk(perms: &[Permission]) -> Vec<Permission> {
    perms.iter().copied().filter(|p| p.is_high_risk()).collect()
}

fn invalid(e: ManifestError) -> AppError {
    AppError::invalid_input(e.to_string())
}

fn conflict(msg: &str) -> AppError {
    AppError::new(AppErrorKind::Conflict, msg)
}

fn read_stamp(dir: &Path) -> Option<String> {
    std::fs::read_to_string(dir.join(STAMP_FILE))
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty() && s.len() < 80)
}

/// A random install id. `RandomState` is seeded from the OS per instance, so no clock (ADR-0004)
/// and no extra dependency are needed; it only has to differ between installs.
fn new_stamp() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut parts = [0u64; 2];
    for part in &mut parts {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u32(std::process::id());
        *part = h.finish();
    }
    format!("{:016x}{:016x}", parts[0], parts[1])
}

/// The plugin folder if `id` is valid and it is a real directory (not a symlink).
fn plugin_dir(root: &Path, id: &str) -> Option<PathBuf> {
    if !valid_id(id) {
        return None;
    }
    let dir = root.join(id);
    let meta = std::fs::symlink_metadata(&dir).ok()?;
    (meta.is_dir() && !meta.file_type().is_symlink()).then_some(dir)
}

fn read_installed(root: &Path, id: &str) -> Option<(Manifest, String)> {
    let dir = plugin_dir(root, id)?;
    let manifest = parse_manifest(&std::fs::read(dir.join("manifest.json")).ok()?).ok()?;
    (manifest.id == id).then_some((manifest, read_stamp(&dir)?))
}

/// The prompt data for installing `bytes` into this profile.
pub fn plan(root: &Path, state_path: &Path, bytes: &[u8]) -> Result<InstallPlan, AppError> {
    let pkg = read_package(bytes, PackageLimits::default()).map_err(invalid)?;
    let m = &pkg.manifest;
    let state = PluginState::load(state_path);
    let installed = read_installed(root, &m.id);
    let new_permissions = match &installed {
        Some((_, stamp)) => missing_approval(m, state.plugins.get(&m.id), stamp),
        None => m.permissions.clone(),
    };
    Ok(InstallPlan {
        id: m.id.clone(),
        name: m.name.clone(),
        version: m.version.clone(),
        description: m.description.clone(),
        author: m.author.clone(),
        installed_version: installed.map(|(old, _)| old.version),
        permissions: m.permissions.clone(),
        new_permissions,
        high_risk: high_risk(&m.permissions),
    })
}

/// Installs (or updates) the package. `approved` is what the user ticked in the prompt; it must
/// cover every permission the package declares, otherwise nothing is written.
pub fn install(
    root: &Path,
    state_path: &Path,
    bytes: &[u8],
    approved: &[Permission],
) -> Result<PluginInfo, AppError> {
    let pkg = read_package(bytes, PackageLimits::default()).map_err(invalid)?;
    let m = &pkg.manifest;
    if m.permissions.iter().any(|p| !approved.contains(p)) {
        return Err(AppError::invalid_input(
            "every requested permission must be approved to install",
        ));
    }
    std::fs::create_dir_all(root)?;
    let final_dir = root.join(&m.id);
    let existing = plugin_dir(root, &m.id);
    let (stamp, keep_enabled) = match existing.as_deref().and_then(read_stamp) {
        Some(stamp) => {
            let was = PluginState::load(state_path)
                .plugins
                .get(&m.id)
                .is_some_and(|e| e.stamp == stamp && e.enabled);
            (stamp, was)
        }
        None => (new_stamp(), true),
    };

    let staging = root.join(format!(".staging-{}", m.id));
    if staging.exists() {
        std::fs::remove_dir_all(&staging)?;
    }
    std::fs::create_dir_all(&staging)?;
    let written = write_files(&staging, &pkg.files, &stamp);
    if let Err(e) = written {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(e);
    }
    if existing.is_some() {
        std::fs::remove_dir_all(&final_dir)?;
    } else if std::fs::symlink_metadata(&final_dir).is_ok() {
        // Something that is not a plain plugin folder (e.g. a symlink): never write through it.
        let _ = std::fs::remove_dir_all(&staging);
        return Err(conflict("the plugin folder is not a regular directory"));
    }
    std::fs::rename(&staging, &final_dir)?;

    let mut state = PluginState::load(state_path);
    let mut approved_now = m.permissions.clone();
    approved_now.sort();
    state.plugins.insert(
        m.id.clone(),
        PluginEntry {
            enabled: keep_enabled,
            approved: approved_now,
            stamp,
        },
    );
    state.save(state_path)?;
    info_for(root, &state, &m.id).ok_or_else(|| AppError::internal("installed plugin vanished"))
}

fn write_files(dir: &Path, files: &[(String, Vec<u8>)], stamp: &str) -> Result<(), AppError> {
    for (name, data) in files {
        let rel = Path::new(name);
        // Names were validated by `PackageLimits::check`; re-check structurally anyway.
        if rel.is_absolute() || rel.components().any(|c| !matches!(c, Component::Normal(_))) {
            return Err(AppError::invalid_input("unsafe path in package"));
        }
        let path = dir.join(rel);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(path, data)?;
    }
    std::fs::write(dir.join(STAMP_FILE), stamp)?;
    Ok(())
}

fn info_for(root: &Path, state: &PluginState, id: &str) -> Option<PluginInfo> {
    let (m, stamp) = read_installed(root, id)?;
    let entry = state.plugins.get(id);
    let needs_approval = !missing_approval(&m, entry, &stamp).is_empty();
    let enabled = entry.is_some_and(|e| e.enabled && e.stamp == stamp);
    let running = granted(&m, entry, &stamp).is_some();
    Some(PluginInfo {
        high_risk: high_risk(&m.permissions),
        id: m.id,
        name: m.name,
        version: m.version,
        description: m.description,
        author: m.author,
        permissions: m.permissions,
        enabled,
        needs_approval,
        running,
    })
}

/// All installed plugins (valid manifests only), sorted by name.
pub fn list(root: &Path, state_path: &Path) -> Vec<PluginInfo> {
    let state = PluginState::load(state_path);
    let mut out: Vec<PluginInfo> = std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| info_for(root, &state, e.file_name().to_str()?))
        .collect();
    out.sort_by_key(|p| p.name.to_lowercase());
    out
}

/// Records the user's approval (after the prompt) for an installed plugin.
pub fn approve(
    root: &Path,
    state_path: &Path,
    id: &str,
    approved: &[Permission],
) -> Result<PluginInfo, AppError> {
    let (m, stamp) =
        read_installed(root, id).ok_or_else(|| AppError::not_found("plugin is not installed"))?;
    if m.permissions.iter().any(|p| !approved.contains(p)) {
        return Err(AppError::invalid_input(
            "every requested permission must be approved",
        ));
    }
    let mut state = PluginState::load(state_path);
    let enabled = state
        .plugins
        .get(id)
        .is_some_and(|e| e.stamp == stamp && e.enabled);
    let mut list = m.permissions.clone();
    list.sort();
    state.plugins.insert(
        id.to_owned(),
        PluginEntry {
            enabled,
            approved: list,
            stamp,
        },
    );
    state.save(state_path)?;
    info_for(root, &state, id).ok_or_else(|| AppError::internal("plugin vanished"))
}

/// Switches a plugin on or off in this profile. Switching on needs a current approval.
pub fn set_enabled(
    root: &Path,
    state_path: &Path,
    id: &str,
    enabled: bool,
) -> Result<PluginInfo, AppError> {
    let (m, stamp) =
        read_installed(root, id).ok_or_else(|| AppError::not_found("plugin is not installed"))?;
    let mut state = PluginState::load(state_path);
    let current = state.plugins.get(id).cloned();
    if enabled && !missing_approval(&m, current.as_ref(), &stamp).is_empty() {
        return Err(conflict("the plugin's permissions must be approved first"));
    }
    let mut entry = current.unwrap_or(PluginEntry {
        enabled: false,
        approved: Vec::new(),
        stamp,
    });
    entry.enabled = enabled;
    state.plugins.insert(id.to_owned(), entry);
    state.save(state_path)?;
    info_for(root, &state, id).ok_or_else(|| AppError::internal("plugin vanished"))
}

/// Deletes the plugin's files and this profile's state for it.
pub fn uninstall(root: &Path, state_path: &Path, id: &str) -> Result<(), AppError> {
    if !valid_id(id) {
        return Err(AppError::invalid_input("invalid plugin id"));
    }
    let dir = root.join(id);
    match std::fs::symlink_metadata(&dir) {
        Ok(meta) if meta.file_type().is_symlink() => std::fs::remove_file(&dir)?,
        Ok(_) => std::fs::remove_dir_all(&dir)?,
        Err(_) => return Err(AppError::not_found("plugin is not installed")),
    }
    let mut state = PluginState::load(state_path);
    if state.plugins.remove(id).is_some() {
        state.save(state_path)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use zip::write::SimpleFileOptions;

    use super::*;

    struct Tmp(PathBuf);
    impl Tmp {
        fn new(tag: &str) -> Self {
            let base = std::env::var_os("TMPDIR").map_or_else(std::env::temp_dir, PathBuf::from);
            let p = base.join(format!("athena-plugin-{tag}-{}", new_stamp()));
            std::fs::create_dir_all(&p).unwrap();
            Self(p)
        }
        fn root(&self) -> PathBuf {
            self.0.join("plugins")
        }
        fn state(&self) -> PathBuf {
            self.0.join(STATE_FILE)
        }
    }
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn manifest(id: &str, version: &str, perms: &str) -> String {
        format!(
            r#"{{"id":"{id}","name":"Hello","version":"{version}","apiVersion":1,
            "permissions":[{perms}],"entry":"main.js"}}"#
        )
    }

    fn zip_of(entries: &[(&str, &[u8])]) -> Vec<u8> {
        zip_with(entries, zip::CompressionMethod::Deflated)
    }

    /// Uncompressed entries: fast to build for the big-noise tests (ratio 1, so only the size
    /// caps are in play).
    fn zip_stored(entries: &[(&str, &[u8])]) -> Vec<u8> {
        zip_with(entries, zip::CompressionMethod::Stored)
    }

    fn zip_with(entries: &[(&str, &[u8])], method: zip::CompressionMethod) -> Vec<u8> {
        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, data) in entries {
            w.start_file(
                *name,
                SimpleFileOptions::default().compression_method(method),
            )
            .unwrap();
            w.write_all(data).unwrap();
        }
        w.finish().unwrap().into_inner()
    }

    fn pkg(id: &str, version: &str, perms: &str) -> Vec<u8> {
        let m = manifest(id, version, perms);
        zip_of(&[("manifest.json", m.as_bytes()), ("main.js", b"/* hi */")])
    }

    const SEARCH: &str = r#""search:read""#;

    #[test]
    fn installs_extracts_and_enables() {
        let t = Tmp::new("install");
        let info = install(
            &t.root(),
            &t.state(),
            &pkg("com.example.hello", "1.0.0", SEARCH),
            &[Permission::SearchRead],
        )
        .unwrap();
        assert!(info.running && info.enabled && !info.needs_approval);
        assert!(t.root().join("com.example.hello/main.js").is_file());
        assert_eq!(list(&t.root(), &t.state()), vec![info]);
    }

    #[test]
    fn install_requires_every_permission_to_be_approved() {
        let t = Tmp::new("approve");
        let bytes = pkg(
            "com.example.hello",
            "1.0.0",
            r#""search:read","notes:write""#,
        );
        let err = install(&t.root(), &t.state(), &bytes, &[Permission::SearchRead]).unwrap_err();
        assert_eq!(err.kind, AppErrorKind::InvalidInput);
        assert!(!t.root().join("com.example.hello").exists());
        assert!(!t.state().exists());
    }

    #[test]
    fn update_that_adds_a_permission_reprompts_and_does_not_run() {
        let t = Tmp::new("update");
        let id = "com.example.hello";
        install(
            &t.root(),
            &t.state(),
            &pkg(id, "1.0.0", SEARCH),
            &[Permission::SearchRead],
        )
        .unwrap();
        let v2 = pkg(id, "2.0.0", r#""search:read","notes:write""#);
        let plan = plan(&t.root(), &t.state(), &v2).unwrap();
        assert_eq!(plan.installed_version.as_deref(), Some("1.0.0"));
        assert_eq!(plan.new_permissions, vec![Permission::NotesWrite]);
        assert_eq!(plan.high_risk, vec![Permission::NotesWrite]);
        // Same permissions again: nothing to prompt.
        let same = self::plan(&t.root(), &t.state(), &pkg(id, "1.1.0", SEARCH)).unwrap();
        assert!(same.new_permissions.is_empty());

        // Approved in the prompt -> installed and running with the new permission.
        let info = install(
            &t.root(),
            &t.state(),
            &v2,
            &[Permission::SearchRead, Permission::NotesWrite],
        )
        .unwrap();
        assert_eq!(info.version, "2.0.0");
        assert!(info.running);
    }

    #[test]
    fn manifest_changed_on_disk_without_approval_does_not_run() {
        // A plugin whose declared permissions grew (e.g. files replaced by hand) is not granted
        // anything until approved again.
        let t = Tmp::new("grow");
        let id = "com.example.hello";
        install(
            &t.root(),
            &t.state(),
            &pkg(id, "1.0.0", SEARCH),
            &[Permission::SearchRead],
        )
        .unwrap();
        let grown = manifest(id, "1.0.1", r#""search:read","cardframe:js""#);
        std::fs::write(t.root().join(id).join("manifest.json"), grown).unwrap();
        let info = list(&t.root(), &t.state()).remove(0);
        assert!(info.needs_approval && !info.running);
        assert!(set_enabled(&t.root(), &t.state(), id, true).is_err());
        let ok = approve(
            &t.root(),
            &t.state(),
            id,
            &[Permission::SearchRead, Permission::CardFrameJs],
        )
        .unwrap();
        assert!(!ok.needs_approval);
        assert!(
            set_enabled(&t.root(), &t.state(), id, true)
                .unwrap()
                .running
        );
    }

    #[test]
    fn enable_state_is_per_profile() {
        let t = Tmp::new("profiles");
        let id = "com.example.hello";
        install(
            &t.root(),
            &t.state(),
            &pkg(id, "1.0.0", SEARCH),
            &[Permission::SearchRead],
        )
        .unwrap();
        let other = t.0.join("other-plugins.json");
        // The other profile has approved nothing: not running, cannot be enabled unapproved.
        let info = list(&t.root(), &other).remove(0);
        assert!(!info.enabled && info.needs_approval && !info.running);
        assert!(set_enabled(&t.root(), &other, id, true).is_err());
        // Disabling here persists and does not touch the other profile.
        let off = set_enabled(&t.root(), &t.state(), id, false).unwrap();
        assert!(!off.enabled && !off.running);
        assert!(!list(&t.root(), &t.state())[0].enabled);
        approve(&t.root(), &other, id, &[Permission::SearchRead]).unwrap();
        set_enabled(&t.root(), &other, id, true).unwrap();
        assert!(list(&t.root(), &other)[0].running);
        assert!(!list(&t.root(), &t.state())[0].running);
    }

    #[test]
    fn stale_approval_does_not_apply_to_a_reinstalled_plugin() {
        let t = Tmp::new("stale");
        let id = "com.example.hello";
        let other = t.0.join("other-plugins.json");
        install(
            &t.root(),
            &t.state(),
            &pkg(id, "1.0.0", SEARCH),
            &[Permission::SearchRead],
        )
        .unwrap();
        approve(&t.root(), &other, id, &[Permission::SearchRead]).unwrap();
        set_enabled(&t.root(), &other, id, true).unwrap();
        uninstall(&t.root(), &t.state(), id).unwrap();
        install(
            &t.root(),
            &t.state(),
            &pkg(id, "1.0.0", SEARCH),
            &[Permission::SearchRead],
        )
        .unwrap();
        // The other profile's old approval is bound to the old install.
        let info = list(&t.root(), &other).remove(0);
        assert!(!info.running && info.needs_approval);
    }

    #[test]
    fn uninstall_removes_files_and_state() {
        let t = Tmp::new("uninstall");
        let id = "com.example.hello";
        install(
            &t.root(),
            &t.state(),
            &pkg(id, "1.0.0", SEARCH),
            &[Permission::SearchRead],
        )
        .unwrap();
        uninstall(&t.root(), &t.state(), id).unwrap();
        assert!(!t.root().join(id).exists());
        assert!(list(&t.root(), &t.state()).is_empty());
        assert!(PluginState::load(&t.state()).plugins.is_empty());
        assert_eq!(
            uninstall(&t.root(), &t.state(), id).unwrap_err().kind,
            AppErrorKind::NotFound
        );
        assert_eq!(
            uninstall(&t.root(), &t.state(), "../x").unwrap_err().kind,
            AppErrorKind::InvalidInput
        );
    }

    #[test]
    fn corrupt_state_means_nothing_runs() {
        let t = Tmp::new("corrupt");
        let id = "com.example.hello";
        install(
            &t.root(),
            &t.state(),
            &pkg(id, "1.0.0", SEARCH),
            &[Permission::SearchRead],
        )
        .unwrap();
        std::fs::write(t.state(), b"{not json").unwrap();
        let info = list(&t.root(), &t.state()).remove(0);
        assert!(!info.running && info.needs_approval);
    }

    // --- threat table: zip-slip / symlink / bomb, for real ---

    fn rejected(bytes: &[u8]) -> bool {
        let t = Tmp::new("reject");
        let r = install(&t.root(), &t.state(), bytes, &[Permission::SearchRead]);
        let nothing_left =
            !t.state().exists() && std::fs::read_dir(t.root()).map_or(true, |d| d.count() == 0);
        r.is_err() && nothing_left
    }

    #[test]
    fn zip_slip_entries_write_nothing() {
        let m = manifest("com.example.hello", "1.0.0", SEARCH);
        for evil in [
            "../evil.js",
            "a/../../evil.js",
            "/etc/evil.js",
            "..\\evil.js",
            "C:/evil.js",
            "sub/..%2f..%2fevil.js",
            ".hidden/x.js",
            "__frame.html",
        ] {
            let bytes = zip_of(&[
                ("manifest.json", m.as_bytes()),
                ("main.js", b"x"),
                (evil, b"pwned"),
            ]);
            assert!(rejected(&bytes), "{evil} must be rejected");
        }
    }

    #[test]
    fn zip_slip_does_not_escape_even_when_extracting() {
        // Belt and braces: the writer itself refuses anything but plain components.
        let t = Tmp::new("writer");
        let files = vec![("../escape.txt".to_owned(), b"x".to_vec())];
        assert!(write_files(&t.0, &files, "s").is_err());
        assert!(!t.0.parent().unwrap().join("escape.txt").exists());
    }

    #[test]
    fn symlink_entries_are_rejected() {
        let m = manifest("com.example.hello", "1.0.0", SEARCH);
        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        w.start_file("manifest.json", SimpleFileOptions::default())
            .unwrap();
        w.write_all(m.as_bytes()).unwrap();
        w.start_file("main.js", SimpleFileOptions::default())
            .unwrap();
        w.write_all(b"x").unwrap();
        w.add_symlink("link.js", "/etc/passwd", SimpleFileOptions::default())
            .unwrap();
        assert!(rejected(&w.finish().unwrap().into_inner()));
    }

    #[test]
    fn duplicate_case_insensitive_entries_are_rejected() {
        let m = manifest("com.example.hello", "1.0.0", SEARCH);
        let bytes = zip_of(&[
            ("manifest.json", m.as_bytes()),
            ("main.js", b"a"),
            ("MAIN.js", b"b"),
        ]);
        assert!(rejected(&bytes));
    }

    #[test]
    fn highly_compressible_bomb_is_rejected_by_ratio() {
        let m = manifest("com.example.hello", "1.0.0", SEARCH);
        let zeros = vec![0u8; 4 * 1024 * 1024];
        let bytes = zip_of(&[("manifest.json", m.as_bytes()), ("main.js", &zeros)]);
        assert!(bytes.len() < 100_000, "the bomb really is tiny");
        assert!(rejected(&bytes));
    }

    #[test]
    fn oversized_and_too_many_files_are_rejected() {
        let m = manifest("com.example.hello", "1.0.0", SEARCH);
        // Incompressible-ish data above the per-file cap (5 MiB).
        let mut seed = 0x1234_5678_u32;
        let noise: Vec<u8> = (0..6 * 1024 * 1024)
            .map(|_| {
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                (seed >> 24) as u8
            })
            .collect();
        let big = zip_stored(&[("manifest.json", m.as_bytes()), ("main.js", &noise)]);
        assert!(rejected(&big));

        let names: Vec<String> = (0..501).map(|i| format!("f{i}.js")).collect();
        let mut entries: Vec<(&str, &[u8])> = vec![("manifest.json", m.as_bytes())];
        entries.extend(names.iter().map(|n| (n.as_str(), b"x" as &[u8])));
        assert!(rejected(&zip_of(&entries)));
    }

    #[test]
    fn total_size_cap_is_enforced_across_entries() {
        let m = manifest("com.example.hello", "1.0.0", SEARCH);
        let mut seed = 7_u32;
        let mut noise = |n: usize| -> Vec<u8> {
            (0..n)
                .map(|_| {
                    seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                    (seed >> 24) as u8
                })
                .collect()
        };
        // 5 x 4.5 MiB = 22.5 MiB > 20 MiB total, each below the 5 MiB per-file cap.
        let chunks: Vec<Vec<u8>> = (0..5).map(|_| noise(4_718_592)).collect();
        let names: Vec<String> = (0..5).map(|i| format!("main{i}.js")).collect();
        let mut entries: Vec<(&str, &[u8])> = vec![("manifest.json", m.as_bytes())];
        entries.push(("main.js", b"x"));
        entries.extend(
            names
                .iter()
                .zip(&chunks)
                .map(|(n, c)| (n.as_str(), c.as_slice())),
        );
        assert!(rejected(&zip_stored(&entries)));
    }

    #[test]
    fn declared_size_that_lies_is_caught_while_reading() {
        let m = manifest("com.example.hello", "1.0.0", SEARCH);
        let zeros = vec![0u8; 6 * 1024 * 1024];
        let mut bytes = zip_of(&[("manifest.json", m.as_bytes()), ("main.js", &zeros)]);
        // Patch the central directory so main.js claims 500 bytes (passes the ratio check).
        let mut i = 0;
        let mut patched = 0;
        while i + 46 < bytes.len() {
            if bytes[i..i + 4] == [0x50, 0x4b, 0x01, 0x02] {
                let len = u32::from_le_bytes(bytes[i + 24..i + 28].try_into().unwrap());
                if len as usize == zeros.len() {
                    bytes[i + 24..i + 28].copy_from_slice(&500u32.to_le_bytes());
                    patched += 1;
                }
            }
            i += 1;
        }
        assert_eq!(patched, 1);
        assert!(rejected(&bytes));
    }

    #[test]
    fn read_capped_stops_an_endless_stream() {
        let mut endless = std::io::repeat(0);
        assert!(read_capped(&mut endless, 1000).is_err());
        let mut small = std::io::Cursor::new(vec![1u8; 10]);
        assert_eq!(read_capped(&mut small, 10).unwrap().len(), 10);
    }

    #[test]
    fn not_a_zip_missing_manifest_and_missing_entry_are_rejected() {
        assert!(rejected(b"not a zip at all"));
        assert!(rejected(&zip_of(&[("main.js", b"x")])));
        let m = manifest("com.example.hello", "1.0.0", SEARCH);
        assert!(rejected(&zip_of(&[("manifest.json", m.as_bytes())])));
    }

    #[test]
    fn a_symlinked_plugin_folder_is_never_written_through() {
        #[cfg(unix)]
        {
            let t = Tmp::new("dirlink");
            std::fs::create_dir_all(t.root()).unwrap();
            let target = t.0.join("elsewhere");
            std::fs::create_dir_all(&target).unwrap();
            std::os::unix::fs::symlink(&target, t.root().join("com.example.hello")).unwrap();
            let r = install(
                &t.root(),
                &t.state(),
                &pkg("com.example.hello", "1.0.0", SEARCH),
                &[Permission::SearchRead],
            );
            assert!(r.is_err());
            assert_eq!(std::fs::read_dir(&target).unwrap().count(), 0);
        }
    }
}
