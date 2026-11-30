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

/// Whether a webview would render a response of this `Content-Type` as a page and may run script
/// in it (HTML, XHTML, XML, SVG) or hand it to a viewer (PDF).
pub fn is_document_type(content_type: &str) -> bool {
    let essence = content_type
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    matches!(
        essence.as_str(),
        "text/html"
            | "application/xhtml+xml"
            | "text/xml"
            | "application/xml"
            | "image/svg+xml"
            | "application/pdf"
    ) || essence.ends_with("+xml")
}

/// Whether the host a handler sees (see [`handler_host`]) may be served documents in `form`.
/// WebKit has one host, so there is nothing to tell apart; on Windows and Android only the frame
/// host qualifies, because Tauri counts a top-level document on the old `x.localhost` host as
/// local to the app.
pub fn host_serves_documents(form: UrlForm, host: Option<&str>) -> bool {
    match form {
        UrlForm::Scheme => true,
        UrlForm::HttpLocalhost => host == Some(handler_host(form)),
    }
}

/// Final check on a handler's answer: a document type goes out only on a host that may serve
/// documents; anything else answers 404 on the other host. Sub-resources are untouched.
pub fn gate_documents(
    form: UrlForm,
    req: &Request<Vec<u8>>,
    res: Response<Vec<u8>>,
) -> Response<Vec<u8>> {
    let is_document = res
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(is_document_type);
    if is_document && !host_serves_documents(form, req.uri().host()) {
        return status(StatusCode::NOT_FOUND);
    }
    res
}

/// An empty response with `status` (and the headers every protocol response carries).
pub fn status(status: StatusCode) -> Response<Vec<u8>> {
    let mut res = Response::new(Vec::new());
    *res.status_mut() = status;
    res.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        header::HeaderValue::from_static("nosniff"),
    );
    res.headers_mut().insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        header::HeaderValue::from_static("*"),
    );
    res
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

    /// SEC-S01a: what counts as a document, and which host may serve one.
    #[test]
    fn document_types_and_hosts() {
        for doc in [
            "text/html",
            "text/html; charset=utf-8",
            "TEXT/HTML",
            "application/xhtml+xml",
            "text/xml",
            "application/xml",
            "image/svg+xml",
            "application/pdf",
            "application/rss+xml",
        ] {
            assert!(is_document_type(doc), "{doc}");
        }
        for sub in [
            "text/javascript; charset=utf-8",
            "text/css",
            "application/json",
            "image/png",
            "audio/mpeg",
            "video/mp4",
            "font/woff2",
            "text/plain",
            "application/octet-stream",
            "",
        ] {
            assert!(!is_document_type(sub), "{sub}");
        }
        // Windows/Android: only the frame host (as the handler sees it) serves documents.
        assert!(host_serves_documents(
            UrlForm::HttpLocalhost,
            Some("frame.localhost")
        ));
        for host in [
            Some("localhost"),
            Some("evil.example"),
            Some("frame.localhost.evil"),
            None,
        ] {
            assert!(
                !host_serves_documents(UrlForm::HttpLocalhost, host),
                "{host:?}"
            );
        }
        assert!(host_serves_documents(UrlForm::Scheme, Some("localhost")));
    }

    #[test]
    fn mime_by_extension_then_sniffing() {
        assert_eq!(mime_for("a.MP3", b""), "audio/mpeg");
        assert_eq!(mime_for("font.woff2", b""), "font/woff2");
        assert_eq!(mime_for("noext", b"\x89PNG\r\n\x1a\nxxxx"), "image/png");
        assert_eq!(mime_for("x.bin", b"RIFF\0\0\0\0WEBPVP8 "), "image/webp");
        assert_eq!(mime_for("x", b"MZ"), "application/octet-stream");
    }
}
