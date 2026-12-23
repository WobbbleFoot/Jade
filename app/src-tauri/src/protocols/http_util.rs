//! Small HTTP helpers shared by the protocols: percent-decoding, ranges, MIME types.

use tauri::http::{Request, Response, StatusCode, header};

use super::csp::{UrlForm, handler_host};

/// Percent-decodes a URL path segment. `None` for malformed escapes or invalid UTF-8.
pub fn percent_decode(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = bytes.get(i + 1..i + 3)?;
            let hex = std::str::from_utf8(hex).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// A parsed single `Range: bytes=…` request, resolved against the file length.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RangeSpec {
    /// No (usable) Range header: send the whole file.
    Full,
    /// Inclusive byte range.
    Partial { start: u64, end: u64 },
    /// Syntactically valid but outside the file: 416.
    Unsatisfiable,
}

/// Parses `bytes=a-b`, `bytes=a-` and `bytes=-n`. Multi-range and malformed headers fall back to
/// the full body (allowed by RFC 9110 §14.2).
pub fn parse_range(header: Option<&str>, len: u64) -> RangeSpec {
    let Some(spec) = header.and_then(|h| h.trim().strip_prefix("bytes=")) else {
        return RangeSpec::Full;
    };
    if spec.contains(',') {
        return RangeSpec::Full;
    }
    let Some((a, b)) = spec.split_once('-') else {
        return RangeSpec::Full;
    };
    let (a, b) = (a.trim(), b.trim());
    let parse = |s: &str| s.parse::<u64>().ok();
    match (a.is_empty(), b.is_empty()) {
        (true, false) => match parse(b) {
            Some(0) => RangeSpec::Unsatisfiable,
            Some(n) if len > 0 => RangeSpec::Partial {
                start: len.saturating_sub(n),
                end: len - 1,
            },
            Some(_) => RangeSpec::Unsatisfiable,
            None => RangeSpec::Full,
        },
        (false, _) => {
            let Some(start) = parse(a) else {
                return RangeSpec::Full;
            };
            let end = if b.is_empty() {
                Some(u64::MAX)
            } else {
                parse(b)
            };
            match end {
                None => RangeSpec::Full,
                Some(end) if end < start => RangeSpec::Full,
                Some(_) if start >= len => RangeSpec::Unsatisfiable,
                Some(end) => RangeSpec::Partial {
                    start,
                    end: end.min(len - 1),
                },
            }
        }
        (true, true) => RangeSpec::Full,
    }
}

/// MIME type from the extension, falling back to magic-byte sniffing, then octet-stream.
pub fn mime_for(name: &str, head: &[u8]) -> &'static str {
    let ext = name
        .rsplit_once('.')
        .map(|(_, e)| e.to_ascii_lowercase())
        .unwrap_or_default();
    let by_ext = match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "tif" | "tiff" => "image/tiff",
        "mp3" => "audio/mpeg",
        "ogg" | "oga" => "audio/ogg",
        "opus" => "audio/opus",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        "m4a" => "audio/mp4",
        "aac" => "audio/aac",
        "mp4" | "m4v" => "video/mp4",
        "webm" => "video/webm",
        "ogv" => "video/ogg",
        "mov" => "video/quicktime",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "ttc" => "font/collection",
        "eot" => "application/vnd.ms-fontobject",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" => "application/json",
        "html" | "htm" => "text/html; charset=utf-8",
        "txt" => "text/plain; charset=utf-8",
        "pdf" => "application/pdf",
        _ => "",
    };
    if !by_ext.is_empty() {
        return by_ext;
    }
    sniff(head)
}

fn sniff(head: &[u8]) -> &'static str {
    const SIGS: &[(&[u8], &str)] = &[
        (b"\x89PNG\r\n\x1a\n", "image/png"),
        (b"\xff\xd8\xff", "image/jpeg"),
        (b"GIF87a", "image/gif"),
        (b"GIF89a", "image/gif"),
        (b"ID3", "audio/mpeg"),
        (b"OggS", "audio/ogg"),
        (b"fLaC", "audio/flac"),
        (b"wOFF", "font/woff"),
        (b"wOF2", "font/woff2"),
        // TrueType (version 1.0 and Apple's `true`), OpenType CFF and font collections.
        (b"\x00\x01\x00\x00", "font/ttf"),
        (b"true", "font/ttf"),
        (b"OTTO", "font/otf"),
        (b"ttcf", "font/collection"),
        (b"\x1a\x45\xdf\xa3", "video/webm"),
    ];
    for (sig, mime) in SIGS {
        if head.starts_with(sig) {
            return mime;
        }
    }
    if head.len() >= 12 && &head[0..4] == b"RIFF" {
        match &head[8..12] {
            b"WEBP" => return "image/webp",
            b"WAVE" => return "audio/wav",
            _ => {}
        }
    }
    if head.len() >= 8 && &head[4..8] == b"ftyp" {
        return "video/mp4";
    }
    "application/octet-stream"
}

/// Whether the host a handler sees (see [`handler_host`]) is one our protocols answer on in
/// `form`. WebKit has one host, so there is nothing to tell apart; on Windows and Android only the
/// frame host qualifies. The old `x.localhost` host is one Tauri counts as local to the app, and
/// no caller uses it, so it is refused outright rather than filtered by content type.
pub fn serves_host(form: UrlForm, host: Option<&str>) -> bool {
    match form {
        UrlForm::Scheme => true,
        UrlForm::HttpLocalhost => host == Some(handler_host(form)),
    }
}

/// The answer for a request on a host our protocols do not serve in `form` (404), `None` when the
/// host is served. Every protocol calls this before reading anything.
pub fn refuse_other_hosts(form: UrlForm, req: &Request<Vec<u8>>) -> Option<Response<Vec<u8>>> {
    if serves_host(form, req.uri().host()) {
        None
    } else {
        Some(status(StatusCode::NOT_FOUND))
    }
}

/// An empty response with `status` (and the headers every protocol response carries). No CORS
/// grant (SEC-CARD-NET, audit F1 amplifier 2): a response that should be readable cross-origin
/// says so with [`allow_any_origin`].
pub fn status(status: StatusCode) -> Response<Vec<u8>> {
    let mut res = Response::new(Vec::new());
    *res.status_mut() = status;
    res.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        header::HeaderValue::from_static("nosniff"),
    );
    res
}

/// Lets any origin read `res` with CORS. For what the opaque-origin frames must fetch in CORS
/// mode: their module scripts, and the media `media.rs` `cors_readable` allows. Never audio
/// or video, whose samples and frames a card could otherwise read back.
pub fn allow_any_origin(res: &mut Response<Vec<u8>>) {
    res.headers_mut().insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        header::HeaderValue::from_static("*"),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_percent_escapes() {
        assert_eq!(percent_decode("a%20b.jpg").as_deref(), Some("a b.jpg"));
        assert_eq!(percent_decode("..%2f").as_deref(), Some("../"));
        assert_eq!(percent_decode("%C3%A9").as_deref(), Some("é"));
        assert_eq!(percent_decode("bad%2"), None);
        assert_eq!(percent_decode("bad%zz"), None);
        assert_eq!(percent_decode("%ff%fe"), None, "invalid UTF-8");
    }

    #[test]
    fn parses_ranges() {
        use RangeSpec::*;
        assert_eq!(parse_range(None, 100), Full);
        assert_eq!(
            parse_range(Some("bytes=0-9"), 100),
            Partial { start: 0, end: 9 }
        );
        assert_eq!(
            parse_range(Some("bytes=90-"), 100),
            Partial { start: 90, end: 99 }
        );
        assert_eq!(
            parse_range(Some("bytes=-10"), 100),
            Partial { start: 90, end: 99 }
        );
        assert_eq!(
            parse_range(Some("bytes=50-1000"), 100),
            Partial { start: 50, end: 99 }
        );
        assert_eq!(parse_range(Some("bytes=100-"), 100), Unsatisfiable);
        assert_eq!(parse_range(Some("bytes=-0"), 100), Unsatisfiable);
        assert_eq!(parse_range(Some("bytes=0-1,5-6"), 100), Full);
        assert_eq!(parse_range(Some("bytes=9-1"), 100), Full);
        assert_eq!(parse_range(Some("items=0-1"), 100), Full);
        assert_eq!(parse_range(Some("bytes=0-"), 0), Unsatisfiable);
    }

    /// SEC-S01a r1: which host our protocols answer on. Replaces the round-1 test of the
    /// document-type gate (`document_types_and_hosts`), whose host assertions all stay: the host
    /// rule is now applied to every response, so the content-type classification is gone.
    #[test]
    fn only_the_frame_host_is_served() {
        // Windows/Android: only the frame host (as the handler sees it) is answered.
        assert!(serves_host(UrlForm::HttpLocalhost, Some("frame.localhost")));
        for host in [
            Some("localhost"),
            Some("evil.example"),
            Some("frame.localhost.evil"),
            None,
        ] {
            assert!(!serves_host(UrlForm::HttpLocalhost, host), "{host:?}");
        }
        assert!(serves_host(UrlForm::Scheme, Some("localhost")));

        let req = |uri: &str| Request::builder().uri(uri).body(Vec::new()).unwrap();
        let refusal =
            refuse_other_hosts(UrlForm::HttpLocalhost, &req("jade-media://localhost/a.png"))
                .expect("the old host is refused");
        assert_eq!(refusal.status(), StatusCode::NOT_FOUND);
        assert!(refusal.body().is_empty());
        assert_eq!(refusal.headers()["x-content-type-options"], "nosniff");
        assert!(
            refuse_other_hosts(
                UrlForm::HttpLocalhost,
                &req("jade-media://frame.localhost/a.png")
            )
            .is_none()
        );
        assert!(
            refuse_other_hosts(UrlForm::Scheme, &req("jade-media://localhost/a.png")).is_none()
        );
    }

    #[test]
    fn mime_by_extension_then_sniffing() {
        assert_eq!(mime_for("a.MP3", b""), "audio/mpeg");
        assert_eq!(mime_for("font.woff2", b""), "font/woff2");
        assert_eq!(mime_for("noext", b"\x89PNG\r\n\x1a\nxxxx"), "image/png");
        assert_eq!(mime_for("x.bin", b"RIFF\0\0\0\0WEBPVP8 "), "image/webp");
        assert_eq!(mime_for("x", b"MZ"), "application/octet-stream");
        // SEC-CARD-NET r1: fonts by extension or by magic bytes.
        assert_eq!(mime_for("a.ttc", b""), "font/collection");
        assert_eq!(mime_for("a.eot", b""), "application/vnd.ms-fontobject");
        assert_eq!(mime_for("f", b"\x00\x01\x00\x00\x00\x0e"), "font/ttf");
        assert_eq!(mime_for("f", b"trueabcd"), "font/ttf");
        assert_eq!(mime_for("f", b"OTTOabcd"), "font/otf");
        assert_eq!(mime_for("f", b"ttcfabcd"), "font/collection");
    }
}
