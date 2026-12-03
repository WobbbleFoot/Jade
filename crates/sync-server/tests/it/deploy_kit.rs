//! Checks on the self-hosting kit in `deploy/` (P13.08). Docker itself is never run here.
#![allow(clippy::unwrap_used)]

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

use jade_sync_server::clock::ManualClock;
use jade_sync_server::{AppState, Config, serve};

fn deploy() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../deploy")
}

fn read(name: &str) -> String {
    std::fs::read_to_string(deploy().join(name)).unwrap()
}

fn scratch(name: &str) -> PathBuf {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("deploy-{name}"));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn dockerfile_is_multistage_nonroot_with_healthcheck() {
    let d = read("Dockerfile");
    assert!(d.matches("\nFROM ").count() + usize::from(d.starts_with("FROM ")) >= 2);
    assert!(d.contains("USER nonroot"));
    assert!(d.contains("HEALTHCHECK"));
    assert!(d.contains("--healthcheck"));
    assert!(d.contains("--locked"));
}

#[test]
fn compose_never_publishes_the_server_and_scopes_proxy_trust() {
    let c = read("docker-compose.yml");
    // Only caddy has `ports:`; the server uses `expose:`.
    assert_eq!(c.matches("ports:").count(), 1);
    assert!(c.contains("expose:"));
    assert!(c.contains("TRUST_PROXY: \"true\""));
    assert!(c.contains("TRUSTED_PROXIES:"));
    assert!(c.contains("service_healthy"));
    assert!(c.contains("SYNC_DOMAIN:?"), "domain must be required");
    assert!(c.contains("no-new-privileges"));
    assert!(c.contains("backup"));
    // No telemetry / analytics services.
    for bad in ["analytics", "sentry", "telemetry"] {
        assert!(!c.to_lowercase().contains(bad));
    }
}

#[test]
fn caddy_hides_metrics_and_proxies_to_the_server() {
    let c = read("Caddyfile");
    assert!(c.contains("{$SYNC_DOMAIN}"));
    assert!(c.contains("reverse_proxy server:8080"));
    assert!(c.contains("/metrics"));
}

/// The body of the top-level compose service `name`: the lines after `\n  name:\n` up to the
/// next non-blank line indented less than four spaces. Anchored on a whole line, so a nested key
/// with the same name (`depends_on:` then `server:`) never matches.
fn compose_service<'a>(compose: &'a str, name: &str) -> Option<&'a str> {
    let header = format!("\n  {name}:\n");
    let start = compose.find(&header)? + header.len();
    let body = &compose[start..];
    let mut end = 0;
    for line in body.split_inclusive('\n') {
        if !(line.trim().is_empty() || line.starts_with("    ")) {
            break;
        }
        end += line.len();
    }
    Some(&body[..end])
}

#[test]
fn compose_service_matches_the_top_level_service_not_a_depends_on_key() {
    // `caddy` comes first and names `server` under `depends_on`; the real server block has no
    // grace period, so a substring match on `  server:` would find caddy's instead.
    let c = concat!(
        "services:\n",
        "  caddy:\n",
        "    stop_grace_period: 40s\n",
        "    depends_on:\n",
        "      server:\n",
        "        condition: service_healthy\n",
        "\n",
        "  server:\n",
        "    image: x\n",
        "\n",
        "    restart: always\n",
        "  # next\n",
        "  other:\n",
        "    image: y\n",
    );
    let server = compose_service(c, "server").unwrap();
    assert_eq!(server, "    image: x\n\n    restart: always\n");
    let caddy = compose_service(c, "caddy").unwrap();
    assert!(caddy.contains("depends_on:") && caddy.contains("stop_grace_period: 40s"));
    assert!(!caddy.contains("image: x"));
    // Only a nested `server:` key: no top-level service of that name.
    let nested_only = "services:\n  caddy:\n    depends_on:\n      server:\n";
    assert_eq!(compose_service(nested_only, "server"), None);
}

/// `docker stop` sends SIGTERM and kills after the grace period (default 10 s). Compose stops
/// caddy first (it depends on the server): caddy lets proxied requests finish for up to 30 s,
/// then the server gets SIGTERM with no proxied clients left. Stopped on its own (`docker stop`
/// on the server, systemd), the server's shutdown can take up to 30 s past the last reply
/// (lingering close, SYNC_PROTOCOL §2). Both containers get 40 s (SYNC-SIGTERM).
#[test]
fn stop_grace_periods_cover_the_drain() {
    assert!(read("Dockerfile").contains("\nSTOPSIGNAL SIGTERM\n"));
    let packaged = std::fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packaging/sync-server/Dockerfile"),
    )
    .unwrap();
    assert!(
        packaged.contains("\nSTOPSIGNAL SIGTERM\n"),
        "packaging/sync-server/Dockerfile needs STOPSIGNAL SIGTERM too"
    );
    let c = read("docker-compose.yml");
    for name in ["server", "caddy"] {
        let svc = compose_service(&c, name).expect(name);
        assert!(
            svc.contains("stop_grace_period: 40s"),
            "{name} needs stop_grace_period: 40s"
        );
    }
    // The global options block is the first block in the file and starts with a bare `{`.
    let caddy: String = read("Caddyfile")
        .lines()
        .filter(|l| !l.trim_start().starts_with('#'))
        .collect::<Vec<_>>()
        .join("\n");
    let caddy = caddy.trim_start();
    assert!(
        caddy.starts_with("{\n")
            && caddy
                .split('}')
                .next()
                .unwrap()
                .contains("grace_period 30s"),
        "Caddyfile needs a global options block with grace_period 30s"
    );
}

#[test]
fn env_example_only_names_variables_the_server_or_compose_reads() {
    let known = [
        "SYNC_DOMAIN",
        "ACME_EMAIL",
        "ALLOW_REGISTRATION",
        "QUOTA_BYTES",
        "MAX_COLLECTION_BYTES",
        "MAX_CONCURRENT_MEDIA_UPLOADS",
        "AUTH_RATE_PER_MINUTE",
        "LOCKOUT_THRESHOLD",
        "RUST_LOG",
        "TRUSTED_PROXIES",
        "BACKUP_DIR",
        "BACKUP_KEEP",
        "MEDIA_STORE",
        "S3_ENDPOINT",
        "S3_BUCKET",
        "S3_REGION",
        "S3_ACCESS_KEY",
        "S3_SECRET_KEY",
    ];
    let env = read(".env.example");
    for line in env
        .lines()
        .filter(|l| !l.starts_with('#') && l.contains('='))
    {
        let key = line.split('=').next().unwrap();
        assert!(known.contains(&key), "unknown variable {key}");
        assert!(
            !line.contains(" #"),
            "inline comments leak into values: {line}"
        );
    }
    // The example must itself be a valid server configuration.
    let vars: std::collections::HashMap<String, String> = env
        .lines()
        .filter(|l| !l.starts_with('#'))
        .filter_map(|l| l.split_once('='))
        .map(|(k, v)| (k.to_owned(), v.to_owned()))
        .collect();
    let mut with_trust = vars.clone();
    with_trust.insert("TRUST_PROXY".into(), "true".into());
    Config::from_lookup(|k| with_trust.get(k).cloned()).unwrap();
}

#[test]
fn shell_scripts_parse_and_are_executable() {
    for name in ["backup.sh", "restore.sh"] {
        let path = deploy().join("scripts").join(name);
        // Unix permission bits do not exist on Windows; the syntax check below still runs there.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode();
            assert!(mode & 0o111 != 0, "{name} not executable");
        }
        let status = Command::new("sh").arg("-n").arg(&path).status().unwrap();
        assert!(status.success(), "{name} has a syntax error");
    }
}

fn have_sqlite3() -> bool {
    Command::new("sqlite3").arg("-version").output().is_ok()
}

#[test]
fn backup_then_restore_round_trips_wal_databases_and_media() {
    if !have_sqlite3() {
        eprintln!("sqlite3 CLI missing: backup round trip not run here");
        return;
    }
    let root = scratch("backup");
    let data = root.join("data");
    let out = root.join("out");
    std::fs::create_dir_all(data.join("users/1")).unwrap();
    std::fs::create_dir_all(data.join("media/ab")).unwrap();
    std::fs::create_dir_all(&out).unwrap();
    std::fs::write(data.join("media/ab/blob"), b"media bytes").unwrap();
    for rel in ["accounts.db", "users/1/collection.db"] {
        let db = rusqlite::Connection::open(data.join(rel)).unwrap();
        db.pragma_update(None, "journal_mode", "WAL").unwrap();
        db.execute_batch("CREATE TABLE t(x); INSERT INTO t VALUES ('hello');")
            .unwrap();
        // Keep the connection open so the data lives in the -wal file, not the main file.
        std::mem::forget(db);
    }
    let run = |script: &str, args: &[&str], env: &[(&str, &Path)]| {
        let mut cmd = Command::new("sh");
        cmd.arg(deploy().join("scripts").join(script)).args(args);
        for (k, v) in env {
            cmd.env(k, v);
        }
        let o = cmd.output().unwrap();
        assert!(
            o.status.success(),
            "{script}: {}",
            String::from_utf8_lossy(&o.stderr)
        );
    };
    run(
        "backup.sh",
        &[],
        &[("DATA_DIR", &data), ("BACKUP_OUT", &out)],
    );
    let archive = std::fs::read_dir(&out)
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| p.to_string_lossy().ends_with(".tar.gz"))
        .unwrap();

    let restored = root.join("restored");
    std::fs::create_dir_all(&restored).unwrap();
    run(
        "restore.sh",
        &[archive.to_str().unwrap()],
        &[("DATA_DIR", &restored)],
    );
    for rel in ["accounts.db", "users/1/collection.db"] {
        let db = rusqlite::Connection::open(restored.join(rel)).unwrap();
        let x: String = db.query_row("SELECT x FROM t", [], |r| r.get(0)).unwrap();
        assert_eq!(x, "hello", "{rel}");
    }
    assert_eq!(
        std::fs::read(restored.join("media/ab/blob")).unwrap(),
        b"media bytes"
    );
    // Restoring over existing data is refused.
    let o = Command::new("sh")
        .arg(deploy().join("scripts/restore.sh"))
        .arg(&archive)
        .env("DATA_DIR", &restored)
        .output()
        .unwrap();
    assert!(!o.status.success());
}

#[test]
fn backup_keeps_only_the_newest_archives() {
    if !have_sqlite3() {
        return;
    }
    let root = scratch("retention");
    let data = root.join("data");
    let out = root.join("out");
    std::fs::create_dir_all(&data).unwrap();
    std::fs::create_dir_all(&out).unwrap();
    for i in 0..3 {
        std::fs::write(out.join(format!("jade-2020010{i}T000000Z.tar.gz")), b"x").unwrap();
    }
    let o = Command::new("sh")
        .arg(deploy().join("scripts/backup.sh"))
        .env("DATA_DIR", &data)
        .env("BACKUP_OUT", &out)
        .env("BACKUP_KEEP", "2")
        .output()
        .unwrap();
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    assert_eq!(std::fs::read_dir(&out).unwrap().count(), 2);
}

#[tokio::test(flavor = "multi_thread")]
async fn healthcheck_flag_reports_server_state() {
    let dir = scratch("health");
    let state = AppState::new(
        Config::for_tests(dir.join("data")),
        Arc::new(ManualClock::new(1_700_000_000)),
    )
    .unwrap();
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let server = tokio::spawn(serve(state, listener, async {
        let _ = stopped.await;
    }));
    let check = |port: u16| {
        Command::new(env!("CARGO_BIN_EXE_jade-sync-server"))
            .arg("--healthcheck")
            .env("BIND_ADDR", format!("0.0.0.0:{port}"))
            .status()
            .unwrap()
            .success()
    };
    let port = addr.port();
    assert!(
        tokio::task::spawn_blocking(move || check(port))
            .await
            .unwrap()
    );
    let _ = stop.send(());
    server.await.unwrap().unwrap();
    // Nothing listens any more: unhealthy.
    assert!(
        !tokio::task::spawn_blocking(move || check(port))
            .await
            .unwrap()
    );
}

#[test]
fn minio_is_optional_and_off_by_default() {
    let c = read("docker-compose.yml");
    let svc = c.split("  minio:").nth(1).expect("minio service");
    let svc = svc.split("\n  # One-shot").next().unwrap();
    assert!(svc.contains("profiles: [minio]"));
    assert!(!svc.contains("ports:"), "MinIO must not be published");
    assert!(read("../docs/self-hosting.md").contains("MEDIA_STORE"));
}
