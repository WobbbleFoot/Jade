/// <reference lib="dom" />
/**
 * MATHJAX: formulas on cards, with the real MathJax. The first half runs the real frame page under the
 * shipped CSP (`fixtures/card-frame-csp.txt`, pinned to the app's by a Rust test; only its sources
 * are swapped for the dev server's); the second half is the mock app (`?math=1`) in Study, Add,
 * Browse and the template editor. Runs in the `chromium` and `webkit` projects.
 *
 * `MATH_SHOTS=<dir>` also saves pictures of the fixture card in light and dark.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { axeViolations, goTo, openApp } from "../a11y/helpers";
import { waitForCardFrames } from "../gallery-helpers";
import { expect, type Page, test } from "../impact";
import { modKey } from "../keys";

const SHIPPED = readFileSync(
  new URL("../fixtures/card-frame-csp.txt", import.meta.url),
  "utf8",
).trim();
/** Never requested: a card without media only names it as its base. */
const MEDIA = "http://media.localhost:9";

interface Msg {
  type: string;
  seq?: number;
  height?: number;
}

/** The real frame page under the shipped CSP; returns every URL the page asked for. */
async function openFrame(page: Page, baseURL = ""): Promise<string[]> {
  const requests: string[] = [];
  // As card-media.security.spec.ts: Chromium's Local Network Access check comes before the CSP.
  if (test.info().project.name === "chromium")
    await page.context().grantPermissions(["local-network-access"]);
  page.on("request", (r) => requests.push(r.url()));
  const csp = SHIPPED.replaceAll("jade-media:", MEDIA).replaceAll(
    "jade-card:",
    new URL(baseURL).origin,
  );
  await page.route("**/src/card-frame/frame.html", async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "content-security-policy": csp },
    });
  });
  await page.route("**/__math/top.html", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html lang="en"><title>Card</title><body><main><h1>Card</h1></main><script>
window.__msgs = [];
window.__port = [];
const f = document.createElement("iframe");
f.id = "card";
f.title = "Card";
f.width = 600;
f.setAttribute("sandbox", "allow-scripts");
f.src = "/src/card-frame/frame.html";
window.addEventListener("message", (e) => {
  if (e.source !== f.contentWindow) return;
  window.__msgs.push(e.data);
  if (e.data.type === "ready") e.ports[0].onmessage = (m) => window.__port.push(m.data);
  if (e.data.height) f.height = e.data.height;
});
document.querySelector("main").appendChild(f);
</script></body></html>`,
    }),
  );
  await page.goto("/__math/top.html");
  await expect.poll(() => messages(page)).toContainEqual({ v: 1, type: "ready" });
  return requests;
}

const messages = (page: Page) => page.evaluate<Msg[]>("window.__msgs");
const card = (page: Page) => page.frameLocator("#card");
const formulas = (page: Page) => card(page).locator("mjx-container");
const mathjaxRequests = (urls: string[]) => urls.filter((u) => u.includes("tex-svg-full"));

let seq = 0;
/** Shows a card and waits until the frame says it is drawn. */
async function show(page: Page, html: string, extra: Record<string, unknown> = {}) {
  seq += 1;
  const payload = {
    html,
    css: ".card { font-size: 20px; }",
    side: "question",
    ord: 0,
    theme: "light",
    platform: "linux",
    fontScale: 1,
    avTags: [],
    autoplay: false,
    mediaBase: `${MEDIA}/`,
    seq,
    ...extra,
  };
  await page.evaluate((p) => {
    const f = document.getElementById("card") as HTMLIFrameElement;
    f.contentWindow?.postMessage({ v: 1, type: "render", payload: p }, "*");
  }, payload);
  await expect
    .poll(async () => (await messages(page)).some((m) => m.type === "drawn" && m.seq === seq), {
      timeout: 15_000,
    })
    .toBe(true);
}

/** `#cloze` starts with the core's own output (`crates/core/src/cloze/tests.rs`, `mathjax_inside_clozes`). */
const FIXTURE = String.raw`
<p id="inline">Inline \(\frac{a}{b}\) and \(a &lt; b\) and \(\mathbb{R}\)</p>
<p id="display">\[\sum_{i=1}^{n} i = \frac{n(n+1)}{2}\]\[\int_0^1 x^2\,dx\]</p>
<p id="matrix">\[\begin{pmatrix}1 & 2\\3 & 4\end{pmatrix}\]\[\begin{align*}x &= 1\\y &= 2\end{align*}\]</p>
<p id="text">\(\ce{H2O}\) \(\text{if }x\) \(\color{red}{x}\) \(\require{physics}\dv{x}{t}\)</p>
<p id="cloze"><span class="cloze" data-ordinal="1"> \( \frac{1}{\sqrt{\pi}} \) </span> \(x = [...]\) \[a<br>+ b\]</p>
<p><code id="code">\(raw\)</code></p>`;

test.describe("the frame under the shipped CSP", () => {
  test("typesets the fixture, once per formula, with nothing from another origin @security", async ({
    page,
    baseURL,
  }) => {
    const requests = await openFrame(page, baseURL);
    await show(page, FIXTURE);
    for (const [id, n] of [
      ["inline", 3],
      ["display", 2],
      ["matrix", 2],
      ["text", 4],
    ] as const) {
      await expect(card(page).locator(`#${id} mjx-container > svg`)).toHaveCount(n);
      await expect(card(page).locator(`#${id}`)).not.toContainText("\\");
    }
    await expect(card(page).locator("#cloze mjx-container > svg")).toHaveCount(3);
    await expect(card(page).locator("[data-mjx-error], mjx-merror")).toHaveCount(0);
    await expect(card(page).locator("#code")).toHaveText("\\(raw\\)");
    expect(mathjaxRequests(requests)).toHaveLength(1);
    const { origin } = new URL(baseURL ?? "");
    expect(requests.filter((u) => new URL(u).origin !== origin)).toEqual([]);
    const shots = process.env.MATH_SHOTS;
    if (!shots) return;
    for (const theme of ["light", "dark"]) {
      await show(page, FIXTURE, { theme });
      const name = `${test.info().project.name}-${theme}.png`;
      await page.locator("#card").screenshot({ path: join(shots, name) });
    }
  });

  test("an ordinary card loads no MathJax; an answer's formula loads it ahead", async ({
    page,
    baseURL,
  }) => {
    const requests = await openFrame(page, baseURL);
    await show(page, "<p>f(x) = [1]</p>");
    expect(mathjaxRequests(requests)).toEqual([]);
    await show(page, "<p>Area?</p>", { mathAhead: true });
    await expect.poll(() => mathjaxRequests(requests).length).toBe(1);
  });

  test("drawn carries the final height", async ({ page, baseURL }) => {
    await openFrame(page, baseURL);
    await show(page, FIXTURE);
    await page.waitForTimeout(500);
    const last = (await messages(page)).filter((m) => m.height !== undefined).at(-1);
    expect(last?.type).toBe("drawn"); // no `resize` after it
    expect(last?.height).toBeGreaterThan(300);
  });

  test("the same labelled equation can be shown again, in the new text colour", async ({
    page,
    baseURL,
  }) => {
    await openFrame(page, baseURL);
    const html = String.raw`\[\begin{align}x &= 1 \label{one}\end{align}\]`;
    await show(page, html);
    await show(page, html, {
      theme: "dark",
      lookOnly: true,
      css: ".card.nightMode { color: #ffeedd; }",
    });
    await expect(formulas(page)).toHaveCount(1);
    await expect(card(page).locator("#qa")).not.toContainText("\\");
    await expect(formulas(page).locator("svg g").first()).toHaveCSS("fill", "rgb(255, 238, 221)");
  });

  test("a formula wider than the card scrolls, with the keyboard too", async ({
    page,
    baseURL,
  }) => {
    await openFrame(page, baseURL);
    await show(page, `\\[${"a + ".repeat(120)}z\\]`);
    const wide = formulas(page);
    const size = await wide.evaluate((el) => [el.scrollWidth, el.clientWidth] as const);
    expect(size[0]).toBeGreaterThan(size[1]);
    await wide.focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(() => wide.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    expect(await axeViolations(page)).toEqual([]);
    // One that fits is not a tab stop.
    await show(page, "\\[x\\]");
    await expect(formulas(page)).not.toHaveAttribute("tabindex");
  });

  test("a \\href in a formula goes through the link filter @security", async ({
    page,
    baseURL,
  }) => {
    await openFrame(page, baseURL);
    await show(
      page,
      String.raw`<p id="web">\(\href{https://example.org/x}{good}\)</p><p id="js">\(\href{javascript:alert(1)}{bad}\)</p>`,
    );
    await card(page).locator("#js a").click();
    await card(page).locator("#web a").click();
    const opened = () => page.evaluate<Msg[]>("window.__port");
    await expect.poll(opened).toEqual([{ v: 1, type: "link:open", url: "https://example.org/x" }]);
  });

  test("bad TeX, an unknown \\require and an endless macro stay on the card @security", async ({
    page,
    baseURL,
  }) => {
    const requests = await openFrame(page, baseURL);
    await show(
      page,
      String.raw`<p id="bad">\(\frac{1\)</p><p id="nope">\(\require{nope}x\)</p>` +
        String.raw`<p id="loop">\(\def\a{\a\a}\a\)</p><p id="good">\(x\)</p>`,
    );
    await expect(card(page).locator("#bad")).toContainText("\\frac{1");
    await expect(card(page).locator("#nope")).toContainText("\\require{nope}");
    await expect(card(page).locator("#good mjx-container > svg")).toHaveCount(1);
    expect(requests.filter((u) => u.includes("nope"))).toEqual([]);
  });
});

test.describe("in the app", () => {
  const active = (page: Page) => page.frameLocator('[data-slot-role="active"] iframe');
  // The dev server compiles each screen on its first visit, and WebKit is slow at it.
  test.slow();
  const shown = { timeout: 20_000 };

  test("Study: no frame shows TeX source, at the question or the reveal", async ({ page }) => {
    // In every frame document: notes each painted frame whose card text still has a delimiter.
    await page.addInitScript(() => {
      const w = window as unknown as { __raw: string[] };
      w.__raw = [];
      const look = () => {
        const text = document.getElementById("qa")?.textContent ?? "";
        if (/\\[([]/.test(text)) w.__raw.push(text);
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await openApp(page, { query: "math=1" });
    await page.keyboard.press(`${await modKey(page)}+K`);
    await page.getByRole("combobox", { name: "Search actions and screens" }).fill("study now");
    await page.keyboard.press("Enter");
    const reveal = page.getByRole("button", { name: "Show Answer" });
    await expect(reveal).toBeEnabled(shown);
    await expect(active(page).getByText("Area of a circle")).toBeVisible(shown);
    await reveal.click();
    await expect(active(page).locator(".back mjx-container > svg")).toBeVisible();
    await page.getByRole("button", { name: /^Good\b/ }).click();
    await expect(active(page).locator(".front mjx-container > svg")).toBeVisible();
    await reveal.click();
    await expect(active(page).locator(".back mjx-container > svg")).toBeVisible();
    await waitForCardFrames(page);
    expect(await axeViolations(page)).toEqual([]);
    for (const frame of page.frames())
      expect(await frame.evaluate("window.__raw"), frame.url()).toEqual([]);
  });

  test("Add: the preview", async ({ page }) => {
    await openApp(page, { query: "window=add" });
    await page.getByRole("textbox", { name: "Front" }).click();
    await page.keyboard.type("\\(x^2\\)");
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(page.frameLocator("iframe").locator("mjx-container > svg").first()).toBeVisible(
      shown,
    );
  });

  /** Counts the frame documents and MathJax files the page asks for from here on. */
  function countLoads(page: Page) {
    const urls: string[] = [];
    page.on("request", (r) => urls.push(r.url()));
    return () => ({
      frames: urls.filter((u) => u.includes("frame.html")).length,
      mathjax: mathjaxRequests(urls).length,
    });
  }

  test("Add: typing with the preview open keeps one frame and loads MathJax once", async ({
    page,
  }) => {
    await openApp(page, { query: "window=add" });
    const loads = countLoads(page);
    await page.getByRole("textbox", { name: "Front" }).click();
    await page.keyboard.type("\\(x^2\\)");
    await page.getByRole("button", { name: "Preview", exact: true }).click();
    const preview = page.frameLocator("iframe");
    await expect(preview.locator("mjx-container > svg").first()).toBeVisible(shown);
    await page.getByRole("textbox", { name: "Back" }).click();
    await page.keyboard.type("so \\(y^2\\)", { delay: 60 });
    await expect(preview.locator(".back")).toContainText("so");
    await expect(preview.locator(".back mjx-container > svg")).toBeVisible(shown);
    expect(loads()).toEqual({ frames: 1, mathjax: 1 });
    // Another note type's templates never run beside this one's script (G2).
    await inCard(page, leave);
    await page.getByRole("combobox", { name: "Note type" }).click();
    await page.getByRole("option", { name: "Basic (and reversed card)" }).click();
    await expect.poll(() => loads().frames, shown).toBe(2);
    await expect(preview.locator("mjx-container > svg").first()).toBeVisible(shown);
    expect(await inCard(page, left)).toBe(false);
  });

  /** Runs in the preview's card, as a deck's script would. */
  const inCard = async <T>(page: Page, script: () => T): Promise<T> => {
    const card = await (await page.locator("iframe").elementHandle()).contentFrame();
    if (!card) throw new Error("no card frame");
    return card.evaluate(script);
  };
  const leave = () => {
    (window as { deckWasHere?: boolean }).deckWasHere = true;
  };
  const left = () => (window as { deckWasHere?: boolean }).deckWasHere === true;

  test("Browse: a card's script is gone on the next row (G2) @security", async ({ page }) => {
    await openApp(page, { query: "math=1" });
    await goTo(page, "browse");
    await page.getByRole("combobox", { name: "Search cards" }).fill("deck:Maths");
    await page.keyboard.press("Enter");
    const grid = page.getByRole("grid", { name: "Cards" });
    await grid.getByText("Area of a circle").first().click();
    const loads = countLoads(page);
    await page.getByRole("tab", { name: "Preview" }).click();
    const preview = page.frameLocator("iframe");
    await expect(preview.getByText("Area of a circle")).toBeVisible(shown);
    await expect(preview.locator("mjx-container > svg")).toHaveCount(1, shown);
    await inCard(page, leave);
    expect(await inCard(page, left)).toBe(true);
    await grid.getByText(/ax\^2/).first().click();
    await expect(preview.locator("mjx-container > svg")).toHaveCount(2, shown);
    expect(await inCard(page, left)).toBe(false);
    // One new frame per card, with its own MathJax.
    expect(loads()).toEqual({ frames: 2, mathjax: 2 });
  });

  test("Browse: the card preview", async ({ page }) => {
    await openApp(page, { query: "math=1" });
    await goTo(page, "browse");
    await page.getByRole("combobox", { name: "Search cards" }).fill("circle");
    await page.keyboard.press("Enter");
    const row = page.getByRole("grid", { name: "Cards" }).getByText("Area of a circle").first();
    await row.click();
    await page.getByRole("tab", { name: "Preview" }).click();
    await expect(page.frameLocator("iframe").locator("mjx-container > svg")).toBeVisible(shown);
  });

  test("Note Types: the template preview", async ({ page }) => {
    await openApp(page, { query: "math=1" });
    await goTo(page, "notetypes");
    await page.getByRole("tab", { name: "Cards" }).click();
    await page.getByRole("radio", { name: "Real note" }).click();
    await page.getByRole("radio", { name: "Back" }).click();
    await expect(page.frameLocator("iframe").locator("mjx-container > svg").first()).toBeVisible(
      shown,
    );
  });
});
