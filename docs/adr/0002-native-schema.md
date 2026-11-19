# ADR-0002: Native schema mirrors Anki schema 18

- Status: accepted
- Source: `docs/ARCHITECTURE.md` §4

## Context

Import/export and parity debugging are easiest when our tables match Anki's exactly.

## Decision

The database mirrors Anki schema 18: same tables, columns, enums and `due`/`left`/`data` semantics. Differences: (a) config blobs (`notetypes.config`, `fields.config`, `templates.config`, `decks.common/kind`, `deck_config.config`, `config.val`) are JSON with camelCase keys instead of protobuf; (b) an extra `app_meta` key/value table holds our schema version and migration history; (c) deck names use `\x1f` as Anki does. Protobuf decoding lives only in `import_export`.

## Consequences

Import is mechanical, and parity bugs can be diffed with `sqlite3`. A JSON↔protobuf translation layer is needed at the import/export boundary.
