//! MEDIA-RESTORE-ATOMIC: a `.colpkg` restore never leaves a partial media file under its final
//! name. Each file is written to a temp file in the media folder and renamed over the target,
//! as Anki does (anki-ref `rslib/src/import_export/package/colpkg/import.rs:127-135`,
//! `rslib/io/src/lib.rs:255-284`). A failed write leaves no file (new name) or the old bytes
//! (existing name); temp files left by a killed restore are swept by the next restore.
//!
//! Write failures are injected with `colpkg::fail_after` (the next media write on this thread
//! writes N bytes and then fails, like a full disk).

use std::collections::BTreeMap;

use super::colpkg::fail_after;
use super::colpkg_media_name_tests::{
    Fixture, Profile, media_files, package_with_media, profile, restore,
};
use super::package::test_writer::TestDir;

const FIXTURES: [Fixture; 2] = [Fixture::Latest, Fixture::Legacy];

/// A stale temp file name exactly as `TempFile::create_in(media, ".athena-tmp")` makes it.
const STALE_TEMP: &str = ".athena-import-0123456789abcdef.athena-tmp";

fn big(byte: u8) -> Vec<u8> {
    vec![byte; 64 * 1024]
}

fn media_folder_with(profile: &Profile, files: &[(&str, &[u8])]) {
    std::fs::create_dir_all(&profile.media).unwrap();
    for (name, data) in files {
        std::fs::write(profile.media.join(name), data).unwrap();
    }
}

fn expect(files: &[(&str, &[u8])]) -> BTreeMap<String, Vec<u8>> {
    files
        .iter()
        .map(|(name, data)| ((*name).to_string(), data.to_vec()))
        .collect()
}

#[test]
fn a_media_write_that_fails_leaves_no_file_under_the_new_name() {
    for fixture in FIXTURES {
        let root = TestDir::new();
        let data = big(b'n');
        let package = package_with_media(root.path(), fixture, &[("new.png", &data)]);
        let profile = profile(root.path());
        fail_after::set(10);
        restore(&package, &profile).unwrap_err();
        assert_eq!(
            media_files(&profile),
            BTreeMap::new(),
            "a failed write must leave neither a partial new.png nor a temp file"
        );
    }
}

#[test]
fn a_media_write_that_fails_over_an_existing_file_keeps_the_old_bytes() {
    for fixture in FIXTURES {
        let root = TestDir::new();
        let data = big(b'n');
        let package = package_with_media(root.path(), fixture, &[("pic.png", &data)]);
        let profile = profile(root.path());
        media_folder_with(&profile, &[("pic.png", b"old picture bytes")]);
        fail_after::set(3);
        restore(&package, &profile).unwrap_err();
        assert_eq!(
            media_files(&profile),
            expect(&[("pic.png", b"old picture bytes")])
        );
    }
}

#[test]
fn a_restore_sweeps_temp_files_left_by_a_killed_restore() {
    for fixture in FIXTURES {
        let root = TestDir::new();
        let package = package_with_media(root.path(), fixture, &[("a.png", b"a")]);
        let profile = profile(root.path());
        media_folder_with(&profile, &[(STALE_TEMP, b"half a file")]);
        assert_eq!(restore(&package, &profile).unwrap(), 1);
        assert_eq!(media_files(&profile), expect(&[("a.png", b"a")]));
    }
}

#[test]
fn the_sweep_keeps_files_that_only_look_like_restore_temps() {
    let lookalikes = [
        // Upper-case hex, 15 and 17 digits, no leading dot, another suffix, a user's own file.
        ".athena-import-0123456789ABCDEF.athena-tmp",
        ".athena-import-0123456789abcde.athena-tmp",
        ".athena-import-0123456789abcdef0.athena-tmp",
        "athena-import-0123456789abcdef.athena-tmp", // jade-rename: legacy
        ".athena-import-0123456789abcdef.restore.anki2",
        "notes.athena-tmp",
        ".athena-import-0123456789abcdef.athena-tmpx", // jade-rename: legacy
    ];
    for fixture in FIXTURES {
        let root = TestDir::new();
        let package = package_with_media(root.path(), fixture, &[("a.png", b"a")]);
        let profile = profile(root.path());
        let kept: Vec<(&str, &[u8])> = lookalikes.iter().map(|n| (*n, &b"keep"[..])).collect();
        media_folder_with(&profile, &kept);
        // A directory with the exact temp name is not a regular file: never removed.
        let dir_name = ".athena-import-fedcba9876543210.athena-tmp";
        std::fs::create_dir(profile.media.join(dir_name)).unwrap();
        std::fs::write(profile.media.join(dir_name).join("inside"), b"x").unwrap();
        #[cfg(unix)]
        let link_target = {
            // A symlink with the exact temp name: removed or not, its target must survive.
            let target = root.path().join("outside.bin");
            std::fs::write(&target, b"outside").unwrap();
            std::os::unix::fs::symlink(
                &target,
                profile
                    .media
                    .join(".athena-import-00000000deadbeef.athena-tmp"),
            )
            .unwrap();
            target
        };
        assert_eq!(restore(&package, &profile).unwrap(), 1);
        for name in lookalikes {
            assert_eq!(
                std::fs::read(profile.media.join(name)).unwrap(),
                b"keep",
                "{name}"
            );
        }
        assert!(profile.media.join(dir_name).join("inside").is_file());
        assert_eq!(std::fs::read(profile.media.join("a.png")).unwrap(), b"a");
        #[cfg(unix)]
        {
            assert_eq!(std::fs::read(&link_target).unwrap(), b"outside");
            assert!(
                std::fs::symlink_metadata(
                    profile
                        .media
                        .join(".athena-import-00000000deadbeef.athena-tmp")
                )
                .is_ok(),
                "a symlink is not a regular file and is left alone"
            );
        }
    }
}

#[test]
fn an_identical_media_file_is_not_rewritten_and_a_changed_one_is_replaced() {
    for fixture in FIXTURES {
        let root = TestDir::new();
        let package = package_with_media(
            root.path(),
            fixture,
            &[("same.png", b"same bytes"), ("changed.png", b"new bytes")],
        );
        let profile = profile(root.path());
        media_folder_with(
            &profile,
            &[("same.png", b"same bytes"), ("changed.png", b"old")],
        );
        #[cfg(unix)]
        let inode = |name: &str| {
            use std::os::unix::fs::MetadataExt;
            std::fs::metadata(profile.media.join(name)).unwrap().ino()
        };
        #[cfg(unix)]
        let same_before = inode("same.png");
        assert_eq!(restore(&package, &profile).unwrap(), 2);
        assert_eq!(
            media_files(&profile),
            expect(&[("same.png", b"same bytes"), ("changed.png", b"new bytes")])
        );
        #[cfg(unix)]
        assert_eq!(
            inode("same.png"),
            same_before,
            "an identical file is skipped"
        );
    }
}

#[test]
fn a_restored_media_file_is_complete_after_a_failed_earlier_attempt() {
    // The restore after a failed one writes the full file (no leftover state from the failure).
    for fixture in FIXTURES {
        let root = TestDir::new();
        let data = big(b'r');
        let package = package_with_media(root.path(), fixture, &[("r.png", &data)]);
        let profile = profile(root.path());
        fail_after::set(5);
        restore(&package, &profile).unwrap_err();
        assert_eq!(restore(&package, &profile).unwrap(), 1);
        assert_eq!(media_files(&profile), expect(&[("r.png", &data)]));
    }
}
