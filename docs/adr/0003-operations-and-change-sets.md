# ADR-0003: Operations and change sets

- Status: accepted
- Source: `docs/ARCHITECTURE.md` §4

## Context

The UI must know precisely what changed after any mutation, and every mutation must be undoable and atomic.

## Decision

Every mutating core function is an operation that (1) runs inside one SQLite transaction via `col.transact(Op::…, |col| …)`, (2) records an undo entry, (3) returns `OpChanges { cards, notes, decks, tags, notetypes, config, deck_config, study_queues, browser_table, note_text, mtime }`. The UI maps `OpChanges` to TanStack Query invalidations; there is no other "something changed" channel.

## Consequences

Uniform undo/redo and cache invalidation. Every mutating op must return non-empty changes (enforced by gate G5).
