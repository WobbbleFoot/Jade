//! The search parser: any text must parse or give a typed error, and a successful normalisation
//! must itself re-parse (idempotence guard).
#![no_main]

use athena_core::search::normalize_search;
use libfuzzer_sys::fuzz_target;

fuzz_target!(|text: &str| {
    if let Ok(normal) = normalize_search(text) {
        assert!(
            normalize_search(&normal).is_ok(),
            "normalised search no longer parses"
        );
    }
});
