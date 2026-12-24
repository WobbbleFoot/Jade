//! `jade-media://localhost/<file>`: read-only media of the open profile (P09.04, ADR-0006).
//!
//! Every rejected request is a plain 404 (no hint whether the file exists elsewhere).

use std::collections::VecDeque;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use jade_core::{AppError, AppErrorKind};
use tauri::async_runtime::{Sender, channel};
use tauri::http::{HeaderValue, Method, Request, Response, StatusCode, header};
use tauri::ipc::{InvokeResponseBody, IpcResponse};

use super::csp::{MEDIA_RESPONSE_CSP, UrlForm};
use super::http_util::{
    RangeSpec, allow_any_origin, mime_for, parse_range, percent_decode, refuse_other_hosts, status,
};

/// The most bytes one answer carries (MEDIA-RESPONSE-CAP). An answer is held in memory, and a
/// package can hold a 1 GiB file in a few KB. This is the largest file Anki syncs
/// (`MAX_INDIVIDUAL_MEDIA_FILE_SIZE`, `rslib/src/sync/media/mod.rs:27`), so every picture, font
/// or script of a deck that syncs still comes whole: an `<img>` never asks for the rest.
const MAX_BODY: u64 = 100 * 1024 * 1024;

/// How many requests a lane for large answers takes at once. With [`MAX_BODY`] this bounds what
/// cards can make the app read into memory.
const READS_AT_ONCE: usize = 2;

/// Answers up to this size have a lane of their own ([`Lanes`]). Nearly every picture and sound of
/// a normal deck is smaller.
const SMALL_BODY: u64 = 8 * 1024 * 1024;

/// How many small answers go out at once.
const SMALL_READS_AT_ONCE: usize = 8;

/// The most bytes of small answers that wait: about 8 seconds at [`STEADY_BYTES`].
const SMALL_WAITING: u64 = 256 * 1024 * 1024;

/// The most bytes of large answers that wait in one lane: about half a minute.
const LARGE_WAITING: u64 = 1024 * 1024 * 1024;

/// What a waiting request counts for at least, so that many tiny ones are bounded too.
const LEAST_WAITING: u64 = 64 * 1024;

/// Lets a few requests in at a time, first come first served. The others wait without a thread or a
/// buffer. The engines don't tell us when the page that asked is gone, so what waits is bounded: a
/// card can't leave a queue that outlives it for long. When it is full the oldest request waiting
/// is refused, not the new one, which may be the next card's (LANES-FAIR): nothing asks twice.
pub struct ReadSlots(Arc<Mutex<Queue>>);

struct Queue {
    free: usize,
    /// Oldest first, each with the bytes it counts for. A [`Slot`] sent lets it in; dropping the
    /// sender refuses it.
    waiting: VecDeque<(u64, Sender<Slot>)>,
    waiting_bytes: u64,
    most_waiting: u64,
}

impl Queue {
    fn next(&mut self) -> Option<Sender<Slot>> {
        let (bytes, turn) = self.waiting.pop_front()?;
        self.waiting_bytes -= bytes;
        Some(turn)
    }
}

fn lock(queue: &Mutex<Queue>) -> MutexGuard<'_, Queue> {
    queue.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A place among the requests let in. Dropping it lets the next one in.
pub struct Slot(Arc<Mutex<Queue>>);

impl Drop for Slot {
    fn drop(&mut self) {
        let next = {
            let mut queue = lock(&self.0);
            let next = queue.next();
            if next.is_none() {
                queue.free += 1;
            }
            next
        };
        if let Some(turn) = next {
            // If nobody waits for it any more, the slot comes back and is dropped: the one after.
            let _ = turn.try_send(Slot(Arc::clone(&self.0)));
        }
    }
}

impl ReadSlots {
    fn new(at_once: usize, most_waiting: u64) -> Self {
        Self(Arc::new(Mutex::new(Queue {
            free: at_once,
            waiting: VecDeque::new(),
            waiting_bytes: 0,
            most_waiting,
        })))
    }

    /// Queues at once for a slot to send `bytes`. The future gives the slot, or `None` when newer
    /// requests took its place.
    pub fn enter(&self, bytes: u64) -> impl Future<Output = Option<Slot>> + Send + use<> {
        let bytes = bytes.max(LEAST_WAITING);
        let (turn, mut granted) = channel(1);
        let mut queue = lock(&self.0);
        let slot = if queue.free > 0 {
            queue.free -= 1;
            Some(Slot(Arc::clone(&self.0)))
        } else {
            queue.waiting.push_back((bytes, turn));
            queue.waiting_bytes += bytes;
            while queue.waiting_bytes > queue.most_waiting {
                drop(queue.next());
            }
            None
        };
        drop(queue);
        async move {
            match slot {
                Some(slot) => Some(slot),
                None => granted.recv().await,
            }
        }
    }
}

/// Large answers go out without a pause up to this many bytes; [`Pace`] slows down what comes on
/// top. All three of these levels are compared with the same count, that of every lane together, so
/// a flood in all lanes at once can't add them up.
const FREE_BYTES: u64 = 2 * MAX_BODY;

/// The level for jumps in a large sound or video: ten at once, all over a file of 90 MB.
const SEEK_FREE_BYTES: u64 = 5 * MAX_BODY;

/// The level for small answers: the highest, so that neither of the others makes them pause.
const SMALL_FREE_BYTES: u64 = 6 * MAX_BODY;

/// Bytes a second once the free ones are used up: less than the engines take. WebKitGTK's web
/// process took about 65 MiB a second on a busy laptop.
const STEADY_BYTES: u64 = 32 * 1024 * 1024;

/// How long a request keeps its slot after its answer. An engine queues what its web process has
/// not taken yet inside this process, where we can't see it, so a card that asks for large files
/// again and again gets them at a rate the web process keeps up with. A card would have to load
/// [`FREE_BYTES`] within seconds to notice.
pub struct Pace(Mutex<(Duration, Instant)>);

impl Default for Pace {
    fn default() -> Self {
        Self(Mutex::new((Duration::ZERO, Instant::now())))
    }
}

impl Pace {
    /// Counts `bytes` sent at `now` and returns the pause they cost in a lane whose level is
    /// `free`. The debt is kept as the time it takes to pay it off at [`STEADY_BYTES`].
    fn charge(&self, bytes: usize, free: u64, now: Instant) -> Duration {
        let cost = |bytes: u64| Duration::from_millis(bytes * 1000 / STEADY_BYTES);
        let mut state = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let (debt, since) = *state;
        let left = debt.saturating_sub(now.saturating_duration_since(since));
        let debt = left + cost(bytes as u64);
        *state = (debt, now);
        debt.saturating_sub(cost(free))
    }
}

/// One queue of requests with its own slots.
pub struct Lane {
    pub slots: ReadSlots,
    /// The level of [`Pace`] at which its requests start to pause.
    free: u64,
}

impl Lane {
    fn new(at_once: usize, free: u64, most_waiting: u64) -> Self {
        let slots = ReadSlots::new(at_once, most_waiting);
        Self { slots, free }
    }
}

/// The lanes of the media protocol. Large answers never hold up small ones, so a card that asks
/// for huge files can't keep the pictures and sounds of the next card waiting. Jumps in a large
/// sound or video are apart from both: the player drops the answer it had at each jump, yet asks
/// for everything up to the end again (WebKitGTK can't be given less, it takes that for the end of
/// the file), so they start to pause later.
pub struct Lanes {
    /// For [`expected`], which waits for the collection. Every request passes here, so as many may
    /// wait as in the lane for small answers.
    pub looks: ReadSlots,
    pace: Pace,
    small: Lane,
    large: Lane,
    seeks: Lane,
}

impl Default for Lanes {
    fn default() -> Self {
        Self {
            looks: ReadSlots::new(READS_AT_ONCE, SMALL_WAITING),
            pace: Pace::default(),
            small: Lane::new(SMALL_READS_AT_ONCE, SMALL_FREE_BYTES, SMALL_WAITING),
            large: Lane::new(READS_AT_ONCE, FREE_BYTES, LARGE_WAITING),
            seeks: Lane::new(READS_AT_ONCE, SEEK_FREE_BYTES, LARGE_WAITING),
        }
    }
}

impl Lanes {
    pub fn lane(&self, expected: &Expected) -> &Lane {
        if expected.bytes <= SMALL_BODY {
            &self.small
        } else if expected.seek {
            &self.seeks
        } else {
            &self.large
        }
    }

    /// How long a request keeps its slot after `sent` bytes went out at `now`.
    pub fn pause(&self, expected: &Expected, sent: usize, now: Instant) -> Duration {
        self.pace.charge(sent, self.lane(expected).free, now)
    }
}

/// What a request will be answered with, known before its file is read.
#[derive(Debug, PartialEq, Eq)]
pub struct Expected {
    pub bytes: u64,
    /// The answer starts after the beginning of the file.
    seek: bool,
}

/// Looks up what [`serve`] would send for `req`, without reading it. An error counts as empty.
pub fn expected(req: &Request<Vec<u8>>, locate: impl FnOnce(&str) -> Option<PathBuf>) -> Expected {
    let mut head = req.clone();
    *head.method_mut() = Method::HEAD;
    let res = serve(&head, locate);
    let value = |name| res.headers().get(name).and_then(|v| v.to_str().ok());
    Expected {
        bytes: value(header::CONTENT_LENGTH)
            .and_then(|v| v.parse().ok())
            .unwrap_or(0),
        seek: value(header::CONTENT_RANGE)
            .is_some_and(|v| !v.starts_with("bytes 0-") && !v.starts_with("bytes */")),
    }
}

/// The answer to a request that waited in a full queue when a newer one came ([`ReadSlots`]).
pub fn too_busy() -> Response<Vec<u8>> {
    status(StatusCode::SERVICE_UNAVAILABLE)
}

/// Turns the URL path into a media filename, or `None` if it could address anything other than
/// one file directly inside the media folder.
pub fn filename_from_path(url_path: &str) -> Option<String> {
    let raw = url_path.strip_prefix('/').unwrap_or(url_path);
    // A query string or fragment never reaches here (the URI parser splits them off), but a
    // literal '?'/'#' can't be part of a stored name anyway.
    valid_filename(&percent_decode(raw)?)
}

/// `name` as the media folder stores it, or `None` if it could address anything other than one
/// file directly inside that folder.
fn valid_filename(name: &str) -> Option<String> {
    let name = jade_core::text::normalize_to_nfc(name).into_owned();
    let bad_char = |c: char| matches!(c, '/' | '\\' | ':' | '\0') || c.is_control();
    if name.is_empty() || name.starts_with('.') || name.chars().any(bad_char) {
        return None;
    }
    // Exactly one normal component (no root, prefix, `.` or `..`).
    let mut comps = Path::new(&name).components();
    match (comps.next(), comps.next()) {
        (Some(std::path::Component::Normal(_)), None) => Some(name),
        _ => None,
    }
}

/// Final containment check: `path` must be a regular file whose real location (symlinks
/// resolved) is inside its parent media folder's real location.
pub fn contained_file(path: &Path) -> Option<PathBuf> {
    let folder = path.parent()?.canonicalize().ok()?;
    let real = path.canonicalize().ok()?;
    (real.starts_with(&folder) && real.parent() == Some(folder.as_path()) && real.is_file())
        .then_some(real)
}

/// The largest sound handed to the app page: about 17 minutes of an ordinary mp3.
const MAX_SOUND: u64 = 16 * 1024 * 1024;

/// The bytes of a sound, for the app page to play (`render_card_sound`). They go out as they are and
/// arrive as an `ArrayBuffer`: as JSON numbers, a sound of 5 MB would hold up the page.
#[derive(Debug, PartialEq, Eq)]
pub struct SoundBytes(pub Vec<u8>);

impl IpcResponse for SoundBytes {
    fn body(self) -> tauri::Result<InvokeResponseBody> {
        Ok(InvokeResponseBody::Raw(self.0))
    }
}

impl specta::Type for SoundBytes {
    fn definition(_: &mut specta::Types) -> specta::datatype::DataType {
        specta_typescript::define("ArrayBuffer").into()
    }
}

/// Whether the app page has to play a card's sounds, because this engine gives its media player
/// nothing from an app's own protocol: WebKitGTK before 2.54.5 (SOUND-UBUNTU). Never elsewhere.
pub fn page_plays_sounds() -> bool {
    static PLAYS: LazyLock<bool> = LazyLock::new(|| {
        cfg!(target_os = "linux")
            && tauri::webview_version().is_ok_and(|version| refuses_app_media(&version))
    });
    *PLAYS
}

fn refuses_app_media(webkitgtk: &str) -> bool {
    let numbers = webkitgtk.split('.').map_while(|n| n.parse().ok());
    numbers.collect::<Vec<u32>>() < vec![2, 54, 5]
}

/// Reads the sound `name`, which a card chose. `locate` as for [`serve`], and as there an error
/// doesn't say what exists elsewhere.
pub fn read_sound(
    name: &str,
    locate: impl FnOnce(&str) -> Option<PathBuf>,
) -> Result<SoundBytes, AppError> {
    let missing = || AppError::new(AppErrorKind::NotFound, "there is no such sound");
    let name = valid_filename(name).ok_or_else(missing)?;
    let path = locate(&name).as_deref().and_then(contained_file);
    let file = File::open(path.ok_or_else(missing)?).map_err(|_| missing())?;
    let mut data = Vec::new();
    file.take(MAX_SOUND + 1)
        .read_to_end(&mut data)
        .map_err(|_| missing())?;
    if data.len() as u64 > MAX_SOUND {
        return Err(AppError::invalid_input("the sound is too large"));
    }
    Ok(SoundBytes(data))
}

/// Serves `req`. `locate` maps a validated filename to its path in the open profile's media
/// folder (`None` when no collection is open or core rejects the name).
pub fn serve(
    req: &Request<Vec<u8>>,
    locate: impl FnOnce(&str) -> Option<PathBuf>,
) -> Response<Vec<u8>> {
    serve_on(UrlForm::current(), req, locate)
}

/// [`serve`] for a given URL form: the platform is an argument so the Windows rule is tested
/// everywhere. Only the frame host is answered (`http_util::refuse_other_hosts`).
pub fn serve_on(
    form: UrlForm,
    req: &Request<Vec<u8>>,
    locate: impl FnOnce(&str) -> Option<PathBuf>,
) -> Response<Vec<u8>> {
    if let Some(refusal) = refuse_other_hosts(form, req) {
        return refusal;
    }
    serve_any_host(req, locate)
}

fn serve_any_host(
    req: &Request<Vec<u8>>,
    locate: impl FnOnce(&str) -> Option<PathBuf>,
) -> Response<Vec<u8>> {
    if req.method() != Method::GET && req.method() != Method::HEAD {
        let mut res = status(StatusCode::METHOD_NOT_ALLOWED);
        res.headers_mut()
            .insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
        return res;
    }
    let Some(name) = filename_from_path(req.uri().path()) else {
        return status(StatusCode::NOT_FOUND);
    };
    let Some(path) = locate(&name).as_deref().and_then(contained_file) else {
        return status(StatusCode::NOT_FOUND);
    };
    let range = req
        .headers()
        .get(header::RANGE)
        .and_then(|v| v.to_str().ok());
    match read_response(&path, &name, range, req.method() == Method::HEAD) {
        Ok(res) => res,
        Err(_) => status(StatusCode::NOT_FOUND),
    }
}

/// Whether a media file of type `mime` is readable cross-origin (SEC-CARD-NET, audit F1
/// amplifier 2; images by owner decision, 2026-12-22).
/// - Fonts are always fetched in CORS mode (by extension or by magic bytes, `mime_for`), module
///   scripts need it, and so do scripts and stylesheets with `crossorigin` or `integrity`.
/// - Images need it for CSS masks: Yomitan and Yomichan write monochrome dictionary images into
///   notes as a mask with the plain `<img>` hidden, so without the header they are blank. A card
///   can then read an image's pixels, which matters only if it can also send them out. WebRTC
///   isn't ruled out for that on macOS, so there only SVG gets it until a CI measurement shows
///   that card frames can't send that way. WebRTC is not the only way out: on Linux and macOS,
///   `<link rel=preconnect|dns-prefetch>` in card HTML isn't stopped yet (SEC-CARD-PRECONNECT).
/// - Audio and video never get it.
fn cors_readable(mime: &str) -> bool {
    cors_readable_on(cfg!(target_os = "macos"), mime)
}

/// [`cors_readable`] with the platform as an argument, so both rules are tested on every OS.
fn cors_readable_on(macos: bool, mime: &str) -> bool {
    mime.starts_with("font/")
        || mime == "application/vnd.ms-fontobject"
        || matches!(mime.split(';').next(), Some("text/javascript" | "text/css"))
        || mime == "image/svg+xml"
        || (!macos && mime.starts_with("image/"))
}

fn read_response(
    path: &Path,
    name: &str,
    range: Option<&str>,
    head_only: bool,
) -> std::io::Result<Response<Vec<u8>>> {
    let mut file = File::open(path)?;
    let len = file.metadata()?.len();
    let mut sniff = [0u8; 16];
    let n = file.read(&mut sniff)?;
    let mime = mime_for(name, &sniff[..n]);

    let (code, start, end) = match parse_range(range, len) {
        // Too large for one answer: its first part, which says so.
        RangeSpec::Full if len > MAX_BODY => (StatusCode::PARTIAL_CONTENT, 0, len - 1),
        RangeSpec::Full => (StatusCode::OK, 0, len.saturating_sub(1)),
        RangeSpec::Partial { start, end } => (StatusCode::PARTIAL_CONTENT, start, end),
        RangeSpec::Unsatisfiable => {
            let mut res = status(StatusCode::RANGE_NOT_SATISFIABLE);
            insert(&mut res, header::CONTENT_RANGE, &format!("bytes */{len}"));
            return Ok(res);
        }
    };
    let count = if len == 0 {
        0
    } else {
        (end - start + 1).min(MAX_BODY)
    };
    let end = (start + count).saturating_sub(1);
    let mut body = Vec::new();
    if !head_only && count > 0 {
        file.seek(SeekFrom::Start(start))?;
        file.take(count).read_to_end(&mut body)?;
    }

    let mut res = status(code);
    if cors_readable(mime) {
        allow_any_origin(&mut res);
    }
    *res.body_mut() = body;
    insert(&mut res, header::CONTENT_TYPE, mime);
    insert(&mut res, header::CONTENT_LENGTH, &count.to_string());
    insert(&mut res, header::ACCEPT_RANGES, "bytes");
    // Files can be replaced in place (Check Media, sync): always revalidate.
    insert(&mut res, header::CACHE_CONTROL, "no-cache");
    insert(
        &mut res,
        header::CONTENT_SECURITY_POLICY,
        MEDIA_RESPONSE_CSP,
    );
    if code == StatusCode::PARTIAL_CONTENT {
        insert(
            &mut res,
            header::CONTENT_RANGE,
            &format!("bytes {start}-{end}/{len}"),
        );
    }
    Ok(res)
}

fn insert(res: &mut Response<Vec<u8>>, name: header::HeaderName, value: &str) {
    if let Ok(v) = HeaderValue::from_str(value) {
        res.headers_mut().insert(name, v);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::store::tests::TempDir;

    struct Fixture {
        _dir: TempDir,
        media: PathBuf,
        outside: PathBuf,
    }

    fn fixture(tag: &str) -> Fixture {
        let dir = TempDir::new(tag);
        let media = dir.path().join("collection.media");
        std::fs::create_dir_all(&media).unwrap();
        std::fs::write(media.join("a b.mp3"), (0u8..100).collect::<Vec<_>>()).unwrap();
        std::fs::write(media.join("é.png"), b"\x89PNG\r\n\x1a\nrest").unwrap();
        std::fs::create_dir_all(media.join("sub")).unwrap();
        std::fs::write(media.join("sub").join("x.jpg"), b"x").unwrap();
        let outside = dir.path().join("secret.txt");
        std::fs::write(&outside, b"collection secrets").unwrap();
        Fixture {
            _dir: dir,
            media,
            outside,
        }
    }

    fn get(f: &Fixture, uri: &str, range: Option<&str>) -> Response<Vec<u8>> {
        let mut b = Request::builder().method("GET").uri(uri);
        if let Some(r) = range {
            b = b.header("Range", r);
        }
        let req = b.body(Vec::new()).unwrap();
        let media = f.media.clone();
        serve_on(UrlForm::Scheme, &req, move |name| Some(media.join(name)))
    }

    /// Each URL form with the base URI its handler sees (WebView2's frame host arrives as
    /// `frame.localhost`). Before r1 both bases were tried under one form; the old host is now
    /// refused on Windows (`only_the_frame_host_is_served`), so each base is tried under the
    /// form it belongs to.
    const BASES: [(UrlForm, &str); 2] = [
        (UrlForm::Scheme, "jade-media://localhost"),
        (UrlForm::HttpLocalhost, "jade-media://frame.localhost"),
    ];

    fn get_on(form: UrlForm, f: &Fixture, uri: &str) -> Response<Vec<u8>> {
        let req = Request::builder()
            .method("GET")
            .uri(uri)
            .body(Vec::new())
            .unwrap();
        let media = f.media.clone();
        serve_on(form, &req, move |name| Some(media.join(name)))
    }

    /// What the app page gets of a sound a card names: that file whole, and nothing from outside
    /// the media folder or over the limit.
    #[test]
    fn a_sound_is_read_only_from_the_media_folder() {
        let f = fixture("media-sound");
        let read = |name: &str| read_sound(name, |n| Some(f.media.join(n)));
        let sound = read("a b.mp3").unwrap();
        assert_eq!(sound.0, (0u8..100).collect::<Vec<_>>());
        // Raw, not a JSON list of numbers.
        let InvokeResponseBody::Raw(sent) = sound.body().unwrap() else {
            panic!("the bytes went out as JSON")
        };
        assert_eq!(sent.len(), 100);
        let outside = f.outside.to_str().unwrap();
        for name in [
            "../secret.txt",
            "sub/x.jpg",
            "sub",
            "",
            ".",
            "..",
            "gone.mp3",
            outside,
        ] {
            let err = read(name).unwrap_err();
            assert_eq!(err.kind, AppErrorKind::NotFound, "{name}");
        }
        let big = File::create(f.media.join("big.wav")).unwrap();
        big.set_len(MAX_SOUND).unwrap(); // sparse
        assert_eq!(read("big.wav").unwrap().0.len() as u64, MAX_SOUND);
        big.set_len(MAX_SOUND + 1).unwrap();
        let err = read("big.wav").unwrap_err();
        assert_eq!(err.kind, AppErrorKind::InvalidInput);
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&f.outside, f.media.join("link.mp3")).unwrap();
            assert!(read("link.mp3").is_err(), "a link out of the folder");
        }
    }

    #[test]
    fn only_webkitgtk_before_2_54_5_leaves_sounds_to_the_page() {
        for (version, refuses) in [
            ("2.50.4", true),
            ("2.52.6", true),
            ("2.54.4", true),
            ("2.54.5", false),
            ("2.54.10", false),
            ("2.56.0", false),
            ("3.0.0", false),
        ] {
            assert_eq!(refuses_app_media(version), refuses, "{version}");
        }
        #[cfg(not(target_os = "linux"))]
        assert!(!page_plays_sounds());
    }

    /// SEC-CARD-NET r2 (owner, 2026-12-22): images are readable cross-origin on Windows and Linux,
    /// only SVG on macOS; audio and video nowhere; fonts, scripts and
    /// stylesheets everywhere.
    #[test]
    fn cors_rule_per_platform() {
        for (mime, elsewhere, macos) in [
            ("image/png", true, false),
            ("image/jpeg", true, false),
            ("image/webp", true, false),
            ("image/svg+xml", true, true),
            ("audio/mpeg", false, false),
            ("audio/wav", false, false),
            ("video/mp4", false, false),
            ("video/webm", false, false),
            ("font/woff2", true, true),
            ("font/collection", true, true),
            ("application/vnd.ms-fontobject", true, true),
            ("text/javascript; charset=utf-8", true, true),
            ("text/css; charset=utf-8", true, true),
            ("text/html; charset=utf-8", false, false),
            ("application/pdf", false, false),
            ("application/octet-stream", false, false),
        ] {
            assert_eq!(cors_readable_on(false, mime), elsewhere, "{mime} elsewhere");
            assert_eq!(cors_readable_on(true, mime), macos, "{mime} on macOS");
        }
    }

    /// The e2e media server (`card-frame.security.spec.ts`) answers by this fixture, so it can't
    /// drift from the shipped rule.
    #[test]
    fn e2e_fixture_pins_the_media_cors_rule() {
        let fixture = include_str!("../../../e2e/fixtures/media-cors.txt");
        let mut rows = 0;
        for line in fixture.lines().filter(|l| !l.starts_with('#')) {
            let cells: Vec<&str> = line.split(' ').collect();
            let [mime, elsewhere, macos] = cells[..] else {
                panic!("bad fixture line: {line}");
            };
            let word = |readable| if readable { "yes" } else { "no" };
            assert_eq!(word(cors_readable_on(false, mime)), elsewhere, "{line}");
            assert_eq!(word(cors_readable_on(true, mime)), macos, "{line}");
            rows += 1;
        }
        assert_eq!(rows, 6);
    }

    /// The rule reaches the response: by extension and by magic bytes, for 200 and 206, and never
    /// on a refusal.
    #[test]
    fn cors_header_follows_the_rule() {
        let f = fixture("media-cors");
        for name in [
            "p.jpg", "p.webp", "p.svg", "v.mp4", "f.woff2", "s.js", "s.css", "c.ttc", "e.eot",
        ] {
            std::fs::write(f.media.join(name), b"0123456789abcdef").unwrap();
        }
        // Files a shared deck may name without a known extension: found by their magic bytes.
        for (name, head) in [
            ("png-noext", &b"\x89PNG\r\n\x1a\nrest"[..]),
            ("ttf-noext", b"\x00\x01\x00\x00rest-of-font"),
            ("otf-noext", b"OTTOrest-of-font"),
            ("ttc-noext", b"ttcfrest-of-font"),
        ] {
            std::fs::write(f.media.join(name), head).unwrap();
        }
        let bitmaps = !cfg!(target_os = "macos");
        for (name, readable) in [
            ("%C3%A9.png", bitmaps),
            ("p.jpg", bitmaps),
            ("p.webp", bitmaps),
            ("png-noext", bitmaps),
            ("p.svg", true),
            ("a%20b.mp3", false),
            ("v.mp4", false),
            ("f.woff2", true),
            ("c.ttc", true),
            ("e.eot", true),
            ("ttf-noext", true),
            ("otf-noext", true),
            ("ttc-noext", true),
            ("s.js", true),
            ("s.css", true),
            ("missing.png", false),
        ] {
            let res = get(&f, &format!("jade-media://localhost/{name}"), None);
            let acao = res.headers().get("access-control-allow-origin");
            assert_eq!(
                acao.map(|v| v.to_str().unwrap()),
                readable.then_some("*"),
                "{name}"
            );
        }
        for (name, readable) in [("v.mp4", false), ("p.svg", true)] {
            let res = get(
                &f,
                &format!("jade-media://localhost/{name}"),
                Some("bytes=0-3"),
            );
            assert_eq!(res.status(), StatusCode::PARTIAL_CONTENT);
            assert_eq!(
                res.headers().contains_key("access-control-allow-origin"),
                readable,
                "{name}"
            );
        }
    }

    #[test]
    fn serves_a_file_in_both_url_forms() {
        let f = fixture("media-ok");
        for (form, base) in BASES {
            let res = get_on(form, &f, &format!("{base}/a%20b.mp3"));
            assert_eq!(res.status(), StatusCode::OK, "{base}");
            assert_eq!(res.body().len(), 100);
            assert_eq!(res.headers()["content-type"], "audio/mpeg");
            // SEC-CARD-NET (audit F1 amplifier 2): was "*"; audio is never readable cross-origin.
            assert!(res.headers().get("access-control-allow-origin").is_none());
            assert_eq!(res.headers()["x-content-type-options"], "nosniff");
            assert_eq!(res.headers()["accept-ranges"], "bytes");
            assert_eq!(res.headers()["cache-control"], "no-cache");
            assert_eq!(res.headers()["content-security-policy"], MEDIA_RESPONSE_CSP);
        }
    }

    /// SEC-S01a (researcher's condition): a media file served as a document cannot run script, on
    /// every platform: the response CSP has no script source at all and sandboxes the document
    /// without `allow-scripts` or `allow-same-origin`.
    #[test]
    fn a_media_document_cannot_run_script() {
        let f = fixture("media-doc");
        for name in [
            "x.html", "x.htm", "x.svg", "x.xml", "x.js", "x.pdf", "noext",
        ] {
            std::fs::write(f.media.join(name), b"<script>1</script>").unwrap();
            for (form, base) in [
                (UrlForm::Scheme, "jade-media://localhost"),
                (UrlForm::HttpLocalhost, "jade-media://frame.localhost"),
            ] {
                let req = Request::builder()
                    .uri(format!("{base}/{name}"))
                    .body(Vec::new())
                    .unwrap();
                let media = f.media.clone();
                let res = serve_on(form, &req, move |n| Some(media.join(n)));
                assert_eq!(res.status(), StatusCode::OK, "{name}");
                let csp = res.headers()["content-security-policy"].to_str().unwrap();
                assert_eq!(csp, MEDIA_RESPONSE_CSP);
                let directives: Vec<&str> = csp.split(';').map(str::trim).collect();
                assert!(directives.contains(&"default-src 'none'"), "{csp}");
                assert!(directives.contains(&"sandbox"), "bare sandbox: {csp}");
                assert!(
                    !csp.contains("script-src")
                        && !csp.contains("allow-scripts")
                        && !csp.contains("allow-same-origin")
                        && !csp.contains("unsafe-eval"),
                    "{csp}"
                );
                assert_eq!(res.headers()["x-content-type-options"], "nosniff");
            }
        }
    }

    /// SEC-S01a: on Windows only the frame host is answered, for documents (HTML, SVG, PDF) and
    /// for sub-resources (images, audio) alike; the old `localhost` host answers 404 to everything.
    ///
    /// Before r1 the old host still answered sub-resources (`a b.mp3`, `é.png` were 200 there);
    /// no caller uses it, so it is refused outright now.
    #[test]
    fn only_the_frame_host_is_served() {
        let f = fixture("media-hosts");
        for name in ["d.html", "d.svg", "d.pdf"] {
            std::fs::write(f.media.join(name), b"x").unwrap();
        }
        let serve_at = |uri: String| {
            let req = Request::builder().uri(uri).body(Vec::new()).unwrap();
            let media = f.media.clone();
            serve_on(UrlForm::HttpLocalhost, &req, move |n| Some(media.join(n)))
        };
        for doc in ["d.html", "d.svg", "d.pdf"] {
            assert_eq!(
                serve_at(format!("jade-media://frame.localhost/{doc}")).status(),
                StatusCode::OK,
                "{doc}"
            );
            assert_eq!(
                serve_at(format!("jade-media://localhost/{doc}")).status(),
                StatusCode::NOT_FOUND,
                "{doc} on the old host"
            );
        }
        for sub in ["a%20b.mp3", "%C3%A9.png"] {
            let res = serve_at(format!("jade-media://frame.localhost/{sub}"));
            assert_eq!(res.status(), StatusCode::OK, "{sub} on the frame host");
            let res = serve_at(format!("jade-media://localhost/{sub}"));
            assert_eq!(res.status(), StatusCode::NOT_FOUND, "{sub} on the old host");
        }
    }

    #[test]
    fn nfd_urls_find_nfc_names() {
        let f = fixture("media-nfc");
        // "é" as e + U+0301 (NFD), percent-encoded.
        let res = get(&f, "jade-media://localhost/e%CC%81.png", None);
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.headers()["content-type"], "image/png");
    }

    #[test]
    fn traversal_attempts_are_404() {
        let f = fixture("media-traversal");
        let attacks = [
            "/..%2fsecret.txt",
            "/..%2Fsecret.txt",
            "/%2e%2e%2fsecret.txt",
            "/..%5csecret.txt",
            "/../secret.txt",
            "/sub/x.jpg",
            "/sub%2fx.jpg",
            "/..",
            "/.",
            "/",
            "/%2e%2e",
            "/.hidden",
            "/%00a%20b.mp3",
            "/a%20b.mp3%00",
            "/C:%5cWindows%5cwin.ini",
            "/C%3a%5cWindows%5cwin.ini",
            "/%5c%5cserver%5cshare%5cfile",
            "/%2f%2fserver%2fshare%2ffile",
            "/%2fetc%2fpasswd",
            "/bad%zzname",
            "/%ff%fe",
        ];
        for path in attacks {
            for (form, base) in BASES {
                let res = get_on(form, &f, &format!("{base}{path}"));
                assert_eq!(res.status(), StatusCode::NOT_FOUND, "{base}{path}");
                assert!(res.body().is_empty());
            }
        }
        // The decoded absolute path of the secret is rejected too.
        let abs = f.outside.to_string_lossy().replace('/', "%2f");
        assert_eq!(
            get(&f, &format!("jade-media://localhost/{abs}"), None).status(),
            StatusCode::NOT_FOUND
        );
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_escaping_the_folder_are_404() {
        let f = fixture("media-symlink");
        std::os::unix::fs::symlink(&f.outside, f.media.join("link.txt")).unwrap();
        std::os::unix::fs::symlink(f.media.parent().unwrap(), f.media.join("dir")).unwrap();
        assert_eq!(
            get(&f, "jade-media://localhost/link.txt", None).status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            get(&f, "jade-media://localhost/dir", None).status(),
            StatusCode::NOT_FOUND
        );
        // A symlink to a sibling inside the folder is fine.
        std::os::unix::fs::symlink(f.media.join("a b.mp3"), f.media.join("alias.mp3")).unwrap();
        assert_eq!(
            get(&f, "jade-media://localhost/alias.mp3", None).status(),
            StatusCode::OK
        );
    }

    #[test]
    fn directories_and_missing_files_are_404() {
        let f = fixture("media-dir");
        assert_eq!(
            get(&f, "jade-media://localhost/sub", None).status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            get(&f, "jade-media://localhost/missing.mp3", None).status(),
            StatusCode::NOT_FOUND
        );
    }

    #[test]
    fn no_open_collection_is_404() {
        let req = Request::builder()
            .uri("jade-media://localhost/a.mp3")
            .body(Vec::new())
            .unwrap();
        assert_eq!(
            serve_on(UrlForm::Scheme, &req, |_| None).status(),
            StatusCode::NOT_FOUND
        );
    }

    #[test]
    fn range_requests() {
        let f = fixture("media-range");
        let url = "jade-media://localhost/a%20b.mp3";
        let res = get(&f, url, Some("bytes=10-19"));
        assert_eq!(res.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(res.body(), &(10u8..20).collect::<Vec<_>>());
        assert_eq!(res.headers()["content-range"], "bytes 10-19/100");
        assert_eq!(res.headers()["content-length"], "10");

        let res = get(&f, url, Some("bytes=-5"));
        assert_eq!(res.body(), &(95u8..100).collect::<Vec<_>>());

        let res = get(&f, url, Some("bytes=200-"));
        assert_eq!(res.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(res.headers()["content-range"], "bytes */100");
    }

    /// A file of `len` bytes that takes no disk space, starting with `head`.
    fn sparse(f: &Fixture, name: &str, head: &[u8], len: u64) {
        std::fs::write(f.media.join(name), head).unwrap();
        let file = File::options().write(true).open(f.media.join(name));
        file.unwrap().set_len(len).unwrap();
    }

    /// MEDIA-RESPONSE-CAP: a package can hold a 1 GiB file in a few KB, and a card can ask for it
    /// again and again. Whatever the request says, one answer stays under the cap and tells the
    /// player which part it is, so the player can ask for the rest.
    #[test]
    fn a_huge_file_is_answered_in_bounded_parts() {
        const CAP: u64 = 100 * 1024 * 1024;
        const LEN: u64 = 1024 * 1024 * 1024;
        let f = fixture("media-huge");
        sparse(&f, "huge.mp4", b"", LEN);
        for (range, start) in [
            (None, 0),
            (Some("bytes=0-"), 0),
            (Some("bytes=7-"), 7),
            (Some("bytes=-900000000"), LEN - 900_000_000),
            (Some("bytes=0-1,5-6"), 0), // several ranges count as none
        ] {
            let res = get(&f, "jade-media://localhost/huge.mp4", range);
            let sent = res.body().len() as u64;
            assert!(sent <= CAP, "{range:?}: {sent} bytes in one answer");
            assert_eq!(sent, CAP, "{range:?}");
            assert_eq!(res.status(), StatusCode::PARTIAL_CONTENT, "{range:?}");
            let end = start + CAP - 1;
            assert_eq!(
                res.headers()["content-range"],
                format!("bytes {start}-{end}/{LEN}").as_str()
            );
            assert_eq!(res.headers()["content-length"], CAP.to_string().as_str());
            assert_eq!(res.headers()["accept-ranges"], "bytes");
        }
        // The last part is the short one, and ends the file.
        let last = LEN - 10;
        let url = "jade-media://localhost/huge.mp4";
        let res = get(&f, url, Some(&format!("bytes={last}-")));
        assert_eq!(res.body().len(), 10);
        assert_eq!(
            res.headers()["content-range"],
            format!("bytes {last}-{}/{LEN}", LEN - 1).as_str()
        );
    }

    /// An `<img>` never asks for the rest, so a picture as big as Anki can sync comes whole.
    #[test]
    fn the_biggest_file_anki_syncs_comes_whole() {
        const ANKI_MAX: u64 = 100 * 1024 * 1024;
        let f = fixture("media-whole");
        sparse(&f, "big.png", b"\x89PNG\r\n\x1a\n", ANKI_MAX);
        let res = get(&f, "jade-media://localhost/big.png", None);
        assert_eq!(res.status(), StatusCode::OK);
        assert_eq!(res.body().len() as u64, ANKI_MAX);
        assert!(res.headers().get("content-range").is_none());
    }

    /// Requests over the limit wait, and go on when an earlier one has been handed over.
    #[test]
    fn only_a_few_files_are_read_at_once() {
        use std::pin::pin;
        use std::task::{Context, Poll, Waker};
        let slots = ReadSlots::new(READS_AT_ONCE, LARGE_WAITING);
        let mut held: Vec<_> = (0..READS_AT_ONCE)
            .map(|_| tauri::async_runtime::block_on(slots.enter(1)).unwrap())
            .collect();
        let mut next = pin!(slots.enter(1));
        let mut cx = Context::from_waker(Waker::noop());
        assert!(next.as_mut().poll(&mut cx).is_pending());
        held.pop();
        assert!(matches!(next.as_mut().poll(&mut cx), Poll::Ready(Some(_))));
    }

    /// Ordinary cards never wait; asking for huge files without end settles at the steady rate.
    #[test]
    fn a_flood_of_large_answers_is_slowed_down() {
        let pace = Pace::default();
        let mut now = Instant::now();
        // Two hundred pictures of 1 MB at once.
        for _ in 0..200 {
            assert_eq!(pace.charge(1_000_000, FREE_BYTES, now), Duration::ZERO);
        }
        // The allowance comes back.
        now += Duration::from_secs(10);
        let full = MAX_BODY as usize;
        assert_eq!(pace.charge(full, FREE_BYTES, now), Duration::ZERO);
        assert_eq!(pace.charge(full, FREE_BYTES, now), Duration::ZERO);
        let start = now;
        for _ in 0..20 {
            now += pace.charge(full, FREE_BYTES, now);
        }
        let rate = 20 * MAX_BODY / (now - start).as_secs();
        assert!(rate <= STEADY_BYTES * 11 / 10, "{rate} bytes a second");
    }

    /// The bytes and the lane of a request for `range` of `name`.
    fn looked_up(f: &Fixture, name: &str, range: Option<&str>) -> Expected {
        let mut req = Request::builder().uri(format!("jade-media://frame.localhost/{name}"));
        if let Some(range) = range {
            req = req.header("Range", range);
        }
        let media = f.media.clone();
        expected(&req.body(Vec::new()).unwrap(), |n| Some(media.join(n)))
    }

    /// The lane is chosen by what goes out, not by the size of the file.
    #[test]
    fn a_request_is_measured_before_it_is_read() {
        let f = fixture("media-expected");
        sparse(&f, "huge.mp4", b"", 1 << 30);
        for (name, range, bytes, seek) in [
            ("a%20b.mp3", None, 100, false),
            ("huge.mp4", None, MAX_BODY, false),
            ("huge.mp4", Some("bytes=0-"), MAX_BODY, false),
            ("huge.mp4", Some("bytes=5-"), MAX_BODY, true),
            ("huge.mp4", Some("bytes=5-9"), 5, true),
            ("huge.mp4", Some("bytes=9999999999-"), 0, false),
            ("missing.mp3", None, 0, false),
        ] {
            let want = Expected { bytes, seek };
            assert_eq!(looked_up(&f, name, range), want, "{name} {range:?}");
        }
        let lanes = Lanes::default();
        let lane = |bytes, seek| lanes.lane(&Expected { bytes, seek });
        assert!(std::ptr::eq(lane(SMALL_BODY, false), &lanes.small));
        assert!(std::ptr::eq(lane(SMALL_BODY, true), &lanes.small));
        assert!(std::ptr::eq(lane(SMALL_BODY + 1, false), &lanes.large));
        assert!(std::ptr::eq(lane(SMALL_BODY + 1, true), &lanes.seeks));
    }

    /// A card asks for a huge file a thousand times, and the user moves on: the next card's picture
    /// comes at once, and what still waits is little and is soon gone.
    #[test]
    fn a_queue_of_huge_files_holds_up_nothing_else() {
        use std::pin::pin;
        use std::task::{Context, Poll, Waker};
        let lanes = Lanes::default();
        let mut cx = Context::from_waker(Waker::noop());
        let queued: Vec<_> = (0..1000)
            .map(|_| Box::pin(lanes.large.slots.enter(MAX_BODY)))
            .collect();
        let (mut sending, mut waiting, mut refused) = (Vec::new(), Vec::new(), 0);
        for mut turn in queued {
            match turn.as_mut().poll(&mut cx) {
                Poll::Ready(Some(slot)) => sending.push(slot),
                Poll::Ready(None) => refused += 1,
                Poll::Pending => waiting.push(turn),
            }
        }
        assert_eq!(sending.len(), READS_AT_ONCE);
        assert_eq!(waiting.len() as u64, LARGE_WAITING / MAX_BODY);
        assert_eq!(refused, 1000 - sending.len() - waiting.len());

        let picture = Expected {
            bytes: 100_000,
            seek: false,
        };
        let mut turn = pin!(lanes.lane(&picture).slots.enter(picture.bytes));
        assert!(matches!(turn.as_mut().poll(&mut cx), Poll::Ready(Some(_))));

        // Nobody waits any more: the slots pass them all by and are free again.
        drop(waiting);
        drop(sending);
        let queue = lock(&lanes.large.slots.0);
        assert_eq!((queue.free, queue.waiting_bytes), (READS_AT_ONCE, 0));
        assert!(queue.waiting.is_empty());
        drop(queue);

        // Tiny files are bounded by their number, also in the queue every request passes first.
        for slots in [&lanes.small.slots, &lanes.looks] {
            let _turns: Vec<_> = (0..100_000).map(|_| slots.enter(0)).collect();
            let waiting = lock(&slots.0).waiting.len() as u64;
            assert_eq!(waiting, SMALL_WAITING / LEAST_WAITING);
        }
    }

    /// LANES-FAIR: a card fills a queue and the next card's picture, loaded ahead, comes last. Nothing
    /// asks for it again, so it is answered; the oldest request still waiting gives way.
    #[test]
    fn a_full_queue_refuses_its_oldest_request_not_the_newest() {
        use std::task::{Context, Poll, Waker};
        let f = fixture("media-fair");
        sparse(&f, "big.png", b"\x89PNG\r\n\x1a\n", SMALL_BODY);
        let lanes = Lanes::default();
        let mut cx = Context::from_waker(Waker::noop());
        let enter = |name: &str| {
            let expected = looked_up(&f, name, None);
            lanes.lane(&expected).slots.enter(expected.bytes)
        };
        let mut flood: Vec<_> = (1..=40)
            .map(|n| Box::pin(enter(&format!("big.png?{n}"))))
            .collect();
        let mut picture = Box::pin(enter("%C3%A9.png"));

        // Eight are being sent; the ninth has waited longest.
        let mut sending = VecDeque::new();
        let mut refused = Vec::new();
        for (n, turn) in (1..).zip(&mut flood) {
            match turn.as_mut().poll(&mut cx) {
                Poll::Ready(Some(slot)) => sending.push_back(slot),
                Poll::Ready(None) => refused.push(n),
                Poll::Pending => {}
            }
        }
        assert_eq!(refused, [9]);
        // The others go first, then the picture.
        for turn in &mut flood[9..] {
            assert!(picture.as_mut().poll(&mut cx).is_pending());
            sending.pop_front();
            let Poll::Ready(Some(slot)) = turn.as_mut().poll(&mut cx) else {
                panic!("a request that waits its turn is let in");
            };
            sending.push_back(slot);
        }
        sending.pop_front();
        assert!(matches!(
            picture.as_mut().poll(&mut cx),
            Poll::Ready(Some(_))
        ));
    }

    /// LANES-FAIR: the same in the queue every request passes first, for a great many tiny files.
    #[test]
    fn many_tiny_files_do_not_shut_the_door_on_the_next_card() {
        use std::task::{Context, Poll, Waker};
        let lanes = Lanes::default();
        let mut cx = Context::from_waker(Waker::noop());
        let flood: Vec<_> = (0..100_000).map(|_| lanes.looks.enter(0)).collect();
        let picture = lanes.looks.enter(0);
        let (mut slots, mut before) = (VecDeque::new(), 0);
        for turn in flood {
            let mut turn = Box::pin(turn);
            loop {
                match turn.as_mut().poll(&mut cx) {
                    Poll::Ready(Some(slot)) => {
                        slots.push_back(slot);
                        before += 1;
                    }
                    Poll::Ready(None) => {}
                    Poll::Pending => {
                        drop(slots.pop_front().unwrap());
                        continue;
                    }
                }
                break;
            }
        }
        drop(slots);
        let mut picture = Box::pin(picture);
        assert!(matches!(
            picture.as_mut().poll(&mut cx),
            Poll::Ready(Some(_))
        ));
        assert!(before <= 5_000, "{before} looks went first");
    }

    /// Ten jumps in a row, all over a file of 90 MB, cost no pause, and small answers none after
    /// them; a flood still settles at the steady rate, and large answers wait for all of it.
    #[test]
    fn jumping_about_in_a_large_sound_is_not_a_flood() {
        let lanes = Lanes::default();
        let now = Instant::now();
        let full = MAX_BODY as usize;
        let large = |seek| Expected {
            bytes: MAX_BODY,
            seek,
        };
        let small = Expected {
            bytes: 1_000_000,
            seek: false,
        };
        for start in 0..10 {
            let rest = 90_000_000 - start * 9_000_000;
            assert_eq!(
                lanes.pause(&large(true), rest, now),
                Duration::ZERO,
                "{start}"
            );
        }
        assert_eq!(lanes.pause(&small, 1_000_000, now), Duration::ZERO);
        let jump = lanes.pause(&large(true), full, now);
        assert!(jump >= Duration::from_secs(2), "{jump:?}");
        assert_eq!(
            lanes.pause(&small, 1_000_000, now),
            Duration::ZERO,
            "small answers have the highest level"
        );
        let other = lanes.pause(&large(false), full, now);
        assert!(other >= Duration::from_secs(12), "{other:?}");
    }

    #[test]
    fn only_get_and_head() {
        let f = fixture("media-methods");
        let media = f.media.clone();
        let head = Request::builder()
            .method("HEAD")
            .uri("jade-media://localhost/a%20b.mp3")
            .body(Vec::new())
            .unwrap();
        let res = serve_on(UrlForm::Scheme, &head, |n| Some(media.join(n)));
        assert_eq!(res.status(), StatusCode::OK);
        assert!(res.body().is_empty());
        assert_eq!(res.headers()["content-length"], "100");
        for method in ["POST", "PUT", "DELETE"] {
            let req = Request::builder()
                .method(method)
                .uri("jade-media://localhost/a%20b.mp3")
                .body(Vec::new())
                .unwrap();
            let res = serve_on(UrlForm::Scheme, &req, |n| Some(f.media.join(n)));
            assert_eq!(res.status(), StatusCode::METHOD_NOT_ALLOWED, "{method}");
        }
    }

    /// UNCHECKED-AREAS 57: a card picture whose name has `#` or `%` is asked for under its own
    /// name. The URL is resolved as the web view resolves it, against the frame's `<base>`.
    #[test]
    fn a_card_picture_is_served_whatever_its_name() {
        use jade_core::collection::Collection;
        use jade_core::notetype::StockNotetypeKind;
        use jade_core::template::RenderOptions;
        use jade_core::time::FixedClock;

        let mut col = Collection::new_in_memory(FixedClock::at_secs(1_700_000_000)).unwrap();
        let basic = col.stock_notetype(StockNotetypeKind::Basic).unwrap().name;
        let basic = col.get_notetype_by_name(&basic).unwrap().unwrap().id;
        let mut note = col.new_note(basic).unwrap();
        for name in [
            "Q#1.png",
            "50%.png",
            "5%é.png",
            "100%",
            "a b.png",
            "é #2 100%.png",
            "it's.png",
        ] {
            note.fields[0] = format!("<img src=\"{name}\">");
            let html = col
                .render_note_preview(&note, 0, RenderOptions::default())
                .unwrap()
                .question_html;
            let src = html.split('"').nth(1).unwrap();
            for base in [
                "jade-media://localhost/",
                "http://jade-media.frame.localhost/",
            ] {
                let url = tauri::Url::parse(base).unwrap().join(src).unwrap();
                assert_eq!(
                    filename_from_path(url.path()).as_deref(),
                    Some(name),
                    "{url}"
                );
            }
        }
    }
}
