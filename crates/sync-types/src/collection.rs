//! Collection sync messages (SYNC_PROTOCOL §4).
//!
//! Units: `scm` and `mod` are Unix **milliseconds** (as in the `col` table); row `mtime`s are Unix
//! seconds; `server_time` is Unix seconds.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::rows::{
    CardRow, ConfigRow, DeckConfigRow, DeckRow, MAX_CHUNK_ROWS, NoteRow, NotetypeRow, RevlogRow,
};

/// Largest client/server clock difference the client tolerates before refusing to sync, in
/// seconds. "Newer mtime wins" needs roughly agreeing clocks (SYNC_PROTOCOL §4.1).
pub const MAX_CLOCK_SKEW_SECS: i64 = 300;

/// Why a full sync is needed (SYNC_PROTOCOL §4.1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum FullSyncReason {
    /// `scm` differs: one side changed a notetype's structure or similar.
    SchemaChanged,
    /// The client has never synced with this server (`last_sync_usn == 0`) and the sides can't be
    /// merged.
    FirstSync,
    /// The last incremental sync ended with different counts on each side.
    SanityFailed,
    /// The server collection was replaced or reset since the client's last sync.
    ServerReset,
}

impl FullSyncReason {
    pub fn as_str(self) -> &'static str {
        match self {
            FullSyncReason::SchemaChanged => "schema_changed",
            FullSyncReason::FirstSync => "first_sync",
            FullSyncReason::SanityFailed => "sanity_failed",
            FullSyncReason::ServerReset => "server_reset",
        }
    }
}

/// `POST /v1/sync/meta` (SYNC_PROTOCOL §4.1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct MetaRequest {
    /// Free-form client identifier for logs, e.g. `"athena/0.1.0 (macos)"`.
    pub client_version: String,
    /// Schema modified time, Unix ms.
    pub scm: i64,
    /// Collection modified time, Unix ms.
    #[serde(rename = "mod")]
    pub modified: i64,
    /// The server usn at the end of the client's last successful sync; 0 = never synced.
    pub last_sync_usn: i32,
    /// The client collection has no cards.
    pub empty: bool,
    /// The client has rows or graves with `usn = -1`.
    pub pending_changes: bool,
    /// Ask for the server's whole-collection counts in [`MetaResponse::counts`] (the full-sync
    /// dialog shows what each side holds). Additive; absent means false.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub want_counts: bool,
}

/// Answer to [`MetaRequest`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct MetaResponse {
    pub server_usn: i32,
    /// Schema modified time, Unix ms.
    pub scm: i64,
    /// Collection modified time, Unix ms.
    #[serde(rename = "mod")]
    pub modified: i64,
    /// The server collection has no cards.
    pub empty: bool,
    /// Server wall clock, Unix seconds; the client aborts if it differs from its own clock by more
    /// than [`MAX_CLOCK_SKEW_SECS`].
    pub server_time: i64,
    pub decision: SyncDecision,
    /// The server's totals, only when [`MetaRequest::want_counts`] was set.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub counts: Option<SanityCounts>,
}

/// What the client must do next. Wire form: `{"kind": "incremental"}`,
/// `{"kind": "full_sync_required", "reason": "schema_changed"}`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SyncDecision {
    /// Neither side has changes; nothing to do.
    NoChanges,
    /// Run the incremental sync of §4.2.
    Incremental,
    /// One side must replace the other (§4.3). If exactly one side is `empty`, the other wins
    /// automatically; if both have content the user must choose.
    FullSyncRequired { reason: FullSyncReason },
}

/// Deletions (the `graves` table): ids of removed cards, notes and decks. Notetype and deck
/// config removals are schema changes and force a full sync, so they never appear here.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct Graves {
    pub cards: Vec<i64>,
    pub notes: Vec<i64>,
    pub decks: Vec<i64>,
}

impl Graves {
    pub fn is_empty(&self) -> bool {
        self.cards.is_empty() && self.notes.is_empty() && self.decks.is_empty()
    }

    /// Total number of ids.
    pub fn len(&self) -> usize {
        self.cards.len() + self.notes.len() + self.decks.len()
    }
}

/// `POST /v1/sync/start` (§4.2 step 1). Takes the user's sync lock and opens a session.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct StartRequest {
    pub last_sync_usn: i32,
}

/// Answer to [`StartRequest`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct StartResponse {
    /// Opaque session id; every later step of this sync sends it.
    pub session_id: String,
    /// Server graves with `usn > last_sync_usn`; the client applies them first.
    pub server_graves: Graves,
}

/// `POST /v1/sync/graves` (§4.2 step 2): the client's pending graves. May be sent several times
/// in one session (e.g. split into [`MAX_CHUNK_ROWS`]-sized pieces); applying graves is
/// idempotent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct GravesRequest {
    pub session_id: String,
    pub graves: Graves,
}

/// Small objects changed on one side (§4.2 step 3). Conflict rule: [`crate::conflict`].
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct SmallChanges {
    pub decks: Vec<DeckRow>,
    pub deck_configs: Vec<DeckConfigRow>,
    pub notetypes: Vec<NotetypeRow>,
    /// Tag names (tags are registered, never deleted, by sync).
    pub tags: Vec<String>,
    pub config: Vec<ConfigRow>,
}

impl SmallChanges {
    pub fn is_empty(&self) -> bool {
        self.decks.is_empty()
            && self.deck_configs.is_empty()
            && self.notetypes.is_empty()
            && self.tags.is_empty()
            && self.config.is_empty()
    }
}

/// `POST /v1/sync/small`: the client's small objects with `usn = -1`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct SmallRequest {
    pub session_id: String,
    pub changes: SmallChanges,
}

/// Answer to [`SmallRequest`]: the server's small objects with `usn > last_sync_usn`, as they
/// were *before* the client's changes were applied (the client resolves conflicts with the same
/// rule, so both sides converge).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct SmallResponse {
    pub changes: SmallChanges,
}

/// One chunk of large objects (§4.2 step 4), in either direction. `seq` starts at 0 and goes up
/// by one; the last chunk has `done = true` (it may be empty). Each list holds at most
/// [`MAX_CHUNK_ROWS`] rows.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct Chunk {
    pub seq: u32,
    pub done: bool,
    pub revlog: Vec<RevlogRow>,
    pub cards: Vec<CardRow>,
    pub notes: Vec<NoteRow>,
}

impl Chunk {
    /// Whether every table is within [`MAX_CHUNK_ROWS`].
    pub fn within_limits(&self) -> bool {
        self.revlog.len() <= MAX_CHUNK_ROWS
            && self.cards.len() <= MAX_CHUNK_ROWS
            && self.notes.len() <= MAX_CHUNK_ROWS
    }

    pub fn is_empty(&self) -> bool {
        self.revlog.is_empty() && self.cards.is_empty() && self.notes.is_empty()
    }
}

/// Query of `GET /v1/sync/chunk?session_id=…&seq=…`. Asking again for the same `seq` returns the
/// same chunk (retries are safe).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct ChunkQuery {
    pub session_id: String,
    pub seq: u32,
}

/// `POST /v1/sync/chunk`: one client chunk. Re-sending an already applied `seq` is a no-op;
/// skipping a `seq` is a `conflict` error.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct ChunkUpload {
    pub session_id: String,
    pub chunk: Chunk,
}

/// Card counts by queue, part of [`SanityCounts`].
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct QueueCounts {
    /// Queue 0.
    pub new: u64,
    /// Queue 1.
    pub learning: u64,
    /// Queue 2.
    pub review: u64,
    /// Queue 3.
    pub day_learning: u64,
    /// Queue 4.
    pub preview: u64,
    /// Queue -1.
    pub suspended: u64,
    /// Queue -2.
    pub sibling_buried: u64,
    /// Queue -3.
    pub manually_buried: u64,
}

/// Totals compared after both directions are applied (§4.2 step 5). All counts are whole-table
/// totals, independent of the current day.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct SanityCounts {
    pub cards: u64,
    pub notes: u64,
    pub revlog: u64,
    pub graves: u64,
    pub decks: u64,
    pub deck_configs: u64,
    pub notetypes: u64,
    pub tags: u64,
    pub queues: QueueCounts,
}

/// `POST /v1/sync/sanity`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct SanityRequest {
    pub session_id: String,
    pub counts: SanityCounts,
}

/// Answer to [`SanityRequest`]. On `mismatch` the server has already discarded the session and
/// marked the account `full_sync_required(sanity_failed)`; the client rolls back.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum SanityResponse {
    Ok,
    /// The server's counts, for the client's diagnostics log.
    Mismatch {
        server: SanityCounts,
    },
}

/// `POST /v1/sync/finish` (§4.2 step 6).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct FinishRequest {
    pub session_id: String,
}

/// Answer to [`FinishRequest`]: the client stamps its pending rows with `new_usn`, sets
/// `last_sync_usn = new_usn` and `mod`, then commits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct FinishResponse {
    pub new_usn: i32,
    /// Collection modified time after the sync, Unix ms.
    #[serde(rename = "mod")]
    pub modified: i64,
}

/// `POST /v1/sync/abort`: the client gives up; the server discards the session and releases the
/// lock. Unknown sessions are ignored (abort is idempotent).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct AbortRequest {
    pub session_id: String,
}

/// Answer to `POST /v1/sync/upload` (§4.3): the server's state after replacing its collection.
/// The client sets `last_sync_usn = server_usn` and marks all its rows as synced.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct FullUploadResponse {
    pub server_usn: i32,
    /// Schema modified time, Unix ms.
    pub scm: i64,
    /// Collection modified time, Unix ms.
    #[serde(rename = "mod")]
    pub modified: i64,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn decision_wire_shapes() {
        // SYNC_PROTOCOL §4.1: no_changes | incremental | full_sync_required { reason }.
        assert_eq!(
            serde_json::to_value(SyncDecision::NoChanges).unwrap(),
            json!({"kind": "no_changes"})
        );
        assert_eq!(
            serde_json::to_value(SyncDecision::Incremental).unwrap(),
            json!({"kind": "incremental"})
        );
        for (reason, name) in [
            (FullSyncReason::SchemaChanged, "schema_changed"),
            (FullSyncReason::FirstSync, "first_sync"),
            (FullSyncReason::SanityFailed, "sanity_failed"),
            (FullSyncReason::ServerReset, "server_reset"),
        ] {
            let value = serde_json::to_value(SyncDecision::FullSyncRequired { reason }).unwrap();
            assert_eq!(value, json!({"kind": "full_sync_required", "reason": name}));
            assert_eq!(reason.as_str(), name);
        }
    }

    #[test]
    fn meta_uses_mod_on_the_wire() {
        let request = MetaRequest {
            client_version: "athena/0.1.0".into(),
            scm: 1,
            modified: 2,
            last_sync_usn: 3,
            empty: false,
            pending_changes: true,
            want_counts: false,
        };
        assert_eq!(
            serde_json::to_value(&request).unwrap(),
            json!({
                "client_version": "athena/0.1.0",
                "scm": 1,
                "mod": 2,
                "last_sync_usn": 3,
                "empty": false,
                "pending_changes": true
            })
        );
        let response: MetaResponse = serde_json::from_value(json!({
            "server_usn": 9, "scm": 1, "mod": 5, "empty": true, "server_time": 1700000000,
            "decision": {"kind": "full_sync_required", "reason": "first_sync"}
        }))
        .unwrap();
        assert_eq!(response.modified, 5);
        assert_eq!(
            response.decision,
            SyncDecision::FullSyncRequired {
                reason: FullSyncReason::FirstSync
            }
        );
    }

    #[test]
    fn unknown_fields_are_ignored_for_forward_compatibility() {
        // SYNC_PROTOCOL §2: additive fields don't need a protocol bump.
        let request: StartRequest =
            serde_json::from_value(json!({"last_sync_usn": 4, "future_field": [1, 2]})).unwrap();
        assert_eq!(request.last_sync_usn, 4);
    }

    #[test]
    fn sanity_response_shapes() {
        assert_eq!(
            serde_json::to_value(SanityResponse::Ok).unwrap(),
            json!({"status": "ok"})
        );
        let mismatch = SanityResponse::Mismatch {
            server: SanityCounts {
                cards: 2,
                ..SanityCounts::default()
            },
        };
        let value = serde_json::to_value(mismatch).unwrap();
        assert_eq!(value["status"], "mismatch");
        assert_eq!(value["server"]["cards"], 2);
        assert_eq!(value["server"]["queues"]["manually_buried"], 0);
        assert_eq!(
            serde_json::from_value::<SanityResponse>(value).unwrap(),
            mismatch
        );
    }

    #[test]
    fn chunk_limits() {
        // SYNC_PROTOCOL §4.2 step 4: ≤ 500 rows per table per chunk.
        let row = crate::NoteRow {
            id: 1,
            guid: String::new(),
            notetype_id: 1,
            mtime: 0,
            usn: -1,
            tags: vec![],
            fields: vec![],
        };
        let mut chunk = Chunk {
            seq: 0,
            done: true,
            ..Chunk::default()
        };
        assert!(chunk.is_empty() && chunk.within_limits());
        chunk.notes = vec![row; MAX_CHUNK_ROWS];
        assert!(chunk.within_limits());
        chunk.notes.push(chunk.notes[0].clone());
        assert!(!chunk.within_limits());
    }

    #[test]
    fn graves_helpers() {
        let mut graves = Graves::default();
        assert!(graves.is_empty());
        graves.cards.push(1);
        graves.decks.extend([2, 3]);
        assert_eq!(graves.len(), 3);
        assert_eq!(
            serde_json::to_value(&graves).unwrap(),
            json!({"cards": [1], "notes": [], "decks": [2, 3]})
        );
    }

    #[test]
    fn small_changes_empty() {
        let mut changes = SmallChanges::default();
        assert!(changes.is_empty());
        changes.tags.push("x".into());
        assert!(!changes.is_empty());
    }
}
