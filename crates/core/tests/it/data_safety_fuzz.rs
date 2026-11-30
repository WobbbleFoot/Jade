//! P15.02 corrupt input never panics (gate G3). Deterministic, seeded mutation fuzzing of the
//! package readers (`.apkg`, `.colpkg`), the CSV reader and the template, search and cloze
//! parsers. Each case must return `Ok` or a typed `AppError`; a panic fails the test and names
//! the seed so the case replays. After a rejected import the collection must be untouched.
//!
//! Valid input is never weakened: every test first proves the pristine seed file is accepted.
//! Continuous coverage-guided fuzzing needs `cargo-fuzz` (see the P15.02 report).
#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};

use athena_core::Collection;
use athena_core::collection::CollectionBuilder;
use athena_core::import_export::{CsvDelimiter, ImportAnkiPackageOptions};
use athena_core::progress::JobContext;
use rand::rngs::StdRng;
use rand::{Rng, SeedableRng};

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../testkit/fixtures/parity/packages")
        .join(name)
}

fn scratch(tag: &str) -> PathBuf {
    let dir =
        Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("fuzz-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn fresh(dir: &Path, name: &str) -> Collection {
    CollectionBuilder::new(dir.join(name)).build().unwrap()
}

fn counts(path: &Path) -> (i64, i64, i64, i64) {
    let db = rusqlite::Connection::open(path).unwrap();
    let q = |t: &str| -> i64 {
        db.query_row(&format!("SELECT count() FROM {t}"), [], |r| r.get(0))
            .unwrap()
    };
    (q("notes"), q("cards"), q("revlog"), q("graves"))
}

/// One random corruption of `bytes`.
fn mutate(rng: &mut StdRng, bytes: &[u8]) -> Vec<u8> {
    let mut out = bytes.to_vec();
    match rng.random_range(0..7) {
        // flip a few bits
        0 => {
            for _ in 0..rng.random_range(1..8) {
                let i = rng.random_range(0..out.len());
                out[i] ^= 1 << rng.random_range(0..8);
            }
        }
        // overwrite a run with random bytes
        1 => {
            let start = rng.random_range(0..out.len());
            let len = rng.random_range(1..64).min(out.len() - start);
            for b in &mut out[start..start + len] {
                *b = rng.random();
            }
        }
        // truncate
        2 => out.truncate(rng.random_range(0..out.len())),
        // delete a chunk
        3 => {
            let start = rng.random_range(0..out.len());
            let len = rng.random_range(1..256).min(out.len() - start);
            out.drain(start..start + len);
        }
        // duplicate a chunk
        4 => {
            let start = rng.random_range(0..out.len());
            let len = rng.random_range(1..256).min(out.len() - start);
            let chunk = out[start..start + len].to_vec();
            out.splice(start..start, chunk);
        }
        // hit the zip structure: end-of-central-directory area / headers
        5 => {
            let tail = out.len().saturating_sub(64);
            let i = rng.random_range(tail..out.len());
            out[i] = rng.random();
        }
        // pure noise
        _ => {
            let len = rng.random_range(0..4096);
            out = (0..len).map(|_| rng.random()).collect();
        }
    }
    out
}

fn fuzz_package(name: &str, cases: u64, import: bool) {
    let seed_bytes = std::fs::read(fixture(name)).unwrap();
    let dir = scratch(&format!("pkg-{name}"));

    // Valid input stays valid.
    let mut col = fresh(&dir, "base.anki2");
    if import {
        col.import_apkg(
            &fixture(name),
            ImportAnkiPackageOptions::default(),
            &JobContext::none(),
        )
        .unwrap();
    } else {
        Collection::inspect_package(&fixture(name)).unwrap();
    }

    let pkg = dir.join("fuzz.apkg");
    for seed in 0..cases {
        let mut rng = StdRng::seed_from_u64(seed);
        let bytes = mutate(&mut rng, &seed_bytes);
        std::fs::write(&pkg, &bytes).unwrap();
        let result = catch_unwind(AssertUnwindSafe(|| {
            if import {
                let mut target = fresh(&dir, &format!("t{}.anki2", seed % 4));
                let tpath = dir.join(format!("t{}.anki2", seed % 4));
                let before = counts(&tpath);
                let outcome = target.import_apkg(
                    &pkg,
                    ImportAnkiPackageOptions::default(),
                    &JobContext::none(),
                );
                if outcome.is_err() {
                    assert_eq!(
                        counts(&tpath),
                        before,
                        "rejected import changed the collection"
                    );
                }
                drop(target);
                let _ = std::fs::remove_file(dir.join(format!("t{}.anki2", seed % 4)));
            } else {
                let _ = Collection::inspect_package(&pkg);
            }
        }));
        assert!(
            result.is_ok(),
            "{name}: seed {seed} panicked or corrupted state"
        );
    }
}

#[test]
fn data_safety_fuzz_inspect_package_never_panics() {
    for name in [
        "latest.apkg",
        "legacy.apkg",
        "latest-noscheduling.apkg",
        "latest.colpkg",
        "legacy.colpkg",
    ] {
        fuzz_package(name, crate::heavy::scale(400, 20), false);
    }
}

#[test]
fn data_safety_fuzz_import_apkg_never_panics_and_rejects_atomically() {
    fuzz_package("latest.apkg", crate::heavy::scale(150, 10), true);
    fuzz_package("legacy.apkg", crate::heavy::scale(150, 10), true);
}

/// Valid package, structurally mutated *inside* the collection database (the zip stays valid, so
/// the mutation reaches the SQLite/protobuf readers rather than being stopped by the zip layer).
#[test]
fn data_safety_fuzz_import_apkg_with_corrupt_inner_collection() {
    use std::io::{Read, Write};
    let dir = scratch("inner");
    let src = std::fs::File::open(fixture("legacy.apkg")).unwrap();
    let mut zip = zip::ZipArchive::new(src).unwrap();
    let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).unwrap();
        let mut data = Vec::new();
        f.read_to_end(&mut data).unwrap();
        entries.push((String::from_utf8_lossy(f.name_raw()).into_owned(), data));
    }
    let pkg = dir.join("inner.apkg");
    for seed in 0..crate::heavy::scale(120, 10) {
        let mut rng = StdRng::seed_from_u64(seed);
        let out = std::fs::File::create(&pkg).unwrap();
        let mut w = zip::ZipWriter::new(out);
        for (name, data) in &entries {
            w.start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            let is_col = name.starts_with("collection");
            let data = if is_col && !data.is_empty() {
                mutate(&mut rng, data)
            } else {
                data.clone()
            };
            w.write_all(&data).unwrap();
        }
        w.finish().unwrap();
        let result = catch_unwind(AssertUnwindSafe(|| {
            let mut target = fresh(&dir, "t.anki2");
            let tpath = dir.join("t.anki2");
            let before = counts(&tpath);
            if target
                .import_apkg(
                    &pkg,
                    ImportAnkiPackageOptions::default(),
                    &JobContext::none(),
                )
                .is_err()
            {
                assert_eq!(counts(&tpath), before);
            }
            drop(target);
            for ext in ["", "-wal", "-shm"] {
                let _ = std::fs::remove_file(dir.join(format!("t.anki2{ext}")));
            }
        }));
        assert!(result.is_ok(), "inner collection mutation: seed {seed}");
    }
}

#[test]
fn data_safety_fuzz_csv_never_panics_and_valid_csv_still_imports() {
    let dir = scratch("csv");
    let mut col = fresh(&dir, "c.anki2");
    let cpath = dir.join("c.anki2");
    let valid = "#separator:tab\n#html:true\nfront one\tback one\nfront two\tback \"two\"\n";
    let path = dir.join("in.csv");
    std::fs::write(&path, valid).unwrap();
    let meta = col.get_csv_metadata(&path, None, None).unwrap();
    let imported = col
        .import_csv(&path, meta, &JobContext::none())
        .unwrap()
        .output;
    assert_eq!(imported.new.len(), 2, "valid CSV must keep importing");

    let alphabet: &[&str] = &[
        "\t",
        ",",
        ";",
        "|",
        "\"",
        "\n",
        "\r\n",
        "#separator:",
        "#tags column:",
        "#guid column:3",
        "#columns:",
        "é",
        "\u{0}",
        "\u{feff}",
        "a",
        "<b>",
        "99999999999999999999",
        "#notetype:Basic",
        "#deck column:2",
    ];
    for seed in 0..crate::heavy::scale(300, 20) {
        let mut rng = StdRng::seed_from_u64(seed);
        let mut text = String::new();
        for _ in 0..rng.random_range(0..40) {
            text.push_str(alphabet[rng.random_range(0..alphabet.len())]);
        }
        std::fs::write(&path, text.as_bytes()).unwrap();
        // Raw bytes too (invalid UTF-8) every fifth case.
        if seed % 5 == 0 {
            let raw: Vec<u8> = (0..rng.random_range(0..200))
                .map(|_| rng.random())
                .collect();
            std::fs::write(&path, raw).unwrap();
        }
        let delim =
            [None, Some(CsvDelimiter::Tab), Some(CsvDelimiter::Comma)][rng.random_range(0..3)];
        let result = catch_unwind(AssertUnwindSafe(|| {
            let before = counts(&cpath);
            if let Ok(meta) = col.get_csv_metadata(&path, delim, None)
                && col.import_csv(&path, meta, &JobContext::none()).is_err()
            {
                assert_eq!(
                    counts(&cpath),
                    before,
                    "rejected CSV import changed the collection"
                );
            }
        }));
        assert!(result.is_ok(), "csv: seed {seed}");
    }
}

#[test]
fn data_safety_fuzz_template_search_and_cloze_parsers_never_panic() {
    use athena_core::cloze::{cloze_ordinals, render_cloze_answer, render_cloze_question};
    use athena_core::search::normalize_search;
    use athena_core::template::template_field_refs;

    // Valid inputs keep parsing.
    assert!(template_field_refs("{{Front}} {{#Back}}x{{/Back}}").is_ok());
    assert!(normalize_search("deck:a -tag:b is:due").is_ok());
    assert!(!cloze_ordinals("{{c1::a}} {{c2::b::hint}}").is_empty());

    let tmpl: &[&str] = &[
        "{{",
        "}}",
        "{{#",
        "{{/",
        "{{^",
        "{{Front}}",
        "{{cloze:Text}}",
        "{{type:",
        "{{hint:",
        "{{FrontSide}}",
        "{{c1::",
        "::",
        "}}}",
        "{{{{",
        "\u{0}",
        "é",
        "{{text:furigana:Back}}",
        "{{tts en_US:Front}}",
        "{{#A}}{{#B}}",
        "{{/A}}",
    ];
    let search: &[&str] = &[
        "\"",
        "(",
        ")",
        "-",
        "or",
        "and",
        ":",
        "*",
        "_",
        "\\",
        "deck:",
        "tag:",
        "re:",
        "nc:",
        "prop:ivl>",
        "added:",
        "rated:1:",
        "\"field:",
        "is:due",
        "dupe:",
        "flag:",
        "é",
        "\u{0}",
        "999999999999999999999",
        "card:",
        "-(",
        "))",
    ];
    for seed in 0..crate::heavy::scale(2000, 100) {
        let mut rng = StdRng::seed_from_u64(seed);
        let pick = |rng: &mut StdRng, set: &[&str]| {
            let mut s = String::new();
            for _ in 0..rng.random_range(0..24) {
                s.push_str(set[rng.random_range(0..set.len())]);
            }
            s
        };
        let t = pick(&mut rng, tmpl);
        let q = pick(&mut rng, search);
        let result = catch_unwind(AssertUnwindSafe(|| {
            let _ = template_field_refs(&t);
            let _ = normalize_search(&q);
            let _ = cloze_ordinals(&t);
            for ord in [0u16, 1, 2, u16::MAX] {
                let _ = render_cloze_question(&t, ord);
                let _ = render_cloze_answer(&t, ord);
            }
        }));
        assert!(
            result.is_ok(),
            "parsers: seed {seed}, template {t:?}, search {q:?}"
        );
    }
}
