/// <reference lib="dom" />
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Locator, type Page, expect } from "@playwright/test";
import { openSection, test, waitUntilSettled } from "../gallery-helpers";

/**
 * P15.04d: forced colours (Windows High Contrast; DESIGN_SYSTEM §7). The browser swaps author
 * colours for the system palette and drops every box-shadow, so a state drawn only as a fill or a
 * ring disappears. For each control whose state or edge depended on that, in both system
 * palettes (light and dark):
 *  - a state change must change the pixels (the same control, cropped before and after);
 *  - an unfilled control's edge must show (its crop is not one flat colour).
 * The fix is design/forced-colors.css. With `A11Y_SHOTS=<dir>` each section is also saved there as
 * a report picture (never a baseline).
 */

/** Room around a control so an outline drawn outside its box is in the crop. */
const PAD = 4;

/**
 * The control alone, at rest: no focus ring, no hover, nothing moving. `atRest: false` keeps focus
 * and the pointer where they are (an open menu closes when focus leaves it).
 */
async function crop(page: Page, target: Locator, { atRest = true } = {}): Promise<Buffer> {
  if (atRest) {
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    await page.mouse.move(0, 0);
  }
  await waitUntilSettled(page);
  const box = await target.boundingBox();
  if (!box) throw new Error("target has no box");
  return page.screenshot({
    animations: "disabled",
    caret: "hide",
    clip: {
      x: box.x - PAD,
      y: box.y - PAD,
      width: box.width + 2 * PAD,
      height: box.height + 2 * PAD,
    },
  });
}

/** Distinct colours in a PNG, decoded by the page (no image library in the e2e tree). */
async function colourCount(page: Page, png: Buffer): Promise<number> {
  return page.evaluate(
    async (bytes) => {
      const bitmap = await createImageBitmap(
        new Blob([new Uint8Array(bytes)], { type: "image/png" }),
      );
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d");
      if (!context) return -1;
      context.drawImage(bitmap, 0, 0);
      const data = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      const seen = new Set<number>();
      for (let i = 0; i < data.length; i += 4) {
        seen.add(((data[i] ?? 0) << 16) | ((data[i + 1] ?? 0) << 8) | (data[i + 2] ?? 0));
      }
      return seen.size;
    },
    [...png],
  );
}

async function expectEdge(page: Page, target: Locator, what: string) {
  const colours = await colourCount(page, await crop(page, target));
  expect(colours, `${what}: the crop is one flat colour (no visible edge)`).toBeGreaterThan(1);
}

/** Crops `target`, runs `change`, crops it again: the two must differ. */
async function expectStateShows(
  page: Page,
  target: Locator,
  change: () => Promise<void>,
  what: string,
) {
  const before = await crop(page, target);
  await change();
  await waitUntilSettled(page);
  const after = await crop(page, target);
  expect(before.equals(after), `${what}: the state change shows no difference`).toBe(false);
}

/** What a system colour keyword resolves to under the emulated palette (as an rgb() string). */
async function systemColour(page: Page, keyword: string): Promise<string> {
  return page.evaluate((k) => {
    const probe = document.createElement("div");
    probe.style.color = k;
    document.body.append(probe);
    const resolved = getComputedStyle(probe).color;
    probe.remove();
    return resolved;
  }, keyword);
}

/** The outline an element draws (width, style, colour, offset), read from computed style. */
async function outlineOf(target: Locator) {
  return target.evaluate((el) => {
    const css = getComputedStyle(el);
    return {
      width: css.outlineWidth,
      style: css.outlineStyle,
      colour: css.outlineColor,
      offset: css.outlineOffset,
    };
  });
}

async function expectFocusRing(page: Page, el: Locator, what: string) {
  const ring = await outlineOf(el);
  expect(ring.style, `${what}: no outline when focused`).toBe("solid");
  expect(Number.parseFloat(ring.width), `${what}: focus outline width`).toBeGreaterThanOrEqual(2);
  expect(ring.colour, `${what}: focus outline colour`).toBe(await systemColour(page, "Highlight"));
}

/**
 * The markup of a real gallery control (its classes and Base UI state attributes), so a test can
 * put a copy inside a selected row: no gallery section has a control in a row.
 */
async function controlMarkup(
  page: Page,
  scheme: "light" | "dark",
  section: string,
  role: "switch" | "checkbox" | "radio",
  name: string,
): Promise<string> {
  await openForced(page, section, scheme);
  const control = page.getByRole(role, { name, exact: true });
  return control.evaluate((el) => el.outerHTML);
}

/** Selects the sidebar's "Nouns" row and appends `html` to it; returns the row. */
async function selectedRowWith(page: Page, scheme: "light" | "dark", html: string) {
  await openForced(page, "sidebar", scheme);
  const row = page.getByRole("treeitem", { name: "Nouns" });
  await row.click();
  await expect(row).toHaveAttribute("aria-selected", "true");
  await row.evaluate((el, markup) => {
    el.insertAdjacentHTML("beforeend", `<span data-probe="">${markup}</span>`);
  }, html);
  return row;
}

/** A computed style property of the first element matching `selector` inside `root`. */
async function styleIn(root: Locator, selector: string, property: string): Promise<string> {
  return root.evaluate(
    (el, [sel, prop]) => {
      const target = el.querySelector(sel);
      if (!target) return `missing ${sel}`;
      return getComputedStyle(target).getPropertyValue(prop);
    },
    [selector, property] as const,
  );
}

async function openForced(page: Page, section: string, scheme: "light" | "dark") {
  await page.emulateMedia({ forcedColors: "active", colorScheme: scheme });
  await openSection(page, section, { theme: scheme });
  expect(await page.evaluate(() => matchMedia("(forced-colors: active)").matches)).toBe(true);
  const dir = process.env.A11Y_SHOTS;
  if (dir) {
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `forced-${scheme}-${section}.png`), fullPage: true });
  }
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`forced colours, ${scheme} system palette`, { tag: "@a11y" }, () => {
    test("toggle", async ({ page }) => {
      await openForced(page, "toggle", scheme);
      const toggle = page.getByRole("switch", { name: "Off", exact: true });
      await expectEdge(page, toggle, "switch off");
      await expectStateShows(page, toggle, () => toggle.click(), "switch on");
    });

    test("checkbox", async ({ page }) => {
      await openForced(page, "checkbox", scheme);
      const box = page.getByRole("checkbox", { name: "Unchecked" });
      await expectEdge(page, box, "unchecked box");
      await expectStateShows(page, box, () => box.click(), "checked box");
    });

    test("radio", async ({ page }) => {
      await openForced(page, "radio", scheme);
      const radio = page.getByRole("radio", { name: "Random" });
      await expectEdge(page, radio, "unselected radio");
      await expectStateShows(page, radio, () => radio.click(), "selected radio");
    });

    test("segmented control", async ({ page }) => {
      await openForced(page, "segmented", scheme);
      const segment = page
        .getByRole("radiogroup", { name: "Period" })
        .getByRole("radio", { name: "1 year" });
      await expectStateShows(page, segment, () => segment.click(), "selected segment");
    });

    test("tabs", async ({ page }) => {
      await openForced(page, "tabs", scheme);
      const tab = page.getByRole("tab", { name: "Cards" }).first();
      await expectStateShows(page, tab, () => tab.click(), "selected tab");
    });

    test("sidebar row", async ({ page }) => {
      await openForced(page, "sidebar", scheme);
      const row = page.getByRole("treeitem", { name: "Nouns" });
      await expectStateShows(page, row, () => row.click(), "selected row");
    });

    test("menu item", async ({ page }) => {
      await openForced(page, "menu-open", scheme);
      const item = page.getByRole("menuitem").nth(1);
      await expect(item).not.toHaveAttribute("data-highlighted", "");
      const before = await crop(page, item, { atRest: false });
      await item.hover();
      await expect(item).toHaveAttribute("data-highlighted", "");
      const after = await crop(page, item, { atRest: false });
      expect(before.equals(after), "highlighted menu item: no difference").toBe(false);
    });

    test("slider track", async ({ page }) => {
      await openForced(page, "stepper-slider", scheme);
      // The range input is visually hidden inside the thumb; the thumb sits in the track.
      const track = page.getByRole("slider").first().locator("xpath=../..");
      await expectEdge(page, track, "slider track");
    });

    test("progress track", async ({ page }) => {
      await openForced(page, "progress", scheme);
      const bar = page.getByRole("progressbar", { name: "Empty" });
      await expectEdge(page, bar.locator(":scope > div").last(), "empty progress track");
    });

    test("focus ring on toggle, checkbox and radio (WCAG 2.4.7)", async ({ page }) => {
      for (const [section, role, name] of [
        ["toggle", "switch", "Off"],
        ["checkbox", "checkbox", "Unchecked"],
        ["radio", "radio", "In order added"],
      ] as const) {
        await openForced(page, section, scheme);
        const control = page.getByRole(role, { name, exact: true });
        await control.focus();
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Tab");
        await expect(control).toBeFocused();
        await expectFocusRing(page, control, section);
      }
    });

    test("focus ring on the slider thumb", async ({ page }) => {
      await openForced(page, "stepper-slider", scheme);
      const input = page.getByRole("slider").first();
      await input.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(input).toBeFocused();
      await expectFocusRing(page, input.locator("xpath=.."), "slider thumb");
    });

    test("selected tree row: descendants follow the row (HighlightText, transparent)", async ({
      page,
    }) => {
      await openForced(page, "sidebar", scheme);
      const row = page.getByRole("treeitem", { name: "Nouns" });
      await row.click();
      const highlightText = await systemColour(page, "HighlightText");
      const bad = await row.evaluate((el, expected) => {
        const out: string[] = [];
        for (const child of el.querySelectorAll("*")) {
          const css = getComputedStyle(child);
          if (css.color !== expected) out.push(`${child.tagName}: colour ${css.color}`);
          else if (css.backgroundColor !== "rgba(0, 0, 0, 0)" && !(child instanceof SVGElement))
            out.push(`${child.tagName}: background ${css.backgroundColor}`);
        }
        return out;
      }, highlightText);
      expect(bad, "descendants of a selected row").toEqual([]);
    });

    test("selected-only option differs from the highlighted one", async ({ page }) => {
      await openForced(page, "select", scheme);
      await page.getByRole("combobox", { name: "Theme" }).click();
      const selected = page.locator(`[role="option"][aria-selected="true"]`);
      await expect(selected).toHaveCount(1);
      const other = page.locator('[role="option"]:not([aria-selected="true"])').first();
      await other.hover();
      await expect(other).toHaveAttribute("data-highlighted", "");
      const highlight = await systemColour(page, "Highlight");
      const highlighted = await other.evaluate((el) => getComputedStyle(el).backgroundColor);
      const selectedBg = await selected.evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(highlighted, "highlighted option fill").toBe(highlight);
      expect(selectedBg, "selected-only option must not share the highlight fill").not.toBe(
        highlight,
      );
      const edge = await outlineOf(selected);
      expect(edge.style, "selected-only option edge").toBe("solid");
    });

    test("table grid container draws no ring (the active row does)", async ({ page }) => {
      await openForced(page, "table", scheme);
      const grid = page.getByRole("grid").first();
      await grid.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(grid).toBeFocused();
      expect((await outlineOf(grid)).style, "grid container outline").toBe("none");
    });

    test("an unselected sidebar row keeps its negative focus offset", async ({ page }) => {
      await openForced(page, "sidebar", scheme);
      const row = page.getByRole("treeitem", { name: /Nouns/ }).first();
      await row.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      const target = page.locator(':focus-visible[role="treeitem"]').first();
      await expect(target).toBeVisible();
      const ring = await outlineOf(target);
      expect(ring.offset, "sidebar row focus offset").toMatch(/^-/);
    });

    test("a screen heading draws no focus outline", async ({ page }) => {
      await openForced(page, "frame", scheme);
      // What followHeading does after a screen change, after the user's last input was a key.
      await page.keyboard.press("Tab");
      // Today's own h1 (openForced waits for it, not the loading fallback's stand-in), alone.
      const heading = page.getByRole("main", { name: "Today" }).getByRole("heading", { level: 1 });
      await heading.evaluate((el) => {
        el.tabIndex = -1;
        el.focus({ preventScroll: true });
      });
      await expect(heading).toBeFocused();
      expect((await outlineOf(heading)).style, "h1 outline").toBe("none");
    });

    test("selected renamable row: badge and rename input stay legible", async ({ page }) => {
      await openForced(page, "sidebar", scheme);
      const row = page.getByRole("treeitem", { name: /Spanish/ }).first();
      await row.click();
      const highlightText = await systemColour(page, "HighlightText");
      const badge = await row.evaluate((el) => {
        const pill = el.querySelector("span.ms-auto *") ?? el.querySelector("span.ms-auto");
        if (!pill) return null;
        const css = getComputedStyle(pill);
        return { colour: css.color, background: css.backgroundColor };
      });
      expect(badge, "badge found in the row").not.toBeNull();
      expect(badge?.colour, "badge colour").toBe(highlightText);
      expect(badge?.background, "badge background").toBe("rgba(0, 0, 0, 0)");
      await page.keyboard.press("F2");
      const input = row.locator("input");
      await expect(input).toBeVisible();
      const field = await input.evaluate((el) => {
        const css = getComputedStyle(el);
        return { colour: css.color, background: css.backgroundColor };
      });
      expect(field.colour, "rename input text must differ from its fill").not.toBe(
        field.background,
      );
    });

    test("controls in a selected row keep their state fills", async ({ page }) => {
      const markup = [
        await controlMarkup(page, scheme, "toggle", "switch", "On"),
        await controlMarkup(page, scheme, "checkbox", "checkbox", "Checked"),
        await controlMarkup(page, scheme, "radio", "radio", "In order added"),
      ].join("");
      const row = await selectedRowWith(page, scheme, markup);
      const highlight = await systemColour(page, "Highlight");
      const highlightText = await systemColour(page, "HighlightText");
      const probe = row.locator("[data-probe]");
      const fill = "background-color";
      expect(
        await styleIn(probe, '[role="switch"] > span[aria-hidden="true"]', fill),
        "switch track",
      ).toBe(highlight);
      expect(
        await styleIn(probe, '[role="switch"] > span:not([aria-hidden])', fill),
        "switch thumb",
      ).toBe(highlightText);
      expect(await styleIn(probe, '[role="checkbox"]', fill), "checked box").toBe(highlight);
      expect(await styleIn(probe, '[role="radio"] > span[data-checked]', fill), "radio dot").toBe(
        highlightText,
      );
    });

    test("descendants of a selected row draw no token edge", async ({ page }) => {
      const row = await selectedRowWith(
        page,
        scheme,
        '<span data-edge="" class="border border-separator ring-1 ring-control-border">3</span>',
      );
      const highlightText = await systemColour(page, "HighlightText");
      const edge = row.locator("[data-edge]");
      const css = await edge.evaluate((el) => {
        const style = getComputedStyle(el);
        return { border: style.borderTopColor, shadow: style.boxShadow };
      });
      expect(css.border, "descendant border colour").toBe(highlightText);
      expect(css.shadow, "descendant box-shadow").toBe("none");
    });

    test("a ring focused inside a selected row is HighlightText", async ({ page }) => {
      const box = await controlMarkup(page, scheme, "checkbox", "checkbox", "Unchecked");
      const frame = '<div data-frame="" class="focus-ring-within"><input aria-label="Probe"></div>';
      const row = await selectedRowWith(page, scheme, box + frame);
      const highlightText = await systemColour(page, "HighlightText");
      const probe = row.locator("[data-probe]");
      for (const [what, focusable, ringed] of [
        ["checkbox", '[role="checkbox"]', '[role="checkbox"]'],
        ["field frame", "[data-frame] input", "[data-frame]"],
      ] as const) {
        // A key press first, so a scripted focus counts as keyboard focus (:focus-visible).
        await page.keyboard.press("Shift");
        await probe.locator(focusable).evaluate((el: HTMLElement) => {
          el.focus();
        });
        await expect(probe.locator(focusable)).toBeFocused();
        await expect(row).toHaveAttribute("aria-selected", "true");
        const ring = await outlineOf(probe.locator(ringed));
        expect(ring.style, `${what}: focus outline`).toBe("solid");
        expect(ring.colour, `${what}: focus outline colour`).toBe(highlightText);
      }
    });

    /** An editor frame: an edge at rest, the Highlight ring once the keyboard is in it. */
    async function expectEditorFrame(page: Page, frame: Locator, focus: Locator, what: string) {
      await page.evaluate(() => {
        (document.activeElement as HTMLElement | null)?.blur();
      });
      expect((await outlineOf(frame)).style, `${what}: edge at rest`).toBe("solid");
      await page.keyboard.press("Shift");
      await focus.focus();
      await expect(focus).toBeFocused();
      await expectFocusRing(page, frame, what);
    }

    test("editor fields: edge and focus ring (P15.04f)", async ({ page }) => {
      await openForced(page, "note-editor", scheme);
      const front = page.getByRole("textbox", { name: "Front", exact: true });
      const frame = page.locator(".field-editor", { has: front });
      await expectEditorFrame(page, frame, front, "rich field");

      await page.getByRole("button", { name: "MathJax Inline" }).first().click();
      const latex = page.getByRole("dialog", { name: "MathJax" }).getByRole("textbox");
      await expectEditorFrame(page, latex, latex, "LaTeX box");
      await page.keyboard.press("Escape");
      await expect(latex).toBeHidden();

      await page.getByRole("button", { name: "Edit HTML of Front" }).click();
      const html = page.getByRole("textbox", { name: "Front HTML" });
      await expectEditorFrame(page, page.getByTestId("html-source"), html, "HTML source");

      await openForced(page, "note-editor-worst", scheme);
      const plain = page.locator("textarea.field-editor").first();
      await expectEditorFrame(page, plain, plain, "plain field");
    });

    test("text fields: edge and focus ring (P15.06)", async ({ page }) => {
      const frameOf = (field: Locator) =>
        page.locator(".focus-ring-within", { has: field }).first();
      await openForced(page, "text-field", scheme);
      const field = page.getByRole("textbox", { name: "Deck name" });
      await expectEditorFrame(page, frameOf(field), field, "text field");
      const area = page.getByRole("textbox", { name: "Comment" });
      await expectEditorFrame(page, area, area, "text area");
      await openForced(page, "search-field", scheme);
      const search = page.locator('input[type="search"]');
      await expectEditorFrame(page, frameOf(search), search.first(), "search field");
      await openForced(page, "stepper-slider", scheme);
      const stepper = page.getByRole("textbox", { name: "New cards" });
      await expectEditorFrame(page, frameOf(stepper), stepper, "stepper");
    });

    test("selected note type and field rows show (P15.06)", async ({ page }) => {
      await openForced(page, "notetypes", scheme);
      const row = page.getByRole("list", { name: "Note types" }).getByRole("button").nth(2);
      await expect(row).not.toHaveAttribute("aria-current", "true");
      await expectStateShows(page, row, () => row.click(), "selected note type");
      await expect(row).toHaveAttribute("aria-current", "true");
      const fields = page.getByRole("list", { name: "Fields" }).getByRole("listitem");
      await expect(fields.nth(1)).toBeVisible();
      for (const chosen of [0, 1]) {
        await fields.nth(chosen).getByRole("textbox").click();
        await expect.poll(async () => (await outlineOf(fields.nth(chosen))).style).toBe("solid");
        expect((await outlineOf(fields.nth(1 - chosen))).style, "the other row").toBe("none");
      }
    });

    test("pressed buttons and the current sidebar button are filled (P15.06)", async ({ page }) => {
      const colours = (el: Locator) =>
        el.evaluate((e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e).color]);
      await openForced(page, "icon-button", scheme);
      // Read per section: Chromium can resolve the emulated palette anew after a navigation.
      const filled = async () => [
        await systemColour(page, "Highlight"),
        await systemColour(page, "HighlightText"),
      ];
      let on = await filled();
      const bold = page.getByRole("button", { name: "Bold" });
      expect(await colours(bold.and(page.locator('[aria-pressed="true"]')))).toEqual(on);
      expect((await colours(bold.and(page.locator('[aria-pressed="false"]'))))[0]).not.toBe(on[0]);
      await openForced(page, "toolbar", scheme);
      on = await filled();
      expect(await colours(page.getByRole("button", { name: "Filter" }).first())).toEqual(on);
      await openForced(page, "sidebar-button", scheme);
      on = await filled();
      const settings = page.getByRole("button", { name: "Settings" });
      expect(await colours(settings.nth(1))).toEqual(on);
      expect((await colours(settings.nth(0)))[0], "at rest").not.toBe(on[0]);
      // A breadcrumb's current page is text, not a filled control: it stays plain.
      await openForced(page, "insights-deck", scheme);
      const crumb = page.locator('li[aria-current="page"]').first();
      await expect(crumb).toBeVisible();
      expect((await colours(crumb))[0], "breadcrumb").not.toBe((await filled())[0]);
    });

    test("card template editor: edge and focus ring (P15.04f)", async ({ page }) => {
      await openForced(page, "notetypes", scheme);
      await page.getByRole("tab", { name: "Cards" }).click();
      const frame = page.getByTestId("template-source").first();
      const code = frame.getByRole("textbox");
      await expectEditorFrame(page, frame, code, "card template");
    });

    test("note type rows and field-name chips keep the global focus ring (P15.04f)", async ({
      page,
    }) => {
      await openForced(page, "notetypes", scheme);
      const row = page.getByRole("list", { name: "Note types" }).getByRole("button").first();
      await page.keyboard.press("Shift");
      await row.focus();
      expect((await outlineOf(row)).style, "note type row").toBe("solid");
      await page.getByRole("tab", { name: "Cards" }).click();
      const code = page.getByTestId("template-source").first().getByRole("textbox");
      await code.focus();
      await page.keyboard.press("End");
      await page.keyboard.type("{{");
      const chip = page
        .getByRole("group", { name: "Field suggestions" })
        .getByRole("button")
        .first();
      await expect(chip).toBeVisible();
      await chip.focus();
      expect((await outlineOf(chip)).style, "field-name chip").toBe("solid");
    });
  });
}
