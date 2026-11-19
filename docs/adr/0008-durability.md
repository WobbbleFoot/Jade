# ADR-0008: Durability

- Status: accepted
- Source: `docs/ARCHITECTURE.md` §4

## Context

Users' review history is irreplaceable; a crash must not corrupt or lose it.

## Decision

SQLite WAL, `foreign_keys=ON` where applicable, `synchronous=NORMAL` during sessions and a `FULL` checkpoint on close/backup. Automatic backups follow Anki's policy (min 30 min apart; keep 12 daily / 10 weekly / 9 monthly) as `.colpkg`. A crash must never lose more than the last answered card.

## Consequences

Kill-during-write tests (gate G3, after P15.02). The backup policy matches Anki's.
