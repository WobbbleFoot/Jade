# ADR-0001: Core/UI split

- Status: accepted
- Source: `docs/ARCHITECTURE.md` §4

## Context

Anki's logic lives in a Rust library (rslib) with thin frontends; mixing scheduling or search logic into UI code makes it untestable and causes parity drift.

## Decision

All domain logic lives in `athena-core` (`crates/core`). Tauri commands are thin adapters that validate input, call the core and map errors. React holds no business rules: it may format values but never computes schedules, searches or renders card templates.

## Consequences

The core is testable headless and reusable by `athena-cli` and the sync server. UI features wait on core APIs, mitigated by mock IPC (P00.08). Reviews reject logic in `app/src` or in command bodies.
