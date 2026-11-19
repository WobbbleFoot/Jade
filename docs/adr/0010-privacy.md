# ADR-0010: Privacy

- Status: accepted
- Source: `docs/ARCHITECTURE.md` §4

## Context

Study data is personal.

## Decision

No telemetry by default. Crash reports are opt-in and scrubbed of card content. Sync is optional and self-hostable.

## Consequences

No analytics SDKs. Logs must not contain card content (review checklist item 7).
