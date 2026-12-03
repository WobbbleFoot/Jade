//! The command bootstrap every window gets (SEC-S01b): Tauri's own `ipc-protocol.js`, run only in
//! the top-level document of a window (`ipc_bootstrap.js`). Installed by `shell_builder` through
//! `Builder::invoke_system`, which fills the invoke-key slot; [`script`] fills the rest.
//!
//! Card and plugin frames are kept from commands by two barriers on every OS: this bootstrap
//! (no frame gets `postMessage` or the key) and the frame origins (`protocols/csp.rs`,
//! `shell/frame_ipc.rs`). The real-WebView2 proof follows in SEC-S01b2.

/// The bootstrap source, with Tauri's key slot and our two slots still open.
const SOURCE: &str = include_str!("ipc_bootstrap.js");

/// tauri-2.12.7 `src/ipc/channel.rs` `FETCH_CHANNEL_DATA_COMMAND` (crate-private there; pinned to
/// the vendored source by `the_channel_command_is_tauris`).
const FETCH_CHANNEL_DATA_COMMAND: &str = "plugin:__TAURI_CHANNEL__|fetch";

/// The bootstrap with the OS name and the channel-fetch command filled in, as Tauri's default
/// script gets them; the invoke-key slot is left for `Builder::invoke_system`.
pub(crate) fn script() -> String {
    SOURCE
        .replace("__JADE_OS_NAME__", &js_string(std::env::consts::OS))
        .replace(
            "__JADE_FETCH_CHANNEL_DATA_COMMAND__",
            &js_string(FETCH_CHANNEL_DATA_COMMAND),
        )
}

/// A JavaScript string literal for `s` (JSON is valid JavaScript here).
fn js_string(s: &str) -> String {
    serde_json::Value::String(s.to_owned()).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shell::frame_ipc::vendored;

    const GUARD: &str = "if (window.top === window) {\n";

    /// Tauri's `ipc-protocol.js` rendered the way Tauri renders its default script, with our slot
    /// names where Tauri puts values.
    fn rendered_upstream() -> String {
        vendored("tauri", "scripts/ipc-protocol.js")
            .replace(
                "__RAW_process_ipc_message_fn__",
                &vendored("tauri", "scripts/process-ipc-message-fn.js"),
            )
            .replace("__TEMPLATE_invoke_key__", "__INVOKE_KEY__")
            .replace("__TEMPLATE_os_name__", "__JADE_OS_NAME__")
            .replace(
                "__TEMPLATE_fetch_channel_data_command__",
                "__JADE_FETCH_CHANNEL_DATA_COMMAND__",
            )
    }

    /// Structural: `run()` reaches `shell_builder`, so the bootstrap is installed exactly when the
    /// navigation guard and the protocols are. A mock app does not expose its init script.
    #[test]
    fn the_shell_installs_the_top_frame_bootstrap() {
        let lib = include_str!("../lib.rs");
        let start = lib
            .find("pub(crate) fn shell_builder")
            .expect("shell_builder");
        let body = &lib[start..start + lib[start..].find("\n}\n").expect("end of shell_builder")];
        assert!(
            body.contains(".invoke_system(shell::ipc_bootstrap::script())"),
            "shell_builder must install the bootstrap:\n{body}"
        );
        assert!(lib.contains("let mut app = shell_builder(app);"));
    }

    #[test]
    fn the_bootstrap_carries_one_key_slot_and_no_open_placeholders() {
        assert_eq!(SOURCE.matches("__INVOKE_KEY__").count(), 1);
        let s = script();
        assert_eq!(s.matches("__INVOKE_KEY__").count(), 1, "Tauri fills it");
        for open in ["__JADE_", "__TEMPLATE_", "__RAW_"] {
            assert!(!s.contains(open), "{open} left open");
        }
        assert!(s.contains(&format!(
            "const osName = \"{}\"\n",
            std::env::consts::OS
        )));
        assert!(
            s.contains("const fetchChannelDataCommand = \"plugin:__TAURI_CHANNEL__|fetch\"\n")
        );
    }

    /// Drift pin: the whole body is Tauri's, unchanged, inside the one top-frame guard. Re-render
    /// `ipc_bootstrap.js` from the vendored scripts when a Tauri update fails this.
    #[test]
    fn the_bootstrap_body_is_tauris_own() {
        let expected = format!("{GUARD}{}}}\n", rendered_upstream());
        assert!(
            SOURCE.ends_with(&expected),
            "ipc_bootstrap.js is not the vendored ipc-protocol.js inside the top-frame guard"
        );
        let header = &SOURCE[..SOURCE.len() - expected.len()];
        assert!(header.lines().all(|l| l.starts_with("//")), "{header}");
    }

    #[test]
    fn the_channel_command_is_tauris() {
        let channel = vendored("tauri", "src/ipc/channel.rs");
        assert!(channel.contains(&format!(
            "pub const FETCH_CHANNEL_DATA_COMMAND: &str = \"{FETCH_CHANNEL_DATA_COMMAND}\";"
        )));
    }
}
