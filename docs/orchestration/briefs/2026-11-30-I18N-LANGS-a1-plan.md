Your first tool calls are Skill(...) for each skill in SKILLS; a report without those calls is rejected.

STEP: I18N-LANGS a1 — the i18n runtime for fifteen languages (loader, registry, parity tests, pseudo-locale, `fmt`, typed-number parser)
PHASE: PLAN (read-only), a short confirming plan. End your first and only turn with the PLAN message (SUBAGENT_PROTOCOL §0). You write no file and run no build; reading and `git`/`grep` only. A fresh agent builds after "PLAN APPROVED".
PLAN FILE: docs/orchestration/plans/I18N-LANGS.md on main. Read all of it: sections 1 to 3 and 7 to 9, the a1 row of the split, and "Master's answers" 1 to 10 at the end, which override the text above them. The plan was written for ten language codes; answer 10 replaces them with fifteen, and answer 9 adds the typed-number parser to a1.
BASE: main
OWNED PATHS (for the build you are planning): yours per ORCHESTRATION §1 (app/src/i18n/ and your feature folders). apple-designer holds app/src/i18n/locales/ and app/src/i18n/ns/ on its AW branches too: name every file a1 touches there.
OWNER ANSWERS: A-I18N-LANGS (the fifteen: en, es, pt with Brazilian wording, zh-Hans, de, ja, fr, ru, ar, it, ur, pl, zh-Hant, ko, hi; a system set to Traditional Chinese starts in Traditional Chinese), A-I18N-DIGITS (the app shows Western digits in every language; typing is never restricted: Arabic-Indic and Bengali digits typed into any number input are read as the same number, and text typed into notes, tags, deck names and search is stored exactly as typed), A-I18N-RELOAD (the window reloads on a language change; that is a2, name it as such), A-NAME-JADE (the app name comes from the i18n app-name variable, never a literal), A-APPLE-WEB. Read docs/ANSWERS_FOR_OPEN_QUESTIONS.md.
SKILLS: vitest-v4, react-best-practices

WHAT THE CONFIRMING PLAN MUST SETTLE
1. The file list for a1, checked against main as it is today, and the startup-bundle effect of the lazy per-feature loader with its measured or estimated bytes (the startup budget has about 13 KB of room on AW-PRIM).
2. The locale registry for the fifteen codes: the own-name table, `matchLocale` rules (zh-TW and zh-HK to zh-Hant; pt-PT to pt; an unknown locale to en), and the plural categories each language needs from `Intl.PluralRules`. No new dependency.
3. The parity tests: every catalogue has the same keys and the same arguments as English, and every plural form its language needs. Say how the tests behave while fourteen catalogues are still untranslated, so a1 can merge before the translations exist without a skipped or weakened test.
4. The long-text pseudo-locale `en-XL` and where it is reachable (a development switch; never in the shipped picker).
5. The `fmt` helper: one place that formats numbers, dates and durations with the active locale and `-u-nu-latn`.
6. The typed-number parser (A-I18N-DIGITS): one shared function that reads Western, Arabic-Indic, Extended Arabic-Indic (Urdu), Devanagari and Bengali digits and the locale's decimal separator as the same number; where it lives; the inputs that call it in a1 and the ones a3 moves later. Tests by name, including a mixed-digit string and a rejected one.
7. What a1 leaves to a2 (picker, reload), a3 (call sites) and a4 to a7, so nothing falls between the sub-steps. Size against the 600-line limit, and whether a1 should be split.

THE PLAN MESSAGE, at most 500 words: the seven points above, any difference you found between the plan file and main, any contract or dependency request (say "none" if none), and your questions for the master.

PARALLEL WORK RIGHT NOW: apple-designer is on AW-PRIM (design, app-frame, feature folders, the i18n catalogues) with four helper agents. design-system writes the confirming plan for a4 (right-to-left charts). Your next build after this plan is CUSTOM-SCRIPT-UI part a (approved plan); a1's build follows it.
