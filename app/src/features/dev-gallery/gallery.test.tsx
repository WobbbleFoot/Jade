import { act, render, screen } from "@testing-library/react";
import * as charts from "../../design/charts";
import * as insights from "../../design/insights";
import * as primitives from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import { commandBus } from "../../platform";
import { Gallery } from "./Gallery";
import { galleryAppearance, galleryHref, parseGalleryParams } from "./params";
import { GALLERY_SECTIONS, findSection } from "./registry";
import { PRESENT_FEATURE_DIRS } from "./feature-sections";
import { FEATURE_GALLERIES, SECTION_IDS } from "./section-ids";

/** Exported React components: PascalCase functions (constants are UPPER_CASE, hooks useX). */
function components(module: Record<string, unknown>): string[] {
  return Object.entries(module)
    .filter(([name, value]) => typeof value === "function" && /^[A-Z][a-z]/.test(name))
    .map(([name]) => name);
}

describe("gallery coverage (P10.07: 100 % of design/primitives)", () => {
  const covered = new Set(GALLERY_SECTIONS.flatMap((s) => s.covers));

  it("covers every exported primitive", () => {
    expect(components(primitives).filter((name) => !covered.has(name))).toEqual([]);
  });

  it("covers every exported chart", () => {
    expect(components(charts).filter((name) => !covered.has(name))).toEqual([]);
  });

  it("covers every exported insights component", () => {
    expect(components(insights).filter((name) => !covered.has(name))).toEqual([]);
  });

  it("has unique section ids", () => {
    const ids = GALLERY_SECTIONS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([
      ...SECTION_IDS,
      ...FEATURE_GALLERIES.filter(({ dir }) => PRESENT_FEATURE_DIRS.includes(dir)).flatMap(
        ({ ids }) => ids,
      ),
    ]);
    expect(findSection("button")?.title).toBe("Button");
    expect(findSection(null)).toBeUndefined();
  });
});

describe("gallery params", () => {
  it("parses theme, motion and section with safe defaults", () => {
    expect(parseGalleryParams("")).toEqual({
      theme: "light",
      reduceMotion: false,
      reduceTransparency: false,
      section: null,
      compare: false,
      palette: "default",
      textSize: "default",
    });
    const p = parseGalleryParams("?theme=dark-hc&motion=reduce&section=table&compare");
    expect(p).toMatchObject({
      theme: "dark-hc",
      reduceMotion: true,
      section: "table",
      compare: true,
    });
    expect(parseGalleryParams("?theme=neon").theme).toBe("light");
  });

  it("maps to appearance preferences and back to a query string", () => {
    const p = parseGalleryParams("?theme=light-hc&motion=reduce");
    expect(galleryAppearance(p)).toEqual({
      theme: "default",
      colorScheme: "light",
      increaseContrast: "on",
      reduceMotion: "on",
      reduceTransparency: "off",
      textSize: "default",
    });
    expect(galleryHref({ theme: "dark", section: "toggle" })).toBe("?theme=dark&section=toggle");
    expect(galleryHref({ theme: "light" })).toBe("?");
  });

  it("sets the text size with ?size, so the walker can check Extra Large (AW-PRIM part f)", () => {
    const p = parseGalleryParams("?size=xlarge&section=form");
    expect(p.textSize).toBe("xlarge");
    expect(galleryAppearance(p).textSize).toBe("xlarge");
    expect(galleryHref({ section: "form", textSize: "xlarge" })).toBe("?section=form&size=xlarge");
    expect(galleryHref({ section: "form", textSize: "default" })).toBe("?section=form");
    expect(parseGalleryParams("?size=huge").textSize).toBe("default");
  });

  it("selects a built-in app theme with ?palette (P14.03)", () => {
    const p = parseGalleryParams("?palette=paper&theme=dark");
    expect(p.palette).toBe("paper");
    expect(galleryAppearance(p).theme).toBe("paper");
    expect(galleryHref(p)).toBe("?theme=dark&palette=paper");
    expect(parseGalleryParams("?palette=neon").palette).toBe("default");
  });
});

describe("Gallery", () => {
  it("renders one section alone with a page heading", () => {
    renderThemed(<Gallery params={parseGalleryParams("?section=badge")} />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Badge and CountPill" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Danger")).toBeInTheDocument();
  });

  it("compare view embeds light, dark and high-contrast", () => {
    render(<Gallery params={parseGalleryParams("?compare")} />);
    expect(screen.getAllByTitle(/^Gallery in /).map((f) => f.getAttribute("src"))).toEqual([
      "?",
      "?theme=dark",
      "?theme=light-hc",
    ]);
  });
});

describe("window.__gallery (GALLERY-AXE-FAST: the walker hook in main.tsx)", () => {
  const hook = () => {
    const h = window.__gallery;
    if (!h) throw new Error("hook missing");
    return h;
  };

  beforeAll(async () => {
    document.body.innerHTML = '<div id="root"></div>';
    window.history.replaceState(null, "", "?section=badge");
    await import("./main");
  });

  it("boots the section from the URL and swaps it on mount without keeping the old one", () => {
    expect(document.querySelector('[data-gallery-section="badge"]')).not.toBeNull();
    act(() => {
      hook().mount({ section: "toggle", theme: "dark" });
    });
    expect(document.querySelector('[data-gallery-section="badge"]')).toBeNull();
    expect(document.querySelectorAll("[data-gallery-section]")).toHaveLength(1);
    expect(document.querySelector('[data-gallery-section="toggle"]')).not.toBeNull();
    expect(window.location.search).toBe("?theme=dark&section=toggle");
  });

  it("unmount empties #root and reports, without deleting, what it left outside", () => {
    const leak = document.createElement("div");
    leak.id = "leak";
    leak.className = "popup extra";
    leak.setAttribute("data-base-ui-portal", "");
    document.body.append(leak);
    const found = hook().unmount();
    expect(found).toEqual(["div#leak.popup[data-base-ui-portal]"]);
    expect(document.getElementById("leak")).toBe(leak);
    expect(document.getElementById("root")?.childElementCount).toBe(0);
    leak.remove();
    expect(hook().unmount()).toEqual([]);
  });

  it("restoreHtml puts <html> back to its boot attributes", () => {
    const html = document.documentElement;
    const bootDir = html.getAttribute("dir");
    act(() => {
      hook().mount({ section: "badge", theme: "dark-hc" });
    });
    html.setAttribute("dir", "rtl");
    html.dataset["x"] = "1";
    expect(html.classList.contains("theme-dark")).toBe(true);
    hook().unmount();
    hook().restoreHtml();
    // Back to the boot snapshot: no theme class, no data-*, and the dir the page booted with.
    expect(html.getAttributeNames().filter((n) => n === "class" || n.startsWith("data-"))).toEqual(
      [],
    );
    expect(html.getAttribute("dir")).toBe(bootDir);
  });

  it("reinstall can run repeatedly (the previous command bus is disposed first)", () => {
    hook().reinstall();
    hook().reinstall();
    // One keydown listener must remain. The event is not cancelable, so a leftover listener
    // cannot be hidden by `defaultPrevented` and would dispatch a second time (TEST-AUDIT-1).
    const seen: string[] = [];
    const unsubscribe = commandBus.subscribe(({ action }) => seen.push(action));
    try {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "n", ctrlKey: true, cancelable: false }),
      );
    } finally {
      unsubscribe();
    }
    expect(seen).toEqual(["openAdd"]);
  });
});
