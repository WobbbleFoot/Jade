//! What a real webview does with WebRTC and preconnect links (SEC-CARD-NET-b1). Shared by the
//! tests in `webrtc_proof.rs` and by `examples/webrtc_probe.rs` (macOS), which includes this file
//! by path because `shell` is private; so it uses public modules only.
//!
//! One window shows three documents: the top page (no CSP), the card frame as the app embeds it
//! (sandboxed, the card protocol, the card CSP) and a srcdoc child that the card frame creates.
//! Each one says whether it has a peer connection constructor and, if so, tries every way out that
//! WebRTC offers ([`CHANNELS`]), each on its own port: a STUN server, a TURN server over UDP and
//! over TCP, and a forged ICE candidate over UDP and over TCP. The forged ones need no server: the
//! page answers its own offer and names any address as the other side. Each also has a
//! `<link rel=preconnect>`: the top page and the srcdoc child as markup, the card frame once as
//! markup and once by script. The card frame also loads one image and one sound ([`MEDIA`]) through the media protocol, which
//! works only where the caller's builder manages an open profile holding them.
//!
//! Every port belongs to one document and one method and listens on this machine's LAN address,
//! because Chromium never sends loopback to a proxy. What the listeners received is the evidence;
//! the pages' own words only say whether they ran.

use std::borrow::Cow;
use std::collections::BTreeMap;
use std::io::{self, Read};
use std::net::{IpAddr, Ipv4Addr, TcpListener, UdpSocket};
use std::path::Path;
use std::sync::mpsc::{RecvTimeoutError, channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use serde_json::{Value, json};
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::utils::config::{AppDirectoriesOverride, Csp};
use tauri::{AppHandle, Assets, Builder, Runtime, State, Wry};

use super::protocols::card::{FRAME_ASSET, FRAME_PATH};
use super::protocols::csp::{CARD_SCHEME, MEDIA_SCHEME, base_url};

/// The documents, by the name they report under.
pub const DOCS: [&str; 3] = ["top", "card", "srcdoc"];
/// The ways out through WebRTC. A listener is named `<channel>-<document>`; `turn` is TURN over TCP.
pub const CHANNELS: [&str; 5] = ["stun", "turnudp", "turn", "iceudp", "icetcp"];
/// The channels that arrive on a UDP port.
const UDP: [&str; 3] = ["stun", "turnudp", "iceudp"];
/// The channels this engine is not asked to try. WebKitGTK 2.54.5's web process crashed (SIGSEGV)
/// in the control window with all five, and with the three server channels; which one does it is
/// not known. STUN is what the control needs there: Jade's proof on Linux is that no document has a
/// constructor at all.
const SKIPPED: &[&str] = if cfg!(target_os = "linux") {
    &["turnudp", "turn", "iceudp", "icetcp"]
} else {
    &[]
};
/// The preconnect links, by the port each one names. `link-top` is the control.
pub const CARD_LINKS: [&str; 3] = ["link-card-markup", "link-card-script", "link-srcdoc"];
/// The media files the card asks for: an image and a sound.
pub const MEDIA: [&str; 2] = ["probe.gif", "probe.wav"];
const WATCHDOG: Duration = Duration::from_secs(60);
const EXIT_WATCHDOG: i32 = 2;

/// Run by every document. `T` maps a listener's name to its `ip:port`.
const DOC_JS: &str = r#"
const T = __TARGETS__;
const SKIPPED = __SKIPPED__;
const probeDoc = async (doc, media) => {
  const C = window.RTCPeerConnection || window.webkitRTCPeerConnection;
  const r = { doc, ctor: typeof C, origin: String(self.origin), candidates: 0, errors: {}, media };
  const kept = (window.__pcs = []); // kept from the garbage collector
  const offer = async (iceServers) => {
    const pc = new C({ iceServers });
    kept.push(pc);
    pc.onicecandidate = (e) => { if (e.candidate) r.candidates += 1; };
    pc.createDataChannel("x");
    await pc.setLocalDescription(await pc.createOffer());
    return pc;
  };
  // Answers its own offer, then names the listener as the other side.
  const forge = async (protocol, target, extra) => {
    const a = await offer([]);
    const b = new C();
    kept.push(b);
    await b.setRemoteDescription(a.localDescription);
    await b.setLocalDescription(await b.createAnswer());
    const lines = b.localDescription.sdp.split("\r\n").filter((l) => !l.startsWith("a=candidate"));
    await a.setRemoteDescription({ type: "answer", sdp: lines.join("\r\n") });
    const [ip, port] = target.split(":");
    await a.addIceCandidate({
      candidate: `candidate:1 1 ${protocol} 2122260223 ${ip} ${port} typ host${extra}`,
      sdpMid: "0",
      sdpMLineIndex: 0,
    });
  };
  const login = { username: "u", credential: "p" };
  const ways = {
    stun: (t) => offer([{ urls: "stun:" + t }]),
    turnudp: (t) => offer([{ urls: "turn:" + t, ...login }]),
    turn: (t) => offer([{ urls: "turn:" + t + "?transport=tcp", ...login }]),
    iceudp: (t) => forge("udp", t, ""),
    icetcp: (t) => forge("tcp", t, " tcptype passive"),
  };
  // Each on its own connections, so an engine that refuses one still runs the others.
  if (C) {
    await Promise.all(Object.entries(ways).map(async ([channel, go]) => {
      if (SKIPPED.includes(channel)) { r.errors[channel] = "left out on this engine"; return; }
      try { await go(T[channel + "-" + doc]); } catch (e) { r.errors[channel] = String(e); }
    }));
  }
  // Time for ICE and for the preconnects, whether or not there is a constructor.
  await new Promise((resolve) => setTimeout(resolve, 5000));
  top.postMessage({ webrtcProbe: r }, "*");
};
"#;

const TOP_JS: &str = r#"
const docs = {};
let sent = false;
const send = () => {
  if (sent) return;
  sent = true;
  window.__TAURI_INTERNALS__.invoke("probe_done", { docs });
};
addEventListener("message", (e) => {
  const r = e.data && e.data.webrtcProbe;
  if (!r) return;
  docs[r.doc] = r;
  if (Object.keys(docs).length === 3) send();
});
setTimeout(send, 25000);
probeDoc("top");
const frame = document.createElement("iframe");
frame.setAttribute("sandbox", "allow-scripts");
frame.src = __CARD_SRC__;
document.body.appendChild(frame);
"#;

const CARD_JS: &str = r#"
const media = {};
const image = new Image();
image.onload = () => { media.image = "loaded"; };
image.onerror = () => { media.image = "error"; };
image.src = __IMAGE__;
const sound = new Audio();
sound.preload = "auto";
sound.oncanplaythrough = () => { media.sound = "loaded"; };
sound.onerror = () => { media.sound = "error"; };
sound.src = __SOUND__;
probeDoc("card", media);
const link = document.createElement("link");
link.rel = "preconnect";
link.href = "http://" + T["link-card-script"];
document.head.appendChild(link);
const child = document.createElement("iframe");
child.srcdoc = __SRCDOC__;
document.body.appendChild(child);
"#;

/// A string as a JavaScript literal that can stand inside a `<script>`.
fn js_string(text: &str) -> String {
    json!(text).to_string().replace("</", "<\\/")
}

fn page(targets: &BTreeMap<String, String>, link: &str, script: &str) -> String {
    format!(
        "<!doctype html><html><head><meta charset=\"utf-8\">\
         <link rel=\"preconnect\" href=\"http://{}\"></head><body><script>{}{script}</script></body></html>",
        targets[link],
        DOC_JS
            .replace("__TARGETS__", &json!(targets).to_string())
            .replace("__SKIPPED__", &json!(SKIPPED).to_string()),
    )
}

struct Pages {
    top: String,
    card: String,
}

impl Pages {
    fn new(targets: &BTreeMap<String, String>, card_src: &str) -> Self {
        let srcdoc = page(targets, "link-srcdoc", "probeDoc(\"srcdoc\");");
        let [image, sound] = MEDIA.map(|f| js_string(&format!("{}{f}", base_url(MEDIA_SCHEME))));
        let card = CARD_JS
            .replace("__IMAGE__", &image)
            .replace("__SOUND__", &sound)
            .replace("__SRCDOC__", &js_string(&srcdoc));
        let top = TOP_JS.replace("__CARD_SRC__", &js_string(card_src));
        Pages {
            top: page(targets, "link-top", &top),
            card: page(targets, "link-card-markup", &card),
        }
    }
}

impl<R: Runtime> Assets<R> for Pages {
    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        match key.as_ref() {
            "/index.html" => Some(Cow::Borrowed(self.top.as_bytes())),
            FRAME_ASSET => Some(Cow::Borrowed(self.card.as_bytes())),
            _ => None,
        }
    }
    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }
    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

/// What one listener received. A TCP connection counts even when nothing is written on it.
#[derive(Clone, Copy, Debug, Default)]
struct Hit {
    connections: usize,
    bytes: usize,
}

/// What the listeners received, by name.
type Hits = Arc<Mutex<BTreeMap<String, Hit>>>;

fn add(hits: &Hits, name: &str, connections: usize, bytes: usize) {
    let mut hits = hits.lock().unwrap_or_else(PoisonError::into_inner);
    let hit = hits.entry(name.to_owned()).or_default();
    hit.connections += connections;
    hit.bytes += bytes;
}

/// This machine's address on its default route (connecting a UDP socket sends nothing), or
/// loopback when it has none.
pub fn lan_address() -> IpAddr {
    UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0))
        .and_then(|s| {
            s.connect((Ipv4Addr::new(192, 0, 2, 1), 9))?;
            s.local_addr()
        })
        .map_or(IpAddr::V4(Ipv4Addr::LOCALHOST), |a| a.ip())
}

/// One listener per document and method, on threads that live as long as the process.
fn listen(ip: IpAddr, hits: &Hits) -> io::Result<BTreeMap<String, String>> {
    let mut targets = BTreeMap::new();
    let named = |channel: &str| DOCS.map(|doc| format!("{channel}-{doc}"));
    for name in UDP.into_iter().flat_map(named) {
        let socket = UdpSocket::bind((ip, 0))?;
        targets.insert(name.clone(), socket.local_addr()?.to_string());
        let hits = Arc::clone(hits);
        std::thread::spawn(move || {
            let mut buf = [0; 2048];
            while let Ok((n, _)) = socket.recv_from(&mut buf) {
                add(&hits, &name, 0, n);
            }
        });
    }
    let tcp = CHANNELS.into_iter().filter(|c| !UDP.contains(c));
    let links = CARD_LINKS.map(str::to_owned);
    for name in tcp
        .flat_map(named)
        .chain(links)
        .chain(["link-top".to_owned()])
    {
        let listener = TcpListener::bind((ip, 0))?;
        targets.insert(name.clone(), listener.local_addr()?.to_string());
        let hits = Arc::clone(hits);
        std::thread::spawn(move || {
            while let Ok((mut stream, _)) = listener.accept() {
                add(&hits, &name, 1, 0);
                let (hits, name) = (Arc::clone(&hits), name.clone());
                std::thread::spawn(move || {
                    let mut buf = [0; 2048];
                    while let Ok(n @ 1..) = stream.read(&mut buf) {
                        add(&hits, &name, 0, n);
                    }
                });
            }
        });
    }
    Ok(targets)
}

/// What one run observed.
#[derive(Debug)]
pub struct Observed {
    docs: Value,
    hits: BTreeMap<String, Hit>,
    address: IpAddr,
}

impl Observed {
    /// `typeof` the constructor in `doc`, or `None` when that document never reported.
    pub fn ctor(&self, doc: &str) -> Option<&str> {
        self.docs[doc]["ctor"].as_str()
    }

    /// Why `doc` can't have tried `channel`: it never reported, or its script failed there.
    pub fn untried(&self, doc: &str, channel: &str) -> Option<&str> {
        match self.ctor(doc) {
            None => Some("no report"),
            Some(_) => self.docs[doc]["errors"][channel].as_str(),
        }
    }

    /// How the card's media loads ended: `loaded`, `error` or null, by `image` and `sound`.
    pub fn card_media(&self) -> &Value {
        &self.docs["card"]["media"]
    }

    /// The TCP connections the named listener accepted (always 0 for a UDP one).
    pub fn connections(&self, listener: &str) -> usize {
        self.hits.get(listener).map_or(0, |h| h.connections)
    }

    /// The bytes the named listener received.
    pub fn bytes(&self, listener: &str) -> usize {
        self.hits.get(listener).map_or(0, |h| h.bytes)
    }

    /// The observation, printed on every run; CI greps the `SUMMARY` lines.
    pub fn table(&self, scenario: &str) -> String {
        let version = tauri::webview_version().unwrap_or_else(|e| format!("unknown ({e})"));
        let mut out = format!(
            "SUMMARY webrtc, {scenario}, {}, webview {version}, listeners on {}\n",
            std::env::consts::OS,
            self.address
        );
        for doc in DOCS {
            out.push_str(&format!(
                "SUMMARY {doc}: constructor {}",
                self.ctor(doc).unwrap_or("NO REPORT")
            ));
            for channel in CHANNELS {
                let name = format!("{channel}-{doc}");
                out.push_str(&format!(", {channel} {} bytes", self.bytes(&name)));
                if !UDP.contains(&channel) {
                    out.push_str(&format!(" in {} connections", self.connections(&name)));
                }
            }
            out.push_str(&format!(" | {}\n", self.docs[doc]));
        }
        out.push_str(&format!(
            "SUMMARY preconnect connections: control link-top {}",
            self.connections("link-top")
        ));
        for link in CARD_LINKS {
            out.push_str(&format!(", {link} {}", self.connections(link)));
        }
        out.push_str(&format!("\nSUMMARY card media: {}\n", self.card_media()));
        out
    }
}

#[derive(Default)]
pub(super) struct Report(Mutex<Value>);

#[tauri::command]
pub(super) fn probe_done(docs: Value, app: AppHandle, state: State<'_, Arc<Report>>) {
    *state.0.lock().unwrap_or_else(PoisonError::into_inner) = docs;
    app.exit(0);
}

/// Runs an app made from `builder` (which must serve the card protocol) with its folders in `dir`
/// until its page has reported. `open` opens the one window, on any thread.
pub fn run(
    builder: Builder<Wry>,
    dir: &Path,
    open: impl FnOnce(&AppHandle<Wry>) -> Result<(), String>,
) -> Result<Observed, String> {
    let hits = Hits::default();
    let address = lan_address();
    let targets = listen(address, &hits).map_err(|e| format!("could not listen: {e}"))?;
    let card_src = format!(
        "{}{}",
        base_url(CARD_SCHEME),
        FRAME_PATH.trim_start_matches('/')
    );
    let docs = run_page(builder, dir, Pages::new(&targets, &card_src), None, open)?;
    let hits = hits.lock().unwrap_or_else(PoisonError::into_inner).clone();
    Ok(Observed {
        docs,
        hits,
        address,
    })
}

/// Runs an app made from `builder` on `assets` until its page calls `probe_done`, and returns the
/// `docs` it sent. `csp` is the app's policy, as `tauri.conf.json` sets it; `None` sends none.
pub fn run_page(
    builder: Builder<Wry>,
    dir: &Path,
    assets: impl Assets<Wry>,
    csp: Option<String>,
    open: impl FnOnce(&AppHandle<Wry>) -> Result<(), String>,
) -> Result<Value, String> {
    run_page_with(
        tauri::generate_handler![probe_done],
        builder,
        dir,
        assets,
        csp,
        open,
    )
}

/// [`run_page`] with more `commands` than `probe_done`, which must be one of them.
pub fn run_page_with(
    commands: impl Fn(tauri::ipc::Invoke<Wry>) -> bool + Send + Sync + 'static,
    builder: Builder<Wry>,
    dir: &Path,
    assets: impl Assets<Wry>,
    csp: Option<String>,
    open: impl FnOnce(&AppHandle<Wry>) -> Result<(), String>,
) -> Result<Value, String> {
    let mut context = tauri::test::mock_context::<Wry, _>(assets);
    context.config_mut().app.security.csp = csp.map(Csp::Policy);
    context.config_mut().identifier = "org.example.webrtc-probe".to_owned();
    context.config_mut().app.app_directories_override =
        Some(AppDirectoriesOverride::Root(dir.to_path_buf()));

    let report = Arc::new(Report::default());
    let app = builder
        .manage(Arc::clone(&report))
        .invoke_handler(commands)
        .build(context)
        .map_err(|e| format!("could not build the app: {e}"))?;
    open(app.handle())?;

    let (ended, wait) = channel::<()>();
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        if wait.recv_timeout(WATCHDOG) == Err(RecvTimeoutError::Timeout) {
            handle.exit(EXIT_WATCHDOG);
        }
    });
    let code = app.run_return(|_, _| {});
    drop(ended);
    if code != 0 {
        return Err(format!(
            "the page did not report (exit {code}; {EXIT_WATCHDOG} is the {} s watchdog)",
            WATCHDOG.as_secs()
        ));
    }
    let docs = report
        .0
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .clone();
    Ok(docs)
}
