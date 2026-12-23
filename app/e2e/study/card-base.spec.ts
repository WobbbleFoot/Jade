/// <reference lib="dom" />
/**
 * CARD-BASE-CSS: the styles the reference reviewer puts under every card (tools/parity,
 * ts/reviewer/reviewer.scss and ts/routes/image-occlusion/review.scss), so an imported card is laid
 * out as it was there and a deck's own CSS still wins. The real frame page under the shipped CSP, as
 * e2e/card-media.security.spec.ts; the occlusion card is the reference's own CSS and template.
 *
 * `CARD_SHOTS=<dir>` also saves the designer's pictures.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { type Frame, type Page, expect, test } from "@playwright/test";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const SHIPPED = read("../fixtures/card-frame-csp.txt").trim();
const ANKI_IO_CSS = read("../../../tools/parity/anki-ref/rslib/src/image_occlusion/notetype.css");
const STOCK_RS = read("../../../crates/core/src/notetype/stock.rs");
/** A raw-string constant of the core's stock note types. */
const stock = (name: string) =>
  new RegExp(`const ${name}: &str = r#"([^]*?)"#;`).exec(STOCK_RS)?.[1] ?? "";
const STOCK_CSS = stock("STOCK_CSS");
const JADE_IO_CSS = STOCK_CSS + stock("IO_CSS");
/** The reference's stock Basic (rslib/src/notetype/styling.css). */
const ANKI_BASIC_CSS =
  ".card { font-family: arial; font-size: 20px; line-height: 1.5; text-align: center; color: black; background-color: white; }";

const WIDTH = 640;

/** A blue picture of this size with a red band across its middle. */
const picture = (w: number, h: number) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#b8d0f0"/><rect y="${h * 0.4}" width="${w}" height="${h * 0.2}" fill="#d00000"/><circle cx="${w / 2}" cy="${h / 2}" r="${Math.min(w, h) / 8}" fill="#ffffff"/></svg>`,
  )}`;

/** One mask over the picture's middle, as the core renders it, in the reference's template. */
function occlusion(side: "question" | "answer", src = picture(400, 300)): string {
  const shape = (cls: string, n: number, left: number, top: number) =>
    `<div class="${cls}" data-ordinal="${n}" data-shape="rect" data-left="${left}" data-top="${top}" data-width="0.3" data-height="0.2" data-occludeInactive="1" ></div>`;
  return `<div style="display: none">${shape(side === "question" ? "cloze" : "cloze-highlight", 1, 0.35, 0.4)}${shape("cloze-inactive", 2, 0.05, 0.05)}</div>
<div id="err"></div>
<div id="image-occlusion-container">
    <img src="${src}">
    <canvas id="image-occlusion-canvas"></canvas>
</div>
<script>
try {
    anki.imageOcclusion.setup();
} catch (exc) {
    document.getElementById("err").innerHTML = \`Error<br><br>\${exc}\`;
}
</script>
${side === "answer" ? '<div><button id="toggle">Toggle Masks</button></div>' : ""}`;
}

interface Card {
  html: string;
  css?: string;
  theme?: "light" | "dark";
  fontScale?: number;
  side?: "question" | "answer";
  colors?: Record<string, string>;
  avTags?: unknown[];
}

/** Shows one card in the real frame; the host page grows the frame to each reported height. */
async function show(page: Page, card: Card): Promise<Frame> {
  const origin = new URL(test.info().project.use.baseURL ?? "").origin;
  // Chromium's Local Network Access check would refuse the loads before the CSP is consulted.
  if (test.info().project.name === "chromium")
    await page.context().grantPermissions(["local-network-access"]);
  const csp = SHIPPED.replaceAll("jade-media:", origin).replaceAll("jade-card:", origin);
  await page.route("**/src/card-frame/frame.html", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "content-security-policy": csp },
    });
  });
  const payload = {
    css: "",
    side: "question",
    ord: 0,
    theme: "light",
    platform: "linux",
    fontScale: 1,
    avTags: [],
    autoplay: false,
    mediaBase: `${origin}/`,
    seq: 1,
    ...card,
  };
  const safe = (v: unknown) => JSON.stringify(v).replaceAll("</", "<\\/");
  await page.route("**/__card-base/top.html", (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><html style="color-scheme:${payload.theme}"><body style="margin:0"><script>
window.__heights = [];
const f = document.createElement("iframe");
f.setAttribute("sandbox", "allow-scripts");
f.style.cssText = "display:block;border:0;width:${WIDTH}px;height:150px";
f.src = "/src/card-frame/frame.html";
addEventListener("message", (e) => {
  if (e.source !== f.contentWindow) return;
  const m = e.data || {};
  if (m.type === "ready") f.contentWindow.postMessage({ v: 1, type: "render", payload: ${safe(payload)} }, "*");
  if (m.type !== "drawn" && m.type !== "resize") return;
  // The sizes before the card is drawn (an empty page, a picture still loading) don't count.
  if (m.type === "drawn" || __heights.length) __heights.push(m.height);
  f.style.height = m.height + "px";
});
document.body.appendChild(f);
</script></body></html>`,
    }),
  );
  await page.goto("/__card-base/top.html");
  await expect.poll(() => heights(page).then((h) => h.length)).toBeGreaterThan(0);
  const frame = await (await page.locator("iframe").elementHandle()).contentFrame();
  if (!frame) throw new Error("no card frame");
  return frame;
}

const heights = (page: Page) =>
  page.evaluate(() => (window as unknown as { __heights: number[] }).__heights);

const boxOf = (frame: Frame, selector: string) =>
  frame.evaluate((s) => {
    const r = document.querySelector(s)?.getBoundingClientRect();
    return r ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
  }, selector);

const styleOf = (frame: Frame, selector: string, property: string) =>
  frame.evaluate(
    ([s = "", p = ""]) => {
      const el = document.querySelector(s);
      return el ? getComputedStyle(el).getPropertyValue(p) : null;
    },
    [selector, property],
  );

/** The page's colour at a point, in CSS pixels. */
async function pixel(page: Page, x: number, y: number): Promise<number[]> {
  const png = (await page.screenshot({ scale: "css", fullPage: true })).toString("base64");
  return page.evaluate(
    async ([data = "", px = 0, py = 0]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${String(data)}`;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d");
      ctx?.drawImage(img, 0, 0);
      return Array.from(ctx?.getImageData(Number(px), Number(py), 1, 1).data.slice(0, 3) ?? []);
    },
    [png, x, y],
  );
}

const IO_BOXES = ["#image-occlusion-container img", "#image-occlusion-canvas"] as const;

for (const side of ["question", "answer"] as const)
  test(`an imported occlusion card: the masks lie over the picture (${side})`, async ({ page }) => {
    const frame = await show(page, { html: occlusion(side), css: ANKI_IO_CSS, side });
    const [img, canvas] = await Promise.all(IO_BOXES.map((s) => boxOf(frame, s)));
    // As wide as the card, in the picture's own shape.
    expect(img?.width).toBeCloseTo(WIDTH - 40, 0);
    expect(img?.height).toBeCloseTo(((WIDTH - 40) * 3) / 4, 0);
    for (const k of ["left", "top", "width", "height"] as const)
      expect(Math.abs((canvas?.[k] ?? 0) - (img?.[k] ?? 0)), k).toBeLessThanOrEqual(1);
    // The other mask covers the picture's top left corner, on both sides.
    const at = await pixel(page, (img?.left ?? 0) + 60, (img?.top ?? 0) + 60);
    expect(at).not.toEqual([0xb8, 0xd0, 0xf0]);
  });

test("Jade's own occlusion card keeps the picture's own size", async ({ page }) => {
  const frame = await show(page, { html: occlusion("question"), css: JADE_IO_CSS });
  const [img, canvas] = await Promise.all(IO_BOXES.map((s) => boxOf(frame, s)));
  expect(img).toMatchObject({ left: (WIDTH - 400) / 2, width: 400, height: 300 });
  expect(canvas).toEqual(img);
});

test("a broken occlusion picture still shows its text", async ({ page }) => {
  const frame = await show(page, {
    html: occlusion("question", "missing.png").replace("<img", '<img alt="The heart"'),
    css: ANKI_IO_CSS,
  });
  expect((await boxOf(frame, IO_BOXES[0]))?.height).toBeGreaterThan(10);
});

for (const fontScale of [1, 1.5])
  test(`a big picture fits the card and its height settles (zoom ${fontScale})`, async ({
    page,
  }) => {
    const frame = await show(page, {
      html: `<img src="${picture(2000, 1500)}">`,
      css: ANKI_BASIC_CSS,
      fontScale,
    });
    const img = await boxOf(frame, "img");
    expect((img?.left ?? 0) + (img?.width ?? 0)).toBeLessThanOrEqual(WIDTH - 20 + 1);
    expect((img?.width ?? 0) / (img?.height ?? 1)).toBeCloseTo(4 / 3, 1);
    // The frame has grown to the picture since: a height that fed back into itself would go on.
    await frame.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
    expect(await heights(page)).toEqual([expect.any(Number)]);
  });

test("a deck's own picture and icon sizes win", async ({ page }) => {
  const frame = await show(page, {
    html: `<img src="${picture(2000, 1500)}">[anki:play:q:0]`,
    css: "img { max-width: 50%; } .replay-button svg { width: 20px; height: 20px; }",
    avTags: [{ kind: "sound", filename: "a.mp3" }],
  });
  expect((await boxOf(frame, "img"))?.width).toBeCloseTo((WIDTH - 40) / 2, 0);
  expect(await boxOf(frame, ".replay-button svg")).toMatchObject({ width: 20, height: 20 });
});

test("replay icons are 40 px, lists and code start at the edge, a long word wraps", async ({
  page,
}) => {
  const frame = await show(page, {
    html: `[anki:play:q:0]<ul><li>one</li></ul><pre>x = 1</pre><hr><p id="long">${"word".repeat(200)}</p>`,
    css: STOCK_CSS,
    avTags: [{ kind: "sound", filename: "a.mp3" }],
  });
  expect(await boxOf(frame, ".replay-button svg")).toMatchObject({ width: 40, height: 40 });
  expect(await boxOf(frame, ".replay-button")).toMatchObject({ width: 40, height: 40 });
  expect(await styleOf(frame, "li", "text-align")).toBe("start");
  expect(await styleOf(frame, "pre", "text-align")).toBe("left");
  expect(await styleOf(frame, "hr", "background-color")).toBe("rgb(115, 115, 115)");
  expect(await frame.evaluate(() => document.body.scrollWidth <= document.body.clientWidth)).toBe(
    true,
  );
});

const cells = (n: number, word = "column") => `<tr>${`<td>${word}</td>`.repeat(n)}</tr>`;

/** Whether each element scrolls sideways, to both its ends, and takes the keyboard. */
const scrollers = (frame: Frame, ids: string[]) =>
  frame.evaluate(
    (all) =>
      all.map((id) => {
        const el = document.getElementById(id);
        if (!el) return null;
        const before = el.scrollLeft;
        // The end is on the left in a right-to-left table.
        el.scrollLeft = getComputedStyle(el).direction === "rtl" ? -1e6 : 1e6;
        return { moved: el.scrollLeft !== before, tab: el.tabIndex };
      }),
    ids,
  );
const SCROLLS = { moved: true, tab: 0 };

for (const fontScale of [1, 1.5])
  test(`a wide table and a long code line scroll inside the card; ones that fit are untouched (zoom ${fontScale})`, async ({
    page,
  }) => {
    const frame = await show(page, {
      // `mid` fits the card at size 1 and not at 1.5.
      html: `<table id="wide">${cells(30)}</table><pre id="long">${"code ".repeat(80)}</pre><table id="mid">${cells(8)}</table><table id="small">${cells(2)}</table><pre id="short">x</pre>`,
      css: ANKI_BASIC_CSS,
      fontScale,
    });
    expect(await scrollers(frame, ["wide", "long"])).toEqual([SCROLLS, SCROLLS]);
    const ends = await frame.evaluate(() =>
      ["wide", "long"].map((id) => {
        const range = document.createRange();
        range.selectNodeContents(document.getElementById(id) ?? document.body);
        return (
          range.getBoundingClientRect().right <= document.body.getBoundingClientRect().right + 1
        );
      }),
    );
    expect(ends).toEqual([true, true]);
    expect(await styleOf(frame, "#mid", "display")).toBe(fontScale === 1 ? "table" : "block");
    // Nothing is left past the card's edge.
    expect(await frame.evaluate(() => document.body.scrollWidth - document.body.clientWidth)).toBe(
      0,
    );
    expect(await styleOf(frame, "#small", "display")).toBe("table");
    expect(await styleOf(frame, "#short", "overflow-x")).toBe("visible");
    expect(await heights(page)).toEqual([expect.any(Number)]);
  });

test("a hidden table or code block stays hidden next to a wide one", async ({ page }) => {
  const frame = await show(page, {
    html: `<table id="wide">${cells(30)}</table><pre id="attr" hidden>solution</pre><table id="rule" class="secret">${cells(2)}</table><div style="display: none"><pre id="inside">solution</pre></div>`,
    css: `${ANKI_BASIC_CSS} table.secret { display: none; }`,
  });
  expect(await scrollers(frame, ["wide"])).toEqual([SCROLLS]);
  for (const id of ["attr", "rule", "inside"]) {
    expect(await boxOf(frame, `#${id}`), id).toMatchObject({ width: 0, height: 0 });
    expect(await frame.locator(`#${id}`).getAttribute("data-jade-scroll"), id).toBeNull();
  }
});

test("a wide table and a code line scroll on a right-to-left card", async ({ page }) => {
  const frame = await show(page, {
    html: `<p>\u0645\u0631\u062d\u0628\u0627</p><table id="wide">${cells(30, "\u0639\u0645\u0648\u062f")}</table><pre id="long">${"\u0643\u0644\u0645\u0629 ".repeat(150)}</pre><table id="small">${cells(2)}</table>`,
    css: ANKI_BASIC_CSS,
  });
  expect(await styleOf(frame, "#qa", "direction")).toBe("rtl");
  expect(await scrollers(frame, ["wide", "long"])).toEqual([SCROLLS, SCROLLS]);
  expect(await styleOf(frame, "#small", "display")).toBe("table");
});

test("a table in a deck's own scrolling box is left alone", async ({ page }) => {
  const frame = await show(page, {
    html: `<div style="overflow-x: auto"><table id="own">${cells(30)}</table></div>`,
    css: ANKI_BASIC_CSS,
  });
  expect(await styleOf(frame, "#own", "display")).toBe("table");
});

const COLORS = {
  fg: "rgb(240, 240, 242)",
  bg: "rgb(30, 30, 32)",
  muted: "rgb(150, 150, 150)",
  hairline: "rgb(60, 60, 60)",
  accent: "rgb(80, 150, 255)",
};

test("night colours win over a deck's day colours, and not over its night ones", async ({
  page,
}) => {
  const html = `Front<img class="latex" src="${picture(40, 20)}"><img class="drawing" src="${picture(40, 20)}">`;
  let frame = await show(page, { html, css: ANKI_BASIC_CSS, theme: "dark", colors: COLORS });
  expect(await styleOf(frame, "body", "background-color")).toBe(COLORS.bg);
  expect(await styleOf(frame, "body", "color")).toBe(COLORS.fg);
  expect(await styleOf(frame, ".latex", "filter")).toBe("invert(1)");
  expect(await styleOf(frame, ".drawing", "filter")).toBe("invert(1) hue-rotate(180deg)");

  frame = await show(page, {
    html,
    css: `${ANKI_BASIC_CSS} .card.nightMode { color: rgb(1, 2, 3); background-color: rgb(4, 5, 6); }`,
    theme: "dark",
    colors: COLORS,
  });
  expect(await styleOf(frame, "body", "background-color")).toBe("rgb(4, 5, 6)");
  expect(await styleOf(frame, "body", "color")).toBe("rgb(1, 2, 3)");

  frame = await show(page, { html, css: ANKI_BASIC_CSS, colors: COLORS });
  expect(await styleOf(frame, "body", "background-color")).toBe("rgb(255, 255, 255)");
  expect(await styleOf(frame, ".latex", "filter")).toBe("none");
});

test("night colours edited in a Jade note type's own night block win", async ({ page }) => {
  const css = STOCK_CSS.replace("var(--jade-card-bg, #1c1c1e)", "#000000").replace(
    "var(--jade-card-fg, #f5f5f7)",
    "#ffcc00",
  );
  const html = "Front";
  let frame = await show(page, { html, css, theme: "dark", colors: COLORS });
  expect(await styleOf(frame, "body", "background-color")).toBe("rgb(0, 0, 0)");
  expect(await styleOf(frame, "body", "color")).toBe("rgb(255, 204, 0)");
  // Unedited, the stock night block follows the app.
  frame = await show(page, { html, css: STOCK_CSS, theme: "dark", colors: COLORS });
  expect(await styleOf(frame, "body", "background-color")).toBe(COLORS.bg);
  expect(await styleOf(frame, "body", "color")).toBe(COLORS.fg);
});

const SHOTS: Record<string, Card> = {
  "anki-occlusion-question": { html: occlusion("question"), css: ANKI_IO_CSS },
  "anki-occlusion-answer": { html: occlusion("answer"), css: ANKI_IO_CSS, side: "answer" },
  "jade-occlusion-question": { html: occlusion("question"), css: JADE_IO_CSS },
  "jade-occlusion-answer": { html: occlusion("answer"), css: JADE_IO_CSS, side: "answer" },
  "photo-2000px": { html: `A photo<br><img src="${picture(2000, 1500)}">`, css: STOCK_CSS },
  "tall-picture": { html: `<img src="${picture(1000, 3000)}">`, css: STOCK_CSS },
  "two-sounds": {
    html: "Listen [anki:play:q:0] [anki:play:q:1]",
    css: STOCK_CSS,
    avTags: [
      { kind: "sound", filename: "a.mp3" },
      { kind: "sound", filename: "b.mp3" },
    ],
  },
  "list-hr-pre": {
    html: "Three steps<ul><li>First</li><li>Second, longer</li></ul><hr><pre>def f(x):\n    return x + 1</pre>",
    css: STOCK_CSS,
  },
  "wide-table-and-code": {
    html: `<table border="1"><tr>${"<td>column</td>".repeat(20)}</tr></table><pre>${"long code line ".repeat(12)}</pre>`,
    css: STOCK_CSS,
  },
  "anki-basic": { html: 'Front<hr id="answer">Back', css: ANKI_BASIC_CSS, side: "answer" },
};

const DIR = process.env.CARD_SHOTS;
if (DIR)
  for (const theme of ["light", "dark"] as const)
    test(`pictures for the designer (${theme})`, async ({ page }) => {
      await page.setViewportSize({ width: WIDTH, height: 480 });
      for (const [name, card] of Object.entries(SHOTS)) {
        await show(page, { ...card, theme });
        await page.locator("iframe").screenshot({ path: join(DIR, `${name}-${theme}.png`) });
      }
    });
