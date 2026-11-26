//! Prometheus text metrics (`GET /metrics`). Counters only; labels never carry user data.

use std::fmt::Write as _;
use std::sync::atomic::{AtomicU64, Ordering};

/// Process-wide counters.
#[derive(Debug, Default)]
pub struct Metrics {
    responses: [AtomicU64; 5],
    pub registrations: AtomicU64,
    pub logins: AtomicU64,
    pub login_failures: AtomicU64,
    pub rate_limited: AtomicU64,
}

impl Metrics {
    /// Counts a response by status class (1xx..5xx).
    pub fn record_status(&self, status: u16) {
        let class = usize::from(status / 100).clamp(1, 5) - 1;
        self.responses[class].fetch_add(1, Ordering::Relaxed);
    }

    pub fn inc(counter: &AtomicU64) {
        counter.fetch_add(1, Ordering::Relaxed);
    }

    /// Renders the Prometheus text exposition format. `users` is the current account count.
    pub fn render(&self, users: i64) -> String {
        let mut out = String::new();
        let _ = writeln!(out, "# TYPE athena_http_responses_total counter");
        for (i, counter) in self.responses.iter().enumerate() {
            let _ = writeln!(
                out,
                "athena_http_responses_total{{class=\"{}xx\"}} {}",
                i + 1,
                counter.load(Ordering::Relaxed)
            );
        }
        for (name, counter) in [
            ("athena_registrations_total", &self.registrations),
            ("athena_logins_total", &self.logins),
            ("athena_login_failures_total", &self.login_failures),
            ("athena_rate_limited_total", &self.rate_limited),
        ] {
            let _ = writeln!(out, "# TYPE {name} counter");
            let _ = writeln!(out, "{name} {}", counter.load(Ordering::Relaxed));
        }
        let _ = writeln!(out, "# TYPE athena_users gauge");
        let _ = writeln!(out, "athena_users {users}");
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn renders_counters() {
        let m = Metrics::default();
        m.record_status(200);
        m.record_status(204);
        m.record_status(429);
        Metrics::inc(&m.logins);
        let text = m.render(3);
        assert!(text.contains("athena_http_responses_total{class=\"2xx\"} 2"));
        assert!(text.contains("athena_http_responses_total{class=\"4xx\"} 1"));
        assert!(text.contains("athena_logins_total 1"));
        assert!(text.contains("athena_users 3"));
    }
}
