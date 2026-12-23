//! WebRTC and preconnect links in this OS's own webview, without Jade's shell (SEC-CARD-NET-b1).
//! It exists for macOS, where the tests in `src/shell/webrtc_proof.rs` can't run and the shell
//! can't turn WebRTC off (`unsafe_code = "forbid"`): what does WKWebView do in the top page, the
//! card frame and a srcdoc child of it? The harness and what it measures:
//! `src/shell/webrtc_harness.rs`.
//!
//! ```text
//! cargo run -p jade-app --example webrtc_probe
//! cargo run -p jade-app --example webrtc_probe -- -WebKitDebugPeerConnectionEnabled NO
//! ```
//!
//! The second form measures whether a user default turns WebRTC off (option M2). macOS reads
//! `-<key> <value>` pairs of a process's own arguments as user defaults for that process
//! (`NSArgumentDomain`), so nothing is saved to disk and the probe needs no code for it. The key
//! names are from memory and undocumented. A constructor that is still there means "these keys do
//! nothing on this macOS", not "no key can".
//!
//! This measures; it does not judge. Exit codes: 0 measured; 1 NOT MEASURED (a document did not
//! report, the control link did not connect or, with no `-WebKit…` argument, the top page's
//! WebRTC reached no listener, so a zero elsewhere means nothing); 3 the run failed.

#[path = "../src/shell/webrtc_harness.rs"]
mod webrtc_harness;

use jade_app_lib::protocols;
use webrtc_harness::{CHANNELS, DOCS, Observed, run};

/// Why the numbers of a run can't be trusted, if they can't.
fn not_measured(seen: &Observed, with_defaults: bool) -> Option<String> {
    if let Some(doc) = DOCS.into_iter().find(|doc| seen.ctor(doc).is_none()) {
        return Some(format!("the {doc} document did not report"));
    }
    if seen.connections("link-top") == 0 {
        return Some("the control preconnect link did not connect".to_owned());
    }
    if !with_defaults && seen.bytes("stun-top") == 0 {
        return Some("the top page's WebRTC reached no listener".to_owned());
    }
    None
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let with_defaults = args.iter().any(|a| a.starts_with("-WebKit"));
    let dir = std::env::temp_dir().join(format!("jade-webrtc-probe-{}", std::process::id()));
    let outcome = run(
        protocols::register(tauri::Builder::default()),
        &dir,
        |app| {
            tauri::WebviewWindowBuilder::new(app, "main", Default::default())
                .title("webrtc probe")
                .build()
                .map(|_| ())
                .map_err(|e| format!("could not open the window: {e}"))
        },
    );
    // Only this run's own folder; a leftover in the temp folder does no harm.
    let _ = std::fs::remove_dir_all(&dir);
    let code = match outcome {
        Ok(seen) => {
            let scenario = format!("no shell, arguments [{}]", args.join(" "));
            print!("{}", seen.table(&scenario));
            match not_measured(&seen, with_defaults) {
                None => {
                    println!("RESULT: MEASURED");
                    for channel in CHANNELS {
                        if seen.bytes(&format!("{channel}-top")) == 0 {
                            let why = seen.untried("top", channel).unwrap_or("no error");
                            println!(
                                "RESULT: {channel} NOT MEASURED, the top page sent nothing ({why})"
                            );
                        }
                    }
                    0
                }
                Some(why) => {
                    println!("RESULT: NOT MEASURED, {why}");
                    1
                }
            }
        }
        Err(e) => {
            println!("RESULT: FAILED, {e}");
            3
        }
    };
    std::process::exit(code);
}
