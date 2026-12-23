import { describe, expect, it } from "vitest";
import {
  DEV_CARD_FRAME_URL,
  DEV_MEDIA_BASE,
  DEV_SCRIPT_SANDBOX_URL,
  cardFrameUrl,
  mediaBase,
  pluginFrameUrl,
  scriptSandboxUrl,
} from "./protocols";

const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15";
const win = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/120";

describe("pluginFrameUrl (P14.01)", () => {
  it("uses the scheme form per webview and encodes the id", () => {
    const env = (userAgent: string) => ({ tauri: true, production: true, userAgent });
    expect(pluginFrameUrl("a.b", env(win))).toBe(
      "http://jade-plugin.frame.localhost/a.b/__frame.html",
    );
    expect(pluginFrameUrl("a.b", env(mac))).toBe("jade-plugin://localhost/a.b/__frame.html");
    expect(pluginFrameUrl("a/../x", env(mac))).not.toContain("/../");
  });
});

describe("protocol URLs", () => {
  it("uses the protocol in production Tauri builds, per webview form", () => {
    expect(cardFrameUrl({ tauri: true, production: true, userAgent: mac })).toBe(
      "jade-card://localhost/frame.html",
    );
    expect(cardFrameUrl({ tauri: true, production: true, userAgent: win })).toBe(
      "http://jade-card.frame.localhost/frame.html",
    );
    expect(mediaBase({ tauri: true, production: true, userAgent: win })).toBe(
      "http://jade-media.frame.localhost/",
    );
    expect(mediaBase({ tauri: true, production: false, userAgent: mac })).toBe(
      "jade-media://localhost/",
    );
  });

  // SCRIPT-SANDBOX-CSP
  it("serves the script sandbox from the card protocol, or the dev server without one", () => {
    const at = (tauri: boolean, production: boolean, userAgent: string) =>
      scriptSandboxUrl({ tauri, production, userAgent });
    expect(at(true, true, mac)).toBe("jade-card://localhost/script-sandbox.html");
    expect(at(true, true, win)).toBe("http://jade-card.frame.localhost/script-sandbox.html");
    expect(at(true, false, mac)).toBe(DEV_SCRIPT_SANDBOX_URL);
    expect(at(false, false, mac)).toBe(DEV_SCRIPT_SANDBOX_URL);
  });

  it("falls back to the dev server outside production Tauri", () => {
    expect(cardFrameUrl({ tauri: true, production: false, userAgent: mac })).toBe(
      DEV_CARD_FRAME_URL,
    );
    expect(cardFrameUrl({ tauri: false, production: true, userAgent: mac })).toBe(
      DEV_CARD_FRAME_URL,
    );
    expect(mediaBase({ tauri: false, production: true, userAgent: mac })).toBe(DEV_MEDIA_BASE);
  });
});
