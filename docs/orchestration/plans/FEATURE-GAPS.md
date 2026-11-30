# Feature-gaps backlog (audit by side session incremental-tsc-check-fast [a310f4], master-reviewed 2026-11-30)

The source is a read-only audit of main bf2cac9c. The master spot-checked these claims, and they hold:
- the strings `browser.inspector.readOnly` and `settings.appearance.customUnavailable`;
- `en` is the only locale;
- `schedulerCustomScriptSet`, `notesGenerateLatex` and `tagsSetCollapsed` have no UI caller;
- `SyncMount.tsx:24-25` says close isn't wired.

Every item is plan-first. UI items that touch `features/browser` or the Study screen wait for apple-designer's AW-WORK, or are agreed with it first, because AW restyles those paths.

## A. Planned and ticked but not built (fix work, high priority, wave 4)
| Step | Owner | What | Evidence |
|---|---|---|---|
| BROWSE-EDIT | ui-authoring | Browser inspector note editor with 600 ms autosave and a "Saved" state. P11.08 and P11.09 each deferred it to the other. | reports/P11.08.md:13,35; P11.09.md:10,42; Inspector.tsx:79-89 |
| SAVED-SEARCH-EDIT | ui-authoring | Create, rename and delete saved searches (Anki: the sidebar's "Save Current Search"). | P11.09.md:40; browser/api.ts:37 |
| CUSTOM-SCRIPT-UI | ui-authoring | The P14.02 advanced option to set the per-collection custom scheduling script. The runner exists. | `schedulerCustomScriptSet` has no caller |
| LATEX-GEN | templates + ui-authoring | Generate LaTeX images for new or edited notes, as Anki does (check the trigger in anki-ref first). | latex/mod.rs:180; commands/notes.rs:161 |
| SYNC-ON-CLOSE | platform + sync | The "opening and closing" setting's close half (native close request). | SyncMount.tsx:24-25; LOG SETTINGS-PERSIST "Not done" |

## B. Parity gaps vs Anki (normal priority)
| Step | Owner | What |
|---|---|---|
| REVIEW-ACTIONS | ui-study | Previous Card Info; pause audio and seek ±5 s; Set Due Date and Forget from review; Create Copy. |
| EDITOR-COLOR-ALIGN | ui-authoring | Text colour and alignment in the editor. |
| TAG-COLLAPSE | ui-authoring | Save the tag tree's collapsed state (`tagsSetCollapsed`). |
| EXPORT-CARDS-TEXT | interop-parity + ui-authoring | Export "Cards in plain text". |
| BROWSE-PREVIEW-NOTES | ui-authoring | Browser preview in notes mode (first card). |
| DEVTOOLS-SETTING | platform | The stored Developer tools setting does nothing yet. |

## C. Owner decisions (OPEN_QUESTIONS)
- Translations: the owner chose the top 10 languages before 1.0. Step **I18N-LANGS** (design-system + ui-authoring; a: picker, CLDR plurals, RTL mirroring, script font fallback, pseudo-locale test; b: 9 translations: zh-Hans, hi, es, ar, fr, bn, pt, ru, id).
- Custom themes (planned by no step; the UI promises "a later update").

## D. Clean-ups (small; master or platform)
- Dead backup-stub `NotImplemented` arms: `profile/state.rs:162-165`, `profile/periodic.rs:114`.
- Unused "Sync is coming soon" strings: `settings.json:135,138`, `settings/strings.ts:177-178`.
- `notetypesRenderPreview` has no caller.
- The plugins UI calls `invoke("plugins_*")` by name instead of the typed commands (`plugins/api.ts:3-5,72-74`).
- A stale comment at `Inspector.tsx:1-3`.
