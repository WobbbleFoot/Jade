//! Media upload admission (SYNC-EXPECT-FOLLOW-2b1, A-MEDIA-UPLOAD-WAIT).
//!
//! One `media/upload` per user at a time and at most `MAX_CONCURRENT_MEDIA_UPLOADS` server-wide.
//! A second device of the same user waits for the user's slot (FIFO, at most
//! [`MEDIA_UPLOAD_SLOT_WAIT`] by default, at most [`MAX_MEDIA_UPLOAD_WAITERS_PER_USER`]
//! waiters), then takes a server slot without waiting. A waiter holds no server slot, so one
//! user's queue never blocks other users.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use axum::http::StatusCode;
use jade_sync_types::ErrorKind;
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

use crate::wire::ServerError;

/// Longest a request waits for its user's upload slot before `409`. Deployments always use
/// it; only code (tests) sets another bound through `Config::media_upload_slot_wait`.
pub const MEDIA_UPLOAD_SLOT_WAIT: Duration = Duration::from_secs(30);
/// Requests that may wait behind a user's running upload; the next one is refused at once.
pub const MAX_MEDIA_UPLOAD_WAITERS_PER_USER: usize = 2;
/// Longest an admitted upload may take to send its body before `408`.
pub const UPLOAD_BODY_DEADLINE: Duration = Duration::from_secs(150);
/// Default for `MAX_CONCURRENT_MEDIA_UPLOADS`.
pub const DEFAULT_MAX_CONCURRENT_MEDIA_UPLOADS: usize = 2;
/// Largest `MAX_CONCURRENT_MEDIA_UPLOADS` accepted. Each upload may hold a 100 MiB batch in
/// memory, so more is never sane, and it stays far below tokio's `Semaphore::MAX_PERMITS`
/// (whose excess panics).
pub const MAX_CONCURRENT_MEDIA_UPLOADS_CAP: usize = 1024;
/// `Retry-After` of a refused waiter: about one upload's time.
const USER_BUSY_RETRY_AFTER_SECS: i64 = 30;
/// `Retry-After` when every server slot is taken.
const SERVER_BUSY_RETRY_AFTER_SECS: i64 = 5;

/// Why an upload was not admitted.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// The user's slot stayed taken for the whole wait, or too many requests already wait.
    UserBusy,
    /// Every server slot is taken.
    ServerBusy,
}

impl From<Refusal> for ServerError {
    fn from(refusal: Refusal) -> Self {
        let (status, message, retry) = match refusal {
            Refusal::UserBusy => (
                StatusCode::CONFLICT,
                "media upload in progress on another device; try again",
                USER_BUSY_RETRY_AFTER_SECS,
            ),
            Refusal::ServerBusy => (
                StatusCode::SERVICE_UNAVAILABLE,
                "server busy; try again",
                SERVER_BUSY_RETRY_AFTER_SECS,
            ),
        };
        let mut err = ServerError::new(ErrorKind::Conflict, message).with_status(status);
        err.retry_after = Some(retry);
        err
    }
}

/// Slot table: per user, the slot and how many requests hold or wait for it. A user's entry
/// exists only while such a request lives, so the table never outgrows the requests in flight.
type Users = Arc<Mutex<HashMap<i64, UserSlot>>>;

#[derive(Debug)]
struct UserSlot {
    slot: Arc<Semaphore>,
    /// Requests holding or waiting for `slot`.
    interested: usize,
}

/// Locks the slot table. Nothing panics while holding it, so a poisoned table is still
/// consistent; the guard is never held across an `.await`.
fn lock(users: &Mutex<HashMap<i64, UserSlot>>) -> MutexGuard<'_, HashMap<i64, UserSlot>> {
    users.lock().unwrap_or_else(PoisonError::into_inner)
}

/// One request's interest in its user's slot. Dropping it (admitted upload done, refusal,
/// or the request cancelled while waiting) removes the user's entry once nobody is left.
#[derive(Debug)]
struct Ticket {
    users: Users,
    user: i64,
}

impl Drop for Ticket {
    fn drop(&mut self) {
        let mut users = lock(&self.users);
        if let Some(entry) = users.get_mut(&self.user) {
            entry.interested = entry.interested.saturating_sub(1);
            if entry.interested == 0 {
                users.remove(&self.user);
            }
        }
    }
}

/// Counts a request as waiting while it lives (also when the wait is cancelled).
struct Waiting<'a>(&'a AtomicUsize);

impl<'a> Waiting<'a> {
    fn start(count: &'a AtomicUsize) -> Self {
        count.fetch_add(1, Ordering::Relaxed);
        Self(count)
    }
}

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

/// An admitted upload. Dropping it frees the user's and the server's slot.
#[derive(Debug)]
pub struct UploadPermit {
    // Fields drop in order: the slots are freed before the ticket can remove the entry.
    _server: OwnedSemaphorePermit,
    _user: OwnedSemaphorePermit,
    _ticket: Ticket,
}

/// Upload slots per user and server-wide.
#[derive(Debug)]
pub struct UploadAdmission {
    users: Users,
    server: Arc<Semaphore>,
    capacity: usize,
    slot_wait: Duration,
    waiting: AtomicUsize,
    user_busy: AtomicU64,
    server_busy: AtomicU64,
}

impl UploadAdmission {
    /// `max_concurrent` server slots (at least one); a waiter waits at most `slot_wait` for
    /// its user's slot.
    pub fn new(max_concurrent: usize, slot_wait: Duration) -> Self {
        let capacity = max_concurrent.max(1);
        Self {
            users: Arc::default(),
            server: Arc::new(Semaphore::new(capacity)),
            capacity,
            slot_wait,
            waiting: AtomicUsize::new(0),
            user_busy: AtomicU64::new(0),
            server_busy: AtomicU64::new(0),
        }
    }

    /// Waits for `user`'s slot, then takes a server slot.
    pub async fn admit(&self, user: i64) -> Result<UploadPermit, Refusal> {
        let result = self.try_admit(user).await;
        if let Err(refusal) = result {
            let counter = match refusal {
                Refusal::UserBusy => &self.user_busy,
                Refusal::ServerBusy => &self.server_busy,
            };
            counter.fetch_add(1, Ordering::Relaxed);
        }
        result
    }

    async fn try_admit(&self, user: i64) -> Result<UploadPermit, Refusal> {
        let (ticket, slot) = self.join(user).ok_or(Refusal::UserBusy)?;
        // A free slot is taken at once and never counted as waiting. tokio hands a released
        // permit straight to the oldest waiter, so this can't jump the queue.
        let user_permit = match slot.clone().try_acquire_owned() {
            Ok(permit) => permit,
            Err(_) => {
                let _waiting = Waiting::start(&self.waiting);
                // tokio's semaphore is fair: waiters get the slot in arrival order.
                match tokio::time::timeout(self.slot_wait, slot.acquire_owned()).await {
                    Ok(Ok(permit)) => permit,
                    // Timed out (the semaphore is never closed).
                    Ok(Err(_)) | Err(_) => return Err(Refusal::UserBusy),
                }
            }
        };
        // Never waits: a full server answers busy rather than queue behind other users.
        let server_permit = self
            .server
            .clone()
            .try_acquire_owned()
            .map_err(|_| Refusal::ServerBusy)?;
        Ok(UploadPermit {
            _server: server_permit,
            _user: user_permit,
            _ticket: ticket,
        })
    }

    /// Registers interest in `user`'s slot, or `None` when the holder and the most waiters
    /// already have.
    fn join(&self, user: i64) -> Option<(Ticket, Arc<Semaphore>)> {
        let mut users = lock(&self.users);
        let entry = users.entry(user).or_insert_with(|| UserSlot {
            slot: Arc::new(Semaphore::new(1)),
            interested: 0,
        });
        if entry.interested > MAX_MEDIA_UPLOAD_WAITERS_PER_USER {
            return None;
        }
        entry.interested += 1;
        let slot = entry.slot.clone();
        drop(users);
        Some((
            Ticket {
                users: self.users.clone(),
                user,
            },
            slot,
        ))
    }

    /// Requests waiting for their user's slot now.
    pub fn waiting(&self) -> usize {
        self.waiting.load(Ordering::Relaxed)
    }

    /// Admitted uploads now (server slots taken).
    pub fn active(&self) -> usize {
        self.capacity
            .saturating_sub(self.server.available_permits())
    }

    /// Refusals so far for `refusal`'s reason.
    pub fn refused(&self, refusal: Refusal) -> u64 {
        match refusal {
            Refusal::UserBusy => self.user_busy.load(Ordering::Relaxed),
            Refusal::ServerBusy => self.server_busy.load(Ordering::Relaxed),
        }
    }

    /// Waits until no admitted upload holds a server slot (FLAKE-MEDIA-DROPPED-UPLOAD). Taking
    /// every server slot at once can only succeed after each permit was dropped, so a test
    /// waits on the release itself instead of polling against a wall-clock bound that a slow
    /// disk can outlast. The slots are handed back at once.
    #[cfg(test)]
    pub(crate) async fn idle(&self) {
        let all = u32::try_from(self.capacity).unwrap_or(u32::MAX);
        // `Err` only if the semaphore were closed, which it never is.
        let _slots = self.server.acquire_many(all).await;
    }

    /// Users with an entry in the slot table.
    #[cfg(test)]
    fn tracked_users(&self) -> usize {
        lock(&self.users).len()
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use tokio::time::Instant;

    use super::*;

    /// Lets spawned tasks run until they block.
    async fn settle() {
        for _ in 0..10 {
            tokio::task::yield_now().await;
        }
    }

    fn spawn_admit(
        admission: &Arc<UploadAdmission>,
        user: i64,
    ) -> tokio::task::JoinHandle<(Result<UploadPermit, Refusal>, Duration)> {
        let admission = admission.clone();
        tokio::spawn(async move {
            let started = Instant::now();
            let result = admission.admit(user).await;
            (result, started.elapsed())
        })
    }

    #[tokio::test(start_paused = true)]
    async fn a_second_upload_waits_for_the_slot_then_runs() {
        let admission = Arc::new(UploadAdmission::new(2, MEDIA_UPLOAD_SLOT_WAIT));
        let first = admission.admit(1).await.unwrap();
        let second = spawn_admit(&admission, 1);
        settle().await;
        assert_eq!(admission.waiting(), 1);
        assert_eq!(admission.active(), 1);
        tokio::time::advance(Duration::from_secs(10)).await;
        drop(first);
        let (result, waited) = second.await.unwrap();
        assert!(result.is_ok(), "{result:?}");
        assert_eq!(waited, Duration::from_secs(10));
        assert_eq!((admission.waiting(), admission.active()), (0, 1));
    }

    #[tokio::test(start_paused = true)]
    async fn a_waiter_gives_up_after_the_wait_bound() {
        let admission = Arc::new(UploadAdmission::new(2, MEDIA_UPLOAD_SLOT_WAIT));
        let _first = admission.admit(1).await.unwrap();
        let started = Instant::now();
        assert_eq!(admission.admit(1).await.unwrap_err(), Refusal::UserBusy);
        assert_eq!(started.elapsed(), MEDIA_UPLOAD_SLOT_WAIT);
        assert_eq!(admission.waiting(), 0);
        assert_eq!(admission.refused(Refusal::UserBusy), 1);
    }

    /// FLAKE-MEDIA-LOAD: the wait bound comes from the constructor. A holder released after
    /// 31 s admits a waiter with a 600 s bound and refuses one with the default 30 s bound.
    #[tokio::test(start_paused = true)]
    async fn the_wait_bound_is_the_configured_one() {
        for (bound, admitted) in [
            (Duration::from_secs(600), true),
            (MEDIA_UPLOAD_SLOT_WAIT, false),
        ] {
            let admission = Arc::new(UploadAdmission::new(2, bound));
            let first = admission.admit(1).await.unwrap();
            let waiter = spawn_admit(&admission, 1);
            settle().await;
            // Step through the 30 s bound, letting the waiter run at each step, so a refused
            // waiter answers at its bound and before the slot frees at 31 s.
            for _ in 0..31 {
                tokio::time::advance(Duration::from_secs(1)).await;
                settle().await;
            }
            drop(first);
            let (result, waited) = waiter.await.unwrap();
            if admitted {
                assert!(result.is_ok(), "{result:?}");
                assert_eq!(waited, Duration::from_secs(31));
            } else {
                assert_eq!(result.unwrap_err(), Refusal::UserBusy);
                assert_eq!(waited, MEDIA_UPLOAD_SLOT_WAIT);
            }
        }
    }

    #[tokio::test(start_paused = true)]
    async fn waiters_past_the_cap_are_refused_at_once() {
        let admission = Arc::new(UploadAdmission::new(2, MEDIA_UPLOAD_SLOT_WAIT));
        let _first = admission.admit(1).await.unwrap();
        let waiters: Vec<_> = (0..MAX_MEDIA_UPLOAD_WAITERS_PER_USER)
            .map(|_| spawn_admit(&admission, 1))
            .collect();
        settle().await;
        assert_eq!(admission.waiting(), MAX_MEDIA_UPLOAD_WAITERS_PER_USER);
        let started = Instant::now();
        assert_eq!(admission.admit(1).await.unwrap_err(), Refusal::UserBusy);
        assert_eq!(started.elapsed(), Duration::ZERO);
        for waiter in waiters {
            waiter.abort();
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_cancelled_waiter_leaves_nothing_behind() {
        let admission = Arc::new(UploadAdmission::new(2, MEDIA_UPLOAD_SLOT_WAIT));
        let first = admission.admit(1).await.unwrap();
        let waiter = spawn_admit(&admission, 1);
        settle().await;
        assert_eq!(admission.waiting(), 1);
        waiter.abort();
        assert!(waiter.await.unwrap_err().is_cancelled());
        assert_eq!(admission.waiting(), 0);
        drop(first);
        assert_eq!(admission.tracked_users(), 0);
        // The cap counts live requests only: a holder and its two waiters fit again.
        let _again = admission.admit(1).await.unwrap();
        let waiters: Vec<_> = (0..MAX_MEDIA_UPLOAD_WAITERS_PER_USER)
            .map(|_| spawn_admit(&admission, 1))
            .collect();
        settle().await;
        assert_eq!(admission.waiting(), MAX_MEDIA_UPLOAD_WAITERS_PER_USER);
        for waiter in waiters {
            waiter.abort();
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_waiter_holds_no_server_slot() {
        let admission = Arc::new(UploadAdmission::new(2, MEDIA_UPLOAD_SLOT_WAIT));
        let _first = admission.admit(1).await.unwrap();
        let waiter = spawn_admit(&admission, 1);
        settle().await;
        assert_eq!(admission.waiting(), 1);
        // The second server slot is still free for another user.
        let _other = admission.admit(2).await.unwrap();
        assert_eq!(admission.active(), 2);
        waiter.abort();
    }

    #[tokio::test(start_paused = true)]
    async fn server_saturation_releases_the_user_slot() {
        let admission = Arc::new(UploadAdmission::new(1, MEDIA_UPLOAD_SLOT_WAIT));
        let _first = admission.admit(1).await.unwrap();
        let started = Instant::now();
        assert_eq!(admission.admit(2).await.unwrap_err(), Refusal::ServerBusy);
        // Had user 2 kept its slot, this would wait the full bound and end UserBusy.
        assert_eq!(admission.admit(2).await.unwrap_err(), Refusal::ServerBusy);
        assert_eq!(started.elapsed(), Duration::ZERO);
        assert_eq!(admission.refused(Refusal::ServerBusy), 2);
        assert_eq!(admission.tracked_users(), 1);
        assert_eq!(admission.active(), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn different_users_do_not_wait_for_each_other() {
        let admission = Arc::new(UploadAdmission::new(2, MEDIA_UPLOAD_SLOT_WAIT));
        let _a = admission.admit(1).await.unwrap();
        let started = Instant::now();
        let _b = admission.admit(2).await.unwrap();
        assert_eq!(started.elapsed(), Duration::ZERO);
        assert_eq!((admission.active(), admission.waiting()), (2, 0));
    }
}
