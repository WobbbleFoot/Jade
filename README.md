# Jade

Jade is a free flashcard app for your computer. You make cards or import decks, and Jade shows you each card again shortly before you would forget it. It works offline and needs no account.

It runs on Linux, on Windows, and on macOS 14 or newer. So far the real app has been tested from start to finish on Linux only.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/today-dark.webp">
  <img src="docs/images/today-light.webp" width="820" alt="The Today screen: a greeting, how many cards are waiting, the Study All button, a 12-day streak with a calendar, and the decks below.">
</picture>

![A card in Study with its answer showing, and the four buttons Again, Hard, Good and Easy with the time until the card comes back.](docs/images/study-answer.webp)

![Browse: a search for the word capital, the matching cards in a list, and the selected card's fields beside it.](docs/images/browse.webp)

To learn how to use it, read the [manual](docs/MANUAL.md).

## What you can do with it

- Study with Again, Hard, Good and Easy, type your answers, and undo a mistake.
- Make cards with formatted text, pictures, sounds, formulas, cloze deletions and image occlusion.
- Search your cards and change many at once.
- Let FSRS plan your reviews, or use the classic scheduler.
- See your progress in Statistics and, if you turn it on, Insights.
- Keep several profiles. Jade backs each one up while you use it.

The first version has no sync, no plugins and no phone app. The manual has the full list of [known limits](docs/MANUAL.md#known-limits-in-v1), and [docs/FUTURE_FEATURES.md](docs/FUTURE_FEATURES.md) says what may come later.

## Jade and Anki

Jade is a separate project and is not affiliated with Anki. These are the facts if you come from Anki:

- Jade imports Anki deck packages (`.apkg`) and collection packages (`.colpkg`), with or without your learning progress. It also imports CSV and other text files.
- Jade exports `.apkg` and `.colpkg` files that Anki opens. This was checked by opening them in Anki 26.09.4 and comparing the contents.
- The scheduling follows Anki 26.09.4, for both FSRS and the classic scheduler (SM-2). A collection that uses SM-2 keeps it until you switch. The search language is the same too.
- Anki add-ons don't work in Jade, and Jade can't sync with AnkiWeb.
- Jade keeps its cards in its own file, and Anki can't open that file directly. Export a package to go back.

The manual explains [importing from Anki](docs/MANUAL.md#importing-from-anki) and [moving back to Anki](docs/MANUAL.md#moving-back-to-anki).

## Build and run it

There is nothing to download ready-made. You build Jade from this repository, and you need no account or key for that. [docs/BUILDING.md](docs/BUILDING.md) lists what to install first on each system. After that, the short version is:

```sh
git clone <address of this repository> jade
cd jade
tools/doctor.sh                        # says what is missing and how to install it
pnpm -C app install --frozen-lockfile  # fetches the parts the app is built from
tools/build-release.sh                 # builds the installers
```

On Windows, run `tools\doctor.ps1` in PowerShell, then the other commands in Git Bash.

The first build takes about 15 to 40 minutes and about 10 GB of disk space. The installers end up in `target/release/bundle/`:

| System  | Files                                           |
| ------- | ----------------------------------------------- |
| Linux   | `deb/*.deb`, `rpm/*.rpm`, `appimage/*.AppImage` |
| macOS   | `dmg/*.dmg`, `macos/Jade.app`                   |
| Windows | `msi/*.msi`, `nsis/*-setup.exe`                 |

These installers are not signed, so your system warns you the first time. On macOS 14, right-click the app and choose Open. On macOS 15 or newer, try to open it once, then go to System Settings > Privacy & Security and choose Open Anyway. On Windows, choose "More info", then "Run anyway".

To run Jade without installing it, use `pnpm -C app tauri dev`.

### Sound on Linux

Jade plays card sounds through GStreamer. The `.deb` and `.rpm` packages ask for the plugins they need, and the AppImage brings its own copy. If you run Jade another way, install them yourself. Without them, a card with a sound can blank the window.

```sh
# Debian, Ubuntu
sudo apt-get install gstreamer1.0-plugins-base gstreamer1.0-plugins-good
# Fedora
sudo dnf install gstreamer1-plugins-base gstreamer1-plugins-good
# Arch
sudo pacman -S --needed gst-plugins-base gst-plugins-good
```

### A blank window on Linux

With an NVIDIA graphics card the window can stay blank. Start Jade with `WEBKIT_DISABLE_DMABUF_RENDERER=1` set.

## Where your cards are

| System  | Folder                                                      |
| ------- | ----------------------------------------------------------- |
| Linux   | `~/.local/share/io.github.wobbblefoot.jade/`                |
| macOS   | `~/Library/Application Support/io.github.wobbblefoot.jade/` |
| Windows | `%APPDATA%\io.github.wobbblefoot.jade\`                     |

Each profile has a folder under `profiles/`:

- `collection.db` holds your cards, notes, decks and review history.
- `collection.media/` holds your pictures and sounds.
- `add-draft.json` holds the note you are writing in the Add window, until you add or discard it. If Jade can't read that file, it keeps it as `add-draft.unreadable-1.json`; you can delete it.
- `backups/` holds the automatic backups. They contain no pictures or sounds.

Close Jade before you copy or move any of this.

Older versions used a folder in the same place that ends in the project's old name (`athena`). The first start of this version copies it into the new folder and leaves the old one as it is. The manual explains [the messages you may see](docs/MANUAL.md#coming-from-an-older-version-of-jade) and when you can delete the old folder.

On Windows, the uninstaller of the `-setup.exe` version can delete all of this too, but only if you turn on its checkbox. It is off at first. It doesn't delete the old folder.

## Working on the code

Read [CLAUDE.md](CLAUDE.md) and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) first. The logic is in Rust in `crates/core`. The window is a Tauri app in `app/`, with the screens written in React. [docs/BUILDING.md](docs/BUILDING.md) lists the extra tools; `just check-fast` runs the checks for the files you changed, and `just check` runs all of them. The build plan is in `prompts/`, explained in [docs/KIT_README.md](docs/KIT_README.md).

## Licence

Jade is free software under the GNU Affero General Public License, version 3 or later. The text is in [LICENSE](LICENSE). You may use, change and share Jade. If you share a changed version, you must offer its source code too. [docs/BUILDING.md](docs/BUILDING.md) section 8 explains how to rename your own version.

Copyright © 2026 The Jade contributors.
