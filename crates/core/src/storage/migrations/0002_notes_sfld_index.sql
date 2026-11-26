-- STORAGE-PERF: lets the browser's sort-field order (`ORDER BY n.sfld COLLATE NOCASE`) walk an
-- index instead of sorting every note. Anki's schema has no sfld index (it sorts in a temp
-- b-tree); this is an additive app-side index. The collation is built into SQLite, so the index also opens in plain sqlite tools. It must match the
-- browser's ORDER BY collation exactly (Anki sorts the sort field COLLATE NOCASE).
CREATE INDEX IF NOT EXISTS ix_notes_sfld ON notes (sfld COLLATE NOCASE);
