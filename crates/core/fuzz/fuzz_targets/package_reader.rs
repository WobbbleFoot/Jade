//! The `.apkg` / `.colpkg` reader (one reader serves both): arbitrary bytes must be accepted or
//! rejected with a typed error, never a panic. Needs a file, so each input goes to a temp file.
#![no_main]

use std::path::PathBuf;

use athena_core::Collection;
use libfuzzer_sys::fuzz_target;

fn scratch() -> PathBuf {
    std::env::temp_dir().join(format!("athena-fuzz-package-{}.apkg", std::process::id()))
}

fuzz_target!(|data: &[u8]| {
    let path = scratch();
    if std::fs::write(&path, data).is_ok() {
        let _ = Collection::inspect_package(&path);
    }
});
