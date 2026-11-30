//! Shared test helpers: bounded condition waits instead of fixed sleeps.

use std::future::Future;
use std::time::{Duration, Instant};

const POLL: Duration = Duration::from_millis(10);

/// Polls `cond` every 10 ms until it is true or `timeout` passes. Returns whether it became
/// true; the caller asserts with a message naming what it waited for.
pub fn wait_until(timeout: Duration, mut cond: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + timeout;
    loop {
        if cond() {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        std::thread::sleep(POLL);
    }
}

/// Async twin of [`wait_until`] for tokio tests.
pub async fn wait_until_async<F, Fut>(timeout: Duration, mut cond: F) -> bool
where
    F: FnMut() -> Fut,
    Fut: Future<Output = bool>,
{
    let deadline = Instant::now() + timeout;
    loop {
        if cond().await {
            return true;
        }
        if Instant::now() >= deadline {
            return false;
        }
        tokio::time::sleep(POLL).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

    #[test]
    fn returns_true_as_soon_as_the_condition_holds() {
        let calls = AtomicU32::new(0);
        let started = Instant::now();
        assert!(wait_until(Duration::from_secs(5), || {
            calls.fetch_add(1, Ordering::SeqCst) >= 3
        }));
        assert_eq!(calls.load(Ordering::SeqCst), 4);
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn checks_once_even_with_a_zero_timeout() {
        assert!(wait_until(Duration::ZERO, || true));
    }

    #[test]
    fn gives_up_at_the_deadline() {
        let started = Instant::now();
        assert!(!wait_until(Duration::from_millis(60), || false));
        let took = started.elapsed();
        assert!(took >= Duration::from_millis(60), "{took:?}");
        assert!(took < Duration::from_secs(2), "{took:?}");
    }

    #[test]
    fn a_condition_that_turns_true_late_is_seen() {
        let flag = Arc::new(AtomicBool::new(false));
        let setter = flag.clone();
        let t = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(40));
            setter.store(true, Ordering::SeqCst);
        });
        assert!(wait_until(Duration::from_secs(5), || flag.load(Ordering::SeqCst)));
        t.join().unwrap();
    }

    #[tokio::test]
    async fn async_variant_waits_and_times_out() {
        let calls = AtomicU32::new(0);
        assert!(
            wait_until_async(Duration::from_secs(5), || {
                let n = calls.fetch_add(1, Ordering::SeqCst);
                async move { n >= 2 }
            })
            .await
        );
        assert!(!wait_until_async(Duration::from_millis(50), || async { false }).await);
    }
}
