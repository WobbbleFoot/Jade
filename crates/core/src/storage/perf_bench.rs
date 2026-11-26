//! STORAGE-PERF measurements (run on demand, not in the gates):
//! `cargo test -p athena-core --release perf_bench -- --ignored --nocapture`
//! Builds a 200k-card collection on disk and prints timings for the sort-field index and for
//! `mmap_size`/`cache_size` variants. Evidence: docs/orchestration/reports/assets/STORAGE-PERF/.

use std::time::Instant;

use super::SqliteStorage;
use super::migrations::MIGRATIONS;
use crate::time::TimestampMillis;

const N: i64 = 200_000;

fn build(path: &std::path::Path) {
    let s = SqliteStorage::open_file(path).unwrap();
    s.in_trx(|s| s.run_migrations(MIGRATIONS, TimestampMillis(0)))
        .unwrap();
    let db = s.db();
    db.execute_batch("BEGIN").unwrap();
    {
        let mut n = db
            .prepare("INSERT INTO notes VALUES (?1, ?2, 1, ?1, 0, ' t ', ?3, ?4, 0, 0, '')")
            .unwrap();
        let mut c = db
            .prepare(
                "INSERT INTO cards VALUES (?1, ?1, 1, 0, 0, 0, 2, 2, ?2, 10, 2500, 3, 0, 0, 0, 0, 0, '')",
            )
            .unwrap();
        let mut x: u64 = 0x9E37_79B9_7F4A_7C15;
        for i in 1..=N {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            let lead = if x.is_multiple_of(3) { "É" } else { "w" };
            let word = format!("{lead}{x:x} word{}", i % 97);
            let flds = format!("{word}\x1fanswer text for card {i}");
            n.execute(rusqlite::params![i, format!("g{i}"), flds, word])
                .unwrap();
            c.execute(rusqlite::params![i, i % 1000]).unwrap();
        }
    }
    db.execute_batch("COMMIT").unwrap();
    s.close().unwrap();
}

fn time<T>(label: &str, reps: u32, mut f: impl FnMut() -> T) {
    let mut v: Vec<f64> = (0..reps)
        .map(|_| {
            let t = Instant::now();
            std::hint::black_box(f());
            t.elapsed().as_secs_f64() * 1000.0
        })
        .collect();
    v.sort_by(|a, b| a.total_cmp(b));
    eprintln!(
        "{label:<62} median {:>8.1} ms  min {:>8.1} ms",
        v[v.len() / 2],
        v[0]
    );
}

fn load() -> String {
    std::fs::read_to_string("/proc/loadavg").unwrap_or_default()
}

#[test]
#[ignore = "manual benchmark"]
fn perf_bench_sfld_index_and_pragmas() {
    let dir = std::env::temp_dir().join(format!("athena-perf-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("c.db");
    build(&path);
    eprintln!("loadavg before: {}", load().trim());

    let s = SqliteStorage::open_file(&path).unwrap();
    let db = s.db();
    let full = "SELECT c.id FROM cards c JOIN notes n ON n.id = c.nid ORDER BY n.sfld COLLATE unicase, c.ord";
    let page = format!("{full} LIMIT 100");
    let run = |sql: &str| {
        let mut st = db.prepare(sql).unwrap();
        st.query_map([], |r| r.get::<_, i64>(0)).unwrap().count()
    };
    for (tag, idx) in [
        ("without ix_notes_sfld", false),
        ("with ix_notes_sfld", true),
    ] {
        db.execute_batch(if idx {
            "CREATE INDEX IF NOT EXISTS ix_notes_sfld ON notes (sfld COLLATE unicase)"
        } else {
            "DROP INDEX IF EXISTS ix_notes_sfld"
        })
        .unwrap();
        time(&format!("{tag}: full sorted browse (200k rows)"), 5, || {
            run(full)
        });
        time(&format!("{tag}: first page LIMIT 100"), 5, || run(&page));
    }
    drop(s);

    // Pragma variants, each on a fresh connection.
    let scan = "SELECT count(*), sum(ivl) FROM cards WHERE queue = 2";
    let notes = "SELECT count(*) FROM notes WHERE flds LIKE '%zzzz%'";
    for (tag, mmap, cache) in [
        ("baseline (mmap 0, cache 40MiB)", 0i64, -40 * 1024i64),
        ("mmap 256MiB", 256 << 20, -40 * 1024),
        ("mmap 256MiB + cache 100MiB", 256 << 20, -100 * 1024),
        ("mmap 0 + cache 100MiB", 0, -100 * 1024),
    ] {
        let s = SqliteStorage::open_file(&path).unwrap();
        s.db().pragma_update(None, "mmap_size", mmap).unwrap();
        s.db().pragma_update(None, "cache_size", cache).unwrap();
        let t = Instant::now();
        let _ = s.db().query_row(scan, [], |r| r.get::<_, i64>(0)).unwrap();
        eprintln!(
            "{tag:<62} first scan (cold conn) {:>8.1} ms",
            t.elapsed().as_secs_f64() * 1000.0
        );
        time(&format!("{tag}: warm cards scan"), 7, || {
            s.db().query_row(scan, [], |r| r.get::<_, i64>(0)).unwrap()
        });
        time(&format!("{tag}: notes LIKE scan"), 5, || {
            s.db().query_row(notes, [], |r| r.get::<_, i64>(0)).unwrap()
        });
        let mut st = s.db().prepare(full).unwrap();
        time(&format!("{tag}: sorted browse"), 3, || {
            st.query_map([], |r| r.get::<_, i64>(0)).unwrap().count()
        });
    }
    eprintln!("loadavg after: {}", load().trim());
    let _ = std::fs::remove_dir_all(&dir);
}
