//! The command bootstrap every window gets (SEC-S01b): Tauri's own `ipc-protocol.js`, run only in
//! the top-level document of a window (`ipc_bootstrap.js`). Installed by `shell_builder` through
//! `Builder::invoke_system`, which fills the invoke-key slot; [`script`] fills the rest.
//!
//! Card and plugin frames are expected to face two barriers on every OS: this bootstrap (no
//! frame gets `postMessage` or the key) and the frame origins (`protocols/csp.rs`,
//! `shell/frame_ipc.rs`). What the real-webview tests prove is stated once, in
//! `shell/frame_ipc.rs` ("Proof status").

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
        assert!(s.contains(&format!("const osName = \"{}\"\n", std::env::consts::OS)));
        assert!(s.contains(&format!(
            "const fetchChannelDataCommand = \"{FETCH_CHANNEL_DATA_COMMAND}\"\n"
        )));
    }

    /// `text` without its inline test modules, one line per kept line. A test module is a line
    /// `#[cfg(test)]` followed, at the same indent, by `… mod <name> {`; it is skipped through the
    /// first later line that is exactly `}` at that indent (`cargo fmt` closes every module that
    /// way, so braces inside strings do not matter). Everything else is kept: code after a test
    /// module, a `#[cfg(test)] mod x;` declaration, a test-only helper. A module whose closing
    /// line is missing is kept whole (the scan then reads more, never less).
    fn without_test_modules(text: &str) -> String {
        let lines: Vec<&str> = text.lines().collect();
        let mut kept = String::new();
        let mut i = 0;
        while i < lines.len() {
            let line = lines[i];
            let indent = &line[..line.len() - line.trim_start().len()];
            let opens_test_module = line.trim_end() == format!("{indent}#[cfg(test)]")
                && lines.get(i + 1).is_some_and(|next| {
                    next.strip_prefix(indent).is_some_and(|rest| {
                        !rest.starts_with(char::is_whitespace)
                            && rest.contains("mod ")
                            && rest.trim_end().ends_with('{')
                    })
                });
            if opens_test_module {
                let close = format!("{indent}}}");
                if let Some(end) = lines[i + 2..].iter().position(|l| l.trim_end() == close) {
                    i += 2 + end + 1;
                    continue;
                }
            }
            kept.push_str(line);
            kept.push('\n');
            i += 1;
        }
        kept
    }

    #[test]
    fn the_test_module_cut_keeps_declarations_and_helpers() {
        let text = concat!(
            "a\n#[cfg(test)]\nmod frame_ipc;\nb\n#[cfg(test)]\nfn helper() {}\n",
            "c\n#[cfg(test)]\npub(crate) mod tests {\nd\n}\n"
        );
        assert_eq!(
            without_test_modules(text),
            "a\n#[cfg(test)]\nmod frame_ipc;\nb\n#[cfg(test)]\nfn helper() {}\nc\n"
        );
        assert_eq!(without_test_modules("x\n"), "x\n");
    }

    /// Only the test module's own lines go: code after it stays, a nested test module goes, a
    /// brace inside a string does not end a module early, and an unclosed module stays.
    #[test]
    fn the_test_module_cut_skips_only_the_modules_lines() {
        let text = concat!(
            "mod outer {\n    #[cfg(test)]\n    mod tests {\n        const S: &str = \"}\";\n",
            "    }\n    fn kept() {}\n}\n",
            "#[cfg(test)]\nmod tests {\n    fn f() {\n    }\n    const T: &str = \"\n}\n\";\n}\n",
            "after();\n"
        );
        assert_eq!(
            without_test_modules(text),
            "mod outer {\n    fn kept() {}\n}\n\";\n}\nafter();\n",
            "a `}}` line inside a string is the one case the line rule cannot see; it ends the \
             skip early, so the scan reads more, never less"
        );
        let unclosed = "#[cfg(test)]\nmod tests {\n    call();\n";
        assert_eq!(without_test_modules(unclosed), unclosed);
        let after = "#[cfg(test)]\nmod tests {\n}\nreal();\n";
        assert_eq!(without_test_modules(after), "real();\n");
    }

    /// The bootstrap is the only command script a window gets: outside tests, the one
    /// `invoke_system(` call (method `.invoke_system(` or the UFCS form
    /// `Builder::invoke_system(b, ..)`) is `shell_builder`'s and nothing appends to the invoke
    /// script (a plugin or a second call would replace or extend the guarded copy). Every `.rs`
    /// file under this crate's `src/` is read, all of it but its inline test modules. Out of scope:
    /// dependencies and the workspace's other crates, which are not read. `JADE_PIN_SRC=<dir>`
    /// scans another tree instead (for red proofs on a scratch copy without a rebuild).
    #[test]
    fn the_bootstrap_is_the_only_invoke_script() {
        // Built from parts so this test's own text is not a hit.
        let install = concat!("invoke_", "system(");
        let append = concat!("append_invoke_", "initialization_script");
        let src = std::env::var_os("JADE_PIN_SRC").map_or_else(
            || std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
            std::path::PathBuf::from,
        );
        println!("scanning {}", src.display());
        let mut installs = Vec::new();
        let mut appends = Vec::new();
        let mut dirs = vec![src.clone()];
        while let Some(dir) = dirs.pop() {
            for entry in std::fs::read_dir(&dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    dirs.push(path);
                    continue;
                }
                if path.extension().is_none_or(|e| e != "rs") {
                    continue;
                }
                let text = std::fs::read_to_string(&path).unwrap();
                let code = without_test_modules(&text);
                let rel = path.strip_prefix(&src).unwrap().display().to_string();
                installs.extend(code.matches(install).map(|_| rel.clone()));
                appends.extend(code.matches(append).map(|_| rel.clone()));
            }
        }
        assert_eq!(installs, ["lib.rs"], "`{install}` calls outside tests");
        assert!(appends.is_empty(), "`{append}` outside tests: {appends:?}");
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
