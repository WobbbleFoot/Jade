//! The first card sound on Linux (SMOOTH). WebKit plays through GStreamer, which lists its plugins
//! before the first sound of a new user, and again after they changed on the disk. In the page that
//! scan stops everything (2 s on a cold disk). GStreamer keeps the list in the user's cache folder, so
//! its own small program makes it here, out of the page's way; with a good list it ends in 10 ms.

use std::process::{Command, Stdio};
use std::time::Duration;

/// Well after the first screen, well before a first card is answered.
const AFTER_START: Duration = Duration::from_secs(5);

/// Starts the scan later, at the lowest priority. Without the program (Debian has it in a package of
/// its own, `gstreamer1.0-tools`), the first sound makes the list, as before.
pub fn list_later() {
    // The AppImage carries its own plugins: the system's program must not write the list for them.
    if std::env::var_os("APPDIR").is_some() {
        return;
    }
    std::thread::spawn(|| {
        std::thread::sleep(AFTER_START);
        // The path is fixed: nothing else on `PATH` is run. It only starts GStreamer, which makes the list.
        let _ = list("/usr/bin/gst-inspect-1.0").status();
    });
}

fn list(program: &str) -> Command {
    let mut command = Command::new("/usr/bin/nice");
    command
        .args(["-n", "19", program, "--version"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    command
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A missing program is a quiet failure, never an error to the user.
    #[test]
    fn a_missing_program_fails_quietly() {
        assert!(
            !list("/nowhere/gst-inspect-1.0")
                .status()
                .is_ok_and(|s| s.success())
        );
    }

    /// The scan leaves its list in the cache folder, where WebKit's process finds it.
    #[test]
    fn the_list_is_kept_in_the_cache_folder() {
        let program = "/usr/bin/gst-inspect-1.0";
        if !std::path::Path::new(program).exists() {
            return; // a build machine without the GStreamer tools
        }
        let cache = std::env::temp_dir().join(format!("jade-gst-{}", std::process::id()));
        std::fs::create_dir_all(&cache).unwrap();
        let status = list(program)
            .env("XDG_CACHE_HOME", &cache)
            .env_remove("GST_REGISTRY")
            .env_remove("GST_REGISTRY_1_0")
            .status()
            .unwrap();
        assert!(status.success());
        let made = std::fs::read_dir(cache.join("gstreamer-1.0"))
            .unwrap()
            .count();
        std::fs::remove_dir_all(&cache).unwrap();
        assert_eq!(made, 1);
    }
}
