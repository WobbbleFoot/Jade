import { render, screen } from "@testing-library/react";
import * as charts from "../../design/charts";
import * as insights from "../../design/insights";
import * as primitives from "../../design/primitives";
import { renderThemed } from "../../design/testing";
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
    });
    expect(galleryHref({ theme: "dark", section: "toggle" })).toBe("?theme=dark&section=toggle");
    expect(galleryHref({ theme: "light" })).toBe("?");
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
