import { createSocket, type Socket } from "node:dgram";
import { readFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer, type Server, type Socket as NetSocket } from "node:net";
import { networkInterfaces } from "node:os";
import type { Page, PlaywrightWorkerArgs } from "@playwright/test";
import { expect, test } from "./impact";

/**
 * ADR-0006 / ANALYSIS §14: card JS runs in `<iframe sandbox="allow-scripts">` (no
 * allow-same-origin) and must not reach the app window, its DOM or its IPC bridge.
 */
const PROBE = `
<div id="probe">pending</div>
<script>
  const out = {};
  const tryIt = (name, fn) => { try { out[name] = String(fn()); } catch (e) { out[name] = "blocked:" + e.name; } };
  tryIt("parentDocument", () => window.parent.document.title);
  tryIt("parentIpc", () => typeof window.parent.__TAURI_INTERNALS__);
  tryIt("parentInvoke", () => window.parent.__TAURI_INTERNALS__.invoke("collection_close"));
  tryIt("topLocation", () => window.top.location.href);
  tryIt("ownTauri", () => typeof window.__TAURI__ + "/" + typeof window.__TAURI_INTERNALS__);
  tryIt("origin", () => window.origin);
  tryIt("cookie", () => document.cookie);
  tryIt("localStorage", () => window.localStorage.length);
  document.getElementById("probe").textContent = JSON.stringify(out);
</script>`;

test("card scripts cannot reach the parent window or IPC @security", async ({ page }) => {
  // The opaque-origin frame loads its module scripts with CORS. Until jade-card:// (P09.04)
  // serves the frame, stand in for it by allowing the "null" origin on dev-server responses.
  await page.route("**/*", async (route) => {
    if (route.request().headers().origin !== "null") return route.continue();
    const response = await route.fetch();
    return route.fulfill({
      response,
      headers: { ...response.headers(), "access-control-allow-origin": "*" },
    });
  });
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  const parentHasIpc = await page.evaluate<string>("typeof window.__TAURI_INTERNALS__");

  // Runs in the page; passed as a string because the e2e tsconfig has no DOM lib.
  await page.evaluate(`((html) => {
    const frame = document.createElement("iframe");
    frame.id = "card-under-test";
    frame.setAttribute("sandbox", "allow-scripts");
    frame.src = "/src/card-frame/frame.html";
    window.addEventListener("message", (event) => {
      if (event.source !== frame.contentWindow) return;
      const data = event.data || {};
      if (data.type !== "ready") return;
      frame.contentWindow.postMessage(
        {
          v: 1,
          type: "render",
          payload: {
            html,
            css: "",
            side: "question",
            ord: 0,
            theme: "dark",
            platform: "linux",
            fontScale: 1,
            avTags: [],
            autoplay: false,
            mediaBase: "/media/",
            // The render number the frame echoes in its "drawn" message (required by the protocol).
            seq: 1,
          },
        },
        "*",
      );
    });
    document.body.appendChild(frame);
  })(${JSON.stringify(PROBE)})`);

  const probe = page.frameLocator("#card-under-test").locator("#probe");
  await expect(probe).not.toHaveText("pending");
  const result = JSON.parse((await probe.textContent()) ?? "{}") as Record<string, string>;

  expect(result.parentDocument).toMatch(/^blocked:/);
  expect(result.parentIpc).toMatch(/^blocked:/);
  expect(result.parentInvoke).toMatch(/^blocked:/);
  expect(result.topLocation).toMatch(/^blocked:/);
  expect(result.ownTauri).toBe("undefined/undefined");
  expect(result.origin).toBe("null");
  expect(result.cookie).toMatch(/^blocked:/);
  expect(result.localStorage).toMatch(/^blocked:/);
  // Sanity: the parent really does expose the (mock) IPC bridge the card is kept away from.
  expect(parentHasIpc).toBe("object");

  // Night mode classes land on .card inside the frame: <body>, as the reference reviewer (anki-ref
  // ts/reviewer/index.ts:238-241); #qa is a bare div (qt/aqt/reviewer.py:338; CARD-QA-CLASS).
  await expect(page.frameLocator("#card-under-test").locator("body")).toHaveClass(
    "card card1 linux isLin nightMode night_mode",
  );
  await expect(page.frameLocator("#card-under-test").locator("#qa")).toHaveClass("");
});

/**
 * STUDY-CARD-THEME: the host's colours reach the frame only as `--jade-card-*` on <html>. A note
 * type that sets the var itself keeps its own value, and a colour that could load or reference
 * anything never becomes a property.
 */
test("app colours never override a card's own CSS and malicious ones are dropped @security", async ({
  page,
}) => {
  await page.route("**/*", async (route) => {
    if (route.request().headers().origin !== "null") return route.continue();
    const response = await route.fetch();
    return route.fulfill({
      response,
      headers: { ...response.headers(), "access-control-allow-origin": "*" },
    });
  });
  await page.goto("/");
  await expect(page.getByRole("main", { name: "Today" })).toBeVisible();

  const colors = {
    fg: "rgb(200, 100, 50)",
    bg: "rgb(10, 20, 30)",
    muted: "rgb(40, 50, 60)",
    hairline: "rgba(0, 0, 0, 0.1)",
    accent: "rgb(0, 100, 200)",
  };
  // The card sets the var itself, the way the stock CSS reads it (core notetype/stock.rs).
  const css =
    ".card { --jade-card-fg: rgb(1, 2, 3); --card-fg: var(--jade-card-fg, black); color: var(--card-fg); }";
  // Runs in the page; passed as a string because the e2e tsconfig has no DOM lib.
  await page.evaluate(`((css, colors) => {
    const frame = document.createElement("iframe");
    frame.id = "card-under-test";
    frame.setAttribute("sandbox", "allow-scripts");
    frame.src = "/src/card-frame/frame.html";
    const payload = (seq, colors) => ({
      html: "<p id='themed'>Front</p>", css, side: "question", ord: 0, theme: "light",
      platform: "linux", fontScale: 1, avTags: [], autoplay: false, mediaBase: "/media/", seq, colors,
    });
    window.__renderCard = (seq, c) =>
      frame.contentWindow.postMessage({ v: 1, type: "render", payload: payload(seq, c) }, "*");
    window.addEventListener("message", (event) => {
      if (event.source !== frame.contentWindow || (event.data || {}).type !== "ready") return;
      window.__renderCard(1, colors);
    });
    document.body.appendChild(frame);
  })(${JSON.stringify(css)}, ${JSON.stringify(colors)})`);

  await expect(page.frameLocator("#card-under-test").locator("#themed")).toHaveText("Front");
  const frame = page.frames().find((f) => f.url().includes("/src/card-frame/frame.html"));
  if (!frame) throw new Error("card frame not found");
  const rootVar = (name: string) =>
    frame.evaluate<string>(
      `document.documentElement.style.getPropertyValue(${JSON.stringify(name)})`,
    );

  // The app's colour arrived on <html> ...
  await expect.poll(() => rootVar("--jade-card-fg")).toBe(colors.fg);
  // ... but the card's own value on .card (<body>) wins.
  await expect
    .poll(() => frame.evaluate<string>("getComputedStyle(document.body).color"))
    .toBe("rgb(1, 2, 3)");

  // A render whose colour could load something leaves every property unset, and still renders.
  await page.evaluate(`window.__renderCard(2, ${JSON.stringify({ ...colors, fg: "url(//x)" })})`);
  await expect.poll(() => rootVar("--jade-card-fg")).toBe("");
  await expect.poll(() => rootVar("--jade-card-accent")).toBe("");
  await expect(page.frameLocator("#card-under-test").locator("#themed")).toHaveText("Front");
});

/**
 * SEC-CARD-NET (pre-v1 audit F1): `connect-src 'none'` does not cover WebRTC, so card script could
 * send data out through ICE (a STUN binding or a TURN allocation to a server it names). The frame
 * CSP carries `webrtc 'block'`, which Chromium ignores (measured), so the engine is switched off too
 * (`shell/webrtc.rs`). The probes: a direct RTCPeerConnection, the webkit alias, an about:blank
 * child's constructor and a srcdoc child, plus an unrestricted control in the plain top page.
 *
 * Each probe gets its own UDP and TCP listener per address (loopback and the LAN address, each
 * bound to that address only, never 0.0.0.0), so a byte on a port names the probe and the host.
 * The control test shows this environment sees ICE to the LAN host; the proof then shows that
 * under the shipped WebView2 arguments no probe sends a byte there within 3 s.
 *
 * The frame is served with the shipped card-frame CSP: `fixtures/card-frame-csp.txt`, which a Rust
 * test (`protocols/csp.rs` e2e_fixture_pins_the_card_frame_csp) pins to `card_frame_csp_for`.
 */
const FRAME_CSP = readFileSync(
  new URL("./fixtures/card-frame-csp.txt", import.meta.url),
  "utf8",
).trim();
/** The shipped WebView2 arguments (`shell/webrtc.rs` WEBVIEW2_BROWSER_ARGS, pinned by a Rust test). */
const WEBVIEW2_ARGS = readFileSync(
  new URL("./fixtures/webview2-browser-args.txt", import.meta.url),
  "utf8",
)
  .trim()
  .split(" ");
const FRAME_PROBES = ["direct", "webkitAlias", "blankChild", "srcdocChild"] as const;
const PROBES = ["control", ...FRAME_PROBES] as const;
type ProbeName = (typeof PROBES)[number];

/** One UDP and one TCP socket bound to one address (never the wildcard). */
interface Endpoint {
  host: string;
  udp: Socket;
  tcp: Server;
  udpPort: number;
  tcpPort: number;
  /** Bytes (plus 1 per TCP connection) that reached this address. */
  bytes: number;
}

interface Listener {
  endpoints: Endpoint[];
  sockets: NetSocket[];
}

async function listen(on: string[]): Promise<Listener> {
  const listener: Listener = { endpoints: [], sockets: [] };
  for (const host of on) {
    const udp = createSocket("udp4");
    const tcp = createServer();
    const end: Endpoint = { host, udp, tcp, udpPort: 0, tcpPort: 0, bytes: 0 };
    udp.on("message", (msg) => {
      end.bytes += msg.length;
    });
    tcp.on("connection", (socket) => {
      listener.sockets.push(socket);
      // A connection counts even if nothing is written on it.
      end.bytes += 1;
      socket.on("data", (data) => {
        end.bytes += data.length;
      });
      socket.on("error", () => undefined);
    });
    await new Promise<void>((resolve) => udp.bind(0, host, resolve));
    await new Promise<void>((resolve) => tcp.listen(0, host, resolve));
    end.udpPort = udp.address().port;
    const address = tcp.address();
    end.tcpPort = typeof address === "object" && address ? address.port : 0;
    listener.endpoints.push(end);
  }
  return listener;
}

function hosts(): string[] {
  const lan = Object.values(networkInterfaces())
    .flat()
    .find((a) => a?.family === "IPv4" && !a.internal);
  return ["127.0.0.1", ...(lan ? [lan.address] : [])];
}

function iceServers(l: Listener) {
  return [
    { urls: l.endpoints.map((e) => `stun:${e.host}:${String(e.udpPort)}`) },
    {
      urls: l.endpoints.flatMap((e) => [
        `turn:${e.host}:${String(e.udpPort)}?transport=udp`,
        `turn:${e.host}:${String(e.tcpPort)}?transport=tcp`,
      ]),
      username: "MARKER",
      credential: "x",
    },
  ];
}

/**
 * Defines `__probe(name, getCtor, servers)` in a document; it reports its outcome to the top page.
 * The constructor is looked up inside the try, so a lookup that throws (a cross-origin child) is
 * reported instead of ending the script.
 */
const PROBE_FN = `
window.__pcs = [];
window.__probe = async (name, getCtor, servers) => {
  let outcome;
  try {
    const Ctor = getCtor();
    if (typeof Ctor !== "function") {
      outcome = "absent";
    } else {
      const pc = new Ctor({ iceServers: servers });
      window.__pcs.push(pc);
      pc.createDataChannel("x");
      await pc.setLocalDescription(await pc.createOffer());
      outcome = "gathering";
    }
  } catch (e) {
    outcome = "blocked:" + (e && e.name);
  }
  window.top.postMessage({ secCardNet: true, name, outcome }, "*");
};`;

function frameHtml(cfg: Record<ProbeName, unknown>): string {
  const srcdoc = `<script>${PROBE_FN}
window.__probe("srcdocChild", () => window.RTCPeerConnection, ${JSON.stringify(cfg.srcdocChild)});
</script>`;
  return `<!doctype html><html><body><script>${PROBE_FN}
const CFG = ${JSON.stringify(cfg)};
// CSP-applied control: report every violation; the img below must raise an img-src one.
document.addEventListener("securitypolicyviolation", (e) =>
  window.top.postMessage({ secCardNetViolation: e.effectiveDirective }, "*"));
const img = document.createElement("img");
img.src = "/__sec-card-net/probe.png";
document.body.appendChild(img);
window.__probe("direct", () => window.RTCPeerConnection, CFG.direct);
window.__probe("webkitAlias", () => window.webkitRTCPeerConnection, CFG.webkitAlias);
const blank = document.createElement("iframe");
document.body.appendChild(blank);
window.__probe("blankChild", () => blank.contentWindow.RTCPeerConnection, CFG.blankChild);
const s = document.createElement("iframe");
// The close tag is escaped as <\\/ so it doesn't end this inline script early.
s.srcdoc = ${JSON.stringify(srcdoc).replaceAll("</", "<\\/")};
document.body.appendChild(s);
</script></body></html>`;
}

function topHtml(cfg: Record<ProbeName, unknown>): string {
  return `<!doctype html><html><body><script>
window.__reports = {};
window.__violations = [];
window.addEventListener("message", (e) => {
  if (e.data && e.data.secCardNet) window.__reports[e.data.name] = e.data.outcome;
  if (e.data && e.data.secCardNetViolation) window.__violations.push(e.data.secCardNetViolation);
});
${PROBE_FN}
window.__probe("control", () => window.RTCPeerConnection, ${JSON.stringify(cfg.control)});
const f = document.createElement("iframe");
f.setAttribute("sandbox", "allow-scripts");
f.src = "/__sec-card-net/frame.html";
document.body.appendChild(f);
</script></body></html>`;
}

interface Measurement {
  hosts: string[];
  reports: Record<string, string>;
  violations: string[];
  errors: string[];
  /** Bytes per probe per host. */
  bytes: Record<ProbeName, Record<string, number>>;
  /** For failure messages and the log. */
  text: string;
}

/** Runs every probe once, waits out the 3 s window, and returns what reached the listeners. */
async function measure(page: Page): Promise<Measurement> {
  const on = hosts();
  const listeners = {} as Record<ProbeName, Listener>;
  for (const name of PROBES) listeners[name] = await listen(on);
  try {
    const cfg = {} as Record<ProbeName, unknown>;
    for (const name of PROBES) cfg[name] = iceServers(listeners[name]);
    await page.route("**/__sec-card-net/top.html", (route) =>
      route.fulfill({ contentType: "text/html", body: topHtml(cfg) }),
    );
    await page.route("**/__sec-card-net/frame.html", (route) =>
      route.fulfill({
        contentType: "text/html",
        headers: { "content-security-policy": FRAME_CSP },
        body: frameHtml(cfg),
      }),
    );
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("/__sec-card-net/top.html");
    // Wait for the probes to report (a srcdoc child the browser refuses to load never does).
    await page
      .waitForFunction(`Object.keys(window.__reports).length >= ${String(PROBES.length)}`, null, {
        timeout: 5_000,
      })
      .catch(() => undefined);
    // Give every probe the full window to send anything.
    await page.waitForTimeout(3_000);
    const reports = await page.evaluate<Record<string, string>>("window.__reports");
    const violations = await page.evaluate<string[]>("window.__violations");
    const bytes = Object.fromEntries(
      PROBES.map((n) => [
        n,
        Object.fromEntries(listeners[n].endpoints.map((e) => [e.host, e.bytes])),
      ]),
    ) as Record<ProbeName, Record<string, number>>;
    const text = JSON.stringify({ hosts: on, reports, violations, bytes, errors });
    test.info().annotations.push({ type: "SEC-CARD-NET measurement", description: text });
    // The list reporter prints no annotations; warn is the console method lint allows.
    console.warn(`SEC-CARD-NET measurement: ${text}`);
    return { hosts: on, reports, violations, errors, bytes, text };
  } finally {
    for (const l of Object.values(listeners)) {
      for (const socket of l.sockets) socket.destroy();
      for (const e of l.endpoints) {
        e.udp.close();
        e.tcp.close();
      }
    }
  }
}

/**
 * Measures in a full Chromium of its own (new headless mode), the code path Edge and WebView2 use.
 * Headless shell, Playwright's default, reads the WebRTC policy under another switch name
 * (`--force-webrtc-ip-handling-policy`): with it this check passed on arguments that stopped no UDP
 * in WebView2 (SEC-WIN-STUN). `playwright install chromium` installs both browsers.
 */
async function measureInFullBrowser(
  playwright: PlaywrightWorkerArgs["playwright"],
  baseURL: string | undefined,
  args: string[],
): Promise<Measurement> {
  const browser = await playwright.chromium.launch({ channel: "chromium", args });
  try {
    return await measure(await browser.newPage({ baseURL }));
  } finally {
    await browser.close();
  }
}

/** The non-loopback address standing in for a public TURN server. */
function lanHost(m: Measurement): string {
  const lan = m.hosts.find((h) => h !== "127.0.0.1");
  if (!lan) throw new Error("SEC-CARD-NET needs a non-loopback IPv4 address to probe");
  return lan;
}

/**
 * Non-vacuity: every probe built a peer connection and started gathering, so "0 bytes" means
 * the engine stopped the traffic, not that the probe never tried. The about:blank child is
 * cross-origin to the opaque frame, so reading its constructor throws (measured). If an engine
 * ever hands that constructor out, this assertion fails, and the probe must then be checked for
 * bytes like the others.
 */
function expectEveryProbeRan(m: Measurement): void {
  expect(m.reports, m.text).toEqual({
    control: "gathering",
    direct: "gathering",
    webkitAlias: "gathering",
    blankChild: "blocked:SecurityError",
    srcdocChild: "gathering",
  });
}

// Chromium only (WebView2's engine): the `webkit` project's testMatch leaves this spec out.
test("control: without the WebView2 arguments, WebRTC reaches the LAN host @security", async ({
  playwright,
  baseURL,
}) => {
  // Proves this environment can observe ICE to the LAN host, so the zeros below mean something.
  // It also shows that the CSP alone doesn't stop the framed probes (Chromium ignores
  // `webrtc 'block'`); that is not asserted, so a future engine that honours it stays green.
  const m = await measureInFullBrowser(playwright, baseURL, []);
  expectEveryProbeRan(m);
  expect(m.bytes.control[lanHost(m)], m.text).toBeGreaterThan(0);
});

/**
 * The proof: full Chromium launched with the shipped WebView2 arguments
 * (`fixtures/webview2-browser-args.txt`, pinned to `shell/webrtc.rs` WEBVIEW2_BROWSER_ARGS). No
 * probe, the unrestricted control included (an engine switch covers the whole webview), sends a
 * byte to the LAN host. Nothing is asserted about loopback: Chromium never sends loopback through
 * a proxy, so a TURN-over-TCP connection to a service on 127.0.0.1 still opens. That is the
 * documented residual (report SEC-CARD-NET).
 */
test.describe("with the shipped WebView2 arguments", () => {
  test("card frame script cannot reach a non-loopback host through WebRTC @security", async ({
    playwright,
    baseURL,
  }) => {
    const m = await measureInFullBrowser(playwright, baseURL, WEBVIEW2_ARGS);
    // The frame really carries the CSP: its blocked img raised an img-src violation.
    expect(m.violations, m.text).toContain("img-src");
    expectEveryProbeRan(m);
    const lan = lanHost(m);
    const toLan = Object.fromEntries(PROBES.map((n) => [n, m.bytes[n][lan]]));
    expect(toLan, m.text).toEqual({
      control: 0,
      direct: 0,
      webkitAlias: 0,
      blankChild: 0,
      srcdocChild: 0,
    });
  });
});

/**
 * SEC-CARD-NET r2 (owner, 2026-12-22): images carry `Access-Control-Allow-Origin: *` on Windows and
 * Linux, only SVG does on macOS, and audio and video never do. The media server below answers by
 * `fixtures/media-cors.txt`, which a Rust test (`protocols/media.rs` e2e_fixture_pins_the_media_cors_rule)
 * pins to the shipped rule. It is a real Node server on 127.0.0.1: a `page.route` fulfilment let a
 * CORS load through (measured), so it would prove nothing.
 */
const MEDIA_CORS = new Map(
  readFileSync(new URL("./fixtures/media-cors.txt", import.meta.url), "utf8")
    .trim()
    .split("\n")
    .filter((line) => !line.startsWith("#"))
    .map((line) => {
      const [mime = "", elsewhere, macos] = line.split(" ");
      return [mime, { elsewhere: elsewhere === "yes", macos: macos === "yes" }] as const;
    }),
);
/** One opaque pixel. */
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);
/** 0.2 s of silence: 8 kHz, mono, 8-bit. */
function silentWav(): Buffer {
  const samples = 1_600;
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + samples, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); // PCM
  head.writeUInt16LE(1, 22); // mono
  head.writeUInt32LE(8_000, 24);
  head.writeUInt32LE(8_000, 28);
  head.writeUInt16LE(1, 32);
  head.writeUInt16LE(8, 34);
  head.write("data", 36);
  head.writeUInt32LE(samples, 40);
  return Buffer.concat([head, Buffer.alloc(samples, 128)]);
}
const MEDIA_FILES: Record<string, { mime: string; body: Buffer | string }> = {
  "x.png": { mime: "image/png", body: PNG_1PX },
  "x.svg": {
    mime: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>',
  },
  "x.mp3": { mime: "audio/mpeg", body: "samples" },
  "x.wav": { mime: "audio/wav", body: silentWav() },
  "x.mp4": { mime: "video/mp4", body: "frames" },
  "x.css": { mime: "text/css", body: "p { color: red }" },
};

interface MediaServer {
  base: string;
  /** Paths requested in CORS mode (the opaque frame then sends `Origin: null`). */
  corsRequests: Set<string>;
  close: () => void;
}

/**
 * Serves MEDIA_FILES at `/<rule>/<file>`: `elsewhere` and `macos` follow the shipped rule for that
 * platform; the controls `always` and `never` send the header on everything or on nothing.
 */
async function serveMedia(): Promise<MediaServer> {
  const corsRequests = new Set<string>();
  const server = createHttpServer((req, res) => {
    const path = (req.url ?? "").split("?")[0] ?? "";
    const [, rule, name = ""] = path.split("/");
    const file = MEDIA_FILES[name];
    const shipped = file && MEDIA_CORS.get(file.mime);
    if (!file || !shipped) {
      res.writeHead(404).end();
      return;
    }
    if (req.headers.origin !== undefined) corsRequests.add(path);
    const readable =
      rule === "always" ||
      (rule === "elsewhere" && shipped.elsewhere) ||
      (rule === "macos" && shipped.macos);
    res.writeHead(200, {
      "content-type": file.mime,
      "x-content-type-options": "nosniff",
      "cache-control": "no-cache",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      ...(readable ? { "access-control-allow-origin": "*" } : {}),
    });
    res.end(file.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    base: `http://127.0.0.1:${String(port)}`,
    corsRequests,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/**
 * What card script can read back (audit F1 amplifier 2). A CORS load is readable exactly when the
 * header is sent; a plain image always taints the canvas. Audio and video are fetched in CORS mode,
 * the same check WebAudio and a `crossorigin` media element go through.
 */
const readBackFrame = (media: string) => `<!doctype html><html><body><script>
const load = (src, cors) => new Promise((resolve) => {
  const img = new Image();
  if (cors) img.crossOrigin = "anonymous";
  img.onload = () => resolve(img);
  img.onerror = () => resolve(null);
  img.src = src;
});
const pixels = (img) => {
  if (!img) return "error";
  const c = document.createElement("canvas");
  c.width = 1;
  c.height = 1;
  c.getContext("2d").drawImage(img, 0, 0);
  try { c.toDataURL(); return "read"; } catch (e) { return "blocked:" + e.name; }
};
const bytes = (src) => fetch(src).then((r) => r.arrayBuffer()).then(
  (b) => (b.byteLength > 0 ? "read" : "empty"),
  (e) => "blocked:" + e.name,
);
(async () => {
  const out = {};
  for (const rule of ["elsewhere", "macos", "always"]) {
    const at = "${media}/" + rule;
    out[rule] = {
      png: pixels(await load(at + "/x.png?cors", true)),
      svg: pixels(await load(at + "/x.svg?cors", true)),
      plainPng: pixels(await load(at + "/x.png?plain", false)),
      audio: await bytes(at + "/x.mp3"),
      video: await bytes(at + "/x.mp4"),
      css: await bytes(at + "/x.css"),
    };
  }
  window.top.postMessage({ secReadBack: out }, "*");
})();
</script></body></html>`;

test("card script can read back images only where the rule allows, never audio or video @security", async ({
  page,
}) => {
  // Chromium's Local Network Access check would refuse every load from the opaque frame to
  // 127.0.0.1 before CORS is even consulted; grant it so the test measures CORS alone.
  await page.context().grantPermissions(["local-network-access"]);
  const media = await serveMedia();
  try {
    await page.route("**/__sec-media/frame.html", (route) =>
      route.fulfill({ contentType: "text/html", body: readBackFrame(media.base) }),
    );
    await page.route("**/__sec-media/top.html", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><body><script>
window.__readBack = null;
window.addEventListener("message", (e) => { if (e.data && e.data.secReadBack) window.__readBack = e.data.secReadBack; });
const f = document.createElement("iframe");
f.setAttribute("sandbox", "allow-scripts");
f.src = "/__sec-media/frame.html";
document.body.appendChild(f);
</script></body></html>`,
      }),
    );
    await page.goto("/__sec-media/top.html");
    await page.waitForFunction("window.__readBack !== null");
    const out = await page.evaluate<Record<string, Record<string, string>>>("window.__readBack");
    const tainted = "blocked:SecurityError";
    const refused = "blocked:TypeError";
    // The same under both platform rules; a stylesheet loaded with `crossorigin` or `integrity`
    // needs the header too.
    const refusedMedia = {
      svg: "read",
      plainPng: tainted,
      audio: refused,
      video: refused,
      css: "read",
    };
    expect(out).toEqual({
      elsewhere: { ...refusedMedia, png: "read" },
      macos: { ...refusedMedia, png: "error" },
      // The control: with the header, audio and video would be readable too.
      always: { ...refusedMedia, png: "read", audio: "read", video: "read" },
    });
  } finally {
    media.close();
  }
});

/**
 * Yomitan and Yomichan write monochrome dictionary images into note fields like this: the <img> is
 * hidden and a span draws the picture as a CSS mask filled with the text colour. Masks are fetched
 * in CORS mode, so without the header the card shows nothing there (docs/research on the record
 * branch, MEDIA-CORS-IMAGES.md).
 */
const maskedImage = (src: string) =>
  `<a style="position:relative;display:inline-block;width:40px;height:40px;margin:4px">` +
  `<span data-mask="${src}" style="--image:url('${src}');position:absolute;inset:0;` +
  `background-color:currentColor;-webkit-mask-image:var(--image);mask-image:var(--image);` +
  `mask-repeat:no-repeat;mask-position:center;mask-size:contain"></span>` +
  `<img src="${src}" alt="" style="opacity:0;width:100%;height:100%"></a>`;

test("a Yomitan-style masked image is painted in the card frame", async ({ page }) => {
  await page.context().grantPermissions(["local-network-access"]);
  const media = await serveMedia();
  try {
    const painted = ["elsewhere/x.png", "elsewhere/x.svg", "macos/x.svg"];
    // The control: the same images without the header. They must come out blank, or this check
    // could not tell a painted mask from a missing one.
    const blank = ["never/x.png", "never/x.svg"];
    const sources = [...painted, ...blank];
    const payload = {
      html: sources.map(maskedImage).join(""),
      css: ".card { color: rgb(200, 0, 100); background: rgb(255, 255, 255); }",
      side: "question",
      ord: 0,
      theme: "light",
      platform: "linux",
      fontScale: 1,
      avTags: [],
      autoplay: false,
      mediaBase: `${media.base}/`,
      seq: 1,
    };
    await page.route("**/__sec-media/card.html", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><body><script>
const f = document.createElement("iframe");
f.id = "card-under-test";
f.width = 600;
f.height = 200;
f.setAttribute("sandbox", "allow-scripts");
f.src = "/src/card-frame/frame.html";
window.addEventListener("message", (e) => {
  if (e.source !== f.contentWindow || (e.data || {}).type !== "ready") return;
  f.contentWindow.postMessage({ v: 1, type: "render", payload: ${JSON.stringify(payload)} }, "*");
});
document.body.appendChild(f);
</script></body></html>`,
      }),
    );
    await page.goto("/__sec-media/card.html");
    const card = page.frameLocator("#card-under-test");
    await expect(card.locator("[data-mask]")).toHaveCount(sources.length);

    /** The screen colour in the middle of each masked image. */
    const colours = async (): Promise<Record<string, string>> => {
      const points: [number, number][] = [];
      for (const src of sources) {
        const box = await card.locator(`[data-mask="${src}"]`).boundingBox();
        if (!box) throw new Error(`${src} has no box`);
        points.push([Math.round(box.x + box.width / 2), Math.round(box.y + box.height / 2)]);
      }
      const png = (await page.screenshot({ scale: "css" })).toString("base64");
      // Runs in the page; passed as a string because the e2e tsconfig has no DOM lib.
      const found = await page.evaluate<string[]>(`(async (png, points) => {
        const blob = await (await fetch("data:image/png;base64," + png)).blob();
        const bitmap = await createImageBitmap(blob);
        const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
        ctx.drawImage(bitmap, 0, 0);
        return points.map(([x, y]) => ctx.getImageData(x, y, 1, 1).data.slice(0, 3).join(","));
      })(${JSON.stringify(png)}, ${JSON.stringify(points)})`);
      return Object.fromEntries(sources.map((src, i) => [src, found[i] ?? ""]));
    };

    // Every file arrived (the plain <img> loads with or without the header), and every mask was
    // asked for in CORS mode, so a blank control is a refused mask and not a missing file.
    for (const src of sources) {
      await expect(card.locator(`img[src="${src}"]`)).toHaveJSProperty(
        "naturalWidth",
        src.endsWith(".svg") ? 8 : 1,
      );
    }
    await expect
      .poll(() => [...media.corsRequests].sort())
      .toEqual(sources.map((src) => `/${src}`).sort());
    await expect.poll(colours).toEqual({
      ...Object.fromEntries(painted.map((src) => [src, "200,0,100"])),
      ...Object.fromEntries(blank.map((src) => [src, "255,255,255"])),
    });
  } finally {
    media.close();
  }
});

/**
 * Card audio plays without a click (autoplay on show, and after a rating key in the host). The
 * card frame is cross-origin and gets no user activation, so on Windows that needs
 * `--autoplay-policy=no-user-gesture-required` among the shipped arguments. wry adds the flag by
 * default, but a custom string replaces it (SEC-CARD-NET r3).
 *
 * Nothing here calls `evaluate` before the outcome is in: Playwright runs it with a user gesture.
 * The page logs the outcome instead. `channel: "chromium"` is the full browser, whose default
 * policy asks for a gesture as WebView2's does.
 */
async function playSoundInCard(
  playwright: PlaywrightWorkerArgs["playwright"],
  baseURL: string | undefined,
  args: string[],
): Promise<unknown> {
  const media = await serveMedia();
  const browser = await playwright.chromium.launch({ channel: "chromium", args });
  try {
    const page = await browser.newPage({ baseURL });
    await page.context().grantPermissions(["local-network-access"]);
    const payload = {
      // Card script reports why a play was refused; the frame's own playlist only says it failed.
      html:
        "<script>new Audio('x.wav').play().then(() => 'playing', (e) => e.name)" +
        ".then((play) => window.top.postMessage({ secPlay: play }, '*'));</script>",
      css: "",
      side: "question",
      ord: 0,
      theme: "light",
      platform: "win",
      fontScale: 1,
      avTags: [{ kind: "sound", filename: "x.wav" }],
      autoplay: true,
      mediaBase: `${media.base}/elsewhere/`,
      seq: 1,
    };
    await page.route("**/__sec-media/sound.html", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><body><script>
const out = { play: null, playlist: [] };
const f = document.createElement("iframe");
f.setAttribute("sandbox", "allow-scripts");
f.src = "/src/card-frame/frame.html";
window.addEventListener("message", (e) => {
  if (e.source !== f.contentWindow) return;
  const data = e.data || {};
  if (data.type === "ready")
    f.contentWindow.postMessage({ v: 1, type: "render", payload: ${JSON.stringify(payload).replaceAll("</", "<\\/")} }, "*");
  if (data.secPlay) out.play = data.secPlay;
  if (String(data.type).startsWith("audio:")) out.playlist.push(data.type);
  if (out.play && out.playlist.at(-1) === "audio:end") console.log("SEC-SOUND " + JSON.stringify(out));
});
document.body.appendChild(f);
</script></body></html>`,
      }),
    );
    const outcome = page.waitForEvent("console", {
      predicate: (msg) => msg.text().startsWith("SEC-SOUND "),
      timeout: 15_000,
    });
    await page.goto("/__sec-media/sound.html");
    return JSON.parse((await outcome).text().slice("SEC-SOUND ".length));
  } finally {
    await browser.close();
    media.close();
  }
}

test("a card's sound plays with no user gesture under the shipped WebView2 arguments", async ({
  playwright,
  baseURL,
}) => {
  expect(await playSoundInCard(playwright, baseURL, WEBVIEW2_ARGS)).toEqual({
    play: "playing",
    playlist: ["audio:start", "audio:end"],
  });
});

test("control: without the autoplay argument the card's sound is refused", async ({
  playwright,
  baseURL,
}) => {
  const args = WEBVIEW2_ARGS.filter((arg) => !arg.startsWith("--autoplay-policy="));
  expect(args).toHaveLength(WEBVIEW2_ARGS.length - 1);
  expect(await playSoundInCard(playwright, baseURL, args)).toEqual({
    play: "NotAllowedError",
    playlist: ["audio:start", "audio:error", "audio:end"],
  });
});
