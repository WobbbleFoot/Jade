# ADR-0004: Time is injected

- Status: accepted
- Source: `docs/ARCHITECTURE.md` §4

## Context

Scheduling depends on the current time and day rollover; wall-clock reads make tests flaky and parity fixtures unreproducible.

## Decision

Core never reads the wall clock directly. It takes a `Clock` trait: `SystemClock` in production, a fixed or steppable clock in tests. `SystemTime::now`, `chrono::Utc::now` and `chrono::Local::now` are banned by `clippy.toml` outside `SystemClock`.

## Consequences

Scheduling tests are deterministic. Every API that needs time takes the clock from the `Collection`.
