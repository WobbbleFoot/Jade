"""PERF-AUDIT prototype patches (throwaway; never merge). Usage, on a clean checkout of 2411bc8:
    python3 -I protos.py crates/core/src harness flags stmtcache rowsql rowcache guidmap gatherstream
then build with `cargo test --release -p athena-core --lib --features rusqlite/trace --no-run`.
Each edit asserts its anchor exists exactly once; prototypes are switched at run time by
ATHENA_PROTO=<comma-separated names> (unset = baseline)."""
import sys, pathlib

src = pathlib.Path(sys.argv[1])


def edit(rel, old, new, count=1):
    p = src / rel
    s = p.read_text()
    n = s.count(old)
    assert n == count, f"{rel}: anchor found {n}x: {old[:60]!r}"
    p.write_text(s.replace(old, new))


def stmtcache():
    edit("storage/sqlite.rs",
         '        db.pragma_update(None, "cache_size", CACHE_SIZE_KIB)?;\n',
         '        db.pragma_update(None, "cache_size", CACHE_SIZE_KIB)?;\n'
         '        if crate::probe_flag("stmtcache") {\n            db.set_prepared_statement_cache_capacity(128);\n        }\n')


def rowsql():
    for k in ["select", "insert", "update", "delete"]:
        edit("storage/rows.rs", f"    fn {k}_sql(self) -> String {{", f"    fn build_{k}_sql(self) -> String {{")
    edit("storage/rows.rs", "fn quoted(columns: &[&str]) -> Vec<String> {",
         """static ROW_SQL: std::sync::LazyLock<Vec<[String; 4]>> = std::sync::LazyLock::new(|| {
    Table::ALL
        .iter()
        .map(|t| [t.build_select_sql(), t.build_insert_sql(), t.build_update_sql(), t.build_delete_sql()])
        .collect()
});

impl Table {
    fn pick(self, i: usize) -> std::borrow::Cow<'static, str> {
        if crate::probe_flag("rowsql") {
            std::borrow::Cow::Borrowed(ROW_SQL[self as usize][i].as_str())
        } else {
            std::borrow::Cow::Owned(match i {
                0 => self.build_select_sql(),
                1 => self.build_insert_sql(),
                2 => self.build_update_sql(),
                _ => self.build_delete_sql(),
            })
        }
    }
    fn select_sql(self) -> std::borrow::Cow<'static, str> {
        self.pick(0)
    }
    fn insert_sql(self) -> std::borrow::Cow<'static, str> {
        self.pick(1)
    }
    fn update_sql(self) -> std::borrow::Cow<'static, str> {
        self.pick(2)
    }
    fn delete_sql(self) -> std::borrow::Cow<'static, str> {
        self.pick(3)
    }
}

fn quoted(columns: &[&str]) -> Vec<String> {""")
    # child rows: static per table
    edit("storage/notetype.rs", """        let columns = table
            .columns()
            .iter()
            .map(|c| format!("\\"{c}\\""))
            .collect::<Vec<_>>()
            .join(", ");
        let sql = format!(
            "SELECT {columns} FROM {} WHERE ntid = ?1 ORDER BY ord",
            table.name()
        );
        let width""", """        static CHILD_SQL: std::sync::LazyLock<[String; 2]> = std::sync::LazyLock::new(|| {
            [Table::Fields, Table::Templates].map(|table| {
                let columns = table
                    .columns()
                    .iter()
                    .map(|c| format!("\\"{c}\\""))
                    .collect::<Vec<_>>()
                    .join(", ");
                format!("SELECT {columns} FROM {} WHERE ntid = ?1 ORDER BY ord", table.name())
            })
        });
        let owned;
        let sql: &str = if crate::probe_flag("rowsql") {
            &CHILD_SQL[usize::from(table == Table::Templates)]
        } else {
            let columns = table
                .columns()
                .iter()
                .map(|c| format!("\\"{c}\\""))
                .collect::<Vec<_>>()
                .join(", ");
            owned = format!("SELECT {columns} FROM {} WHERE ntid = ?1 ORDER BY ord", table.name());
            &owned
        };
        let width""")


def rowcache():
    edit("storage/mod.rs", """    recorder: std::cell::RefCell<Option<Vec<RowChange>>>,
}""", """    recorder: std::cell::RefCell<Option<Vec<RowChange>>>,
    /// PERF-AUDIT prototype: read-through cache of small, rarely written tables.
    pub(crate) row_cache: std::cell::RefCell<std::collections::HashMap<(u8, i64, String), Option<rows::Row>>>,
    pub(crate) child_cache: std::cell::RefCell<std::collections::HashMap<(u8, i64), Vec<rows::Row>>>,
}""")
    edit("storage/sqlite.rs", """            recorder: std::cell::RefCell::new(None),
        })""", """            recorder: std::cell::RefCell::new(None),
            row_cache: Default::default(),
            child_cache: Default::default(),
        })""")
    edit("storage/sqlite.rs", """    pub(crate) fn rollback_trx(&self) -> Result<()> {
""", """    pub(crate) fn rollback_trx(&self) -> Result<()> {
        self.clear_row_caches();
""")
    edit("storage/rows.rs", """    pub(crate) fn get_row(&self, table: Table, key: &[Value]) -> Result<Option<Row>> {
        check_len(table, "key", key.len(), table.key_len())?;
        let width = table.columns().len();
        let mut stmt = self.db().prepare_cached(&table.select_sql())?;
        Ok(stmt
            .query_row(rusqlite::params_from_iter(key), |row| {
                (0..width).map(|i| row.get::<_, Value>(i)).collect()
            })
            .optional()?)
    }""", """    pub(crate) fn get_row(&self, table: Table, key: &[Value]) -> Result<Option<Row>> {
        check_len(table, "key", key.len(), table.key_len())?;
        let ck = cache_key(table, key);
        if let Some(ck) = &ck
            && let Some(hit) = self.row_cache.borrow().get(ck)
        {
            return Ok(hit.clone());
        }
        let width = table.columns().len();
        let mut stmt = self.db().prepare_cached(&table.select_sql())?;
        let row: Option<Row> = stmt
            .query_row(rusqlite::params_from_iter(key), |row| {
                (0..width).map(|i| row.get::<_, Value>(i)).collect()
            })
            .optional()?;
        if let Some(ck) = ck {
            self.row_cache.borrow_mut().insert(ck, row.clone());
        }
        Ok(row)
    }

    pub(crate) fn clear_row_caches(&self) {
        self.row_cache.borrow_mut().clear();
        self.child_cache.borrow_mut().clear();
    }

    fn invalidate_cached(&self, table: Table) {
        if cacheable(table) {
            let t = table as u8;
            self.row_cache.borrow_mut().retain(|k, _| k.0 != t);
        }
        if matches!(table, Table::Fields | Table::Templates) {
            self.child_cache.borrow_mut().clear();
        }
    }""")
    edit("storage/rows.rs", """        self.db()
            .prepare_cached(&sql)?
            .execute(rusqlite::params_from_iter(row))?;
        self.record(table, before.as_ref(), Some(row));""", """        self.invalidate_cached(table);
        self.db()
            .prepare_cached(&sql)?
            .execute(rusqlite::params_from_iter(row))?;
        self.record(table, before.as_ref(), Some(row));""")
    edit("storage/rows.rs", """        if before.is_some() {
            self.db()
                .prepare_cached(&table.delete_sql())?""", """        if before.is_some() {
            self.invalidate_cached(table);
            self.db()
                .prepare_cached(&table.delete_sql())?""")
    edit("storage/rows.rs", "fn check_len(table: Table, what: &str, got: usize, expected: usize) -> Result<()> {",
         """fn cacheable(table: Table) -> bool {
    matches!(
        table,
        Table::Col | Table::Config | Table::DeckConfig | Table::Decks | Table::Notetypes
    )
}

fn cache_key(table: Table, key: &[Value]) -> Option<(u8, i64, String)> {
    if !cacheable(table) || !crate::probe_flag("rowcache") {
        return None;
    }
    match key {
        [Value::Integer(i)] => Some((table as u8, *i, String::new())),
        [Value::Text(s)] => Some((table as u8, 0, s.clone())),
        _ => None,
    }
}

fn check_len(table: Table, what: &str, got: usize, expected: usize) -> Result<()> {""")
    edit("storage/notetype.rs", """    fn child_rows(&self, table: Table, ntid: NotetypeId) -> Result<Vec<Row>> {
""", """    fn child_rows(&self, table: Table, ntid: NotetypeId) -> Result<Vec<Row>> {
        if !crate::probe_flag("rowcache") {
            return self.child_rows_uncached(table, ntid);
        }
        let ck = (table as u8, ntid.0);
        if let Some(hit) = self.child_cache.borrow().get(&ck) {
            return Ok(hit.clone());
        }
        let rows = self.child_rows_uncached(table, ntid)?;
        self.child_cache.borrow_mut().insert(ck, rows.clone());
        Ok(rows)
    }

    fn child_rows_uncached(&self, table: Table, ntid: NotetypeId) -> Result<Vec<Row>> {
""")
    edit("storage/col.rs", """    ) -> Result<()> {
        self.db().execute(
            "UPDATE col SET usn = ?1, mod = ?2, scm = coalesce(?3, scm), ls = ?4 WHERE id = ?5",""",
         """    ) -> Result<()> {
        self.clear_row_caches();
        self.db().execute(
            "UPDATE col SET usn = ?1, mod = ?2, scm = coalesce(?3, scm), ls = ?4 WHERE id = ?5",""")


def harness():
    import shutil
    edit("storage/sqlite.rs", "    /// The raw connection, for the table files in `storage/`.",
         "    #[cfg(test)]\n    pub(crate) fn probe_db_mut(&mut self) -> &mut Connection {\n        &mut self.db\n    }\n\n"
         "    /// The raw connection, for the table files in `storage/`.")
    edit("lib.rs", "#[cfg(test)]\nmod tests {", "#[cfg(test)]\nmod probe_audit;\n\n#[cfg(test)]\nmod tests {")
    shutil.copy(pathlib.Path(__file__).parent / "probe_audit.rs.txt", src / "probe_audit.rs")


def flags():
    edit("lib.rs", "#[cfg(test)]\nmod probe_audit;", """#[cfg(test)]
mod probe_audit;

/// PERF-AUDIT prototype switch: `ATHENA_PROTO=stmtcache,rowsql,rowcache,guidmap`.
#[doc(hidden)]
pub fn probe_flag(name: &str) -> bool {
    static FLAGS: std::sync::LazyLock<String> =
        std::sync::LazyLock::new(|| std::env::var("ATHENA_PROTO").unwrap_or_default());
    FLAGS.split(',').any(|f| f == name)
}""")


def guidmap():
    edit("import_export/apkg/mod.rs", """    note_positions: HashMap<NoteId, i32>,
    log: ImportLog,
}""", """    note_positions: HashMap<NoteId, i32>,
    log: ImportLog,
    /// PERF-AUDIT prototype: Anki's `note_guid_map()`, loaded once.
    guids: HashMap<String, NoteId>,
}""")
    edit("import_export/apkg/mod.rs", """            log: ImportLog::default(),
            fixes: set.fixes.clone(),
        })""", """            log: ImportLog::default(),
            fixes: set.fixes.clone(),
            guids: if !crate::probe_flag("guidmap") {
                HashMap::new()
            } else {
                let mut stmt = col.storage.db().prepare("SELECT guid, id FROM notes")?;
                let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, NoteId(r.get(1)?))))?;
                rows.collect::<rusqlite::Result<HashMap<_, _>>>()?
            },
        })""")
    edit("import_export/apkg/mod.rs", "            match col.note_id_by_guid(&note.guid)? {",
         """            let found = if crate::probe_flag("guidmap") {
                self.guids.get(&note.guid).copied()
            } else {
                col.note_id_by_guid(&note.guid)?
            };
            match found {""")


def gatherstream():
    f = "scheduler/queue/gather.rs"
    edit(f, """    /// Takes due cards (already in order) while the review limits allow.
    fn take_due(&mut self, cards: Vec<GatheredCard>, ctx: &Context) {""", """    fn take_due_one(&mut self, card: GatheredCard, ctx: &Context) -> bool {
        if self.limits.root_limit_reached(LimitKind::Review) {
            return false;
        }
        let deck = card.deck_id;
        if !self.limits.limit_reached(deck, LimitKind::Review) && self.add_due_card(card, ctx) {
            self.limits
                .decrement_deck_and_parent_limits(deck, LimitKind::Review);
        }
        true
    }

    fn take_new_one(&mut self, card: GatheredCard, ctx: &Context, deck: Option<DeckId>) -> bool {
        if self.limits.root_limit_reached(LimitKind::New) {
            return false;
        }
        let card_deck = card.deck_id;
        if self.limits.limit_reached(card_deck, LimitKind::New) {
            return deck.is_none();
        }
        if self.add_new_card(card, ctx) {
            self.limits
                .decrement_deck_and_parent_limits(card_deck, LimitKind::New);
        }
        true
    }

    /// Takes due cards (already in order) while the review limits allow.
    fn take_due(&mut self, cards: Vec<GatheredCard>, ctx: &Context) {""")
    edit(f, """            if g.limits.root_limit_reached(LimitKind::Review) {
                break;
            }
            let mut cards = self.query_gathered(""", """            if g.limits.root_limit_reached(LimitKind::Review) {
                break;
            }
            if crate::probe_flag("gatherstream")
                && !matches!(
                    order,
                    ReviewCardOrder::RetrievabilityAscending
                        | ReviewCardOrder::RetrievabilityDescending
                        | ReviewCardOrder::RelativeOverdueness
                )
            {
                self.query_gathered_each(
                    "queue = ?2 AND due <= ?3",
                    &order_sql,
                    &ctx,
                    &[
                        Value::Integer(i64::from(queue as i8)),
                        Value::Integer(today),
                    ],
                    |card| g.take_due_one(card, &ctx),
                )?;
                continue;
            }
            let mut cards = self.query_gathered(""")
    edit(f, """                let cards = new_query(sorting, Some(deck))?;
                g.take_new(cards, &ctx, Some(deck));""", """                if crate::probe_flag("gatherstream") {
                    self.query_gathered_each(
                        "queue = 0 AND did = ?2",
                        &sorting.sql(),
                        &ctx,
                        &[Value::Integer(deck.0)],
                        |card| g.take_new_one(card, &ctx, Some(deck)),
                    )?;
                } else {
                    let cards = new_query(sorting, Some(deck))?;
                    g.take_new(cards, &ctx, Some(deck));
                }""")
    edit(f, """            if !g.limits.root_limit_reached(LimitKind::New) {
                let cards = new_query(sorting, None)?;
                g.take_new(cards, &ctx, None);
            }""", """            if !g.limits.root_limit_reached(LimitKind::New) {
                if crate::probe_flag("gatherstream") {
                    self.query_gathered_each("queue = 0", &sorting.sql(), &ctx, &[], |card| {
                        g.take_new_one(card, &ctx, None)
                    })?;
                } else {
                    let cards = new_query(sorting, None)?;
                    g.take_new(cards, &ctx, None);
                }
            }""")
    edit(f, """            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(cards)
    }
}""", """            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(cards)
    }

    /// PERF-AUDIT prototype: Anki's `for_each_*` streaming with early stop.
    fn query_gathered_each(
        &self,
        filter: &str,
        order: &str,
        ctx: &Context,
        args: &[Value],
        mut f: impl FnMut(GatheredCard) -> bool,
    ) -> Result<()> {
        let sql = format!(
            "SELECT {COLUMNS} FROM cards WHERE did IN (SELECT value FROM json_each(?1)) \\
             AND {filter} ORDER BY {order}"
        );
        let mut params = vec![Value::Text(ctx.active_json.clone())];
        params.extend_from_slice(args);
        let mut stmt = self.storage.db().prepare_cached(&sql)?;
        let mut rows = stmt.query(rusqlite::params_from_iter(params.iter()))?;
        while let Some(row) = rows.next()? {
            if !f(gathered_from_row(row)?) {
                break;
            }
        }
        Ok(())
    }
}""")


if __name__ == "__main__":
    for name in sys.argv[2:]:
        globals()[name]()
        print("applied", name)
