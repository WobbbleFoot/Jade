// Card frame + media URLs (P09.04 follow-up, ADR-0006).
import { cardFrameUrl, mediaBase, type ProtocolEnv } from "../platform/protocols";
import { mediaUrl } from "./media-url";

const env = (userAgent: string, production = true): ProtocolEnv => ({
  tauri: true,
  production,
  userAgent,
});
const MAC = "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15";
const WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/120";

describe("card frame and media URLs", () => {
  it("uses the scheme form on WebKit and the http://<scheme>.frame.localhost form on WebView2", () => {
    expect(cardFrameUrl(env(MAC))).toBe("athena-card://localhost/frame.html");
    expect(cardFrameUrl(env(WIN))).toBe("http://athena-card.frame.localhost/frame.html");
    expect(mediaBase(env(MAC))).toBe("athena-media://localhost/");
    expect(mediaBase(env(WIN))).toBe("http://athena-media.frame.localhost/");
  });

  it("falls back to the dev server paths outside production Tauri", () => {
    expect(cardFrameUrl(env(MAC, false))).toBe("/src/card-frame/frame.html");
    expect(cardFrameUrl({ tauri: false, production: true, userAgent: MAC })).toBe(
      "/src/card-frame/frame.html",
    );
    expect(mediaBase({ tauri: false, production: false, userAgent: "" })).toBe("/media/");
  });

  it("encodes media filenames as one segment in both URL forms", () => {
    for (const base of ["athena-media://localhost/", "http://athena-media.frame.localhost/"]) {
      expect(mediaUrl("a b#1.mp3", base)).toBe(`${base}a%20b%231.mp3`);
      expect(mediaUrl("50%.png", base)).toBe(`${base}50%25.png`);
      expect(mediaUrl("x?y.ogg", base)).toBe(`${base}x%3Fy.ogg`);
      // No path traversal: slashes and dots stay inside the name.
      expect(mediaUrl("../secret.txt", base)).toBe(`${base}..%2Fsecret.txt`);
      expect(mediaUrl("日本.mp3", base)).toBe(`${base}%E6%97%A5%E6%9C%AC.mp3`);
    }
    expect(mediaUrl("a b.mp3", "http://localhost:1420/media/")).toBe(
      "http://localhost:1420/media/a%20b.mp3",
    );
  });
});
