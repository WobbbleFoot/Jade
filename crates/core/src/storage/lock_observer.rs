//! Test-only view of the POSIX (fcntl) locks this process holds on a file (STORAGE-FD-LOCKS).
//!
//! SQLite guards the collection, `-wal` and `-shm` with POSIX locks. The kernel drops every lock a
//! process holds on a file when the process closes ANY descriptor to it (sqlite.org/howtocorrupt.html
//! §2.2), and in WAL mode SQLite never re-takes its SHARED lock on the main file. So nothing in
//! the process may open one of those files outside SQLite while SQLite has it open; tests assert
//! it by comparing this count before and after an operation.
#![cfg(target_os = "linux")]

use std::path::Path;

/// POSIX locks this process holds on `file`: the `lock:` lines of `/proc/self/fdinfo/<fd>` for
/// a descriptor on that file. One fdinfo file is one record, built under the inode's lock-list
/// lock, so it is a consistent snapshot. Not `/proc/locks`: it lists every lock on the machine
/// and is read a page at a time by position, so other processes taking and dropping locks
/// between two reads make it skip or repeat lines (PERF-CHECKPOINT-d r1: under load it showed 0
/// or 2 of our locks while fdinfo showed SQLite's 1).
///
/// Descriptors are matched by `stat` (device and inode), so counting opens nothing. Every
/// descriptor on the inode lists the same locks (POSIX locks belong to the process, not the
/// descriptor), so the count is the largest over them: SQLite may keep several descriptors on the
/// main file (one per connection), and one closed since the listing reads as zero.
pub(crate) fn posix_locks_held_here(file: &Path) -> usize {
    use std::os::unix::fs::MetadataExt;
    let target = std::fs::metadata(file).unwrap();
    std::fs::read_dir("/proc/self/fd")
        .unwrap()
        .filter_map(Result::ok)
        .filter(|fd| {
            std::fs::metadata(fd.path())
                .is_ok_and(|m| m.dev() == target.dev() && m.ino() == target.ino())
        })
        .map(|fd| {
            std::fs::read_to_string(Path::new("/proc/self/fdinfo").join(fd.file_name()))
                .unwrap_or_default()
                .lines()
                .filter(|line| line.starts_with("lock:") && line.contains(" POSIX "))
                .count()
        })
        .max()
        .unwrap_or(0)
}
