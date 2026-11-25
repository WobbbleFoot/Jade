//! The conflict rule for decks, deck configs, notetypes, config, cards and notes
//! (SYNC_PROTOCOL §4.2 steps 3–4, §4.5).
//!
//! Client and server must decide every conflict identically or the collections drift apart, so
//! both call [`incoming_wins`]. The rule:
//!
//! 1. No existing row → take the incoming row.
//! 2. The existing row hasn't changed since the client's last sync → take the incoming row
//!    (only one side changed it; its mtime doesn't matter, so a skewed clock can't lose an edit).
//! 3. Both changed → the newer `mtime` wins; **on a tie the server's version wins**.
//!
//! Revlog rows don't use this rule: they're insert-or-ignore by id.

/// Which side is applying the incoming row.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Client,
    Server,
}

/// The receiver's current copy of a row.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ExistingRow {
    /// Unix seconds.
    pub mtime: i64,
    /// Changed since the client's last sync: on the client `usn == -1`, on the server
    /// `usn > last_sync_usn`.
    pub changed_since_last_sync: bool,
}

/// Whether the receiver should replace its copy with the incoming row.
pub fn incoming_wins(receiver: Side, existing: Option<ExistingRow>, incoming_mtime: i64) -> bool {
    let Some(existing) = existing else {
        return true;
    };
    if !existing.changed_since_last_sync {
        return true;
    }
    match incoming_mtime.cmp(&existing.mtime) {
        std::cmp::Ordering::Greater => true,
        std::cmp::Ordering::Less => false,
        // Tie: the server's version wins on both sides.
        std::cmp::Ordering::Equal => receiver == Side::Client,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn changed(mtime: i64) -> Option<ExistingRow> {
        Some(ExistingRow {
            mtime,
            changed_since_last_sync: true,
        })
    }

    fn unchanged(mtime: i64) -> Option<ExistingRow> {
        Some(ExistingRow {
            mtime,
            changed_since_last_sync: false,
        })
    }

    #[test]
    fn missing_row_is_inserted() {
        assert!(incoming_wins(Side::Client, None, 0));
        assert!(incoming_wins(Side::Server, None, 0));
    }

    #[test]
    fn unchanged_existing_row_always_loses() {
        // Even if the incoming row is older (skewed clock on the other device).
        assert!(incoming_wins(Side::Client, unchanged(100), 50));
        assert!(incoming_wins(Side::Server, unchanged(100), 50));
    }

    #[test]
    fn newer_mtime_wins_when_both_changed() {
        // SYNC_PROTOCOL §4.2 step 3: newer mtime wins per object.
        for side in [Side::Client, Side::Server] {
            assert!(incoming_wins(side, changed(10), 11));
            assert!(!incoming_wins(side, changed(11), 10));
        }
    }

    #[test]
    fn tie_goes_to_server_on_both_sides() {
        // SYNC_PROTOCOL §4.5: the server copy wins a tie, so both sides end with the same row.
        assert!(incoming_wins(Side::Client, changed(10), 10)); // client takes server's
        assert!(!incoming_wins(Side::Server, changed(10), 10)); // server keeps its own
    }

    #[test]
    fn both_sides_converge_for_every_ordering() {
        // Simulate one object edited on both sides and check both end with the same version.
        for client_mtime in 0..4 {
            for server_mtime in 0..4 {
                let server_keeps_own =
                    !incoming_wins(Side::Server, changed(server_mtime), client_mtime);
                let client_takes_server =
                    incoming_wins(Side::Client, changed(client_mtime), server_mtime);
                let server_final = if server_keeps_own { "server" } else { "client" };
                let client_final = if client_takes_server {
                    "server"
                } else {
                    "client"
                };
                assert_eq!(
                    server_final, client_final,
                    "c={client_mtime} s={server_mtime}"
                );
            }
        }
    }
}
