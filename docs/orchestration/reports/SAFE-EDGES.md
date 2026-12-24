# SAFE-EDGES: the Windows uninstaller says what it deletes; a cut-off rename is finished

## 1. Uninstaller
- **Text of the checkbox:** "Also delete all my decks, media and backups. This can't be undone." It was "Delete the application data". It was off by default and stays off.
- **How:** Tauri's `nsis.customLanguageFiles` with `packaging/windows/English.nsh`: Tauri's own English texts with this one changed. Tauri takes a whole file, not single texts. `languages` is pinned to English, which was the default.
- **What it deletes, read from the template inside the installed Tauri CLI (2.12.6):** `%APPDATA%\<app id>` (all profiles with decks, media and backups, and the settings) and `%LOCALAPPDATA%\<app id>` (the web view's files). `<app id>` is the `identifier` of the build, so a new id is followed and the folder of an earlier id is never touched.
- **Never deleted by** an update, a silent uninstall (`/S`) or a passive one.
- **MSI:** has no such checkbox. The CI test checks that no folder or action in it names the data folder.

Checks: `packaging/smoke/repo_checks.py` (any OS) compares our texts and the deleted folders with the installed CLI. `packaging/smoke/windows.ps1` (fork-build) opens the built uninstaller, reads the checkbox, checks that it is off and that the text fits, ticks it, and checks that only this id's folders go. It ticks the box only in CI and only if there was no data before.

## 2. Case-only rename of a profile
- The profile now waits in `profiles/.renaming/<old name>` instead of `.rename-<pid>`, so its name isn't lost. The rename holds the lock of the data folder (`collection.lock` in the root).
- `ProfileStore::new` finishes what was cut off, under that lock: a hidden profile gets its old name back; an index that still has the old case follows the folder. If the lock is taken, a rename is still running and the start leaves it alone.
- A folder with the earlier hidden name (`.rename-<pid>`, in no released version) stays as it is; a line on stderr names it. No profile is ever replaced.
- The index follows a folder only if the folder holds a collection or backups. If the folder has its own entry, only the old one goes. `create` drops the entries of a deleted profile whose name differs only in case.
- `create` tries the repair again first, and refuses a name that a hidden profile still holds.
- Tests cut the real code off after each of its four steps, and cover a start during a rename, the earlier hidden name and a name that is taken.
