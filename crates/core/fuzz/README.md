# Coverage-guided fuzz targets

Not part of the workspace, `cargo build --workspace`, `cargo deny` or the gates. Nightly only.
The always-on, deterministic counterparts are the `data_safety_*` tests (gate G3).

| Target | Code under test |
|---|---|
| `sync_chunk` | `athena_sync_types::codec::decode_json` for chunk bodies, all encodings |
| `package_reader` | `Collection::inspect_package` (`.apkg` and `.colpkg`) |
| `search_parser` | `athena_core::search::normalize_search` |

## Run

```sh
rustup toolchain install nightly
cargo install cargo-fuzz
cd crates/core
cargo +nightly fuzz run sync_chunk          # or package_reader / search_parser
cargo +nightly fuzz run package_reader -- -max_total_time=300
```

Seed `package_reader` with real packages:
`cargo +nightly fuzz run package_reader ../testkit/fixtures/parity/packages`.

A crash is saved under `fuzz/artifacts/<target>/`. Turn it into a regression case in the matching
`data_safety_*` test (a fixed byte string), fix the code, and never delete the artifact first.
Corpora and artifacts are git-ignored.
