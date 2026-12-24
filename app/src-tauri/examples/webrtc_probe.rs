//! WebRTC and preconnect links in this OS's own webview, without Jade's shell (SEC-CARD-NET-b1),
//! and the same with what Jade's windows carry on macOS (MAC-PROXY). It exists for
//! macOS, where the tests in `src/shell/webrtc_proof.rs` can't run. The harness and what it
//! measures: `src/shell/webrtc_harness.rs`.
//!
//! ```text
//! cargo run -p jade-app --example webrtc_probe
//! cargo run -p jade-app --example webrtc_probe -- --dead-proxy
//! cargo run -p jade-app --example webrtc_probe -- --no-constructors
//! cargo run -p jade-app --example webrtc_probe -- --far 192.0.2.1 --packets packets.log
//! ```
//!
//! With `--dead-proxy`, `--no-constructors` or both, it runs itself without them first (the
//! control, in its own process), then with them, and judges. The page, the card, its image and its
//! sound must load. `--dead-proxy`: no preconnect link may connect (on macOS the links, which
//! name this machine's own address, are printed and `--far` judges); what the resolver does is
//! printed without a verdict. `--no-constructors` (`webrtc::NO_CONSTRUCTORS` in every frame): no
//! document may have a WebRTC constructor or send anything, more kinds of frames included
//! (`FRAMES` in the harness).
//!
//! `--far <address>` shows where a connection to an address outside this machine goes. The card
//! preconnects to it over http and https, and the proxy is a listener that prints each request it
//! gets. A control without a proxy runs first with the next address up, and at the end the probe
//! itself connects to the one after that. `--packets <file>` is what `tcpdump -n -l` writes beside
//! it: no packet may go to the address directly, and the proxy must have been asked for it.
//! Without a complete capture that counts as not measured.
//!
//! `--dns-port <port>` adds links that name hosts under `webview-probe.test` and counts who asks
//! that port on 127.0.0.1 for them. On macOS a file `/etc/resolver/webview-probe.test` with
//! `nameserver 127.0.0.1` and `port <port>` sends the questions there. Don't use it without: the
//! questions then go to the machine's own resolver.
//!
//! Exit codes: 0 measured, and every check passed; 1 NOT MEASURED (a document
//! did not report, the control link did not connect or, in a control run, the top page's WebRTC
//! reached no listener, so a zero elsewhere means nothing); 3 a bad argument or a run that failed; 4 a check failed.

// The shell's own proxy setting and script; the rest of that file is for the shell.
#[allow(dead_code)]
#[path = "../src/shell/webrtc.rs"]
mod webrtc;
#[path = "../src/shell/webrtc_harness.rs"]
mod webrtc_harness;

use std::collections::BTreeMap;
use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use jade_app_lib::profile::{AppState, ProfileStore};
use jade_app_lib::protocols;
use jade_core::time::SystemClock;
use serde_json::{Value, json};
use tauri::Url;
use webrtc_harness::{
    CARD_LINKS, CHANNELS, DOCS, Extras, MEDIA, Observed, Outcome, far_addresses, judge_far,
    judge_proxy, judge_script, media_bytes, run,
};

const DEAD_PROXY: &str = "--dead-proxy";
const NO_CONSTRUCTORS: &str = "--no-constructors";
const FAR: &str = "--far";
const PACKETS: &str = "--packets";
const DNS_PORT: &str = "--dns-port";
/// Added to the arguments of the control: no switch counts, the pages stay the same.
const CONTROL: &str = "--control";
/// The line a control run prints for the judged run.
const FACTS_LINE: &str = "FACTS ";

/// Why the numbers of a control run can't be trusted, if they can't.
fn not_measured(seen: &Observed) -> Option<String> {
    if let Some(doc) = DOCS.into_iter().find(|doc| seen.ctor(doc).is_none()) {
        return Some(format!("the {doc} document did not report"));
    }
    if seen.connections("link-top") == 0 {
        return Some("the control preconnect link did not connect".to_owned());
    }
    if seen.bytes("stun-top") == 0 {
        return Some("the top page's WebRTC reached no listener".to_owned());
    }
    None
}

/// An open profile in `dir` with the image and the sound the card asks for.
fn profile(dir: &Path) -> Result<AppState, String> {
    let store = ProfileStore::new(dir).map_err(|e| format!("no profile folder: {e:?}"))?;
    let state = AppState::new(store, Arc::new(SystemClock));
    state
        .open_on_launch()
        .map_err(|e| format!("no profile: {e:?}"))?;
    for (name, bytes) in MEDIA.into_iter().zip(media_bytes()) {
        state
            .with_col_blocking(|col| col.add_media_file(name, &bytes))
            .map_err(|e| format!("could not store {name}: {e:?}"))?;
    }
    Ok(state)
}

/// One window on the harness's pages, with this proxy and, if asked, the shell's script.
fn observe(proxy: Option<Url>, script: bool, extras: Extras) -> Result<Observed, String> {
    let dir = std::env::temp_dir().join(format!("jade-webrtc-probe-{}", std::process::id()));
    let outcome = profile(&dir.join("profile")).and_then(|state| {
        let mut builder = protocols::register(tauri::Builder::default()).manage(state);
        if script {
            // Added as the shell's plugin adds it, but alone, so that it is what is measured.
            let plugin = tauri::plugin::Builder::<tauri::Wry>::new("webrtc-probe")
                .js_init_script_on_all_frames(webrtc::NO_CONSTRUCTORS)
                .build();
            builder = builder.plugin(plugin);
        }
        run(builder, &dir, extras, |app| {
            let window = tauri::WebviewWindowBuilder::new(app, "main", Default::default())
                .title("webrtc probe");
            let window = match proxy {
                Some(url) => window.proxy_url(url),
                None => window,
            };
            window
                .build()
                .map(|_| ())
                .map_err(|e| format!("could not open the window: {e}"))
        })
    });
    // Only this run's own folder; a leftover in the temp folder does no harm.
    let _ = std::fs::remove_dir_all(&dir);
    outcome
}

/// What [`judge_proxy`] and [`judge_script`] compare.
fn facts(seen: &Observed) -> Value {
    let docs: BTreeMap<_, _> = DOCS.map(|d| (d, seen.ctor(d).is_some())).into();
    let links: BTreeMap<_, _> = ["link-top"]
        .into_iter()
        .chain(CARD_LINKS)
        .map(|link| (link, seen.connections(link)))
        .collect();
    let mut ctors = BTreeMap::new();
    let mut sent = BTreeMap::new();
    for doc in seen.docs() {
        ctors.insert(doc, seen.ctor(doc));
        for channel in CHANNELS {
            let name = format!("{channel}-{doc}");
            let count = seen.connections(&name) + seen.bytes(&name);
            sent.insert(name, count);
        }
    }
    json!({"docs": docs, "links": links, "media": seen.card_media(), "ctors": ctors, "sent": sent})
}

/// What this program sees with no switch, from a process of its own.
fn control(args: &[String]) -> Result<Value, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let out = std::process::Command::new(exe)
        .args(args)
        .arg(CONTROL)
        .output()
        .map_err(|e| format!("could not start the control: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout);
    print!("{text}");
    eprint!("{}", String::from_utf8_lossy(&out.stderr));
    text.lines()
        .find_map(|line| line.strip_prefix(FACTS_LINE))
        .and_then(|facts| serde_json::from_str(facts).ok())
        .ok_or_else(|| "the control printed no numbers".to_owned())
}

/// A proxy that refuses everything and keeps the first line of each request.
fn logging_proxy() -> io::Result<(Url, Arc<Mutex<Vec<String>>>)> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let url =
        Url::parse(&format!("http://{}", listener.local_addr()?)).map_err(io::Error::other)?;
    let log = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&log);
    std::thread::spawn(move || {
        while let Ok((mut stream, _)) = listener.accept() {
            let seen = Arc::clone(&seen);
            std::thread::spawn(move || {
                let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
                let mut buf = [0; 2048];
                let n = stream.read(&mut buf).unwrap_or(0);
                let text = String::from_utf8_lossy(&buf[..n]).into_owned();
                let line = text
                    .lines()
                    .next()
                    .unwrap_or("a connection without a request");
                seen.lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .push(line.to_owned());
                let _ = stream.write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n");
            });
        }
    });
    Ok((url, log))
}

/// The `--far` run.
fn far(args: &[String], first: Ipv4Addr, extras: Extras) -> Result<i32, String> {
    let control = control(args)?;
    let (proxy, log) = logging_proxy().map_err(|e| format!("no logging proxy: {e}"))?;
    let seen = observe(Some(proxy), false, extras)?;
    print!("{}", seen.table("no shell, a proxy that logs"));
    let asked = log.lock().unwrap_or_else(PoisonError::into_inner).clone();
    println!("RESULT: the proxy got {} connections", asked.len());
    for line in &asked {
        println!("RESULT: the proxy was asked: {line}");
    }
    // Shows that the capture still runs. Nothing answers there, so it ends in an error.
    let [_, _, last] = far_addresses(first);
    let _ = TcpStream::connect_timeout(&SocketAddr::from((last, 80)), Duration::from_secs(1));
    std::thread::sleep(Duration::from_secs(2));
    let packets = match value::<PathBuf>(args, PACKETS)? {
        Some(file) => std::fs::read_to_string(&file)
            .map_err(|e| format!("could not read {}: {e}", file.display()))?,
        None => String::new(),
    };
    let mut checks = loads(&control, &facts(&seen));
    checks.extend(judge_far(first, &packets, &asked));
    Ok(verdict(args, &checks))
}

/// [`judge_proxy`] without its links.
fn loads(control: &Value, now: &Value) -> Vec<(String, Outcome)> {
    let mut checks = judge_proxy(control, now);
    checks.retain(|(what, _)| !what.starts_with("link-"));
    checks
}

/// Prints the checks and turns them into the exit code.
fn verdict(args: &[String], checks: &[(String, Outcome)]) -> i32 {
    println!("RESULT: checks of [{}]", args.join(" "));
    for (what, outcome) in checks {
        println!("RESULT: {what}: {outcome:?}");
    }
    let any = |wanted| checks.iter().any(|(_, outcome)| *outcome == wanted);
    if any(Outcome::Failed) {
        4
    } else if any(Outcome::NotMeasured) {
        1
    } else {
        0
    }
}

fn judged(args: &[String], proxy: bool, script: bool, extras: Extras) -> Result<i32, String> {
    let control = control(args)?;
    // What a macOS build that carries its own page gets, on any system this runs on.
    let seen = observe(webrtc::proxy_for(true, !proxy), script, extras)?;
    let name = format!("no shell, arguments [{}]", args.join(" "));
    print!("{}", seen.table(&name));
    let now = facts(&seen);
    // Without the proxy the links are free to connect.
    let judge_links = proxy && !cfg!(target_os = "macos");
    let mut checks = if judge_links {
        judge_proxy(&control, &now)
    } else {
        loads(&control, &now)
    };
    if proxy && !judge_links {
        println!(
            "RESULT: connections to this machine's own address, not judged: {} (control {})",
            now["links"], control["links"]
        );
    }
    if script {
        checks.extend(judge_script(&seen.docs(), &control, &now));
    }
    Ok(verdict(args, &checks))
}

fn bare(args: &[String], extras: Extras) -> Result<i32, String> {
    let seen = observe(None, false, extras)?;
    let name = format!("no shell, arguments [{}]", args.join(" "));
    print!("{}", seen.table(&name));
    println!("{FACTS_LINE}{}", facts(&seen));
    if let Some(why) = not_measured(&seen) {
        println!("RESULT: NOT MEASURED, {why}");
        return Ok(1);
    }
    println!("RESULT: MEASURED");
    for channel in CHANNELS {
        if seen.bytes(&format!("{channel}-top")) == 0 {
            let why = seen.untried("top", channel).unwrap_or("no error");
            println!("RESULT: {channel} NOT MEASURED, the top page sent nothing ({why})");
        }
    }
    Ok(0)
}

/// The value after `name`, if the switch is there.
fn value<T: std::str::FromStr>(args: &[String], name: &str) -> Result<Option<T>, String> {
    let Some(at) = args.iter().position(|a| a == name) else {
        return Ok(None);
    };
    let parsed = args.get(at + 1).and_then(|v| v.parse().ok());
    parsed
        .map(Some)
        .ok_or_else(|| format!("{name} needs a value"))
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let has = |name: &str| args.iter().any(|a| a == name);
    let (proxy, script) = (has(DEAD_PROXY), has(NO_CONSTRUCTORS));
    let is_control = has(CONTROL);
    let outcome = value::<u16>(&args, DNS_PORT).and_then(|dns| {
        let address = value::<Ipv4Addr>(&args, FAR)?;
        let extras = Extras {
            dns,
            frames: script,
            far: address.map(|ip| far_addresses(ip)[usize::from(is_control)]),
        };
        match address {
            _ if is_control => bare(&args, extras),
            Some(first) => far(&args, first, extras),
            None if proxy || script => judged(&args, proxy, script, extras),
            None => bare(&args, extras),
        }
    });
    std::process::exit(outcome.unwrap_or_else(|e| {
        println!("RESULT: FAILED, {e}");
        3
    }));
}
