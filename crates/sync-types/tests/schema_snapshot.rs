//! JSON Schema snapshot of the sync protocol (P13.01): client and server share these types, and
//! any change to the wire format must show up as a diff of `schema/sync-v1.schema.json`.
//!
//! To accept an intended change: `UPDATE_SYNC_SCHEMA=1 cargo test -p athena-sync-types --test
//! schema_snapshot`, review the diff, and bump `PROTOCOL_VERSION` if an older peer can't read
//! the new shape (SYNC_PROTOCOL §2).

use std::path::PathBuf;

use athena_sync_types::PROTOCOL_VERSION;
use athena_sync_types::endpoints::endpoints;
use athena_sync_types::schema::{SNAPSHOT_PATH, protocol_schema};

fn snapshot_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(SNAPSHOT_PATH)
}

#[test]
fn protocol_schema_matches_committed_snapshot() {
    let actual = protocol_schema();
    let path = snapshot_path();
    if std::env::var_os("UPDATE_SYNC_SCHEMA").is_some() {
        let text = serde_json::to_string_pretty(&actual).unwrap() + "\n";
        std::fs::write(&path, text).unwrap();
        return;
    }
    let committed_text = std::fs::read_to_string(&path).unwrap_or_else(|err| {
        panic!(
            "missing snapshot {}: {err}; run with UPDATE_SYNC_SCHEMA=1",
            path.display()
        )
    });
    let committed: serde_json::Value = serde_json::from_str(&committed_text).unwrap();
    // Compare parsed values, so key order (serde_json's preserve_order feature) can't matter.
    assert!(
        actual == committed,
        "sync protocol schema changed.\n\
         If intended: UPDATE_SYNC_SCHEMA=1 cargo test -p athena-sync-types --test schema_snapshot,\n\
         review the diff, and bump PROTOCOL_VERSION if older peers can't read it.\n\
         actual:\n{}",
        serde_json::to_string_pretty(&actual).unwrap()
    );
}

#[test]
fn snapshot_records_current_protocol_version() {
    let committed: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(snapshot_path()).unwrap()).unwrap();
    assert_eq!(committed["protocol_version"], PROTOCOL_VERSION);
}

#[test]
fn every_endpoint_is_documented_in_sync_protocol() {
    // The spec and the code list the same endpoints (docs/SYNC_PROTOCOL.md §3–§5).
    let doc_path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../docs/SYNC_PROTOCOL.md");
    let doc = std::fs::read_to_string(doc_path).unwrap();
    for endpoint in endpoints() {
        let needle = format!("{} {}", endpoint.method.as_str(), endpoint.path);
        // The spec groups optional families with a wildcard, e.g. `POST /v1/auth/password-reset/*`.
        let wildcard = endpoint
            .path
            .rsplit_once('/')
            .map(|(parent, _)| format!("{} {parent}/*", endpoint.method.as_str()));
        let covered = doc.contains(&needle) || wildcard.is_some_and(|w| doc.contains(&w));
        assert!(covered, "SYNC_PROTOCOL.md doesn't mention `{needle}`");
    }
}
