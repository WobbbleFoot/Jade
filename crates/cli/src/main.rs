//! `athena-cli`: developer tool to create and inspect collections (P01.11).
//!
//! A thin adapter over `athena-core`: argument parsing and printing only.
//! Arguments are parsed by hand to avoid a new dependency for four subcommands.

use std::path::Path;
use std::process::ExitCode;
use std::sync::Arc;

use athena_core::Collection;
use athena_core::storage::QueryResult;
use athena_core::time::SystemClock;

const USAGE: &str = "usage:
  athena-cli new <path>                     create a new collection
  athena-cli info <path>                    schema version, crt and row counts per table
  athena-cli dump <path> <table> [--limit N] print the rows of a table
  athena-cli sql <path> \"<query>\"           run one read-only SQL statement";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match run(&args) {
        Ok(out) => {
            print!("{out}");
            ExitCode::SUCCESS
        }
        Err(msg) => {
            eprintln!("error: {msg}");
            ExitCode::FAILURE
        }
    }
}

fn run(args: &[String]) -> Result<String, String> {
    let strs: Vec<&str> = args.iter().map(String::as_str).collect();
    match strs.as_slice() {
        [] | ["-h" | "--help" | "help"] => Ok(format!("{USAGE}\n")),
        ["-V" | "--version"] => Ok(format!(
            "athena-cli {} (core {})\n",
            env!("CARGO_PKG_VERSION"),
            athena_core::CORE_VERSION
        )),
        ["new", path] => {
            if Path::new(path).exists() {
                return Err(format!("{path} already exists"));
            }
            open(path, true)?.close(false).map_err(err)?;
            Ok(format!("created {path}\n"))
        }
        ["info", path] => {
            let info = open(path, false)?.inspect_info().map_err(err)?;
            let mut out = format!(
                "schema version: {}\napp schema version: {}\ncrt: {}\n",
                info.schema_version, info.app_schema_version, info.crt.0
            );
            for (table, n) in info.table_counts {
                out.push_str(&format!("{table:<12} {n}\n"));
            }
            Ok(out)
        }
        ["dump", path, table, rest @ ..] => {
            let limit = match rest {
                [] => None,
                ["--limit", n] => Some(n.parse().map_err(|_| format!("bad limit: {n}"))?),
                _ => return Err(format!("unexpected arguments\n{USAGE}")),
            };
            let res = open(path, false)?.inspect_dump(table, limit).map_err(err)?;
            Ok(render(&res))
        }
        ["sql", path, query] => {
            let res = open(path, false)?.inspect_query(query, None).map_err(err)?;
            Ok(render(&res))
        }
        _ => Err(format!("unknown command\n{USAGE}")),
    }
}

fn open(path: &str, create: bool) -> Result<Collection, String> {
    if !create && !Path::new(path).is_file() {
        return Err(format!("{path}: no such collection"));
    }
    Collection::open(path, Arc::new(SystemClock)).map_err(err)
}

fn err(e: athena_core::AppError) -> String {
    e.to_string()
}

/// Tab-separated header and rows.
fn render(res: &QueryResult) -> String {
    let mut out = res.columns.join("\t");
    out.push('\n');
    for row in &res.rows {
        out.push_str(&row.join("\t"));
        out.push('\n');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn create_and_inspect_a_collection() {
        let dir = std::env::temp_dir().join(format!("athena-cli-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("c.anki2");
        let _ = std::fs::remove_file(&path);
        let p = path.to_str().unwrap();

        assert!(run(&s(&["new", p])).unwrap().contains("created"));
        assert!(run(&s(&["new", p])).is_err());

        let info = run(&s(&["info", p])).unwrap();
        assert!(info.contains("schema version: 18"));
        assert!(info.contains("crt: "));
        assert!(
            info.lines()
                .any(|l| l.starts_with("decks") && l.ends_with(" 1"))
        );

        let dump = run(&s(&["dump", p, "decks", "--limit", "1"])).unwrap();
        assert!(dump.starts_with("id\t"));
        assert_eq!(dump.lines().count(), 2);

        let out = run(&s(&["sql", p, "SELECT count(*) AS n FROM decks"])).unwrap();
        assert_eq!(out, "n\n1\n");
        assert!(run(&s(&["sql", p, "DELETE FROM decks"])).is_err());
        assert!(run(&s(&["dump", p, "nope"])).is_err());
        assert!(run(&s(&["info", "/nonexistent/x.anki2"])).is_err());
        assert!(run(&s(&["bogus"])).is_err());

        std::fs::remove_dir_all(&dir).unwrap();
    }
}
