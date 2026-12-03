# Assignments & dependency graph

> Generated from the build plan. Every one of the **155 steps** has exactly one owner. `Needs` = steps that must be **merged into `main`** before this step may be dispatched (sub-agent worktrees branch from `main`). `Depth` = earliest dependency level (0 = master's Wave 0); it is a planning hint, not a lockstep wave — the master dispatches any step whose needs are merged and whose owner is idle. `Unblocks` = how many later steps transitively depend on it (higher = dispatch first).

## Critical path (23 steps; P16.07 dropped 2026-12-03, A-SCOPE-NONCOMMERCIAL)

P00.01 → P00.02 → P00.03 → P00.04 → P00.05 → P01.01 → P00.07 → P00.08 → P00.06 → P01.02 → P01.03 → P01.04 → P01.05 → P03.02 → P03.05 → P03.06 → P03.07 → P03.08 → P12.07a → P12.07b → P15.04 → P15.06 → P16.06

Keep this chain moving: when two ready steps compete for attention (review, gates, retries), the one on the critical path wins.

## `master` — 10 steps

| Step | Title | Needs | Depth | Unblocks |
|---|---|---|---|---|
| P00.01 | Initialise the monorepo | — | 0 | 133 |
| P00.02 | Tooling & task runner | P00.01 | 0 | 132 |
| P00.03 | Continuous integration | P00.02 | 0 | 131 |
| P00.04 | Docs, ADRs and progress tracking | P00.03 | 0 | 130 |
| P00.05 | Brand constant, window config and typed IPC | P00.04 | 0 | 129 |
| P01.01 | Primitives, clock and errors | P00.05 | 0 | 128 |
| P00.07 | Core contracts and skeleton | P01.01 | 0 | 127 |
| P00.08 | Mock IPC and UI harness | P00.07 | 0 | 126 |
| P00.06 | Safety gate suite | P00.08 | 0 | 125 |
| P18.09 | Insights integration and acceptance | P18.01, P18.02, P18.03, P18.04, P18.05, P18.06, P18.07, P18.08, P18.11 | 15 | 0 |

## `core-storage` — 13 steps

| Step | Title | Needs | Depth | Unblocks |
|---|---|---|---|---|
| P01.02 | Database schema, collation, migrations | P00.06 | 1 | 82 |
| P01.03 | Config store | P01.02 | 2 | 57 |
| P01.06 | Note type storage | P01.02 | 2 | 57 |
| P07.01 | Media folder and filenames | P01.02 | 2 | 28 |
| P01.04 | Decks | P01.03 | 3 | 56 |
| P01.07 | Notes and cards storage | P01.06 | 3 | 56 |
| P01.05 | Deck option presets | P01.04 | 4 | 55 |
| P01.08 | Tags registry | P01.07 | 4 | 46 |
| P01.09 | Revlog and graves | P01.07 | 4 | 47 |
| P01.10 | Operations, undo/redo and OpChanges | P01.09, P01.08, P01.05 | 5 | 45 |
| P01.11 | Developer CLI | P01.10 | 6 | 2 |
| P07.02 | Check Media | P07.01, P02.01, P01.10 | 6 | 7 |
| P12.07a | Maintenance (core) | P02.08, P03.08, P07.02 | 10 | 6 |

## `templates` — 12 steps

| Step | Title | Needs | Depth | Unblocks |
|---|---|---|---|---|
| P02.01 | HTML and text utilities | P00.06 | 1 | 29 |
| P02.02 | Template parser | P00.06 | 1 | 27 |
| P02.03 | Template renderer and filters | P02.01, P02.02 | 2 | 26 |
| P02.04 | Cloze engine | P02.01 | 2 | 26 |
| P02.05 | Card generation | P02.03, P02.04, P01.07 | 4 | 21 |
| P02.09 | Card rendering API and type-in comparison | P02.03, P02.04, P01.07 | 4 | 6 |
| P02.06 | Stock note types with beautiful default styling | P02.05 | 5 | 0 |
| P12.04 | LaTeX | P02.09, P07.01 | 5 | 0 |
| P02.07 | Note operations | P02.05, P01.10, P01.08 | 6 | 19 |
| P02.08 | Note type schema operations | P02.07 | 7 | 7 |
| P12.03a | Image Occlusion (core) | P02.09, P02.07 | 7 | 1 |
| P02.10 | Notetype name normalisation and validation | P02.08 | 5 | 0 |

## `scheduler` — 15 steps

| Step | Title | Needs | Depth | Unblocks |
|---|---|---|---|---|
| P03.01 | Study-day timing | P00.06 | 1 | 32 |
| P03.03 | Learning steps | P00.06 | 1 | 22 |
| P03.04 | Deterministic fuzz | P00.06 | 1 | 23 |
| P03.02 | Scheduling state types | P03.01, P01.05 | 5 | 25 |
| P03.05 | Review and lapse arithmetic (SM-2) | P03.02, P03.04 | 6 | 22 |
| P03.06 | Learning, relearning and new-card transitions | P03.03, P03.05 | 7 | 21 |
| P03.07 | Answering a card | P03.06, P01.10 | 8 | 19 |
| P04.01 | FSRS next states | P03.06 | 8 | 8 |
| P03.08 | Manual scheduling operations | P03.07 | 9 | 10 |
| P04.02 | Revlog → FSRS history and memory states | P04.01, P03.07 | 9 | 6 |
| P04.03 | Optimizer | P04.02 | 10 | 0 |
| P04.04 | Retrievability, per-deck retention, rescheduling, simulator | P04.02, P06.02 | 10 | 4 |
| P12.01 | Filtered decks (backend) | P03.08, P06.02 | 10 | 4 |
| P14.02 | Custom scheduling hook | P05.04 | 10 | 0 |
| P04.05 | Easy Days and load balancer | P04.04 | 11 | 0 |

## `queues-search` — 16 steps

| Step | Title | Needs | Depth | Unblocks |
|---|---|---|---|---|
| P06.01 | Search parser | P00.06 | 1 | 12 |
| P06.02 | SQL writer | P06.01, P01.07, P03.01 | 4 | 11 |
| P05.01 | Limit tree | P01.05 | 5 | 9 |
| P06.03 | Browser table backend | P06.02, P02.09 | 5 | 2 |
| P06.05 | Statistics backend | P01.09, P03.01 | 5 | 0 |
| P05.02 | Gathering cards | P05.01, P03.02 | 6 | 6 |
| P05.05 | Deck tree with counts | P05.01 | 6 | 2 |
| P06.04 | Bulk operations | P06.02, P01.10 | 6 | 0 |
| P05.03 | Sorting and mixing | P05.02 | 7 | 5 |
| P15.01 | Performance | P05.05, P06.03, P11.09, P01.11 | 7 | 1 |
| P05.04 | Session engine | P05.03, P03.07 | 9 | 4 |
| P18.01 | Insights core: tree and deck KPIs | P06.05, P15.01 | 12 | 8 |
| P18.02 | Insights core: card map, trouble spots, card insights | P18.01 | 13 | 7 |
| P18.03 | Insights IPC commands and mocks | P18.01, P18.02, P09.02 | 14 | 6 |
| P06.06 | Collection-wide study queue | P05.04 | 9 | 1 |
| P06.07 | Typed browser cells | P06.03 | 8 | 2 |

## `interop-parity` — 10 steps

| Step | Title | Needs | Depth | Unblocks |
|---|---|---|---|---|
| P05.06a | Parity harness: fixture generator (Python side) | P00.06 | 1 | 3 |
| P08.01 | Package reader | P00.06 | 1 | 14 |
| P08.02 | Reading schema 11 and schema 18 collections | P08.01, P01.07, P01.05, P01.06 | 5 | 13 |
| P08.03 | `.apkg` import merge | P08.02, P02.07, P07.01 | 7 | 12 |
| P08.06 | CSV/TSV import & export | P02.07 | 7 | 0 |
| P08.04 | `.apkg` export | P08.03 | 8 | 10 |
| P08.05 | `.colpkg` and backups | P08.04 | 9 | 7 |
| P05.06b | Parity harness: Rust replay | P05.06a, P05.04, P04.01 | 10 | 2 |
| P15.07 | Parity regression sweep | P12.01, P08.04, P04.04, P05.06b | 11 | 1 |
| P08.07 | Keep unknown legacy keys | P08.04 | 8 | 1 |

## `platform` — 18 steps

| Step | Title | Needs | Depth | Unblocks |
|---|---|---|---|---|
| P09.05 | Menus, shortcuts and windows | P00.06 | 1 | 25 |
| P16.01 | Identity and legal | P00.06 | 1 | 7 |
| P09.01 | Profiles and collection lifecycle | P01.02 | 2 | 19 |
| P09.02 | Command layer and query hooks | P09.01 | 3 | 10 |
| P09.04 | Secure custom protocols | P07.01, P09.01 | 3 | 3 |
| P09.03 | Background jobs | P09.02 | 4 | 0 |
| P09.06 | File associations, drag & drop, deep links | P09.02 | 4 | 7 |
| P09.07 | Day rollover and periodic tasks | P03.01, P09.02 | 4 | 0 |
| P14.01 | Plugin system | P11.03, P09.04 | 4 | 2 |
| P16.02 | Packaging | P16.01, P09.06 | 5 | 6 |
| P16.03 | ~~Code signing~~ DROPPED (A-SCOPE-NONCOMMERCIAL) | P16.02 | 6 | 5 |
| P16.04 | ~~Auto-update~~ DROPPED (A-SCOPE-NONCOMMERCIAL) | P16.03 | 7 | 4 |
| P15.03 | Security review | P14.01, P11.05, P13.08 | 9 | 1 |
| P16.05 | ~~Release pipeline~~ DROPPED (A-SCOPE-NONCOMMERCIAL) | P16.04, P13.08 | 9 | 3 |
| P16.07 | ~~Beta and launch checklist~~ DROPPED (A-SCOPE-NONCOMMERCIAL) | P16.05, P16.06, P15.03, P15.04, P15.05, P15.06, P15.07, P15.01, P15.02 | 15 | 0 |
| P18.10 | Strict CSP | P00.06 | 1 | 0 |
| P14.01b | Plugin install, permissions, settings, hooks | P14.01 | 11 | 1 |
| P16.08 | Fork-ready build from source | P16.01 | 2 | 1 |

## `design-system` — 15 steps

| Step | Title | Needs | Depth | Unblocks |
|---|---|---|---|---|
| P10.01 | Tokens and theming | P00.06 | 1 | 42 |
| P10.02 | Motion system and basic controls | P10.01 | 2 | 37 |
| P10.06 | Charts kit | P10.01 | 2 | 18 |
| P10.03 | Inputs and forms | P10.02 | 3 | 24 |
| P10.04 | Overlays and feedback | P10.02 | 3 | 34 |
| P10.05 | Structure components | P10.02 | 3 | 31 |
| P10.07 | Gallery and visual tests | P10.03, P10.04, P10.05, P10.06 | 4 | 17 |
| P10.08 | App frame, navigation and command palette | P10.04, P10.05, P09.05 | 4 | 24 |
| P14.03 | Themes | P10.07 | 5 | 0 |
| P15.04 | Accessibility audit | P11.18, P11.16, P11.13, P12.09, P12.07b, P13.07, P19.10 | 12 | 3 |
| P15.06 | Design polish pass | P15.04, P19.10 | 13 | 2 |
| P16.06 | README and local manual (no website) | P15.06 | 14 | 0 |
| P18.04 | Insights design components and tokens | P10.07 | 5 | 5 |
| P18.06 | Insights navigation | P18.05 | 15 | 2 |
| P18.08 | Insights e2e, axe and visual baselines | P18.05, P18.06, P18.07 | 16 | 1 |

## `ui-study` — 15 steps

| Step | Title | Needs | Depth | Unblocks |
|---|---|---|---|---|
| P11.03 | Card frame | P00.06, P10.01 | 2 | 9 |
| P12.05 | Text-to-speech | P11.03 | 3 | 0 |
| P11.01 | Today (home) and deck list | P10.08 | 5 | 5 |
| P11.04 | Reviewer I: core loop | P11.03, P10.08 | 5 | 5 |
| P11.14 | Statistics screen | P10.07, P10.08 | 5 | 0 |
| P11.18 | Card Info | P10.07 | 5 | 5 |
| P11.02 | Deck overview and completion | P11.01 | 6 | 3 |
| P11.05 | Reviewer II: actions and modes | P11.04 | 6 | 4 |
| P11.17 | Onboarding and sample deck | P11.01, P08.04 | 9 | 0 |
| P17.01 | ~~Mobile targets and adaptive layout~~ DROPPED (A-SCOPE-NONCOMMERCIAL) | P16.05 | 10 | 1 |
| P12.02 | Filtered decks UI and Custom Study | P12.01, P11.02 | 11 | 2 |
| P17.02 | ~~Mobile platform integration and stores~~ DROPPED (A-SCOPE-NONCOMMERCIAL) | P17.01 | 11 | 0 |
| P18.05 | Insights screens | P18.03, P18.04, P09.02, P11.14, P11.18, P02.09 | 15 | 4 |
| P11.05b | Reviewer II-b: modes | P11.05 | 9 | 1 |
| P14.02b | Custom scheduling script runner | P14.02, P11.05 | 11 | 1 |

## `ui-authoring` — 19 steps

| Step | Title | Needs | Depth | Unblocks |
|---|---|---|---|---|
| P11.06a | Editor engine (headless) | P00.06 | 1 | 11 |
| P11.06b | Field editor UI | P11.06a, P10.03, P10.04 | 4 | 10 |
| P11.07 | Add window | P11.06b, P10.08 | 5 | 1 |
| P11.09 | Browser | P10.07, P10.08 | 5 | 3 |
| P11.11 | Deck options | P10.07, P10.08 | 5 | 2 |
| P11.13 | Note types manager | P11.06b | 5 | 5 |
| P11.15 | Settings window | P10.08 | 5 | 0 |
| P11.10 | Browser bulk actions | P11.09 | 6 | 0 |
| P12.08 | Deck-level extras | P11.11 | 6 | 0 |
| P11.08 | Editing in context | P11.07, P11.05 | 7 | 0 |
| P12.06 | Audio recording | P11.06b, P11.05 | 7 | 0 |
| P11.16 | Import and export UI | P10.07, P08.03 | 8 | 5 |
| P12.03b | Image Occlusion (editor and card rendering) | P12.03a, P11.06b, P11.03 | 8 | 0 |
| P12.09 | Profiles and backups UI | P08.05, P09.01, P10.07 | 10 | 5 |
| P11.12 | FSRS options | P11.11, P04.04 | 11 | 0 |
| P12.07b | Maintenance tools (UI) | P12.07a, P10.07 | 11 | 5 |
| P15.05 | Internationalisation | P11.18, P11.16, P11.13, P12.09, P12.07b, P13.07, P12.02 | 12 | 1 |
| P18.07 | Insights settings | P18.05, P11.15, P11.12 | 16 | 3 |
| P18.11 | Insights on/off toggle (default off; persists once on) | P18.06, P18.07 | 17 | 1 |

## `sync` — 12 steps

| Step | Title | Needs | Depth | Unblocks |
|---|---|---|---|---|
| P13.01 | Shared sync types | P00.06 | 1 | 17 |
| P13.02 | Server skeleton and accounts | P13.01 | 2 | 16 |
| P07.03 | Media change tracking (for sync) | P07.01 | 3 | 14 |
| P13.05 | Server media sync | P13.02, P07.03 | 4 | 6 |
| P13.03 | Server incremental sync | P13.02, P01.10 | 6 | 14 |
| P13.04 | Server full sync | P13.03 | 7 | 6 |
| P13.06 | Client sync engine | P13.03, P07.03 | 7 | 7 |
| P13.07 | Sync UI | P13.06, P10.08 | 8 | 5 |
| P13.08 | Deployment kit | P13.05, P13.04 | 8 | 5 |
| P15.02 | Reliability and fuzzing | P08.05, P13.06 | 10 | 1 |
| P13.02b | ~~Postgres account store (deferred after 1.0)~~ DROPPED (A-SCOPE-NONCOMMERCIAL) | P13.02 | 6 | 0 |
| P13.05b | S3 media store | P13.05 | 8 | 0 |

## `apple-designer` — 11 steps

Owner's own session (A-APPLE-WEB); not dispatched by the master. Steps alias AW names (prompts/phase-19-apple-web.md).

| Step | Title | Needs | Depth | Unblocks |
|---|---|---|---|---|
| P19.01 | AW-SPEC: design spec and skills | — | 0 | 13 |
| P19.02 | AW-TOKENS: new type, size, width and curve tokens | P19.01 | 1 | 12 |
| P19.03 | AW-PRIM: primitives, frame chrome and value flips (parts a–f, one PR; plan 4) | P19.02, P18.08, P19.11, BATCH-17, BATCH-18 | 2 | 11 |
| P19.04a | AW-REF a: Today + new Decks screen | P19.03, CCR-STUDY-SUMMARY | 3 | 10 |
| P19.04b | AW-REF b: Deck page | P19.03 | 3 | 9 |
| P19.04c | AW-REF c: Study and the end screen | P19.03, CCR-STUDY-SUMMARY | 3 | 9 |
| P19.05 | AW-GATE: owner approves the three reference screens (when complete) | P19.04a, P19.04b, P19.04c, P19.06, CCR-STUDY-SUMMARY | 5 | 8 |
| P19.06 | AW-MOTION: screen change and navigation motion (before AW-GATE, plan 4) | P19.04a, P19.04b, P19.04c | 4 | 9 |
| P19.07 | AW-READ: reading screens | P19.05 | 6 | 6 |
| P19.08 | AW-WORK: tool screens | P19.05 | 6 | 6 |
| P19.09 | AW-REST: everything else | P19.05 | 6 | 6 |
| P19.10 | AW-CLEAN: remove the old look | P19.07, P19.08, P19.09 | 7 | 5 |
| P19.11 | AW-EXPLORE: three prototypes and the owner's choice | P19.02 | 2 | 12 |
