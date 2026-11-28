# WINDOWS-MEDIA-PATH

## Summary
Root cause: test setup only. `renames_bad_names_and_rewrites_references` wrote a file named `a:b.png` (check_tests.rs:83 via `write()`); `:` is illegal in Windows filenames, so the OS returned "path not found" before the media check ran.

Production audit: no bug. `media::files::normalize_filename` already strips `/ \ : * ? " < > |` and control chars, trims trailing dots/spaces, suffixes `con/prn/aux/nul/com1-9/lpt1-9` with `_`, and NFC-normalises; those pure-function cases are covered in `media/tests.rs` on every platform. A media check only sees names the OS could create, so `a:b.png` cannot exist in a Windows media folder.

Fix: the test is platform-aware. On Windows it uses NFD `cafe\u{301}.png` (storable on NTFS, still needs renaming) and expects NFC `caf\u{e9}.png`; elsewhere it keeps `a:b.png` -> `ab.png`. Same rename, reference-rewrite and idempotence assertions on both. Not skipped.

Not verified on Windows (CI will).
