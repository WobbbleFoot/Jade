# ADR-0005: Deterministic fuzz

- Status: accepted
- Source: `docs/ARCHITECTURE.md` §4

## Context

Anki fuzzes review intervals with a seeded RNG; matching its intervals exactly requires the same seed, RNG and draw.

## Decision

Fuzz uses `StdRng::seed_from_u64(card_id + reps)` from `rand =0.9.4` (the version Anki 26.09.4 uses, see ADR-0011), drawing `random_range(0.0f32..1.0)`. A `FuzzMode::{On, Off}` switch turns it off in tests and in the parity harness, mirroring Anki's `ANKI_TEST_MODE`.

## Consequences

`rand` cannot be upgraded independently of Anki. Fuzz parity is covered by golden vectors.
