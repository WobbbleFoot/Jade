# Notes — queues-search

_Hand-off notes for this agent's future runs. Written by the agent at the end of each dispatch; read at the start of the next. Keep under ~150 lines._

## Conventions
- P06.01: the AST lives in `search/parser.rs` (`Node`, `SearchNode`, `parse`). The writer is in `writer.rs` and the builder in `builder.rs`. The P06.02 SQL writer should match on `SearchNode`.

## Gotchas
- nom 8: `escaped(is_not(..), '\\', anychar)` needs `anychar::<&str, ParseError<'_>>` because of the custom error type.
- Quick gates take more than 2 minutes, so run them in the background.

## Ideas for later steps
