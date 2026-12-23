# Report START-LINKS: launches, links and arguments at start-up
**Agent:** platform · **Branch:** agent/platform/START-LINKS, on top of agent/platform/DEEPLINK-JOIN

## What changed
1. **Two launches close together.** `PendingLinks` is managed before any plugin is registered. Until the last step of setup (`set_started`), another launch only queues its links: no window is built or focused. Main's page takes them. The callback is now `shell::open::second_launch`.
2. **`jade://` on Linux.** `register_scheme` runs only in a real AppImage (`APPIMAGE` is absolute and this executable lies inside `APPDIR`) or in a dev run without `APPIMAGE`. The deb and rpm rely on the handler their package installs. Windows is unchanged.
3. **Arguments.** If an argument starts with `jade:` (any case), only the first such one is used, valid or not. Network paths (`\\server`, `//server`, `\\?\`, `\\.\`, `\??\`) are refused before the file is looked up, for packages and text files.

## Evidence
- `shell::open` and `shell::dropped`: 23 of 23; clippy `-D warnings`, all targets, clean (Linux).
- Red, by taking each rule out again: 23 run, 4 failed: the early launch (a window was built), the link used alone, the scheme registration, the network paths.
- A source check pins the order in `lib.rs`: queue, plugin, callback, setup, and `set_started` as its last step.
- **Not run:** `packaging/smoke/double-start.ps1` (no PowerShell or Windows here), the Windows and macOS builds, a real AppImage, deb or rpm.

## Windows CI step (ci.yml is the master's)
In job `native`, after "the real app links (GATE-LEAN)", which builds the program it starts:
```yaml
      - name: two launches at once leave one working window, Windows (START-LINKS)
        if: ${{ runner.os == 'Windows' && !cancelled() }}
        timeout-minutes: 12
        shell: pwsh
        run: packaging/smoke/double-start.ps1 -Exe target/debug/jade-app.exe
```
Seven rounds, the second launch 0 to 2,000 ms after the first. Each must end with one process and one main window that answers, also after a third launch. It doesn't check that the files opened (the Rust test covers the queue). Timing decides whether a round hits the old problem, so the step should be seen red once: run it on a branch without this step's `lib.rs` and `open.rs` changes.

## Behaviour to know
- On Windows, a deck double-clicked in a folder opened as `\\server\share` no longer opens Import: Jade just comes forward. From a mapped drive letter, by dropping it or with the picker it still works.
- An AppImage still takes the handler at each start, because its path can change.
- Not covered: another launch arriving while a *later* main window is being built (main closed, another window open). The same thing could happen there, in a much rarer moment.

## Existing test changed
`args_keep_only_existing_packages_and_valid_links` mixed a file and two links and expected both kinds; a link is now used alone.

Contracts: none changed. Full run: GitHub.

## Revision 1 (review and the researcher's S1, S2)
Where this section and the text above differ, this section counts.
- **S1 (finding 1), fixed.** The launcher template (`packaging/linux/jade.desktop.hbs`, deb and rpm) and the `linux.sh` check come from LINUX-MIME-FIX1 (685a356a2), which proved them on built packages; my own versions are dropped. `links_from_args` takes a local `file://` argument as a path, and `repo_checks.py` checks the template without a build.
- **S2 (finding 4), fixed.** Network paths are allowed again; `is_network_path` is gone. The name is checked before the disk (`opens_import`). A `jade:` argument is still used alone.
- **R2, fixed.** `links_from_opened` looks at the scheme first: only `file` can become a path. Tested on every OS with `jade:///…`, `jade:/…`, `jade://localhost/…` and `JADE://…` naming files that exist. Not run on a Mac.
- **R3, fixed.** Setup and every later window build count as one state in `PendingLinks` (`building`). A launch in that time only queues; when the last build is done, main opens or comes forward and the links go out. A source test keeps the one window builder inside it.
- **R5, fixed.** The page hands the sheet the name of what it refuses (`refused`), never a path. New text: "“Spanish.apkg” can’t be imported. Choose an .apkg, …". Only the first name of a drop is shown.
- **R6, fixed.** Links wait again from the start of a load of main's page (`on_page_load`, Started). Links the old page itself still held behind a dialog are lost with it, as before.
- **R7, rewritten, not run** (no Windows here). `double-start.ps1` also requires a visible window and finds both files by name in the page (UI Automation). It goes through the welcome first, because files wait behind it on a new profile.

Lines for ci.yml, job `native`, after "Frontend for the card media proof, report-only" (it needs pnpm and `app/node_modules`):
```yaml
      - name: the app with its page in it, for the double start, Windows (START-LINKS)
        id: app-with-page
        if: ${{ runner.os == 'Windows' && !cancelled() }}
        timeout-minutes: 20
        run: pnpm -C app tauri build --debug --no-bundle
      - name: two launches at once leave one working window with both files, Windows (START-LINKS)
        if: ${{ runner.os == 'Windows' && !cancelled() && steps.app-with-page.outcome == 'success' }}
        timeout-minutes: 20
        shell: powershell
        run: packaging/smoke/double-start.ps1 -Exe target/debug/jade-app.exe
```

Evidence for revision 1, on the head that contains master/BATCH-274 and LINUX-MIME-FIX1 (685a356a2):
- clippy `-D warnings`, all targets, clean; 109 of 109 in `shell::{open, dropped, windows, close, navigation}` and `lib.rs`' own tests, the bindings check included.
- Red, before those merges, with the macOS scheme check, the hold during builds and the reload hook taken out: 87 run, 4 failed (all in `shell::open`).
- Page, on that head: 873 of 873 in the editor, import, link and i18n tests; tsc, eslint and prettier clean. Red with the old sheet and link code: both folder cases failed.
- The single-instance plugin stays off macOS (MEDIA-RESPONSE-CAP), and `PendingLinks` is still managed before it.
- Not run: anything on Windows or macOS, a real package from this head, Playwright. Full run: GitHub.
