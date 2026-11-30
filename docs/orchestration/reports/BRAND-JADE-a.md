# Report BRAND-JADE-a — every user-visible product name becomes Jade
**Agent:** platform · **Branch:** agent/platform/BRAND-JADE-a · **Head:** see `git log` (feat commit e5d42688 + report commit) · **Base:** main@7652ab51
**Status:** DONE

## Summary
- `APP_NAME` is "Jade" in `crates/core/src/brand.rs`, `app/src/config/brand.ts` and line 343 of `app/src/ipc/bindings.ts` (set by hand to what `just bindings` generates; `bindings_are_up_to_date` passes). `APP_ID` stays `io.github.wobbblefoot.athena`.
- tauri.conf.json: productName, window title, publisher "The Jade contributors", copyright "Copyright © 2026 The Jade contributors", longDescription; macOS and Windows conf titles; Info.plist microphone string; `legal.rs` COPYRIGHT. The identifier, `athena://` scheme, protocols, `.athenaplugin`, `window.athena`, `X-Athena-Sync-Version`, localStorage keys, keychain service, icon file name and the binary `athena-app` are untouched.
- i18n: **`translate()` passes `{ appName: APP_NAME, ...params }` and this default stays permanently (AW strings will use `{appName}`; nobody should remove it as unused).** The 7 en keys use `{appName}` (onboarding.title, profiles.backups.intro, plugins.intro, plugins.packageFilter, occlusion.imageFailed, sync.full.confirmDownloadBody, sync.full.intro).
- Static HTML titles (`app/index.html`, gallery `index.html`) say Jade; `sections-frame.tsx` and `ipc/mock/base.ts` build their text from `APP_NAME`; sync-server 426 body is `Please update {APP_NAME}`.
- `generate_notices.py` reads APP_NAME from brand.rs; `THIRD_PARTY_NOTICES.md` regenerated and `--check` passes (see Risks: it was stale). `repo_checks.py` message says "our own icon".
- Done when / evidence:
  - Tests first, red on the old strings: `cargo test -p athena-app --lib` with APP_NAME flipped but conf/plist/legal still "Athena" gave 5 failures (`tauri_conf_matches_brand`, `bundle_metadata_and_os_overrides_carry_the_brand`, `info_plist_microphone_string_names_the_brand`, `legal_copyright_names_the_brand`, `legal::bundle_metadata_matches_legal_constants`), 2026-11-30 11:57Z. TS: `brand-name.test.ts` and `occlusion-ui.test.tsx` were red (6 failures). After the edits: Rust app 174 passed; TS 5/5 in `brand-name.test.ts`.
  - The sync-server 426 test and `commands/app.rs` test compare to `APP_NAME`, so they pass before and after (the source literal was changed together with the test); the red evidence for them is by construction only.
  - `just check-fast`: OK (35 changed files), after fixing one eslint error and two prettier/rustfmt findings of my own.
  - Quick gate (`--paths` comma-separated, 33 files): `G0 PASS — rust app (20s)`, `G1 PASS — rust 1316 vitest 1845 (101s)`, `G8 PASS — brand clean · Rust licences ok (2s)`. `GATES quick: PASS G0 G1 G8 · SKIP — · FAIL —`.
  - `tools/gates/run.sh --level merge --only G7`: `G7 PASS — bundle total 2300572B (baseline 2263753) bundle startup 503226B (baseline 475509)`. Both are above the stored baseline (+36.8 KB total, +27.7 KB startup) but within the gate. This step adds one small import and a few strings; I did not measure main at 7652ab51 separately, so I believe (not proven) the difference is the baseline lagging main.
- Gallery baselines (all runs PW_VISUAL=1, 2 workers, port 1477, none timed out):
  1. First run 11:50:56Z to ~12:03:49Z: 413 passed, 3 failed (only the three About pictures, about 2900 px each).
  2. Regenerated exactly those three (`--update-snapshots --grep "about"`, which lists exactly 3 tests), 12:04:31Z.
  3. Full re-run 12:04:58Z to 12:16:14Z: 416 passed, 0 differences. (The one ✘ in the list is the intended "screenshot gate fails when a row disappears" negative test.)

## Pictures changed (for apple-designer), `app/e2e/__screenshots__/gallery.visual.spec.ts/`
- `about-light.png`: heading "Athena" becomes "Jade"; copyright line "The Athena contributors" becomes "The Jade contributors"; source-offer first words "Athena is free software" become "Jade is free software". Text is shorter, nothing else moves.
- `about-dark.png`: the same three text changes in the dark theme.
- `about-light-hc.png`: the same three text changes in increased contrast.
- Layout: no picture wraps or truncates differently. The source-offer paragraph still breaks after "or later."; every block keeps its position. No other picture contained the product name.

## Tests added
| Test / suite | What it proves | RULE / doc § |
|---|---|---|
| `brand.rs::product_name_is_jade_and_the_id_is_unchanged_in_part_a` | The one literal lock: APP_NAME Jade, APP_ID unchanged (b2 updates the id half) | A-NAME-JADE |
| `lib.rs::bundle_metadata_and_os_overrides_carry_the_brand` | publisher, copyright, longDescription, macOS and Windows titles follow APP_NAME | A-NAME-JADE amendment |
| `lib.rs::info_plist_microphone_string_names_the_brand` | the mic prompt starts with APP_NAME | A-NAME-JADE |
| `lib.rs::legal_copyright_names_the_brand` | COPYRIGHT is "Copyright © 2026 The {APP_NAME} contributors" | A-NAME-JADE |
| `sync-server app.rs::version_message_tests` | 426 body is "Please update {APP_NAME}" | A-NAME-JADE |
| `i18n/brand-name.test.ts` (new, approved) | no literal Jade/Athena in `locales/en/*.json`; every `{appName}` message formats with APP_NAME; default and override; HTML titles contain APP_NAME | A-NAME-JADE |
| edited expectations: `commands/app.rs`, `AboutWindow.test.tsx`, `AppFrame.test.tsx`, `shortcuts.test.ts`, `occlusion-ui.test.tsx`, `e2e/app-info.spec.ts` | expected values use APP_NAME, no new literal | A-NAME-JADE |

## Decisions & assumptions
Owner answers applied: A-NAME-JADE (name from `APP_NAME`; internal identifiers kept; no literal name in catalogues), its amendment (copyright and publisher "The Jade contributors"; the id flip is deferred to b2), A-P16.01 (legal text), A-Q6 (not applicable), A-ANKI-REF (no Anki name introduced), A-APPLE-WEB-3 (no literal product name in new user-visible text).
Skills loaded: tauri-configuration, vitest-v4, webapp-testing.
1. The HTML `<title>` cannot read `APP_NAME`; the literal "Jade" in the two html files is locked to it by `brand-name.test.ts`.
2. `generate_notices.py --check` is run by no gate (grep found none); see Risks.
3. Playwright's `--grep "about @visual"` matched nothing (the tag is not in the title text); `--grep "about"` with `--list` showed exactly the 3 tests.
4. Not verified: macOS and Windows installers and the desktop entry (no local release build, per answer 5; the master's CI dispatch confirms artifact names). The Info.plist and per-OS titles are covered by the Rust tests only.

## Requests to master
- Dependencies: none.
- CCRs: none.
- Cross-path edits needed: README.md, SECURITY.md, `deploy/` and `packaging/sync-server/Dockerfile` comments, `packaging/icon/athena-icon.svg` comment, `.github/workflows/ci.yml` and `tools/gates/g02-parity.sh` text still say Athena (docs left to the master as instructed). `docs/OPEN_QUESTIONS.md` could note decision 1.
- Follow-ups: add `generate_notices.py --check` to a gate; run a CI dispatch with `platforms=all` on this branch (answer 5).

## Risks noticed
- `THIRD_PARTY_NOTICES.md` shows a 1150/620-line diff: the committed file was already stale against the dependency graph (keyring, aes, rand 0.8 and others added; `@tauri-apps/plugin-fs` removed), and regenerating produces the true list. Only the intro line is brand-related. The legal-notice test still passes.
- The `{appName}` default means any message containing a literal `{appName}` will be substituted; there is none other than the 7 keys.
- The G7 numbers above are higher than the stored baseline; if the master wants the baseline refreshed, that is a master action.

## Screenshots (UI steps)
Baselines at `app/e2e/__screenshots__/gallery.visual.spec.ts/about-{light,dark,light-hc}.png` (committed).
