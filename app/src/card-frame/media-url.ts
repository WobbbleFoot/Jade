/**
 * Media file URL inside the card frame (P09.04 follow-up). A collection filename is an opaque
 * name, not a URL path: `a#b.mp3`, `50%.png`, `x?.ogg` or `dir/../x` must not become fragments,
 * escapes, queries or path segments. The name is percent-encoded as one segment and resolved
 * against the media base (`athena-media://localhost/`, `http://athena-media.frame.localhost/` or the
 * dev `/media/`).
 */
export function mediaUrl(filename: string, base: string): string {
  return new URL(encodeURIComponent(filename), base).href;
}
