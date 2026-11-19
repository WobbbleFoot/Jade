# ADR-0007: Concurrency

- Status: accepted
- Source: `docs/ARCHITECTURE.md` §4

## Context

SQLite allows one writer, and long jobs must not freeze the UI.

## Decision

One open `Collection` per profile, held in `Mutex<Option<Collection>>` in Tauri state. Long jobs (import, export, FSRS optimise, check DB, check media, sync) run on `spawn_blocking` with progress events and cooperative cancellation.

## Consequences

Simple locking model. Long jobs must poll a cancellation token and report progress.
