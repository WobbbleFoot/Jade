# Report LINUX-MIME: a double click on a deck opens Jade on Linux (finding 73)
**Agent:** platform · **Branch:** agent/platform/LINUX-MIME, fix round on agent/platform/LINUX-MIME-FIX1 (fast-forward) · **Base:** lane/base-core

## Finding 73: proven, fixed
The `.desktop` entry named `application/x-apkg` and `application/x-colpkg`, but nothing defined them. Without Anki a package was `application/zip`.

- `packaging/linux/jade-flashcards.xml` (new): the two types, `*.apkg` and `*.colpkg`, both a kind of zip.
- `app/src-tauri/tauri.linux.conf.json` (new): installs it in `/usr/share/mime/packages/` from the `.deb` and `.rpm`, and puts it in the AppImage. Tauri merges this file over `tauri.conf.json` on Linux, so the `bundle.linux` lines that SCRIPT-SANDBOX-CSP edits are untouched.
- The desktop entry's `MimeType` already had both types (from `fileAssociations`), so it did not change. Its `Exec` did: see the fix round.
- `packaging/smoke/linux.sh`: the file must be in every package, and a real `.apkg` and `.colpkg` must get the right type from a private database (stock types plus ours), so an installed Anki can't hide a gap.
- `packaging/smoke/repo_checks.py`: every association has its definition in all three formats.
- `docs/BUILDING.md`: a per-user recipe (types, menu entry, how to undo) for the AppImage and plain builds.

## Anki's own type
Read from Anki 26.11's installed `anki.xml` (`tools/parity/anki-ref` has no copy). It uses the same two names and patterns, plus `application/vnd.anki` for `*.apkg`. With both files installed, gio still answers x-apkg and x-colpkg. It does so without our `sub-class-of` line too, so no test shows that line is needed. I kept it because the shared-mime-info rules use it to choose between two types for one pattern, and the files are zips.

## Red and green
Bundles came from the real Tauri bundler and config, with `/usr/bin/true` in place of the app binary. Everything used private `XDG_*` folders; the user's `~/.local/share/mime/packages` still does not exist.

| Check | Before | After |
|---|---|---|
| `linux.sh` on `.deb` and `.rpm` | 2 failures (no definition) | ok |
| `linux.sh` on the AppImage | not run | ok (all 3 artifacts, 4 s) |
| `repo_checks.py` | 3 failures with a wrong `*.colpkg` pattern | ok |
| `xdg-mime query filetype` (GNOME mode), `latest.apkg`, `latest.colpkg`, `UPPER.APKG` | application/zip | x-apkg, x-colpkg, x-apkg |
| `gio open "My Deck.apkg"` with the packaged entry and a stand-in app | "Failed to find default application" | the app gets the file's path |
| BUILDING.md recipe in a private home, `Üben 1.colpkg` | application/zip | opens; zip again after the uninstall |

- Merge with SCRIPT-SANDBOX-CSP (`git merge-tree`): no conflicts. On the merged SCRIPT-SANDBOX-CSP tree `repo_checks.py` passes and `linux.sh` parses.
- Speed: only packaging files change; no app code runs differently.
- No existing test changed; both smoke scripts only gained checks.
- First round: no Rust changed. The app still builds with the new config file, and its brand, config, scheme, `shell::open` and `shell::windows` tests pass: 50 run, 50 passed.

## Fix round 1
1. **Notes conflict with DEEPLINK-JOIN: right, fixed.** Both branches added to the end of `notes/platform.md`. Our section now stands after "Packaging". Trial merges are clean with DEEPLINK-JOIN (a86be61dc), SCRIPT-SANDBOX-CSP (37264f5ce) and main (8ea83e2b4). On the first two merged trees `repo_checks.py` passes and `linux.sh` parses; no Rust test ran on a merged tree.
2. **`Exec` without a field code: right, fixed.** A launcher then has to guess. gio 2.90 guesses `%f`: a file arrives, but a `jade://` link starts the app with no arguments. `packaging/linux/jade.desktop.hbs` is Tauri's own template plus `%U`, set for `.deb` and `.rpm` (the AppImage takes the `.deb`'s). With `%U` a launcher may send `file://…`, which `links_from_args` ignored; it now opens a local one like its path. Another computer's file, a missing one and a wrong type still open nothing.
3. **Real install and KDE: still not run.** No Debian or Fedora here and no local container image. `%U` is what the desktop entry standard defines, so KDE no longer has to guess, but nobody has seen it there.

| Check | Before | After |
|---|---|---|
| `linux.sh`: `%U` in `Exec` (`.deb`, `.rpm`, AppImage) | 3 failures | ok (all 3 artifacts) |
| `a_file_address_opens_like_its_path` (`shell/open.rs`) | fails: no link | passes |
| `gio open jade://study/Spanish`, stand-in app | 0 arguments | the link |
| `gio open "Üben 1.apkg"`, stand-in app | the path | the path |

- The built entry differs from Tauri's own by ` %U` only (`diff`), in all three formats; `desktop-file-validate` is silent. The AppImage hands its arguments on (path, `file://`, `jade://`).
- `jade-app` tests for `shell::open`, config, brand, bundle and scheme: 31 run, 31 passed. `cargo fmt --check` and clippy (`-p jade-app --lib --tests -D warnings`): clean.
- No existing test changed. Speed: one prefix check per start-up argument.

## Not run
- The real app from an installed package, on any distribution. Debian's and Fedora's shared-mime-info should refresh the database when a package adds a file there; that is from memory, not tested.
- KDE. The CI fork-build job. The Windows and macOS smoke tests. tsc, eslint and vitest (no TypeScript changed).

## Known limits and other findings
- `xdg-open` and `xdg-mime` on a desktop they don't know (such as a bare window manager) use `file`, which ignores these definitions and says zip. File managers built on gio are fine.
