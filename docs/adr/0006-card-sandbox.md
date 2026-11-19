# ADR-0006: Card sandbox

- Status: accepted
- Source: `docs/ARCHITECTURE.md` §4

## Context

Card templates contain arbitrary user and shared-deck HTML/JS. It must never reach the app's privileged context or IPC.

## Decision

Card HTML/CSS/JS runs only inside an `<iframe sandbox="allow-scripts">` (no `allow-same-origin`) loaded from the `athena-card://` custom protocol with a strict CSP. Media is served from `athena-media://` (read-only, collection media folder only, path-traversal checked). The frame talks to the app only through a versioned `postMessage` protocol (`ready`, `resize`, `typeAnswer`, `audio:*`, `link:open`) validated with a schema. The main window has its own strict CSP and minimal Tauri capabilities.

## Consequences

Card HTML is never injected into the app DOM. Isolation is tested by gate G4 and reviewed in P15.03.
