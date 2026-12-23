# Speed budgets on the finished app

Measures every budget of `docs/ARCHITECTURE.md` §7 once, in the release app with its real frontend,
on a collection of 200,000 cards.

```
just perf-build     the release app into target/perf (15 to 40 minutes, any time before)
just perf-pass      measures (under 30 minutes); needs a quiet machine on mains power
```

Close other programs first, your own Jade included, and leave the machine alone until the table
appears. It is also saved in `~/.cache/jade-perf/results/`.

## The result
- **PASS** or **MISS** per budget, judged by the measure the table names (median, p95 or worst).
  **NOT MEASURED** is never a pass.
- **NOT VALID** above the table means: don't use the numbers. The reasons are listed: other programs
  used more than half a core during a step, the load was over 1.5 at the start, the laptop ran on its
  battery, the collection was too small, or the app is not `just perf-build` of this commit.
- Exit code: 0 valid and all met, 1 a budget missed or a step failed, 3 not valid.
- "(ours)" marks a limit §7 doesn't have: Undo right after a grade, worst of 100 at most 1 s
  (UNDO-SLOW-ONCE).

## How it measures
- The app runs on the walk's private desktop (`tools/smoke/session.mjs`), so your profile is never
  opened. It needs what the walk needs: `mutter`, `bwrap`, `WebKitWebDriver`, Python with GObject.
- **Start:** from the start of the app's process to its own mark `jade:first-screen` (Today's list has
  its data). "Cold" drops the app, WebKit and the collection from the page cache first.
- **Commands** (deck list, Browse, Insights) are called from the page, so the trip to Rust counts too.
  Browse is the search plus the first 50 rows.
- **Study:** from the click to the frame that shows the result. Undo is a real Ctrl+Z sent right after
  the grade, until the counts and the card are back.
- **Data:** `fixture.py` writes it into `~/.cache/jade-perf/` (about 150 MB) and it is used again for a
  week: 200,000 cards on 55,000 notes with pictures and a sound, 500 decks, FSRS on, 500,000 reviews
  over a year, and a package of 30,000 notes with 3,000 pictures. `JADE_PERF_DIR` moves it.

## What it can't tell
- **A start after a real boot:** parts of WebKit and GTK that other programs use stay in memory.
- **What a screen shows:** the private display has no monitor. Frame times are WebKit's, at 60 Hz; not
  120 Hz, and not what your compositor adds.
- **Study streak with 2 million reviews** (§7 names that size): it runs on 500,000 here. The bench
  `study_summary` covers it.
- **Cancelling an import**, and its progress bar.
- **Windows and macOS.** This is Linux only.

## Trying the script
`tools/perf/pass.sh --dry-run --app <jade-app>` takes any build with the frontend inside, 10,000 cards
and few rounds, in about two minutes. Its result is never valid. `--data-only` just makes the data.
