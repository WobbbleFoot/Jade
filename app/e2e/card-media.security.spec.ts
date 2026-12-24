import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { expect, type Page, test } from "./impact";

/**
 * CARD-MEDIA-BASE: notes name their media by bare file name (`<img src="x.png">`, `[sound:x.wav]`).
 * The card runtime resolves those names through `<base href=mediaBase>`, which the shipped frame CSP
 * once refused, so every image and sound failed in the app while the dev server, which sends no
 * CSP, showed them. This runs the real frame page under the shipped CSP, in Chromium and WebKit.
 *
 * `fixtures/card-frame-csp.txt` is pinned to `card_frame_csp_for` by a Rust test. Only its sources are
 * swapped: `jade-card:` for the dev server and `jade-media:` for a media server on another origin,
 * as in the app.
 */
const SHIPPED = readFileSync(
  new URL("./fixtures/card-frame-csp.txt", import.meta.url),
  "utf8",
).trim();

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

const FILES: Record<string, { type: string; body: Buffer | string }> = {
  "/x.png": {
    type: "image/png",
    body: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
      "base64",
    ),
  },
  "/_x.css": { type: "text/css", body: "#styled { color: rgb(1, 2, 3); }" },
  "/x.wav": { type: "audio/wav", body: silentWav() },
};

async function serveMedia(files = FILES) {
  const requested = new Set<string>();
  const server = createServer((req, res) => {
    const path = req.url ?? "";
    const file = files[path];
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    requested.add(path);
    res.writeHead(200, { "content-type": file.type }).end(file.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    requested,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** The shipped CSP, with the test's origins for the app's schemes. */
const shippedCsp = (media: string, baseURL = "") =>
  SHIPPED.replaceAll("jade-media:", media).replaceAll("jade-card:", new URL(baseURL).origin);

/**
 * The real frame page under `csp`, showing a card with `html`; `__render(html)` shows the next. With
 * `hostPlays` the frame may ask the page for a sound it can't play, as on Linux; this page only
 * notes that and never answers.
 */
async function openCard(
  page: Page,
  csp: string,
  media: string,
  html: string,
  css = "",
  hostPlays = false,
): Promise<void> {
  // Chromium's Local Network Access check would refuse the loads before the CSP is consulted.
  if (test.info().project.name === "chromium")
    await page.context().grantPermissions(["local-network-access"]);
  await page.route("**/src/card-frame/frame.html", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "content-security-policy": csp },
    });
  });
  const payload = {
    css,
    side: "question",
    ord: 0,
    theme: "light",
    platform: "linux",
    fontScale: 1,
    avTags: [{ kind: "sound", filename: "x.wav" }],
    autoplay: false,
    mediaBase: `${media}/`,
    hostPlays,
  };
  await page.route("**/__card-media/top.html", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><body><script>
window.__audio = [];
const f = document.createElement("iframe");
f.id = "card-under-test";
f.setAttribute("sandbox", "allow-scripts");
f.src = "/src/card-frame/frame.html";
f.style.width = "640px";
window.__render = (html, seq) =>
  f.contentWindow.postMessage({ v: 1, type: "render", payload: { ...${JSON.stringify(payload)}, html, seq } }, "*");
window.addEventListener("message", (e) => {
  if (e.source !== f.contentWindow) return;
  const type = (e.data || {}).type || "";
  if (type.startsWith("audio:")) window.__audio.push(type);
  if (type === "ready") window.__render(${JSON.stringify(html).replaceAll("</", "<\\/")}, 1);
});
document.body.appendChild(f);
</script></body></html>`,
    }),
  );
  await page.goto("/__card-media/top.html");
}

const REFUSED = ["audio:start", "audio:error", "audio:end"];
for (const { name, allowed, hostPlays, heard } of [
  {
    name: "a card finds its media by relative name under the shipped CSP",
    allowed: true,
    hostPlays: false,
    heard: ["audio:start", "audio:end"],
  },
  // The control: the same card, with no base allowed, finds nothing.
  {
    name: "a card finds no media when the CSP refuses the base",
    allowed: false,
    hostPlays: false,
    heard: REFUSED,
  },
  // SOUND-UBUNTU: on Linux it asks the page then, and goes on by itself if that never answers.
  {
    name: "a card whose page never answers finds no media either and goes on",
    allowed: false,
    hostPlays: true,
    heard: ["audio:start", "audio:host", "audio:hostStop", ...REFUSED.slice(1)],
  },
])
  test(`${name} @security`, async ({ page, baseURL }) => {
    const media = await serveMedia();
    try {
      const shipped = shippedCsp(media.origin, baseURL);
      await openCard(
        page,
        allowed ? shipped : shipped.replace(/base-uri [^;]+/, "base-uri 'none'"),
        media.origin,
        '<link rel="stylesheet" href="_x.css"><p id="styled">Front</p><img src="x.png">[anki:play:q:0]',
        "",
        hostPlays,
      );
      const card = page.frameLocator("#card-under-test");
      // A real click, so no autoplay rule stands between the test and the sound.
      await card.locator(".replay-button").click();
      const audio = expect.poll(() => page.evaluate<string[]>("window.__audio"), {
        timeout: 15_000,
      });
      await audio.toEqual(heard);
      await expect(card.locator("img")).toHaveJSProperty("complete", true);
      await expect(card.locator("img")).toHaveJSProperty("naturalWidth", allowed ? 1 : 0);
      if (allowed) await expect(card.locator("#styled")).toHaveCSS("color", "rgb(1, 2, 3)");
      else await expect(card.locator("#styled")).not.toHaveCSS("color", "rgb(1, 2, 3)");
      expect([...media.requested].sort()).toEqual(allowed ? Object.keys(FILES).sort() : []);
    } finally {
      media.close();
    }
  });

/**
 * With the media base set, the browser resolves `#x` to another document. The runtime must keep such
 * a click in the card, after the card's own handler ran.
 */
test("a # link runs the card's handler and stays in the card @security", async ({
  page,
  baseURL,
}) => {
  const media = await serveMedia();
  try {
    await openCard(
      page,
      shippedCsp(media.origin, baseURL),
      media.origin,
      `<a id="hint" href="#" onclick="document.getElementById('out').textContent = 'shown'">Hint</a>` +
        '<a id="jump" href="#notes">Notes</a><p id="out"></p><p id="notes">n</p>',
    );
    const card = page.frameLocator("#card-under-test");
    const frameUrls = () =>
      page.frames().map((f) => new URL(f.url()).pathname + new URL(f.url()).hash);
    const before = frameUrls();
    expect(before).toContain("/src/card-frame/frame.html");
    await card.locator("#hint").click();
    await expect(card.locator("#out")).toHaveText("shown");
    await card.locator("#jump").click();
    // The next render reaches the runtime only if its document is still there.
    await page.evaluate(`window.__render("<p id='next'>Next card</p>", 2)`);
    await expect(card.locator("#next")).toHaveText("Next card");
    expect(frameUrls()).toEqual(before);
  } finally {
    media.close();
  }
});

/**
 * IO-PARITY: a real Anki note with a mask of every kind, imported and rendered by the core
 * (`io_shapes_cards.json`, pinned by io_tests.rs), drawn in the real frame. The places are parts of
 * the picture, worked out from Anki's drawing code: inside each mask, and beside it where a wrong
 * reading of the stored numbers would paint.
 */
const packages = new URL("../../crates/testkit/fixtures/parity/packages/", import.meta.url);
const { css: ioCss, cards: ioCards } = JSON.parse(
  readFileSync(new URL("io_shapes_cards.json", packages), "utf8"),
) as { css: string; cards: { question: string; answer: string }[] };
const { image_sha1_input: ioPicture } = JSON.parse(
  readFileSync(new URL("io_shapes.json", packages), "utf8"),
) as { image_sha1_input: string };

type Rgba = number[];
const CLEAR: Rgba = [0, 0, 0, 0];
const ACTIVE: Rgba = [0xff, 0x8e, 0x8e, 255];
const INACTIVE: Rgba = [0xff, 0xeb, 0xa2, 255];
const GREEN: Rgba = [0, 255, 0, 255];
const WHITE: Rgba = [255, 255, 255, 255];
const PLACES = {
  turnedRect: [0.544, 0.23],
  whereItWouldBeUnturned: [0.6, 0.15],
  ellipse: [0.2, 0.2],
  ellipseBoxCorner: [0.11, 0.113],
  polygon: [0.7625, 0.65],
  itsStalePoints: [0.2625, 0.55],
  rectWithoutOi: [0.15, 0.85],
  labelBox: [0.7525, 0.105],
} as const;

test("masks from a real Anki deck are drawn where and how Anki draws them @security", async ({
  page,
  baseURL,
}) => {
  const media = await serveMedia({
    "/heart.png": { type: "image/png", body: Buffer.from(ioPicture, "base64") },
  });
  const canvas = page.frameLocator("#card-under-test").locator("#image-occlusion-canvas");
  /** RGBA of the canvas at every place, or null until the masks are drawn. */
  const drawn = () =>
    canvas.evaluate((el, places) => {
      const c = el as HTMLCanvasElement;
      const ctx = c.getContext("2d");
      if (!ctx || c.width < 100) return null;
      return Object.fromEntries(
        Object.entries(places).map(([name, [x, y]]) => [
          name,
          Array.from(
            ctx.getImageData(Math.floor(x * c.width), Math.floor(y * c.height), 1, 1).data,
          ),
        ]),
      );
    }, PLACES);
  /** Pixels a test accepts in a part of the canvas. */
  const count = (what: "dark" | "outline", box: readonly [number, number, number, number]) =>
    canvas.evaluate(
      (el, [kind, [x, y, w, h]]) => {
        const c = el as HTMLCanvasElement;
        const area = [x * c.width, y * c.height, w * c.width, h * c.height].map(Math.round);
        const [l = 0, t = 0, ww = 1, hh = 1] = area;
        const d = c.getContext("2d")?.getImageData(l, t, ww, hh).data ?? [];
        let n = 0;
        for (let i = 0; i < d.length; i += 4) {
          const [red = 0, alpha = 0] = [d[i], d[i + 3]];
          if (kind === "dark" ? alpha === 255 && red < 90 : alpha > 0) n++;
        }
        return n;
      },
      [what, box] as const,
    );
  /** What every card shows, whichever mask is its own. */
  const all = {
    turnedRect: INACTIVE,
    whereItWouldBeUnturned: CLEAR,
    ellipse: GREEN,
    ellipseBoxCorner: CLEAR,
    polygon: INACTIVE,
    itsStalePoints: CLEAR,
    rectWithoutOi: CLEAR,
    labelBox: WHITE,
  };
  const own = ["turnedRect", "ellipse", "polygon", "rectWithoutOi"] as const;
  try {
    expect(ioCards).toHaveLength(own.length);
    const csp = shippedCsp(media.origin, baseURL);
    await openCard(page, csp, media.origin, ioCards[0]?.question ?? "", ioCss);
    let seq = 1;
    for (const [i, name] of own.entries()) {
      const card = ioCards[i];
      if (!card) throw new Error("fixture");
      for (const [html, mask] of [
        [card.question, ACTIVE],
        [card.answer, CLEAR],
      ] as const) {
        const next = { html, seq: ++seq };
        await page.evaluate(`window.__render(${JSON.stringify(next.html)}, ${String(next.seq)})`);
        await expect.poll(drawn, `card ${String(i + 1)}`).toEqual({ ...all, [name]: mask });
      }
    }
    // The last answer: the revealed rect keeps a thin outline, and the label is written in black.
    expect(await count("outline", [0.09, 0.82, 0.03, 0.05])).toBeGreaterThan(0);
    expect(await count("dark", [0.75, 0.1, 0.2, 0.15])).toBeGreaterThan(20);
  } finally {
    media.close();
  }
});
