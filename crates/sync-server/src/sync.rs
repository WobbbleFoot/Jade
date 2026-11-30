//! Incremental collection sync (SYNC_PROTOCOL §4.1–§4.2).
//!
//! Each user's collection is a SQLite file opened with `athena-core`; the server applies changes
//! with the same engine the client uses (`athena_core::sync_client::engine`).
//!
//! A session is one OS thread that owns the user's [`Collection`] and runs the whole sync inside
//! one `col.transact(Op::SkipUndo, …)`. HTTP handlers send it commands over a channel. `finish`
//! returns `Ok` (commit); `abort`, an error, a sanity mismatch, an idle timeout or a dropped
//! handle return `Err` (rollback), so a failure before `finish` leaves the server unchanged.
//! One session per user at a time (the per-user lock).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use athena_core::collection::CollectionBuilder;
use athena_core::sync_client::engine::{ApplyContext, Changed, ChangedIds};
use athena_core::{AppError, AppErrorKind, Collection, Op};
use athena_sync_types::conflict::Side;
use athena_sync_types::{
    AbortRequest, ApiError, Chunk, ChunkQuery, ChunkUpload, Empty, ErrorKind, FinishRequest,
    FinishResponse, FullSyncReason, Graves, GravesRequest, MetaRequest, MetaResponse, SanityCounts,
    SanityRequest, SanityResponse, SmallChanges, SmallRequest, SmallResponse, StartRequest,
    StartResponse, SyncDecision,
};
use axum::body::Bytes;
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use tokio::sync::oneshot;

use crate::accounts::COLLECTION_FILE;
use crate::app::{AppState, AuthUser};
use crate::password;
use crate::wire::{ServerError, Wire, decode_body};

/// A session with no request for this long is rolled back and its lock released.
pub const SESSION_IDLE_TIMEOUT: Duration = Duration::from_secs(5 * 60);

/// Longest `abort` waits for the session thread to release the collection lock.
pub const ABORT_WAIT: Duration = Duration::from_secs(10);

/// Marker file: the last sync failed its sanity check; the next meta demands a full sync.
pub const SANITY_FAILED_MARKER: &str = "full_sync_required";

type Result<T> = std::result::Result<T, ServerError>;
type Reply<T> = oneshot::Sender<Result<T>>;

enum Cmd {
    Graves(Graves, Reply<Empty>),
    Small(SmallChanges, Reply<SmallResponse>),
    GetChunk(u32, Reply<Chunk>),
    PutChunk(Chunk, Reply<Empty>),
    Sanity(SanityCounts, Reply<SanityResponse>),
    Finish(Reply<FinishResponse>),
}

struct Handle {
    session_id: String,
    tx: mpsc::Sender<Cmd>,
}

/// Open sessions by user id.
#[derive(Default)]
pub struct Sessions {
    by_user: Mutex<HashMap<i64, Handle>>,
    /// Per-user collection file lock: held by a session thread for its whole life, by meta while
    /// it reads, and by full sync / account deletion ([`Sessions::exclusive`]).
    files: Mutex<HashMap<i64, Arc<tokio::sync::Mutex<()>>>>,
}

/// Exclusive access to a user's collection files.
pub type FileGuard = tokio::sync::OwnedMutexGuard<()>;

impl std::fmt::Debug for Sessions {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let open = self.by_user.lock().map_or(0, |m| m.len());
        f.debug_struct("Sessions").field("open", &open).finish()
    }
}

fn conflict(message: &str) -> ServerError {
    ServerError::new(ErrorKind::Conflict, message)
}

fn full_sync(reason: FullSyncReason, message: &str) -> ServerError {
    ServerError {
        status: StatusCode::CONFLICT,
        error: ApiError::full_sync_required(reason, message),
        retry_after: None,
    }
}

/// Core errors as protocol errors. Never includes card content: core messages name ids only.
fn from_core(err: AppError) -> ServerError {
    match err.kind {
        AppErrorKind::SyncConflict => full_sync(FullSyncReason::SchemaChanged, "schema differs"),
        // A-Q6 range errors name the object and field only (never content): safe to show.
        AppErrorKind::InvalidInput if err.message.starts_with("sync data contains a ") => {
            ServerError::invalid(&err.message)
        }
        AppErrorKind::InvalidInput => ServerError::invalid("invalid sync data"),
        _ => ServerError::internal(err),
    }
}

impl Sessions {
    fn sender(&self, user: i64, session_id: &str) -> Result<mpsc::Sender<Cmd>> {
        let map = self
            .by_user
            .lock()
            .map_err(|_| ServerError::internal("lock"))?;
        match map.get(&user) {
            Some(h) if h.session_id == session_id => Ok(h.tx.clone()),
            _ => Err(conflict("unknown or expired sync session")),
        }
    }

    /// Returns whether a session was removed.
    fn remove(&self, user: i64, session_id: &str) -> bool {
        if let Ok(mut map) = self.by_user.lock()
            && map.get(&user).is_some_and(|h| h.session_id == session_id)
        {
            // Dropping the sender ends the session thread, which rolls back.
            map.remove(&user);
            return true;
        }
        false
    }

    /// Ends the session and waits (at most `wait`) for its thread to roll back and release the
    /// file lock, so the client may start a new session as soon as this returns. `false` when
    /// the lock was still held after `wait`; the session is gone either way and the rollback
    /// carries on, so a too-early `start` gets the normal 409.
    pub async fn abort(&self, user: i64, session_id: &str, wait: Duration) -> bool {
        if !self.remove(user, session_id) {
            return true;
        }
        self.released(user, wait).await
    }

    /// Waits (at most `wait`) until the session thread has closed the collection and dropped
    /// the file lock.
    async fn released(&self, user: i64, wait: Duration) -> bool {
        let lock = self.file_lock(user);
        tokio::time::timeout(wait, lock.lock_owned()).await.is_ok()
    }

    fn file_lock(&self, user: i64) -> Arc<tokio::sync::Mutex<()>> {
        match self.files.lock() {
            Ok(mut map) => map.entry(user).or_default().clone(),
            // A poisoned map still hands out a lock; it just isn't shared.
            Err(_) => Arc::default(),
        }
    }

    /// The file lock if nobody holds it, else 409.
    fn try_files(&self, user: i64) -> Result<FileGuard> {
        self.file_lock(user)
            .try_lock_owned()
            .map_err(|_| conflict("a sync is already running for this account"))
    }

    /// Aborts `user`'s running session (rolling it back) and waits until its thread has closed
    /// the collection; new sessions are refused while the guard lives. For full sync and
    /// account deletion.
    pub async fn exclusive(&self, user: i64) -> FileGuard {
        if let Ok(mut map) = self.by_user.lock() {
            // Dropping the sender makes the session thread roll back and exit.
            map.remove(&user);
        }
        self.file_lock(user).lock_owned().await
    }

    async fn call<T: Send + 'static>(
        &self,
        user: i64,
        session_id: &str,
        make: impl FnOnce(Reply<T>) -> Cmd,
    ) -> Result<T> {
        let tx = self.sender(user, session_id)?;
        let (reply, rx) = oneshot::channel();
        if tx.send(make(reply)).is_err() {
            self.remove(user, session_id);
            return Err(conflict("sync session expired"));
        }
        let result = rx
            .await
            .unwrap_or_else(|_| Err(conflict("sync session ended")));
        if result.is_err() {
            // Any error ends the session (the thread has rolled back). The thread drops the
            // file lock a moment after replying, so wait for it: a client that restarts right
            // after this error must not get a 409 from the still-held lock.
            if self.remove(user, session_id) {
                self.released(user, ABORT_WAIT).await;
            }
        }
        result
    }
}

fn collection_path(state: &AppState, user: i64) -> PathBuf {
    state.user_dir(user).join(COLLECTION_FILE)
}

fn open_collection(path: &Path) -> std::result::Result<Collection, AppError> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    CollectionBuilder::new(path).build()
}

/// `POST /v1/sync/meta`.
pub async fn meta(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Wire<MetaResponse>> {
    let req: MetaRequest = decode_body(&headers, &body, state.config.max_sync_body_bytes)?;
    let guard = state.sessions.try_files(user)?;
    let path = collection_path(&state, user);
    let marker = state.user_dir(user).join(SANITY_FAILED_MARKER);
    let want_counts = req.want_counts;
    let (meta, counts) = tokio::task::spawn_blocking(move || {
        let result = open_collection(&path).and_then(|col| {
            let counts = if want_counts {
                Some(col.sync_sanity_counts()?)
            } else {
                None
            };
            Ok((col.sync_meta()?, counts))
        });
        drop(guard);
        result
    })
    .await?
    .map_err(from_core)?;
    let decision = if marker.exists() {
        SyncDecision::FullSyncRequired {
            reason: FullSyncReason::SanityFailed,
        }
    } else if req.last_sync_usn >= meta.usn.max(1) && req.last_sync_usn != 0 {
        SyncDecision::FullSyncRequired {
            reason: FullSyncReason::ServerReset,
        }
    } else if req.last_sync_usn == 0 {
        if req.empty && meta.empty {
            SyncDecision::NoChanges
        } else {
            SyncDecision::FullSyncRequired {
                reason: FullSyncReason::FirstSync,
            }
        }
    } else if req.scm != meta.schema_modified {
        SyncDecision::FullSyncRequired {
            reason: FullSyncReason::SchemaChanged,
        }
    } else if !req.pending_changes && req.modified == meta.modified {
        SyncDecision::NoChanges
    } else {
        SyncDecision::Incremental
    };
    Ok(Wire(MetaResponse {
        server_usn: meta.usn,
        scm: meta.schema_modified,
        modified: meta.modified,
        empty: meta.empty,
        server_time: state.now(),
        decision,
        counts,
    }))
}

/// `POST /v1/sync/start`: takes the user's lock and opens a session.
pub async fn start(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Wire<StartResponse>> {
    let req: StartRequest = decode_body(&headers, &body, state.config.max_sync_body_bytes)?;
    if req.last_sync_usn <= 0 {
        return Err(full_sync(
            FullSyncReason::FirstSync,
            "first sync must be a full sync",
        ));
    }
    let files = state.sessions.try_files(user)?;
    let session_id = password::new_token();
    let (tx, rx) = mpsc::channel::<Cmd>();
    {
        let mut map = state
            .sessions
            .by_user
            .lock()
            .map_err(|_| ServerError::internal("lock"))?;
        if map.contains_key(&user) {
            return Err(conflict("a sync is already running for this account"));
        }
        map.insert(
            user,
            Handle {
                session_id: session_id.clone(),
                tx,
            },
        );
    }
    let (ready_tx, ready_rx) = oneshot::channel();
    let path = collection_path(&state, user);
    let marker = state.user_dir(user).join(SANITY_FAILED_MARKER);
    let last = req.last_sync_usn;
    let idle = state.config.sync_idle_timeout;
    let sessions = state.sessions.clone();
    let sid = session_id.clone();
    let spawned = std::thread::Builder::new()
        .name(format!("sync-{user}"))
        .spawn(move || {
            // The lock is released whenever the session ends (commit, rollback or timeout),
            // before the finish reply, so the client can sync again right away.
            run_session(&path, &marker, last, idle, rx, ready_tx, || {
                sessions.remove(user, &sid);
            });
            // The collection is closed by now; full sync may touch the files.
            drop(files);
        });
    if let Err(err) = spawned {
        state.sessions.remove(user, &session_id);
        return Err(ServerError::internal(err));
    }
    match ready_rx.await {
        Ok(Ok(server_graves)) => {
            tracing::info!(user_id = user, "sync session started");
            Ok(Wire(StartResponse {
                session_id,
                server_graves,
            }))
        }
        Ok(Err(err)) => {
            state.sessions.remove(user, &session_id);
            Err(err)
        }
        Err(_) => {
            state.sessions.remove(user, &session_id);
            Err(ServerError::internal("sync session failed to start"))
        }
    }
}

/// State of one running session (inside its thread).
struct Session {
    /// The finish reply, sent only after the commit succeeded.
    finish: Option<(Reply<FinishResponse>, FinishResponse)>,
    last_sync_usn: i32,
    usn: i32,
    server_ids: ChangedIds,
    next_upload_seq: u32,
}

impl Session {
    fn ctx(&self) -> ApplyContext {
        ApplyContext {
            side: Side::Server,
            last_sync_usn: self.last_sync_usn,
            stamp: Some(self.usn),
        }
    }
}

/// How a session ends.
#[derive(PartialEq, Eq)]
enum Outcome {
    Commit,
    Rollback,
}

/// The session thread. Replies to `ready` once the transaction is open.
fn run_session(
    path: &Path,
    marker: &Path,
    last_sync_usn: i32,
    idle: Duration,
    rx: mpsc::Receiver<Cmd>,
    ready: oneshot::Sender<Result<Graves>>,
    release: impl FnOnce(),
) {
    let mut col = match open_collection(path) {
        Ok(col) => col,
        Err(err) => {
            release();
            let _ = ready.send(Err(from_core(err)));
            return;
        }
    };
    let mut ready = Some(ready);
    let mut finish_reply = None;
    let result = col.transact(Op::SkipUndo, |col| -> std::result::Result<(), AppError> {
        let meta = col.sync_meta()?;
        // A sync's usn is never 0, so a client's `last_sync_usn = 0` always means "never".
        let usn = meta.usn.max(1);
        let mut session = Session {
            finish: None,
            last_sync_usn,
            usn,
            // Fixed before anything from the client is applied, so paging is stable.
            server_ids: col.sync_changed_ids(Changed::Since(last_sync_usn))?,
            next_upload_seq: 0,
        };
        let graves = col.sync_graves(Changed::Since(last_sync_usn))?;
        if let Some(ready) = ready.take() {
            let _ = ready.send(Ok(graves));
        }
        loop {
            let cmd = match rx.recv_timeout(idle) {
                Ok(cmd) => cmd,
                Err(RecvTimeoutError::Timeout | RecvTimeoutError::Disconnected) => {
                    return Err(AppError::interrupted());
                }
            };
            match handle(col, &mut session, marker, cmd) {
                None => {}
                Some(Outcome::Commit) => {
                    finish_reply = session.finish.take();
                    return Ok(());
                }
                // `Err` makes `transact` roll back.
                Some(Outcome::Rollback) => return Err(AppError::interrupted()),
            }
        }
    });
    // The commit stamps `col.mod` once more; report the stored value, which the client copies
    // so its next meta can answer `no_changes`.
    if result.is_ok()
        && let Some((_, response)) = finish_reply.as_mut()
        && let Ok(meta) = col.sync_meta()
    {
        response.modified = meta.modified;
    }
    drop(col);
    release();
    match result {
        Ok(_) => {
            if let Some((reply, response)) = finish_reply {
                let _ = reply.send(Ok(response));
            }
        }
        Err(err) => {
            if let Some(ready) = ready.take() {
                let _ = ready.send(Err(from_core(err)));
            }
        }
    }
}

/// Handles one command. `Some(outcome)` ends the session.
fn handle(col: &mut Collection, s: &mut Session, marker: &Path, cmd: Cmd) -> Option<Outcome> {
    // Each arm replies; a failed apply ends the session and rolls everything back.
    match cmd {
        Cmd::Graves(graves, reply) => {
            let r = col
                .sync_apply_graves(&graves, Some(s.usn))
                .map(|()| Empty {});
            finish_step(reply, r)
        }
        Cmd::Small(changes, reply) => {
            // Answer with the server's changes from before the client's are applied.
            let r = col
                .sync_small_changes(Changed::Since(s.last_sync_usn))
                .and_then(|mine| {
                    col.sync_apply_small(&changes, &s.ctx())?;
                    Ok(SmallResponse { changes: mine })
                });
            finish_step(reply, r)
        }
        Cmd::GetChunk(seq, reply) => {
            if seq >= s.server_ids.chunk_count() {
                let _ = reply.send(Err(ServerError::invalid("no such chunk")));
                return None;
            }
            finish_step(reply, col.sync_chunk(&s.server_ids, seq))
        }
        Cmd::PutChunk(chunk, reply) => {
            if chunk.seq < s.next_upload_seq {
                let _ = reply.send(Ok(Empty {})); // A retry of an applied chunk.
                return None;
            }
            if chunk.seq > s.next_upload_seq {
                let _ = reply.send(Err(conflict("chunk out of order")));
                return Some(Outcome::Rollback);
            }
            let r = col.sync_apply_chunk(&chunk, &s.ctx()).map(|()| Empty {});
            if r.is_ok() {
                s.next_upload_seq += 1;
            }
            finish_step(reply, r)
        }
        Cmd::Sanity(client, reply) => match col.sync_sanity_counts() {
            Ok(server) if server == client => {
                let _ = reply.send(Ok(SanityResponse::Ok));
                None
            }
            Ok(server) => {
                // Written outside the (rolled back) transaction: a plain marker file.
                let _ = std::fs::write(marker, b"sanity_failed\n");
                tracing::warn!("sync sanity check failed; full sync required");
                let _ = reply.send(Ok(SanityResponse::Mismatch { server }));
                Some(Outcome::Rollback)
            }
            Err(err) => {
                let _ = reply.send(Err(from_core(err)));
                Some(Outcome::Rollback)
            }
        },
        Cmd::Finish(reply) => match col.sync_finish_server(s.usn + 1) {
            Ok(modified) => {
                // Replied to after the commit (see `run_session`); if the commit fails the
                // dropped reply tells the handler the session ended.
                let response = FinishResponse {
                    new_usn: s.usn,
                    modified,
                };
                s.finish = Some((reply, response));
                Some(Outcome::Commit)
            }
            Err(err) => {
                let _ = reply.send(Err(from_core(err)));
                Some(Outcome::Rollback)
            }
        },
    }
}

fn finish_step<T>(reply: Reply<T>, result: std::result::Result<T, AppError>) -> Option<Outcome> {
    match result {
        Ok(value) => {
            let _ = reply.send(Ok(value));
            None
        }
        Err(err) => {
            let _ = reply.send(Err(from_core(err)));
            Some(Outcome::Rollback)
        }
    }
}

/// `POST /v1/sync/graves`.
pub async fn graves(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Wire<Empty>> {
    let req: GravesRequest = decode_body(&headers, &body, state.config.max_sync_body_bytes)?;
    let r = state
        .sessions
        .call(user, &req.session_id, |reply| {
            Cmd::Graves(req.graves.clone(), reply)
        })
        .await?;
    Ok(Wire(r))
}

/// `POST /v1/sync/small`.
pub async fn small(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Wire<SmallResponse>> {
    let req: SmallRequest = decode_body(&headers, &body, state.config.max_sync_body_bytes)?;
    let r = state
        .sessions
        .call(user, &req.session_id, |reply| {
            Cmd::Small(req.changes.clone(), reply)
        })
        .await?;
    Ok(Wire(r))
}

/// `GET /v1/sync/chunk?session_id&seq`.
pub async fn get_chunk(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    Query(q): Query<ChunkQuery>,
) -> Result<Wire<Chunk>> {
    let r = state
        .sessions
        .call(user, &q.session_id, |reply| Cmd::GetChunk(q.seq, reply))
        .await?;
    Ok(Wire(r))
}

/// `POST /v1/sync/chunk`.
pub async fn put_chunk(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Wire<Empty>> {
    let req: ChunkUpload = decode_body(&headers, &body, state.config.max_sync_body_bytes)?;
    if !req.chunk.within_limits() {
        return Err(ServerError::invalid("chunk exceeds the row limit"));
    }
    let r = state
        .sessions
        .call(user, &req.session_id, |reply| {
            Cmd::PutChunk(req.chunk.clone(), reply)
        })
        .await?;
    Ok(Wire(r))
}

/// `POST /v1/sync/sanity`.
pub async fn sanity(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Wire<SanityResponse>> {
    let req: SanityRequest = decode_body(&headers, &body, state.config.max_sync_body_bytes)?;
    let r = state
        .sessions
        .call(user, &req.session_id, |reply| {
            Cmd::Sanity(req.counts, reply)
        })
        .await?;
    if matches!(r, SanityResponse::Mismatch { .. }) {
        state.sessions.remove(user, &req.session_id);
    }
    Ok(Wire(r))
}

/// `POST /v1/sync/finish`.
pub async fn finish(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Wire<FinishResponse>> {
    let req: FinishRequest = decode_body(&headers, &body, state.config.max_sync_body_bytes)?;
    // The session thread releases the lock itself once the commit is done.
    let r = state
        .sessions
        .call(user, &req.session_id, Cmd::Finish)
        .await;
    tracing::info!(user_id = user, ok = r.is_ok(), "sync session finished");
    Ok(Wire(r?))
}

/// `POST /v1/sync/abort`: idempotent.
pub async fn abort(
    State(state): State<Arc<AppState>>,
    AuthUser(user): AuthUser,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Wire<Empty>> {
    let req: AbortRequest = decode_body(&headers, &body, state.config.max_sync_body_bytes)?;
    // Abort stays idempotent: on timeout the rollback continues in the background, so reply
    // `Empty` (an error would only make the client retry an abort that already took effect).
    if !state
        .sessions
        .abort(user, &req.session_id, ABORT_WAIT)
        .await
    {
        tracing::warn!(
            user_id = user,
            "abort: session lock still held after the wait"
        );
    }
    Ok(Wire(Empty {}))
}

#[cfg(test)]
mod abort_tests {
    use super::*;

    fn with_session(sessions: &Sessions) {
        let (tx, _rx) = mpsc::channel::<Cmd>();
        if let Ok(mut map) = sessions.by_user.lock() {
            map.insert(
                1,
                Handle {
                    session_id: "s".into(),
                    tx,
                },
            );
        }
    }

    #[tokio::test]
    async fn abort_is_bounded_when_the_session_thread_holds_the_lock() {
        let sessions = Sessions::default();
        with_session(&sessions);
        let held = sessions.file_lock(1).lock_owned().await;
        let started = std::time::Instant::now();
        assert!(!sessions.abort(1, "s", Duration::from_millis(50)).await);
        assert!(started.elapsed() < Duration::from_secs(5));
        // The session is gone even though the lock was still held.
        assert!(!sessions.remove(1, "s"));
        drop(held);
    }

    #[tokio::test]
    async fn errored_call_returns_only_after_the_file_lock_is_released() {
        let sessions = Sessions::default();
        let (tx, rx) = mpsc::channel::<Cmd>();
        sessions.by_user.lock().unwrap().insert(
            1,
            Handle {
                session_id: "s".into(),
                tx,
            },
        );
        let held = sessions.try_files(1).unwrap();
        // Stand-in session thread: fails the command, then releases the lock a bit later.
        let thread = std::thread::spawn(move || {
            let cmd = rx.recv().unwrap();
            drop(cmd); // dropped reply sender => "sync session ended" error
            // The ordering under test: the lock is released a moment AFTER the error reply.
            // The delay only has to be longer than the reply path; 30 ms is plenty.
            std::thread::sleep(Duration::from_millis(30));
            drop(held);
        });
        let r = sessions.call(1, "s", Cmd::Finish).await;
        assert!(r.is_err());
        assert!(sessions.try_files(1).is_ok(), "lock must be free on return");
        thread.join().unwrap();
    }

    #[tokio::test]
    async fn abort_returns_once_the_lock_is_free_and_unknown_sessions_are_a_no_op() {
        let sessions = Sessions::default();
        with_session(&sessions);
        assert!(sessions.abort(1, "s", Duration::from_secs(5)).await);
        assert!(sessions.abort(1, "s", Duration::from_secs(5)).await);
    }
}
