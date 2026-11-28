-- P15.01b: the Browser sorts by sort field (Anki: n.sfld collate nocase). With this index a
-- paged search walks it and stops at LIMIT instead of sorting every note. Additive, app-side.
CREATE INDEX IF NOT EXISTS ix_notes_sfld_nocase ON notes (sfld COLLATE NOCASE);
