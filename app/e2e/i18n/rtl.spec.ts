/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { SCREENS, SIZE_KEYS, SIZES, WINDOWS, goToScreen, layout, openLocale } from "./helpers";

/**
 * P15.05c: the right-to-left pass, as assertions. Every main screen and secondary window is opened
 * in the `ar-XB` development locale (English text inside a right-to-left embedding, each message in
 * `[` `]`) at its default and minimum window size, and must:
 *   - have `dir="rtl"` and `lang="ar-XB"` on the document before React renders anything;
 *   - show no sideways page scroll and no clipped label (same detector as `pseudo-locale.spec.ts`);
 *   - put the sidebar on the right of the content;
 *   - read every toolbar from right to left (first action rightmost);
 *   - mirror directional icons (chevrons, arrows, undo/redo, panel toggles) and leave the others
 *     (check marks, media controls, the app's own marks) as drawn;
 *   - keep composed numbers readable: the Today summary's "count label" pairs are bidi islands
 *     (`<bdi>`), checked below. Names typed by the user are wrapped in `<bdi>` in the source; the
 *     mock's names are all English, so that part is a code convention, not something this spec sees.
 */
const LOCALE = "ar-XB";
const SHOTS = process.env.A11Y_SHOTS;

/** Lucide icons whose meaning is a direction (back, forward, expand, indent, history). */
const DIRECTIONAL = [
  "chevron-left",
  "chevron-right",
  "chevrons-left",
  "chevrons-right",
  "arrow-left",
  "arrow-right",
  "undo",
  "undo-2",
  "redo",
  "redo-2",
  "panel-left",
  "panel-right",
  "indent",
  "outdent",
  "align-left",
  "align-right",
  "skip-back",
  "skip-forward",
] as const;
/** Icons that must not be mirrored: they have no reading direction. */
const NEUTRAL = ["check", "play", "pause", "mic", "square", "x", "plus", "search", "settings"];

async function report(page: Page) {
  return page.evaluate(
    ({ directional, neutral }) => {
      const problems: string[] = [];
      const html = document.documentElement;
      if (html.dir !== "rtl" || html.lang !== "ar-XB") problems.push("document dir/lang");

      // Horizontal flip of an element, as drawn: scale, the individual `scale`/`rotate` properties.
      const flipped = (svg: Element): boolean => {
        let flips = 0;
        for (let el: Element | null = svg; el && el !== document.body; el = el.parentElement) {
          const s = getComputedStyle(el);
          const m = /^matrix\(([^,]+),/.exec(s.transform);
          if (m && Number(m[1]) < 0) flips++;
          const sc = s.scale.split(" ")[0];
          if (s.scale !== "none" && Number(sc) < 0) flips++;
          const rot = /^(-?[\d.]+)deg$/.exec(s.rotate);
          if (rot && Math.abs(Math.abs(Number(rot[1])) - 180) < 1) flips++;
          // rotate(180deg) written as a matrix: a = -1, d = -1
          const full = /^matrix\(([^,]+),[^,]+,[^,]+,([^,]+),/.exec(s.transform);
          if (full && Number(full[1]) < 0 && Number(full[2]) < 0) flips++;
          if (flips > 0 && el !== svg && el.tagName !== "SPAN" && el.tagName !== "DIV") break;
        }
        return flips % 2 === 1;
      };
      // Pointing down (an expanded disclosure) or up is not a left/right meaning: skip it.
      const vertical = (svg: Element): boolean => {
        for (let el: Element | null = svg; el && el !== document.body; el = el.parentElement) {
          const rot = /^(-?[\d.]+)deg$/.exec(getComputedStyle(el).rotate);
          if (rot && Math.abs(Math.abs(Number(rot[1])) - 90) < 1) return true;
          if (el.tagName === "BUTTON") break;
        }
        return false;
      };
      const visible = (el: Element) => {
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1 && getComputedStyle(el).visibility !== "hidden";
      };
      const describe = (el: Element) =>
        (el.getAttribute("class") ?? "")
          .replace(/\s*lucide\S*\s*/g, " ")
          .trim()
          .slice(0, 40);

      for (const name of directional) {
        for (const svg of document.querySelectorAll(`svg.lucide-${name}`)) {
          if (!visible(svg) || vertical(svg)) continue;
          if (!flipped(svg)) problems.push(`icon ${name} not mirrored [${describe(svg)}]`);
        }
      }
      for (const name of neutral) {
        for (const svg of document.querySelectorAll(`svg.lucide-${name}`)) {
          if (visible(svg) && flipped(svg)) problems.push(`icon ${name} mirrored`);
        }
      }

      // Toolbars read right to left: within a row, DOM order is right-to-left.
      for (const bar of document.querySelectorAll('[role="toolbar"]')) {
        if (!visible(bar)) continue;
        const items = [...bar.querySelectorAll("button, [role=button], input, a")]
          .filter(visible)
          .map((el) => el.getBoundingClientRect());
        for (let i = 1; i < items.length; i++) {
          const a = items[i - 1];
          const b = items[i];
          if (!a || !b) continue;
          const sameRow = Math.abs(a.top + a.height / 2 - (b.top + b.height / 2)) < a.height / 2;
          if (sameRow && b.left > a.left + 1) {
            problems.push(
              `toolbar "${bar.getAttribute("aria-label") ?? ""}" item ${i} is right of item ${i - 1}`,
            );
            break;
          }
        }
      }

      // The sidebar (a tree in the main window) sits on the right of the screen's content.
      const tree = document.querySelector('[role="tree"]');
      const main = document.querySelector("main");
      if (tree && main && visible(tree) && visible(main) && !main.contains(tree)) {
        const t = tree.getBoundingClientRect();
        const m = main.getBoundingClientRect();
        if (t.left < m.left) problems.push("sidebar is left of the content");
      }

      return problems;
    },
    { directional: DIRECTIONAL, neutral: NEUTRAL },
  );
}

async function check(page: Page, name: string, minMessages = 3) {
  await expect
    .poll(() => page.evaluate(() => document.body.innerText.includes("[")), {
      message: "pseudo text",
    })
    .toBe(true);
  // Let the first paint's transitions finish (motion is reduced, so this is a short settle).
  await page.evaluate(
    () =>
      new Promise((r) => {
        requestAnimationFrame(() => {
          r(true);
        });
      }),
  );
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/rtl-${name}.png` });
  const result = await layout(page);
  const problems = await report(page);
  expect(result.messages, "the locale is active").toBeGreaterThanOrEqual(minMessages);
  expect(result.scrollX, "page scrolls sideways").toBeLessThanOrEqual(1);
  expect(result.mainScrollX, "screen scrolls sideways").toBeLessThanOrEqual(1);
  expect(result.clipped, "label clipped (closing bracket not visible)").toEqual([]);
  expect(problems, "right-to-left problems").toEqual([]);
}

test("direction and language are set before React renders", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __atFirstRender?: string };
    new MutationObserver((_, obs) => {
      const root = document.getElementById("root");
      if (root && root.childNodes.length > 0) {
        w.__atFirstRender = `${document.documentElement.dir}/${document.documentElement.lang}`;
        obs.disconnect();
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await openLocale(page, LOCALE, SIZES.main.default);
  expect(
    await page.evaluate(() => (window as unknown as { __atFirstRender?: string }).__atFirstRender),
  ).toBe("rtl/ar-XB");
});

/** A-RTL-CHARTS: the heatmap's first (oldest) cell against its last, and the plot's direction. */
async function heatmapOrder(page: Page) {
  await expect(page.getByTestId("heat-cell").first()).toBeVisible();
  return page.evaluate(() => {
    const cells = [...document.querySelectorAll<SVGRectElement>('[data-testid="heat-cell"]')];
    const x = (el: Element) => el.getBoundingClientRect().left;
    const first = cells[0];
    const last = cells.at(-1);
    return {
      svgDir: first?.ownerSVGElement ? getComputedStyle(first.ownerSVGElement).direction : "",
      firstBeforeLast: first && last ? x(first) < x(last) : false,
    };
  });
}

test("time charts run right to left in RTL", async ({ page }) => {
  await openLocale(page, LOCALE, SIZES.main.default);
  expect(await heatmapOrder(page)).toEqual({ svgDir: "rtl", firstBeforeLast: false });
});

// Control: left to right keeps the old reading, so the mirror is not applied everywhere.
test("time charts run left to right in an LTR locale (control)", async ({ page }) => {
  await openLocale(page, "en", SIZES.main.default);
  expect(await heatmapOrder(page)).toEqual({ svgDir: "ltr", firstBeforeLast: true });
});

/**
 * Review round 1, finding 4: text in a mirrored plot keeps its character order. jsdom cannot see
 * bidi, so this reads the rendered x of each character. The data labels of the mock are
 * pseudo-localised (the embedding marks of `ar-XB` decide their order), so the probe clones a real
 * axis `<text>` of the first chart on Statistics (a mirrored time chart: svg `direction: rtl`, the
 * chart's own attributes and classes) and gives the clone the mixed strings a real catalogue would
 * produce. Chromium only: WebKit (the shipped webview) was not checked here.
 */
/**
 * Review round 2, finding 3: the order must hold in any engine, so a mirrored label is wrapped in
 * FSI ... PDI (plain Unicode), not only styled with `unicode-bidi: plaintext` (undefined for SVG
 * `<text>` in SVG 1.1 and unchecked in WebKit). `wrap` gives the probe the same marks the real
 * label carries (read from it, so the probe follows the app), and `bidi` overrides the clone's
 * `unicode-bidi`: `"normal"` leaves the isolation marks as the only thing that can keep the order.
 */
async function charOrder(
  page: Page,
  samples: readonly string[],
  { bidi, wrap = false }: { bidi?: string; wrap?: boolean } = {},
) {
  await goToScreen(page, "stats");
  await expect(page.getByTestId("chart-bar").first()).toBeAttached();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .querySelector<SVGGElement>('[data-testid="chart-bar"]')
            ?.ownerSVGElement?.querySelectorAll('text[text-anchor="middle"]').length ?? 0,
      ),
    )
    .toBeGreaterThan(2);
  return page.evaluate(
    ({ samples, bidi, wrap }) => {
      const svg = document.querySelector<SVGGElement>('[data-testid="chart-bar"]')?.ownerSVGElement;
      const label = svg?.querySelector<SVGTextElement>('text[text-anchor="middle"]');
      if (!svg || !label) return null;
      const dir = getComputedStyle(svg).direction;
      // The isolation marks the real label carries: FSI first, PDI last, or none.
      const real = label.textContent;
      const marked = real.startsWith("\u2068") && real.endsWith("\u2069");
      const open = wrap && marked ? "\u2068" : "";
      const close = wrap && marked ? "\u2069" : "";
      const runs = samples.map((sample) => {
        const probe = label.cloneNode(false) as SVGTextElement;
        probe.textContent = `${open}${sample}${close}`;
        if (bidi) probe.setAttribute("unicode-bidi", bidi);
        svg.append(probe);
        const xs = Array.from(
          { length: sample.length },
          (_, i) => probe.getStartPositionOfChar(i + open.length).x,
        );
        probe.remove();
        return { sample, xs };
      });
      return { dir, marked, runs };
    },
    { samples, bidi, wrap },
  );
}
const inOrder = (xs: readonly number[]) => xs.every((x, i) => i === 0 || x > (xs[i - 1] ?? 0));
const SAMPLES = ["28d+", "10–20", "+3d"] as const;

test("chart labels keep their character order in a mirrored plot", async ({ page }) => {
  await openLocale(page, LOCALE, SIZES.main.default);
  const r = await charOrder(page, SAMPLES, { wrap: true });
  expect(r?.dir, "the plot is mirrored").toBe("rtl");
  expect(r?.marked, "the real label carries the isolation marks").toBe(true);
  for (const run of r?.runs ?? []) {
    expect(inOrder(run.xs), `${run.sample} reads in order: ${run.xs.join(",")}`).toBe(true);
  }
});

// Round 2, finding 3: the isolation marks alone keep the order, with `unicode-bidi` switched off,
// so the order does not depend on an engine honouring `unicode-bidi` on SVG text (WebKit).
test("isolation marks alone keep a label's order in a mirrored plot", async ({ page }) => {
  await openLocale(page, LOCALE, SIZES.main.default);
  const r = await charOrder(page, SAMPLES, { bidi: "normal", wrap: true });
  expect(r?.dir).toBe("rtl");
  expect(r?.marked).toBe(true);
  for (const run of r?.runs ?? []) {
    expect(inOrder(run.xs), `${run.sample} reads in order: ${run.xs.join(",")}`).toBe(true);
  }
});

// Control: the same probe without the isolation does reorder, so the checks above can fail.
test("control: without isolation a mixed label is reordered in a mirrored plot", async ({
  page,
}) => {
  await openLocale(page, LOCALE, SIZES.main.default);
  const r = await charOrder(page, ["28d+"], { bidi: "normal" });
  expect(r?.dir).toBe("rtl");
  const xs = r?.runs[0]?.xs ?? [];
  expect(inOrder(xs), `reordered: ${xs.join(",")}`).toBe(false);
});

test("control: labels keep their order, and carry no marks, in a left-to-right locale", async ({
  page,
}) => {
  await openLocale(page, "en", SIZES.main.default);
  const r = await charOrder(page, SAMPLES, { wrap: true });
  expect(r?.dir).toBe("ltr");
  expect(r?.marked, "left to right adds nothing to the label").toBe(false);
  for (const run of r?.runs ?? []) expect(inOrder(run.xs), run.sample).toBe(true);
});

test("the Today summary keeps each count next to its label", async ({ page }) => {
  await openLocale(page, LOCALE, SIZES.main.default);
  await expect(page.locator("section bdi").first()).toBeVisible();
  const pairs = await page.evaluate(() =>
    [...document.querySelectorAll("section bdi")].map((b) => {
      const strong = b.querySelector("strong")?.getBoundingClientRect();
      if (!strong) return { text: b.textContent, ok: true };
      // The count opens its island in the island's reading order: leftmost when it reads left
      // to right, rightmost when the sentence is one right-to-left message (AW-REF-a-fix: the
      // count is inside its sentence's message, so the pseudo-locale embeds both). A scrambled
      // run puts the count past its label. The pseudo-locale's own brackets and marks are not
      // text, so they are left out of the edges.
      const rtl = /[\u202B\u202E\u2067]/.test(b.textContent ?? "");
      const edges: number[] = [];
      const walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = n.textContent ?? "";
        for (let i = 0; i < text.length; i++) {
          if (/[\s[\]\u200E\u200F\u202A-\u202E\u2066-\u2069]/.test(text[i] ?? "")) continue;
          const r = document.createRange();
          r.setStart(n, i);
          r.setEnd(n, i + 1);
          const rect = r.getBoundingClientRect();
          edges.push(rtl ? rect.right : rect.left);
        }
      }
      const ok = rtl
        ? strong.right >= Math.max(...edges) - 1
        : strong.left <= Math.min(...edges) + 1;
      return { text: b.textContent, ok };
    }),
  );
  expect(pairs.filter((p) => !p.ok)).toEqual([]);
});

test("the deck overview's back arrow is mirrored", async ({ page }) => {
  await openLocale(page, LOCALE, SIZES.main.default);
  await page.getByText("Biology", { exact: true }).first().click();
  await page.keyboard.press("Enter");
  // The overview's own Back button (inside the main region; the toolbar's arrows are outside it).
  await expect(page.locator("main button svg.lucide-chevron-left")).toBeVisible();
  expect(await report(page)).toEqual([]);
});

test("the detector sees an unmirrored directional icon", async ({ page }) => {
  await openLocale(page, LOCALE, SIZES.main.default);
  await page.evaluate(() => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "lucide lucide-chevron-left");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    document.body.append(svg);
  });
  expect((await report(page)).join()).toContain("icon chevron-left not mirrored");
});

test.describe("right-to-left layout", () => {
  for (const [label, key] of SIZE_KEYS) {
    for (const screen of SCREENS) {
      test(`${screen} at ${label} size`, async ({ page }) => {
        test.setTimeout(90_000);
        await openLocale(page, LOCALE, SIZES.main[key]);
        await goToScreen(page, screen);
        await check(page, `${screen}-${label}`);
      });
    }
    for (const win of WINDOWS) {
      test(`window ${win} at ${label} size`, async ({ page }) => {
        test.setTimeout(90_000);
        await openLocale(page, LOCALE, SIZES[win][key], `window=${win}`);
        // Secondary windows are placeholders in the browser build: one message each.
        await check(page, `window-${win}-${label}`, 1);
      });
    }
  }
});
