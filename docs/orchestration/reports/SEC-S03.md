# Report SEC-S03 — The note editor shows field content without letting it act
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/SEC-S03 · **Head:** see `git log -1` (report commit on top of 8021de78) · **Base:** main@3be3e771
**Status:** DONE

## Summary
- **What the editor may show in the app window is now an allowlist** (`engine/display.ts`, new). Element names come from the schema's fixed lists. Attributes come from a per-tag table with every value checked: colour, background colour, weight, style, decoration, alignment, a bounded font size (about 8 to 72 px), a plain font-name list, `dir`, `lang`, `title`, list numbering, `font color/face/size`, and picture `alt`/`width`/`height`. Nothing else a field holds is ever rendered: no href, target, contenteditable, tabindex, id, name, class, other style, srcset, popover, autofocus, role, aria-*, data-* or event handler.
- **Links** show underlined in the accent colour, with their target as a tooltip. They have no href, and a click, middle click or modifier click on one is cancelled. **Pictures** show from media files and embedded image data only. Any other source shows the picture's description.
- **What is stored never changes.** Attributes that are not shown stay in the document model and are written back unchanged. Each rendered node and mark carries its model attributes in one opaque attribute (`data-jade-attrs`), and the schema reads it back before anything else. So when the editor re-reads its own DOM, the stored field stays byte-identical. Pasted and dropped HTML still goes through the paste allowlist, which reads that attribute first and then applies the same allowlist as any other paste.
- **Containment:** the rich-text field clips what it shows to its own box (`contain: paint`, `overflow: auto`, pictures at most the field's width).
- **Done when (from the approved plan and the researcher's additions):**
  - ✔ Every untrusted field renders inert: `display.test.ts` "the editor shows only presentational attributes from a field", 13 corpus cases plus mixed case plus 19 ordinary fields.
  - ✔ The document's own functions stay in place, in jsdom and in Chromium: e2e "a field's content leaves the document's own functions in place".
  - ✔ A link is never followed: jsdom covers click and auxclick. Chromium covers click, middle click and modifier click, and checks that the URL is unchanged, that no page opened, that the link has no href and that it is not draggable.
  - ✔ Byte-identical open+save: 82 cases (corpus, ordinary fields, the 50 snippets). The lossless re-read of the shown DOM passes for the same 82. Editing one part leaves the rest of the field as it was.
  - ✔ A pasted fragment gains nothing from a bookkeeping attribute it brings along. Copying a link between fields keeps its target.
  - ✔ Containment is checked in Chromium (computed `contain` and `overflow`, element box inside the field).
  - ✔ The Add window shows a pinned value inert and adds it byte-identical.
  - ✔ Red on 3be3e771, green here, for each guarantee. Evidence is under "Tests added".
  - ✔ Existing editor tests pass unchanged; tests only grew.
- **Quick gates:** see "Gate results" below.

## Tests added
Red/green was run by restoring the base `schema.ts`, `paste.ts`, `html.ts` and `FieldEditor.tsx` in the worktree, running the new tests, then restoring the fix:
- `display.test.ts` on the base: 97 of 207 failed. That covers every display guarantee, 74 of 82 re-read cases, and the open+save case for the image row (on the base the editor throws while rendering it).
- The Add test failed on the base.
- All 3 e2e tests failed on the base.
- Everything passes on the branch.

| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `engine/display.test.ts` › the editor shows only presentational attributes from a field (13 untrusted cases, mixed case, 19 ordinary fields) | No attribute outside the allowlist reaches the editor's DOM; style declarations limited to the listed properties; picture sources only media or embedded image data | ADR-0006 |
| › leaves the document's own functions in place | Ids and names from a field never replace document members | ADR-0006 |
| › links: shown as a link with its target as tooltip; a click or middle click does nothing | Links visible, never followed | ADR-0006 |
| › pictures and text styles (4 tests) | Media through `mediaUrl`, embedded images shown, other sources description only; colour, size, font, alignment kept; very large text bounded on screen and stored unchanged | DESIGN_SYSTEM §5.4 |
| › showing a field never changes what is stored: open+save byte-identical (82), shown-DOM re-read (82), editing one part | Round trip for corpus, ordinary fields and the 50 snippets | P11.06a round-trip rule |
| › paste: copy a link between fields keeps its target; a bookkeeping attribute brought along gains nothing | Carrier helps in-app copy and gives a paste nothing beyond its allowlist | DESIGN_SYSTEM §5.4 |
| `add/add.test.tsx` › shows a pinned value's links and names inert, and adds it exactly as stored (SEC-S03) | Sticky values pass the same display rule; the stored value is byte-identical | A-Q25 |
| `e2e/editor-field-display.security.spec.ts` (3 tests, Chromium) | Document functions intact and the gallery still renders; no navigation, no new page, no href, not draggable; field content clipped to the field's box | ADR-0006 |

The new fixture is `engine/__fixtures__/display-corpus.ts`. It builds every entry from parts, uses neutral names and has no DOM, so the e2e spec imports it too.

## Decisions & assumptions
Owner answers applied:
- A-NAME-JADE: the carrier is named `data-jade-attrs` and the code has no product-name literal.
- A-SHIP-FAST: only the new spec and the editor/add gallery visual + a11y specs were run, once each. The full suites run in CI.
- A-P16.01: no dependency.
- A-Q6: no ids are read.
- A-ANKI-REF: the reference source was not needed; this is our editor's own display.

Skills loaded: tdd, react-best-practices, vitest-v4.

1. **The carrier holds every model attribute, not only `htmlAttrs`.** Each type has its own carrier parse rule at priority 1100. A raw DOM re-read was already lossy before this step: implicit runs came back as `div`, and whitespace between blocks, raw atoms (tables, comments), mark nesting depth and the order of sound/raw chips against span/paragraph rules were all lost. The plan's re-read test over the 50 snippets needs all of these, so the carrier covers them.
2. **The carrier is base64 of UTF-8 JSON.** The existing test "never renders event handlers or script URLs into the editor DOM" checks the editor's DOM as text. Plain JSON would have put stored values into it as attribute text. Encoding the carrier keeps it opaque: no stored value appears as text in the DOM. Carriers longer than 8 MiB are ignored when read. The limit is set by the largest real fields, which hold embedded pictures.
3. **Link tooltip:** it shows the link's target, but not for a script URL (same `isUnsafeAttr` rule as before).
4. **`<font>` stays a `font` element** with checked `color`/`face`/`size`, instead of being converted to a style colour as the plan said. It looks the same and needs less code.
5. **The style allowlist applies to every modelled element**, not only span/font. It adds `text-align`, because centred `div`s are common in fields. Per the researcher, `font-size` is shown bounded (px 8–72, pt 6–54, em/rem 0.5–4.5, % 50–450, keywords) and `font-family` is shown filtered (letters, digits, spaces, hyphens, quotes, commas, at most 120 characters).
6. **Picture sources:**
   - `data:image/{png,jpeg,gif,webp,avif,bmp,svg+xml,x-icon}` are shown.
   - Any other scheme, a leading slash, leading or trailing spaces, control characters or a backslash means the description only.
   - Bare names go through `mediaUrl`.
7. **`parse.ts` is unchanged**, though the plan listed it. Fresh parsing of stored HTML already keeps every attribute; carrier reading lives in the schema's parse rules.
8. **The link parse rule stays `a[href]`** for pasted HTML, instead of `a` as the plan said. The editor's own links, which have no href, are matched by their carrier rule.
9. **Click guard:** click and auxclick are cancelled in the capture phase on anything inside a link in the editor. `dragstart` is not cancelled, because that would block dragging selected text. A link without an href is not draggable as a URL, and the e2e test checks this.
10. **Size against the 600-line limit:** about 470 implementation lines, plus about 560 test and fixture lines. It ships as two commits on one branch (engine; field box + e2e) rather than S03a/S03b branches, because the dispatch named one branch.
11. **One file outside the listed paths:** the new `app/e2e/editor-field-display.security.spec.ts`. It is a new file only; no existing file outside the listed paths was edited. The researcher required a real-browser check, and earlier ui-authoring steps added e2e specs.
12. **Unchanged limits:**
    - Open+save with no edit fires no onChange, so the stored string is untouched.
    - Once a field is edited, the serializer writes its normal form (lowercase names, double quotes), as before this step.

## Requests to master
- Dependencies: none. CCRs: none.
- **ADR-0006 wording** (master-owned docs): add that the note editor renders field HTML in the app document as elements from fixed lists with an attribute allowlist (`engine/display.ts`), never raw, and that unrendered attributes live in the model.
- Follow-ups:
  - (a) **Copying out of the editor into another app** now gives links without a target, because the clipboard HTML is the shown DOM. Copying between fields keeps it. A `clipboardSerializer` that writes the stored HTML would restore copy-out.
  - (b) **Media in the editor:** no caller of `NoteEditor` passes `mediaUrl` (Add, Edit sheet), so media pictures resolve against the app's own base URL and probably do not display in the real app. This was already the case and this step leaves it unchanged; the fix is to wire `mediaUrl` from the media protocol.

## Risks noticed
- The carrier is generated per rendered node. On very large fields with embedded pictures, every re-render of that node encodes the picture again. Not measurable in the tests. Watch the editor budget if a field holds a multi-MB image.
- Other features that show field HTML in the app document were checked in the plan (Browser cells, previews, duplicate check, HTML view, Card Info). None renders it live, and this step does not change them.

## Screenshots (UI steps)
- None new. The note-editor, edit-note and add gallery visual baselines are unchanged: `gallery.visual.spec.ts` and `gallery.a11y.spec.ts` with `-g "add|note-editor|edit-note"` passed 36 of 36. Links now show underlined in `text-accent-text`; no gallery entry contains a link.

## Gate results
`tools/gates/run.sh --level quick --paths "<the 9 changed files>"` at 8021de78:
```
G0 PASS — app rename (30s)
G1 PASS — vitest 530 (28s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (2s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (60s)
```
- `just check-fast`: OK (9 changed files; prettier, tsc app + node, vitest related 22 files / 530 tests).
- Playwright, run once on the branch: `e2e/editor-field-display.security.spec.ts` 3/3 passed. With `PW_VISUAL=1`, `gallery.visual.spec.ts` + `gallery.a11y.spec.ts -g "add|note-editor|edit-note"` 36/36 passed.
- Not run: the full Playwright suite and the full vitest suite (CI at merge, A-SHIP-FAST).

---

# Round 1 (SEC-S03-r1): stored HTML stays exact on re-read and copy; fixture folders leave the scan
**Agent:** ui-authoring · **Branch:** agent/ui-authoring/SEC-S03-r1 from cfcc4e8f, merged with origin/main 61f9ca87 · **Commits:** d4ceaf68 (fix + tests), 6b861fdd (merge), 5113d055 (A-FIXTURE-SCAN), report commit on top
**Status:** DONE

## Summary
- **(1) An element with a carrier never falls back to its shown attributes** (`schema.ts` `htmlAttrsSpec`: carrier present → its `htmlAttrs` or nothing). The editor's own DOM is read with no length limit, because its carriers were written by `carrierOf` and pasted HTML is cleaned before ProseMirror parses it, so it carries none. `CARRIER_MAX_LENGTH` now applies to pastes only (`paste.ts`). A field with an embedded picture over the old cap re-reads byte-identical.
- **(2) `ATTR_NAME` refuses only ASCII whitespace, `/` and `>`.** A leading `=` and Unicode spaces (U+00A0, U+3000), which the HTML parser keeps in names, now pass, so such a field no longer loses its carrier.
- **(3) Paste: when the carrier is too long or unreadable, the element gets no attributes from what the editor shows** (`storedAttrs`). That means no made-up picture description. A link copied between fields keeps its href whatever other attribute names it holds, because of (2).
- **Nits:** (6) links render `role="link"`; their target stays the tooltip (title = description). (7) Font names show only with closed quotes, and the declarations after an unclosed one still show. (8) There is one colour check, `isCssColor`, which moved to `html.ts` and is re-exported from `formatting.ts`; commands, display and paste all use it, so a paste keeps only colours the editor can show. (11) The corpus has drawing (SVG with link and foreignObject) and formula (MathML with link in annotation-xml) rows.
- **Missing tests added:** an Edit-sheet UI test (`edit-note.test.tsx`) and an end-to-end paste with a forged carrier through the running editor (`editor-field-display.security.spec.ts`).
- **A-FIXTURE-SCAN** (`csp.rs`): `/__fixtures__/` is excluded from `frontend_source_makes_no_outbound_requests`. A new test, `only_tests_use_fixture_folders`, fails if any non-test frontend file (outside `.test.`, `/test/` and `__fixtures__` itself) names a fixture folder.

## Findings → change → test
| Finding | Change | Test (red on cfcc4e8f unless noted) |
|---|---|---|
| 1 | `schema.ts` htmlAttrsSpec; `display.ts` parseCarrier has no cap | `display.test.ts` › "reading back a field with a very large embedded picture keeps it byte-identical"; "an element whose bookkeeping can't be read is never saved with what the editor shows" |
| 2 | `display.ts` ATTR_NAME | › "reading back keeps every attribute when one is named %s" (3 names) |
| 3 | `paste.ts` storedAttrs (cap here; nothing from the shown DOM) | › "copying pictures between fields never adds a description they did not have"; "copying a link keeps its target whatever other attributes the link holds" |
| 6 | `displayLink` role | › "a link is announced as a link, with its target as its description" |
| 7 | `display.ts` family check | › "shows a font name only when its quotes are closed, and the styles after it either way" |
| 8 | `isCssColor` shared | › "a pasted colour is kept only when the editor can show it" |
| 11 | corpus rows | existing corpus tests (render inert, open+save and re-read byte-identical) now cover them. They pass on cfcc4e8f too: they pin the current behaviour |
| Edit-sheet | `edit-note.test.tsx` › "shows a stored field's links and names inert, and saves it exactly as stored (SEC-S03)" | coverage, not a bug: passes on cfcc4e8f. Checked load-bearing: it fails when the link is given an href on purpose |
| e2e paste | `e2e/…security.spec.ts` › "a paste into a field keeps only what any paste may keep, whatever bookkeeping it brings" | coverage: passes on cfcc4e8f. Checked load-bearing: it fails when the paste takes the carrier's attributes unfiltered |
| A-FIXTURE-SCAN | `csp.rs` exclusion + `only_tests_use_fixture_folders` | scan red without the exclusion (`display-corpus.ts: https://`), green with it. Guard red with a probe file naming a fixture folder, green without |

Red evidence: on cfcc4e8f's code, `display.test.ts` had 10 of 223 tests failing, and they were exactly the 10 new bug tests above (the made-up alt saved, the carrier saved into the field, `x` instead of the link, `var()`/`env()` colours kept, the unclosed quote swallowing `color`, no role). Each fix was also reverted alone for (1): the "can't be read" test went red again.

## Decisions & assumptions
Owner answers applied: A-FIXTURE-SCAN (exclusion + guard, in csp.rs's tests module), A-NAME-JADE (no product literal), A-SHIP-FAST (only the touched e2e and the editor/add gallery specs run locally), A-P16.01 (no dependency), A-Q6 (no ids read), A-ANKI-REF (not needed).
Skills loaded: tdd, vitest-v4, react-best-practices, ponytail, verification-before-completion.

1. **Where the cap lives.** The researcher's size cap stays, but only on paste, which is the only path where outside content can bring a carrier. A cap on the editor's own DOM can always be exceeded by a big enough embedded picture, and that is what caused finding 1.
2. **When a carrier is present but unusable, the element keeps nothing from its shown DOM.** In the schema that means `htmlAttrs = []`. In paste it means no attributes, so a picture without its source is left out of the paste. An embedded picture of about 6 MB or more copied between fields is therefore not pasted, rather than pasted changed. If the master wants those copies to work, raise or drop `CARRIER_MAX_LENGTH` for paste: decoding is linear in bytes the clipboard already holds.
3. **Font names:** each name is bare (words separated by spaces) or in closed single or double quotes, joined by commas, at most 120 characters. The pattern has no overlapping quantifiers, so it cannot backtrack badly.
4. **Colour check:** paste now uses the display's stricter check, so a pasted `var(...)`/`env(...)` colour is dropped (the editor could never show it).
5. **Report placement:** the review's finding 5 says this report belongs on `record`, not the code branch. The brief asked for it here; the master moves it as with SEC-S03.
6. **Notes:** I restored the line "P11.06a WIP lives on its own branch — paused." in `notes/ui-authoring.md` (review nit 10).
7. **Base:** I merged origin/main at 61f9ca87, the newest at merge time, later than 5cdf81ec. origin/main has since moved to ea515c49 (TEST-OPT-1ab gate tooling); I did not merge that.

## Requests to master
- Cross-lane: `app/src-tauri/src/protocols/csp.rs`, +32 lines in its tests module only (one exclusion line with an owner comment, one new test), as granted.
- No CCRs, no dependencies.
- Follow-ups stay as queued: COPY-OUT, MEDIA-URL-WIRE, SEC-UNSAFE-ATTR. New optional item: decide decision 2 (whether a paste may bring carriers over 8 MiB).

## Gate results
`tools/gates/run.sh --level quick --paths "<12 code paths changed vs 61f9ca87>"` at 5113d055:
```
G0 PASS — rust app rename (432s)
G1 PASS — rust 249 vitest 551 (69s)
G8 PASS — brand clean · Rust licences ok (JS licences checked when app manifests change) (1s)
GATES quick: PASS G0 G1 G8 · SKIP — · FAIL — (502s)
```
- `just check-fast`: OK (cargo fmt, clippy -p jade-app, nextest -p jade-app 249/249 including both csp tests, eslint, prettier, tsc app + node, vitest related 23 files / 551 tests).
- Playwright, run once: `e2e/editor-field-display.security.spec.ts` 4/4 after the merge. `PW_VISUAL=1` `gallery.visual.spec.ts` + `gallery.a11y.spec.ts -g "add|note-editor|edit-note"` 36/36 (baselines unchanged).
- Not run: the full Playwright and vitest suites (CI at merge, A-SHIP-FAST).
