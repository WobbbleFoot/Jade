# I18N language list: research (agent ab80addd210e83c0f, 2026-11-30)

A research agent's report from web sources, kept as it was sent. It is evidence for the owner's choice, not a decision. The figures are third-party and were not re-checked by the master.

# Interface languages for Jade 1.0: evidence and recommendation

No files written, nothing changed.

No source publishes interface-language shares for Anki or any comparable app, so List A is inferred from two proxies. Ranks 1-4 have traffic backing; ranks 5-10 are my judgment from translation coverage alone.

## List A: likely use in Anki-like apps

Proxies:
- **Translation coverage:** Anki's own Pontoon, core project, 72 teams, 2,234 strings per locale (https://i18n.ankiweb.net/teams/). It shows translator supply, not user counts.
- **Traffic:** ankiweb.net share by country, October 2026, third-party estimates from Semrush (https://www.semrush.com/website/ankiweb.net/overview/) and Similarweb (https://www.similarweb.com/website/ankiweb.net/).

| # | Language | Anki coverage, last activity | Traffic evidence |
|---|---|---|---|
| 1 | English | source language | US 30.6-32.8%, UK 5.5-7.1%, Canada 3.5% (Similarweb) |
| 2 | Portuguese (Brazil) | 96%, 13 months ago | Brazil 8.0-9.2%, second |
| 3 | German | 99%, 3 weeks | Germany 5.4-5.8% |
| 4 | Japanese | 97%, 1 month | Japan 3.5% (Semrush only) |
| 5 | Spanish | 96%, 2 months | unknown |
| 6 | Chinese (Simplified) | 100%, 2 weeks | unknown |
| 7 | French | 98%, 1 month | unknown |
| 8 | Russian | 100%, 11 days | unknown |
| 9 | Arabic | 99%, 2 weeks | unknown |
| 10 | Polish (100%) or Italian (97%) | 2 weeks / 2 months | unknown |

**Japanese, interface versus studied:** Japan is fifth by ankiweb.net traffic on Semrush, and the Japanese translation is 97% complete with an active manager. That is moderate evidence of real Japanese-speaking users, separate from learners of Japanese. No share figure exists.

**AnkiDroid:** 4.0 million Play users and 309 new Crowdin translators in 2025, with no country or language split (https://forums.ankiweb.net/t/ankidroid-2025-wrapped/68014).

## List B: most spoken, total speakers (Ethnologue 2026, read via Wikipedia)

Source: https://en.wikipedia.org/wiki/List_of_languages_by_total_number_of_speakers

| # | Language | Millions |
|---|---|---|
| 1 | English | 1,493 |
| 2 | Mandarin Chinese | 1,183 |
| 3 | Hindi | 611 |
| 4 | Spanish | 561 |
| 5 | Modern Standard Arabic | 335 |
| 6 | French | 334 |
| 7 | Bengali | 274 |
| 8 | Portuguese | 269 |
| 9 | Indonesian | 255 |
| 10 | Urdu | 246 |

Russian is 11th (210) and German 12th (133).

## Recommendation for 1.0, in priority order

| # | Language | Reason | Script, direction | Font fallback | CLDR plurals |
|---|---|---|---|---|---|
| 1 | English | decided; largest market | Latin, LTR | no | one, other |
| 2 | Spanish | B4; 96% | Latin, LTR | no | one, many, other |
| 3 | Portuguese (Brazil) | second by traffic | Latin, LTR | no | one, many, other |
| 4 | Chinese (Simplified) | B2; 100% | Han, LTR | CJK | other |
| 5 | German | third market; 99% | Latin, LTR | no | one, other |
| 6 | Japanese | traffic plus 97% | Kana and Han, LTR | CJK | other |
| 7 | French | B6; 98% | Latin, LTR | no | one, many, other |
| 8 | Russian | 100%, active | Cyrillic, LTR | no | one, few, many, other |
| 9 | Arabic | B5; 99%; shares RTL work with Urdu | Arabic, RTL | complex | zero, one, two, few, many, other |
| 10 | Urdu | owner decision | Arabic (Nastaliq), RTL | complex; Nastaliq font and taller lines | one, other |
| 11 | Italian | 97% | Latin, LTR | no | one, many, other |
| 12 | Polish | 100%, active | Latin, LTR | no | one, few, many, other |
| 13 | Chinese (Traditional) | 99%, active | Han, LTR | CJK | other |
| 14 | Korean | 90% | Hangul, LTR | CJK | other |
| 15 | Indonesian | B9; 75% | Latin, LTR | no | other |

- **Bengali: drop.** Anki has no Bengali team at all.
- **Hindi: drop or defer.** Anki's Hindi is 15% complete and nine months idle, despite Hindi being third by speakers. If kept: Devanagari, LTR, complex script, plurals one, other.
- **Indonesian: keep, at low priority.** 75% complete, active 3.5 months ago.
- **Add:** Japanese and German clearly; Italian, Polish, Traditional Chinese and Korean are supported by coverage.
- **Optional, after 1.0:** Turkish (86%, 4 months; plurals one, other) and Vietnamese (96%, idle 13 months; plurals other).
- **Urdu:** Anki's Urdu is 4% complete and idle for four years, so there is no demand evidence and no community translation to draw on.

## Confidence

- **Well sourced:** Pontoon percentages and activity dates; CLDR plurals (https://www.unicode.org/cldr/charts/latest/supplemental/language_plural_rules.html); the AnkiDroid totals.
- **One correction from memory:** the fetch returned "one, other" for Vietnamese. I believe that is the ordinal rule and cardinal is "other", so verify before use.
- **Second-hand:** the Ethnologue figures came through Wikipedia; I did not read Ethnologue itself.
- **Weak:** the traffic shares are third-party estimates, top five only, and the two sources disagree on fifth place. They measure country, not interface language. Ordering in List A ranks 5-10 is judgment.
- **Unsourced inference:** that Hindi and Bengali speakers mostly use English interfaces.
- **Not found:** AnkiDroid Crowdin per-language percentages (the page did not render); Play Store country data; AnkiWeb or AnkiMobile statements on user countries; shared-deck counts by language; locale data for Quizlet, Memrise, RemNote, Mnemosyne or SuperMemo; any user survey by language; Pontoon contributor counts per locale.
- **Not checked:** whether any of Anki's translations can be reused, including their licence.
