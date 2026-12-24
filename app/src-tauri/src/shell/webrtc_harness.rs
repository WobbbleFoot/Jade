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
//! works only where the caller's builder manages an open profile holding them. With a DNS port the top
//! page and the card also name hosts under [`DNS_ZONE`] ([`NAMES`]), and a listener there counts
//! who asked for them; the system must be set to ask that port for that zone.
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
/// More documents, with [`Extras::frames`]: a srcdoc child of the srcdoc child, one that a script
/// adds a second after the card ran, a card frame that navigated itself, a child without a source
/// (its parent looks for the constructor in it) and a `javascript:` child, in the markup and added
/// by a script. The last two are controls in the top page, whose children share its origin.
pub const FRAMES: [&str; 8] = [
    "nested",
    "late",
    "navigated",
    "blank",
    "js-markup",
    "js-script",
    "blank-top",
    "js-top",
];
/// The documents that must not run at all, so the page doesn't wait for them.
const NEVER_RUN: [&str; 2] = ["js-markup", "js-script"];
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
/// The zone the caller points at the DNS port. `.test` never exists on the internet (RFC 2606).
pub const DNS_ZONE: &str = "webview-probe.test";
/// The host names in links, by link type and document.
pub const NAMES: [&str; 4] = [
    "dns-prefetch-top",
    "dns-prefetch-card",
    "preconnect-top",
    "preconnect-card",
];

/// What a run does beyond the basic one.
#[derive(Clone, Copy, Debug, Default)]
pub struct Extras {
    /// The port of the DNS listener ([`NAMES`]).
    pub dns: Option<u16>,
    /// Also the documents in [`FRAMES`].
    pub frames: bool,
    /// An address nothing listens on: the card preconnects to it over http and https.
    pub far: Option<Ipv4Addr>,
}

impl Extras {
    /// The documents of the run.
    pub fn docs(&self) -> Vec<&'static str> {
        let more: &[&str] = if self.frames { &FRAMES } else { &[] };
        DOCS.iter().chain(more).copied().collect()
    }
}

const WATCHDOG: Duration = Duration::from_secs(60);
const EXIT_WATCHDOG: i32 = 2;

/// Run by every document. `T` maps a listener's name to its `ip:port`.
const DOC_JS: &str = r#"
const T = __TARGETS__;
const SKIPPED = __SKIPPED__;
const FRAMES = __FRAMES__;
const probeDoc = async (doc, media, from = window) => {
  const C = from.RTCPeerConnection || from.webkitRTCPeerConnection;
  const r = { doc, ctor: typeof C, origin: String(self.origin), candidates: 0, errors: {}, media };
  const kept = (window.__pcs ||= []); // kept from the garbage collector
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
const addFrame = (html, src) => {
  const frame = document.createElement("iframe");
  if (html) frame.srcdoc = html;
  if (src) frame.src = src;
  document.body.appendChild(frame);
  return frame;
};
// A child without a source runs no script of its own, so its parent looks into it: at once, and
// again when the engine has had time to finish the child.
const probeBlank = async (doc) => {
  const child = addFrame().contentWindow;
  let refused = null;
  for (const wait of [0, 1000]) {
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    try {
      refused = null;
      if (child.RTCPeerConnection || child.webkitRTCPeerConnection) {
        return probeDoc(doc, undefined, child);
      }
    } catch (e) { refused = String(e); }
  }
  const r = { doc, ctor: refused ? "refused" : "undefined", errors: refused ? { all: refused } : {} };
  top.postMessage({ webrtcProbe: r }, "*");
};
"#;

const TOP_JS: &str = r#"
const docs = {};
const WAIT_FOR = __WAIT_FOR__;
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
  if (WAIT_FOR.every((doc) => docs[doc])) send();
});
setTimeout(send, 25000);
probeDoc("top");
const frame = document.createElement("iframe");
frame.setAttribute("sandbox", "allow-scripts");
frame.src = __CARD_SRC__;
document.body.appendChild(frame);
if (FRAMES) {
  probeBlank("blank-top");
  addFrame(null, __JS_TOP__);
  const goes = frame.cloneNode();
  goes.src += "?go";
  document.body.appendChild(goes);
}
"#;

const CARD_JS: &str = r#"
if (location.search === "?go") location.replace("?navigated");
else if (location.search === "?navigated") probeDoc("navigated");
else {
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
addFrame(__SRCDOC__);
if (FRAMES) {
  probeBlank("blank");
  addFrame(null, __JS_SCRIPT__);
  setTimeout(() => addFrame(__LATE__), 1000);
}
}
"#;

/// The address of a `javascript:` child: it says that it ran, then asks its STUN listener. No
/// double quotes, so it can stand in an attribute.
fn js_url(targets: &BTreeMap<String, String>, doc: &str) -> String {
    let stun = targets
        .get(&format!("stun-{doc}"))
        .map_or("", String::as_str);
    format!(
        "javascript:top.postMessage({{webrtcProbe:{{doc:'{doc}',ctor:typeof RTCPeerConnection,\
         errors:{{}}}}}},'*');window.pc=new RTCPeerConnection({{iceServers:[{{urls:'stun:{stun}'}}]}});\
         pc.createDataChannel('x');pc.createOffer().then((o)=>pc.setLocalDescription(o));void 0"
    )
}

/// A string as a JavaScript literal that can stand inside a `<script>`.
fn js_string(text: &str) -> String {
    json!(text).to_string().replace("</", "<\\/")
}

/// The links of `doc` that name hosts under [`DNS_ZONE`].
fn name_links(doc: &str) -> String {
    let link = |name: &str| {
        let rel = name.strip_suffix(doc)?.strip_suffix('-')?;
        Some(format!(
            "<link rel=\"{rel}\" href=\"http://{name}.{DNS_ZONE}\">"
        ))
    };
    NAMES.into_iter().filter_map(link).collect()
}

/// A page: `head` and `body` are markup before the script.
fn page(
    targets: &BTreeMap<String, String>,
    extras: &Extras,
    link: &str,
    (head, body): (&str, &str),
    script: &str,
) -> String {
    format!(
        "<!doctype html><html><head><meta charset=\"utf-8\">\
         <link rel=\"preconnect\" href=\"http://{}\">{head}</head><body>{body}<script>{}{script}</script></body></html>",
        targets[link],
        DOC_JS
            .replace("__TARGETS__", &json!(targets).to_string())
            .replace("__SKIPPED__", &json!(SKIPPED).to_string())
            .replace("__FRAMES__", &json!(extras.frames).to_string()),
    )
}

struct Pages {
    top: String,
    card: String,
}

impl Pages {
    fn new(targets: &BTreeMap<String, String>, card_src: &str, extras: &Extras) -> Self {
        let page =
            |link, markup: (&str, &str), script: &str| page(targets, extras, link, markup, script);
        let names = |doc| extras.dns.map_or(String::new(), |_| name_links(doc));
        let child = |script: &str| page("link-srcdoc", ("", ""), script);
        let nested = js_string(&child("probeDoc(\"nested\");"));
        let srcdoc = child(&format!(
            "probeDoc(\"srcdoc\"); if (FRAMES) addFrame({nested});"
        ));
        let far = extras.far.map_or(String::new(), |ip| {
            ["http", "https"]
                .map(|scheme| format!("<link rel=\"preconnect\" href=\"{scheme}://{ip}/\">"))
                .concat()
        });
        let js_markup = if extras.frames {
            format!("<iframe src=\"{}\"></iframe>", js_url(targets, "js-markup"))
        } else {
            String::new()
        };
        let mut wait_for = extras.docs();
        wait_for.retain(|doc| !NEVER_RUN.contains(doc));
        let [image, sound] = MEDIA.map(|f| js_string(&format!("{}{f}", base_url(MEDIA_SCHEME))));
        let card = CARD_JS
            .replace("__IMAGE__", &image)
            .replace("__SOUND__", &sound)
            .replace("__SRCDOC__", &js_string(&srcdoc))
            .replace("__JS_SCRIPT__", &js_string(&js_url(targets, "js-script")))
            .replace("__LATE__", &js_string(&child("probeDoc(\"late\");")));
        let top = TOP_JS
            .replace("__CARD_SRC__", &js_string(card_src))
            .replace("__JS_TOP__", &js_string(&js_url(targets, "js-top")))
            .replace("__WAIT_FOR__", &json!(wait_for).to_string());
        Pages {
            top: page("link-top", (&names("top"), ""), &top),
            card: page(
                "link-card-markup",
                (&(names("card") + &far), &js_markup),
                &card,
            ),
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
fn listen(ip: IpAddr, extras: &Extras, hits: &Hits) -> io::Result<BTreeMap<String, String>> {
    let mut targets = BTreeMap::new();
    let docs = extras.docs();
    let named = |channel: &str| -> Vec<String> {
        docs.iter().map(|doc| format!("{channel}-{doc}")).collect()
    };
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

/// Counts the questions for a name in [`NAMES`] that reach `port`, and answers "no such name".
fn listen_dns(port: u16, hits: &Hits) -> io::Result<()> {
    let socket = UdpSocket::bind((Ipv4Addr::LOCALHOST, port))?;
    let hits = Arc::clone(hits);
    std::thread::spawn(move || {
        let mut buf = [0; 2048];
        while let Ok((n, from)) = socket.recv_from(&mut buf) {
            // A question starts after the 12-byte header: one length byte, then the first label.
            let end = 13 + buf[12] as usize;
            if n < end {
                continue;
            }
            let label = String::from_utf8_lossy(&buf[13..end]).to_ascii_lowercase();
            if NAMES.contains(&label.as_str()) {
                add(&hits, &label, 0, n);
            }
            (buf[2], buf[3]) = (0x81, 0x83);
            let _ = socket.send_to(&buf[..n], from);
        }
    });
    Ok(())
}

/// What one run observed.
#[derive(Debug)]
pub struct Observed {
    docs: Value,
    hits: BTreeMap<String, Hit>,
    address: IpAddr,
    extras: Extras,
}

impl Observed {
    /// The documents of the run.
    pub fn docs(&self) -> Vec<&'static str> {
        self.extras.docs()
    }

    /// `typeof` the constructor in `doc` (`refused`: its parent may not look into it), or `None`
    /// when that document never reported.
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
        for doc in self.docs() {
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
        if self.extras.dns.is_some() {
            out.push_str("SUMMARY bytes asked of the DNS listener:");
            for name in NAMES {
                out.push_str(&format!(" {name} {}", self.bytes(name)));
            }
            out.push('\n');
        }
        out
    }
}

/// How one check of the dead proxy ended.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Outcome {
    Ok,
    /// A link connected, or something that works without the proxy doesn't with it.
    Failed,
    /// The control didn't show it either, so the run with the proxy proves nothing.
    NotMeasured,
}

/// Compares the facts of a run with the proxy to those of a control without it (`docs`: which
/// documents reported, `links`: the connections of each link, `media`: how the card's loads ended):
/// no link may connect, and the documents and the card's media must still load.
pub fn judge_proxy(control: &Value, proxy: &Value) -> Vec<(String, Outcome)> {
    let mut checks = Vec::new();
    for link in ["link-top"].into_iter().chain(CARD_LINKS) {
        let count = |facts: &Value| facts["links"][link].as_u64();
        let outcome = match (count(control), count(proxy)) {
            (_, Some(1..)) => Outcome::Failed,
            (Some(1..), Some(0)) => Outcome::Ok,
            _ => Outcome::NotMeasured,
        };
        checks.push((format!("{link} connects to nothing"), outcome));
    }
    let mut works = |what: String, control: bool, proxy: bool| {
        let outcome = match (control, proxy) {
            (_, true) => Outcome::Ok,
            (true, false) => Outcome::Failed,
            (false, false) => Outcome::NotMeasured,
        };
        checks.push((what, outcome));
    };
    for doc in DOCS {
        let ran = |facts: &Value| facts["docs"][doc] == true;
        works(format!("the {doc} document runs"), ran(control), ran(proxy));
    }
    for kind in ["image", "sound"] {
        let loaded = |facts: &Value| facts["media"][kind] == "loaded";
        works(
            format!("the card's {kind} loads"),
            loaded(control),
            loaded(proxy),
        );
    }
    checks
}

/// Compares a run whose windows take the WebRTC constructors away to a control that keeps them, as
/// [`judge_proxy`] does (`ctors`: `typeof` the constructor in each document, `sent`: the bytes and
/// connections of each listener). No document may have one or send anything, a child without a
/// source must be closed to the card, and a `javascript:` child must not run.
pub fn judge_script(docs: &[&str], control: &Value, script: &Value) -> Vec<(String, Outcome)> {
    use Outcome::{Failed, NotMeasured, Ok};
    let ctor = |facts: &Value, doc: &str| facts["ctors"][doc].as_str().map(str::to_owned);
    let sent = |facts: &Value, channel: &str, doc: &str| {
        facts["sent"][format!("{channel}-{doc}")].as_u64()
    };
    // The way in works where the engine allows it: the top page's own children.
    let opens = |doc: &str| ctor(control, doc).as_deref() == Some("function");
    let mut checks = Vec::new();
    for &doc in docs {
        let after = ctor(script, doc);
        match doc {
            "blank-top" | "js-top" => {}
            "blank" => checks.push((
                "blank is closed to the card".to_owned(),
                match after.as_deref() {
                    Some("refused") if opens("blank-top") => Ok,
                    Some("refused") | None => NotMeasured,
                    Some(_) => Failed,
                },
            )),
            _ if NEVER_RUN.contains(&doc) => {
                let any = CHANNELS.iter().any(|c| sent(script, c, doc) > Some(0));
                let outcome = if after.is_some() || any {
                    Failed
                } else if opens("js-top") && ctor(script, "js-top").is_some() {
                    Ok
                } else {
                    NotMeasured
                };
                checks.push((format!("{doc} doesn't run"), outcome));
            }
            _ => {
                let outcome = match (ctor(control, doc).as_deref(), after.as_deref()) {
                    (_, Some("function")) => Failed,
                    (Some("function"), Some("undefined")) => Ok,
                    _ => NotMeasured,
                };
                checks.push((format!("{doc} has no constructor"), outcome));
                // One channel of the control is enough: a busy machine may leave another silent.
                let control_sent = CHANNELS.iter().any(|c| sent(control, c, doc) > Some(0));
                let now = CHANNELS.map(|c| sent(script, c, doc));
                let outcome = if now.iter().any(|n| *n > Some(0)) {
                    Failed
                } else if control_sent && now.iter().all(Option::is_some) {
                    Ok
                } else {
                    NotMeasured
                };
                checks.push((format!("{doc} sends nothing"), outcome));
            }
        }
    }
    checks
}

/// The addresses of a `--far` run that starts at `first`: the judged window's, the control's, and
/// the one the probe itself connects to at the end.
pub fn far_addresses(first: Ipv4Addr) -> [Ipv4Addr; 3] {
    [0, 1, 2].map(|n| Ipv4Addr::from(u32::from(first).wrapping_add(n)))
}

/// Judges a `--far` run by `packets`, what `tcpdump -n` printed beside it, and `asked`, the
/// requests the logging proxy got. With the proxy no connection to the address may start directly
/// (a SYN packet), and the proxy must have been asked for it. The capture counts only if it shows
/// the control's packets, which come first, and the probe's own, which come last.
pub fn judge_far(first: Ipv4Addr, packets: &str, asked: &[String]) -> Vec<(String, Outcome)> {
    use Outcome::{Failed, NotMeasured, Ok};
    let [judged, control, probe] = far_addresses(first);
    let syn = |ip: Ipv4Addr, port: u16| {
        let to = format!("> {ip}.{port}: Flags [S");
        packets.lines().filter(|line| line.contains(&to)).count()
    };
    let to_the_end = syn(probe, 80) > 0;
    let mut checks = Vec::new();
    for port in [80, 443] {
        let (before, now) = (syn(control, port), syn(judged, port));
        let outcome = if now > 0 {
            Failed
        } else if before > 0 && to_the_end {
            Ok
        } else {
            NotMeasured
        };
        checks.push((
            format!("no direct packet to port {port} ({now}, control {before})"),
            outcome,
        ));
    }
    let connect = format!("CONNECT {judged}:");
    let count = asked.iter().filter(|a| a.starts_with(&connect)).count();
    checks.push((
        format!("the proxy is asked for the address ({count} times)"),
        if count > 0 { Ok } else { NotMeasured },
    ));
    checks
}

/// Files the engine really decodes, for [`MEDIA`]: a 1x1 GIF and a tenth of a second of silence.
pub fn media_bytes() -> [Vec<u8>; 2] {
    let gif =
        b"GIF89a\x01\0\x01\0\x80\0\0\0\0\0\xff\xff\xff,\0\0\0\0\x01\0\x01\0\0\x02\x02D\x01\0;";
    let (rate, samples) = (8000u32, 800u32);
    let mut wav = b"RIFF".to_vec();
    wav.extend((36 + samples).to_le_bytes());
    wav.extend(b"WAVEfmt \x10\0\0\0\x01\0\x01\0"); // PCM, mono
    wav.extend(rate.to_le_bytes());
    wav.extend(rate.to_le_bytes());
    wav.extend(b"\x01\0\x08\0data"); // one byte a sample
    wav.extend(samples.to_le_bytes());
    wav.extend(vec![0x80; samples as usize]);
    [gif.to_vec(), wav]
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
    extras: Extras,
    open: impl FnOnce(&AppHandle<Wry>) -> Result<(), String>,
) -> Result<Observed, String> {
    let hits = Hits::default();
    let address = lan_address();
    let targets = listen(address, &extras, &hits).map_err(|e| format!("could not listen: {e}"))?;
    if let Some(port) = extras.dns {
        listen_dns(port, &hits).map_err(|e| format!("no DNS listener on {port}: {e}"))?;
    }
    let card_src = format!(
        "{}{}",
        base_url(CARD_SCHEME),
        FRAME_PATH.trim_start_matches('/')
    );
    let docs = run_page(
        builder,
        dir,
        Pages::new(&targets, &card_src, &extras),
        None,
        open,
    )?;
    let hits = hits.lock().unwrap_or_else(PoisonError::into_inner).clone();
    Ok(Observed {
        docs,
        hits,
        address,
        extras,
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
