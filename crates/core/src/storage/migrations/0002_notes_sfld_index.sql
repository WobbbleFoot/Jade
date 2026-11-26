-- STORAGE-PERF: lets the browser's sort-field order (`ORDER BY n.sfld COLLATE unicase`) walk an
-- index instead of sorting every note. Anki's schema has no sfld index (it sorts in a temp
-- b-tree); this is an additive app-side index. The collation is registered on every connection
-- (storage/sqlite.rs) and by Anki, and the schema-11 export downgrade drops it.
CREATE INDEX IF NOT EXISTS ix_notes_sfld ON notes (sfld COLLATE unicase);
