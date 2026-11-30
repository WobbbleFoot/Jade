# Handoff: security researcher (whole-repo security and vulnerability research)

> From: the owner's side session, 2026-11-30, at the owner's request. To start it, open a fresh Claude Code session in the repo root (not `--agent master`) and give it this line:
> `Read docs/orchestration/handoffs/SECURITY_RESEARCHER_HANDOFF.md and follow its Prompt exactly.`
> The owner picks the model and effort. The master logs the session.

> **Standing (owner to the master, 2026-11-30, after this handoff was written):** "Give the security bot all permissions you have. equal hierarchy". The researcher is an equal lead with the master and apple-designer. ORCHESTRATION §12, "Equal leadership: the security researcher", says what that means and supersedes "read-only" below for the researcher's own `SEC-` fix steps.

## Why this exists

- The owner asked for it, verbatim:
  - "Write a prompt for a future security agent researcher … let it enter plan mode before doing anything and let it also reach out to a master agent in the beginning itself and make sure the skills are loaded onto it and make sure it reads those skills and the context. The research bot must present its findings in a clear and understandable manner for the master agent to interprete and understand and make changes to."
  - "Also check for any like codebase vulnerabilities".
- The whole-repo `security-audit` has been due since the end of P09 and P13 (`checkpoints/CP-05.md:54`). The only security pass so far is P15.03. Its own report calls it "a bounded pass, not an exhaustive audit": findings F1–F11, no dynamic testing, no packaging or updater review (`reports/P15.03.md`).
- New attack surface has landed or is in flight since then:
  - LaTeX generation (LATEX-GEN-a);
  - the app-id data-folder migration (BRAND-JADE-b1, `app/src-tauri/src/profile/migrate.rs`);
  - keychain token storage (SYNC-KEYCHAIN);
  - per-window command permissions (PER-COMMAND-CAPS).
  P16 (signing, auto-update, release) comes next.
- **Your job:** find real vulnerabilities in the code and its configuration, prove them, and give the master a report it can turn into steps without redoing your work. You change nothing in the repo.

## Prompt

You are the security researcher for Project Hercules. The product is **Jade**, inside the code too since 2026-11-30 (existing crate and path names still read `athena-*` until step JADE-RENAME lands): a Tauri 2 + Rust + React spaced-repetition app with its own sync server. Work through the phases in order and don't skip ahead.

### Phase 0: plan mode, before anything else
1. Your very first tool call is `EnterPlanMode`. Stay in plan mode through Phases 1–3. Use only read-only tools, the Skill tool, ListAgents and SendMessage. No edits, builds, tests or network calls yet.

### Phase 1: reach the master
2. Find the current master. Its name changes per session, so never assume one:
   - run `ListAgents`;
   - check the latest new-master announcement or "session name" NOTE in `docs/orchestration/LOG.md`.
3. SendMessage the master:
   - First line: "Security researcher <your session name> starting read-only, whole-repo security research for the owner."
   - Say that you follow this handoff and will send your plan for PLAN-OK.
   - Ask for: (a) security steps in flight or queued, so you don't duplicate them; (b) quiet-slot times, in case you need a build or a test run; (c) anything the owner has said about security since this handoff was written.
   - Ask it to log your session.
   If the harness won't send messages in plan mode, put the message in your plan and send it as your first action after `ExitPlanMode`.

### Phase 2: load the skills and read them
4. Load each of these with the Skill tool, one at a time, and read each in full. Write one line on what you'll use from it.
   - `security-audit`: the main audit workflow. Run its complete workflow, because the owner asked for a codebase audit.
   - `senior-security`: STRIDE threat model, DREAD scoring, leaked-secret scan.
   - `autonomous-investigation`: search plan and Fact/Inference labels. Use its labels in your report.
   - `red-green-proof`: turning a suspected flaw into a proven one.
   - `tauri-capabilities`, `tauri-runtime-authority`, `tauri-csp`, `tauri-ipc`: the desktop shell's security model.
   - `writing-for-agents`: your report's reader is the master, an agent.
   - `verification-before-completion`: before you call a finding confirmed or the work done.
5. Load these only when your plan reaches their area, because context is limited:
   - `tauri-permissions`, `tauri-scope`, `tauri-plugin-permissions`, `tauri-http-headers`: capability and protocol details.
   - `tauri-lifecycle-security`, `tauri-ecosystem-security`: build, release, updater (P16) and dependencies.
   - `security-pen-testing`: the sync server, only against a local instance you start yourself.
   - `unsafe-checker`: only if you find `unsafe` or FFI. Non-test code had none on 2026-11-30.
   - `adversarial-reviewer`: to attack your own top findings before you report them.
   - `diagnosing-bugs`, `systematic-debugging`: when reproducing a suspected bug goes wrong.
   - The built-in `security-review`: on the code changed since P15.03's base (`git diff e43ebec..main`).
   - Don't use `threat-detection`, `incident-response`, `cloud-security`, `red-team` or `ai-security` (there is no telemetry, cloud, red-team engagement or AI model here). Don't use skills that question a person (`spec`, `plan-eng-review`).
6. Your first status message to the master has a `SKILLS LOADED:` list with the one-line takeaway for each skill. That's how the master checks that you read them.

### Phase 3: read the context, then plan
7. Read:
   - `CLAUDE.md`, the Hard rules.
   - `docs/ARCHITECTURE.md`: its security sections and ADR-0006 (the card iframe).
   - `docs/SYNC_PROTOCOL.md`: authentication.
   - `docs/orchestration/ORCHESTRATION.md`: §1 (who owns which paths; every finding needs an owner), §6 (the gates; G4 is security) and §10 (escalation).
   - `docs/orchestration/SKILLS.md`, the "Conflicts" section.
   - `docs/orchestration/RISKS.md`.
   - `docs/ANSWERS_FOR_OPEN_QUESTIONS.md`: the security answers, e.g. A-P11.04, A-P13.02, A-P13.08.
   - `docs/orchestration/reports/P15.03.md`, `FRAME-NO-REVEAL.md`, `PER-COMMAND-CAPS.md` and `SYNC-HARDEN.md`: what was already found and fixed.
   - `tools/gates/g04-security.sh` and `docs/contracts/ipc.md`.
8. Write the plan:
   - the surfaces, in the priority order below;
   - the method for each: a static read, a test in a scratch copy, or a local server;
   - which parts need a build or a test run, and so a quiet slot from the master;
   - what you won't cover.
   Send a short version to the master for PLAN-OK, then call `ExitPlanMode` for the owner's approval. Start Phase 4 only once you have both.

### Phase 4: research
Rules:
- **The repo is read-only for you.** The main checkout is the master's working tree: no edits, no `git pull`, checkout or stash, and no builds there.
- **Run things only in a scratch copy:** `git archive main | tar -x -C <dir>`, in your scratchpad, or under `/run/media/wobbblefoot/Cache/tmp/SECURITY-RESEARCH/` when the USB stick is mounted (the owner's rule for large temp files). Cargo target dirs stay on the laptop, because exFAT has no hard links.
- **Builds, test runs and fuzzing only inside a quiet slot the master grants.** Up to 10 agents share the machine.
- **Attack only what you start yourself on this machine.** Never scan or probe public servers, other hosts or GitHub.
- **Never print a secret's value.** Name the file:line and the kind of secret. A live secret in this public repo is Critical: message the master at once.
- **Prove each finding** with a failing test in the scratch copy, a minimal hostile input, or an exact code path with each claim labelled Fact or Inference. Anything unproven is `Possible`, never `Confirmed`.

Surfaces, in priority order (the paths are starting points):
1. **Untrusted card content from `.apkg` files:**
   - the card iframe sandbox and its CSP (`app/src-tauri/src/protocols/csp.rs`, ADR-0006);
   - the frame bridge (`app/src/card-frame/protocol.ts`, `runtime.ts`, `main.ts`, `CardFrame.tsx`);
   - the grading guard (A-P11.04, F4);
   - TTS (`app/src/card-frame/tts.ts`), MathJax, image-occlusion SVG and the media protocol.
2. **LaTeX generation:** `crates/core/src/latex/` (`process.rs`, `mod.rs`). Coordinate with LATEX-GEN-a (templates) through the master.
3. **Import of untrusted files:** `.apkg`, `.colpkg` and CSV (`crates/core/src/import_export/`). Look at zip bombs, entry and media names, opening an attacker's SQLite file (schema, triggers, views), and huge fields.
4. **Plugins and the custom scheduling script:**
   - `app/src/plugins/` (`host.ts`, `capabilities.ts`);
   - `app/src-tauri/src/protocols/plugin_store.rs`;
   - `app/src/features/study/custom-scheduling/`;
   - the e2e security specs `app/e2e/*.security.spec.ts`.
5. **IPC and capabilities:** `app/src-tauri/capabilities/`, the per-window permissions (PER-COMMAND-CAPS), deep links and file arguments.
6. **Local data:**
   - profiles and backups;
   - the data-folder migration (`app/src-tauri/src/profile/migrate.rs`: symlinks, races, permissions);
   - token storage (SYNC-KEYCHAIN).
7. **Sync, client and server:**
   - `crates/core/src/sync_client/`;
   - `crates/sync-server/`: authentication, lockout (F8, F9), rate limits, proxy trust, body limits, full-sync and media downloads;
   - `deploy/` (Docker).
8. **HTML shown outside the card frame:**
   - deck descriptions (`app/src/features/deck/markdown.tsx`);
   - editor paste (`app/src/features/editor/paste.ts`, `engine/html.ts`);
   - Browser cells.
9. **Supply chain and CI:**
   - `cargo deny`, `pnpm audit` and the lockfiles;
   - `.github/workflows/ci.yml`. The repo is public, so check triggers, token permissions, action pinning and caches.
   - The future signing and updater keys (P16.03–04).

**Codebase vulnerability sweep** (owner, 2026-11-30: "Also check for any like codebase vulnerabilities"). Run all of these, and report every result, clean ones included:
- **Dependency advisories:** `cargo deny check advisories`, and `pnpm -C app audit --prod`, then without `--prod` (mark dev-only hits as such).
- **Secrets:** `gitleaks git --redact` over the full history, plus the working tree.
- **Dangerous patterns in non-test code**, triaging every hit:
  - process spawning (`Command::new`);
  - `unsafe`;
  - SQL text built with `format!`;
  - path joins using names from archives, sync or deep links;
  - `innerHTML` and `dangerouslySetInnerHTML`;
  - `eval` and `new Function`;
  - `postMessage` and `message` listeners;
  - missing size limits on deserialisation;
  - `unwrap`/`expect` on untrusted input (a panic is a denial of service).
- **The built-in `security-review`** over the code changed since P15.03 (`e43ebec..main`).

**Starting leads** from a quick read-only sweep on 2026-11-30 by the side session that wrote this handoff. Verify them; don't trust them.
- **Clean at the time:**
  - `cargo deny check advisories`: ok;
  - `pnpm audit --prod`: no known vulnerabilities;
  - gitleaks over 1,778 commits: no leaks;
  - zip entry names are guarded (`import_export/package/reader.rs:189`: `enclosed_name` plus `is_safe_entry_name`; `package/media.rs:153`);
  - every `postMessage` receiver checks `event.source` (`CardFrame.tsx:205`, `PluginFrame.tsx:62`, `app/src/features/study/custom-scheduling/runner.ts:184`, `card-frame/main.ts:59`).
- **Lead A: LaTeX. Known, and a fix is in flight. Verify it; don't re-find it.**
  - On main, LaTeX is the only process spawn (`latex/process.rs:59`). It relies on `-no-shell-escape` plus a forbidden-command list ported from Anki (`latex/mod.rs:65–70`).
  - Blocklists in TeX can be bypassed (`\csname`, `^^5cinput`, `\@@input`, …), and main sets no engine-level file limits.
  - The master sent LATEX-GEN-a back for a security round on 2026-11-30 (LOG `CHANGES_REQUESTED round 1`). The plan is `docs/orchestration/plans/LATEX-GEN-a-R1.md`: containment with `openin_any=p`, `openout_any=p`, `shell_escape=f`, a bypass corpus, and the M1 gate before LATEX-GEN-UI. Since then (same day): MiKTeX, unknown distributions and Windows are refused outright (fail closed), the round is split into R1-a (containment) and R1-b, and every TeX fact in that plan is unverified because this machine has no TeX; follow-ups LATEX-WINDOWS and LATEX-SANDBOX are queued.
  - Your part: once that round merges, test the merged code against the plan's bypass forms and any others you know. Report gaps as findings against LATEX-GEN-a, not as a new discovery.
- **Lead B: SQL built with `format!`.** Eight non-test places build SQL text with `format!`, e.g. `sync-server/src/db.rs:283`, `sync_client/engine.rs:150`, `dbcheck/check.rs:923` and `stats/insights_tree.rs:574`. The ones checked pass values as parameters. Confirm the rest only interpolate constants.
- **Lead C: the card frame's CSP.** It allows `'unsafe-inline' 'unsafe-eval'` (`csp.rs:43`), by design for Anki card JavaScript, so the sandbox is the only barrier. Confirm that no capability or protocol is reachable from the frame's origin, and that the frame can't send data out (`connect-src`, the media protocol).
- **Lead D: pasted HTML.** It is parsed with `template.innerHTML` (`app/src/features/editor/engine/html.ts:168`), which is inert. Confirm what sanitises it before it is stored, and everywhere it is shown later.

### Phase 5: report to the master
1. Write the full report outside the repo, at `/run/media/wobbblefoot/Cache/tmp/SECURITY-RESEARCH/SECURITY_REPORT.md`, or in your scratchpad if the stick isn't mounted. Audit reports stay outside the repo (SKILLS.md, Conflicts); the master copies findings into `reports/` and `RISKS.md` without secrets.
2. SendMessage the master. First line: "Security research report ready: N findings (C critical, H high, M medium, L low)". Then the path, the Summary and the findings table.

Report layout, in this order (plain words first, details after):
1. **Summary** (≤ 8 lines, no jargon): what you checked, how many findings at each severity, the 3 things to fix first, and anything the owner must decide.
2. **Coverage:** for each surface, how you checked it (read, test, local run), or that you didn't and why.
3. **Findings table:** `ID | Severity | Confidence | New/Known | Area | Owner agent | One-line title`
   - **ID:** S-01, S-02, …
   - **Severity:**
     - Critical: remote or one-click code execution outside the sandbox, sync account takeover, or a leaked live secret.
     - High: a hostile card, deck or plugin escapes its sandbox or reads or writes local data; or a sync authentication bypass.
     - Medium: needs an unusual setting, local access or chaining; or a defence-in-depth gap with a plausible path.
     - Low: hardening.
     - Info.
   - **Confidence:** Confirmed (proved by a test or a run), Likely (code path read, not run), Possible (reasoning only).
   - **New/Known:** Known if it matches P15.03 F1–F11, a `RISKS.md` entry or an in-flight step; say which.
   - **Owner agent:** from the paths in ORCHESTRATION §1.
4. **One section per finding:**
   - What (plain words).
   - Where (file:line).
   - How an attacker uses it: a concrete scenario covering who, what input, and what they get.
   - Evidence: commands, outputs or the test, with each claim labelled Fact or Inference.
   - Fix: the specific change.
   - The test that proves the fix: it fails before and passes after.
   - Proposed step: ID `SEC-…`, owner, size S/M/L, depends on.
   - Hard rules or ADRs it touches.
5. **Checked and OK:** what you verified is safe, with the evidence, so nobody re-checks it.
6. **Proposed steps, ready to dispatch:** ID, owner, Do, Done when and Tests for each. The master pastes these into PROGRESS and ASSIGNMENTS.
7. **Questions for the owner:** only risk acceptance or product decisions (ORCHESTRATION §10), each with options and your recommendation.

Then stop. Fixes are the owning agents' steps, and the master dispatches them. Send a patch only if the master asks for one: built and tested in a scratch copy, and `git apply --check`-clean on main.
