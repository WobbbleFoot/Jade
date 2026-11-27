# Startup bundle research prompt (2026-11-30)

Prompt for an external research agent, written by the master at the owner's request. Its findings feed SIZE-2 (`bundle-size-plan.md`).

---

You are a senior frontend performance engineer. Research and propose ways to make **Athena** start faster, by shrinking and restructuring the JavaScript that loads at startup. Speed comes first: optimise for the time until the first screen is usable. Byte count is the measure we gate on, but it is not the goal in itself. Ideate broadly, then rank your ideas.

## The app

- Athena is a desktop spaced-repetition app (an Anki-compatible flashcard app) built with Tauri 2.
- It uses a Rust core and a React UI inside the system webview: WKWebView on macOS, WebView2 on Windows, WebKitGTK on Linux.
- There is no network at startup; every asset comes from local disk through Tauri's custom protocol. Parse and compile time and main-thread work matter more than transfer size.
- First screen: an app frame (sidebar plus toolbar) and the "Today" screen: a greeting, a due-cards summary with a "Study All" button, a 12-week heatmap and a deck tree.
- Data arrives over Tauri IPC through generated TypeScript bindings (tauri-specta) and TanStack Query.

## Stack and versions

- React 19.3 with the React Compiler (babel-plugin-react-compiler 1.0).
- Vite 8 (Rolldown) and @vitejs/plugin-react 6.
- Tailwind 4.3 via @tailwindcss/vite.
- @base-ui/react 1.9.0. Base UI is required for accessibility and can't be replaced wholesale.
- motion 14 (Framer Motion). We already use LazyMotion with a lazily loaded features chunk.
- @tanstack/react-query 5.107.
- lucide-react 1.76.
- @tauri-apps/api 2.12.
- Lazy-loaded already: Tiptap 3.34 (rich-text editor), CodeMirror 6 (template code editor), d3-shape (charts).

## Current numbers (production build)

- Startup: 688 KB minified. This counts the entry chunk, every chunk it imports statically, and the CSS linked from index.html.
- Total JS: 2.11 MB.
- Targets the owner has set: startup ≤ 330 KB and total ≤ 1.85 MB.

Startup chunks:

- `main.js`, 604 KB:
  - react-dom ~203 KB
  - @base-ui/react ~188 KB
  - our design primitives ~61 KB
  - TanStack query-core ~31 KB
  - app frame ~24 KB
  - small feature glue
- `bindings.js`, 152 KB, also loaded statically. Despite its name, the bundler grouped these modules there:
  - @base-ui/react ~64 KB
  - framer-motion ~13 KB
  - design primitives ~11 KB
  - theme ~10 KB
- `is-svg-component.js` 31 KB, `window.js` 13 KB, plus small runtime chunks.

Largest lazy chunks:

- CodeMirror: 420 KB, including a 77 KB JavaScript grammar we plan to drop.
- Tiptap/ProseMirror editor: 338 KB.
- charts: 69 KB.

## Hard constraints

- Accessibility to WCAG 2.2 AA, using Base UI primitives for menus, dialogs, popovers, tooltips and selects.
- Design tokens only. Animations use Motion springs on transform/opacity and honour Reduce Motion.
- Card HTML runs only in a sandboxed iframe.
- Any new dependency must be AGPL-compatible and justified.
- No CDN or network loading at runtime; the app must work offline.
- A strict CSP, so no inline scripts and no eval.
- All three platform webviews must work. Note the WebKitGTK and WKWebView quirks, such as modulepreload support and code caching.

## What I want from you

1. **Diagnosis.** Explain why Base UI and react-dom dominate. Point out likely causes, such as:
   - barrel imports;
   - a shared primitives module that pulls in every component;
   - Rolldown's chunk grouping putting lazy-only code into a statically imported chunk;
   - Motion being imported eagerly somewhere.

   Say how to confirm each one, with tools (sourcemap attribution, rolldown-plugin-visualizer or similar) and with specific checks.
2. **An idea list.** At least 15 ideas across:
   - **Code splitting:** route-level and component-level `React.lazy`, splitting the primitives barrel per component, Rolldown `advancedChunks` / `manualChunks` strategy.
   - **Render strategy:** an instant static shell or skeleton in index.html (pre-rendered HTML/CSS for the frame), deferring hydration of non-visible parts, idle-time preloading of likely next screens.
   - **Runtime:**
     - whether Preact/compat, or a lighter React build, is realistic with Base UI and the React Compiler;
     - the cost of the React Compiler on bundle size;
     - TanStack Query alternatives for startup only.
   - **Tauri-specific:**
     - serving assets with long-lived bytecode or code caching in each webview;
     - `modulepreload` behaviour;
     - showing the window only after first paint;
     - doing the first IPC data fetch in Rust before the window shows.
   - **Measurement:**
     - time-to-first-paint and time-to-interactive in each webview;
     - a CI budget on time, not only bytes.
3. **For each idea:** expected startup saving (in KB and ms, rough ranges are fine), effort (S/M/L), risk, and any effect on accessibility, design fidelity or cross-platform behaviour.
4. **A ranked plan:** the shortest sequence of changes that most likely reaches ≤ 330 KB and a fast first paint. Mark which steps are safe as quick wins and which need a prototype first.
5. **Pitfalls:** what commonly breaks, for example:
   - Suspense flashes;
   - focus or a11y regressions from lazy dialogs;
   - CSS ordering with lazy Tailwind chunks;
   - Rolldown chunking surprises;
   - React Compiler interactions.

Cite sources (docs, issues, benchmarks) where you rely on them, and say when something is your estimate rather than measured. Output a concise report, at most ~2 pages, with tables for the idea list and the plan.

## If you can read the repo

- `app/vite.config.ts`
- `app/src/main.tsx`, `app/src/App.tsx`, `app/src/app-frame/`
- `app/src/design/primitives/`
- `tools/gates/bundle_budget.py`: the startup measurement.
- `tools/gates/bundle_attrib.py`: sourcemap attribution. Build with `vite build --sourcemap` first.
- `docs/orchestration/notes/bundle-size-plan.md`: the existing plan.
- `docs/DESIGN_SYSTEM.md` and `docs/ARCHITECTURE.md` (performance budgets).
