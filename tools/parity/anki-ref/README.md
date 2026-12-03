# Anki reference source (read-only)

A copy of Anki's Rust library source and protocol definitions, kept here so that everyone working on Athena, people and agents, can read exactly how Anki behaves without fetching anything.

| | |
|---|---|
| Upstream | https://github.com/ankitects/anki |
| Tag | `26.09.4` |
| Commit | `c06370ff4d87cb48d825f90cc83e02b9a4e84ecd` |
| Copied | `rslib/src/` (446 files), `proto/anki/` (25 files), `ts/` (562 files: the web reviewer, editor and shared styles; Anki keeps its sass under `ts/lib/sass/`), `rslib/io/` (the `anki_io` crate: `filename_is_safe` and file helpers), `qt/aqt/reviewer.py` (the desktop reviewer, for where the card-state customizer is read), `qt/aqt/webview.py`, `qt/aqt/utils.py` and `qt/aqt/url_schemes.py`, `qt/aqt/profiles.py` (link navigation, openLink, the scheme allowlist and its stored defaults, ANKI-REF-QT-LINKS), `pylib/anki/latex.py` (LaTeX image generation; it has no command filter, ANKI-REF-LATEX-PY), `LICENSE`, `CONTRIBUTORS` |
| Licence | AGPL-3.0-or-later, with portions under BSD-3 (see `LICENSE` and `CONTRIBUTORS` in this folder) |

Owner decision: `docs/ANSWERS_FOR_OPEN_QUESTIONS.md`, A-ANKI-REF; `ts/` added under A-OWNER-0030 (for CARD-ANKI-FEEL); `rslib/io/` and `qt/aqt/reviewer.py` added on the owner's go-ahead of 2026-12-02 (ANKI-REF-ADD, for SEC-COLPKG-MEDIA-NAME and CUSTOM-SCRIPT-LIVE).

## Rules

- **Read it here.** When a step needs to know what Anki does, open the file in this folder and quote the lines you matched, with the path, in your report. Nobody fetches Anki's source from the network during a step.
- **It is reference, not code we build.** Nothing here is compiled, tested, linted or shipped. It is not a Cargo workspace member and no Athena code imports it.
- **Never edit these files.** They must stay byte-identical to the tag. Only the master changes this folder, with `tools/parity/update-anki-ref.sh`.
- **Need something that isn't here** (Python or Qt code, another version)? Put it under "Requests" in your report. The master adds it.
- Athena's own behaviour is described in `docs/ANKI_ANALYSIS.md`. When this source shows the analysis is wrong or unclear, fix the analysis in the same commit (CLAUDE.md).

## Where to look

| Topic | Path under `rslib/src/` |
|---|---|
| Scheduling states, answering, fuzz, FSRS glue | `scheduler/` |
| Queue building, limits, session | `scheduler/queue/` |
| Check Database | `dbcheck.rs`, `storage/card/*.sql`, `storage/note/`, `storage/deck/` |
| SQL for every table | `storage/` |
| `.apkg` / `.colpkg` / CSV import and export | `import_export/` |
| Search parser and SQL writer | `search/` |
| Note types, templates, cloze, card generation | `notetype/`, `template.rs`, `cloze.rs` |
| Decks, presets, config keys and defaults | `decks/`, `deckconfig/`, `config/` |
| Undo and operations | `undo/`, `ops.rs` |
| Media check and sync | `media/`, `sync/` |
| Statistics | `stats/` |
| Wire formats | `../../proto/anki/*.proto` |

## Updating (master only)

`tools/parity/update-anki-ref.sh` re-creates this folder from the pinned tag and checks the commit hash. Moving to a newer Anki version is a deliberate step: it changes the parity target for the whole project (CLAUDE.md pins 26.09.4), so it needs the owner's go-ahead.
