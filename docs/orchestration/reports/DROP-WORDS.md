# Report DROP-WORDS: one limit for media files, and words that say it
**Agent:** platform · **Branch:** agent/platform/START-LINKS (this step sits in it) · contains master/BATCH-266

1. **The picker's text** is "Files over 100 MB can’t be added."
2. **One limit.** `MAX_MEDIA_FILE_BYTES` (`shell/dropped.rs`) is exported through the bindings. The page's check and the "100 MB" in both texts come from it.
3. **A dropped file over the limit** is named: "holiday.mp4 is over the 100 MB limit and wasn’t added." Several are listed. Other failures keep the general text, after it.

**Contract:** `editor_add_dropped_media` now returns `Vec<DroppedMedia>`, one per index: `{kind: "stored", name}`, `{kind: "tooLarge"}` or `{kind: "failed"}` (was `string | null`). `bindings.ts` was regenerated with the `just bindings` command.

The existing tests' mocked answers follow the new type; what they check is the same.

**Evidence.** Red: with the reason taken out in the shell, `a_huge_file_adds_nothing_and_the_rest_goes_on` fails; with the old page code and a different limit, "names the dropped files over the limit" and "refuses a file over the shell's limit" fail. The other drop tests fail there too, only because the answer's type changed. Green: see START-LINKS.
