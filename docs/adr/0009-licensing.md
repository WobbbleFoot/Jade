# ADR-0009: Licensing

- Status: accepted
- Source: `docs/ARCHITECTURE.md` §4

## Context

We want to consult Anki's AGPL source and `.proto` definitions for interop and parity.

## Decision

Project licence: AGPL-3.0-or-later. Dependencies must be AGPL-compatible (`cargo deny` with `deny.toml`, plus a JS licence check in CI). No SF Pro / SF Symbols in the bundle.

## Consequences

Distribution must offer source. New dependencies need a licence check and a one-line justification in the commit.
