import { beforeEach, describe, expect, it } from "vitest";
import { readMasks, setupImageOcclusion, visibleMasks } from "./image-occlusion";

// Markup exactly as the core renders it (crates/core/src/cloze/image.rs).
const RECT = `<div class="cloze" data-ordinal="1" data-shape="rect" data-left="0.1" data-top="0.2" data-width="0.3" data-height="0.4" data-occludeInactive="1" ></div>`;
const OTHER = `<div class="cloze-inactive" data-ordinal="2" data-shape="ellipse" data-left="0.5" data-top="0.5" data-rx="0.1" data-ry="0.2" data-occludeInactive="1" ></div>`;
const HIGH = `<div class="cloze-highlight" data-ordinal="1" data-shape="polygon" data-points="0.1,0.1 0.5,0.1 bad 0.3,x" ></div>`;
const BAD = `<div class="cloze" data-shape="star" data-left="NaN"></div>`;

function page(shapes: string, answer = false) {
  document.body.innerHTML = `<div style="display:none">${shapes}</div>${answer ? '<hr id="answer">' : ""}
    <div id="image-occlusion-container"><img src="x.png"><canvas id="image-occlusion-canvas"></canvas></div>
    <button id="toggle">Toggle</button>`;
}

describe("image occlusion card script", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("reads shapes, tolerating malformed external data", () => {
    page(RECT + OTHER + HIGH + BAD);
    const masks = readMasks(document);
    expect(masks.map((m) => [m.kind, m.shape])).toEqual([
      ["active", "rect"],
      ["inactive", "ellipse"],
      ["highlight", "polygon"],
    ]);
    expect(masks[0]).toMatchObject({ left: 0.1, height: 0.4, occludeInactive: true });
    expect(masks[2]?.points).toEqual([
      [0.1, 0.1],
      [0.5, 0.1],
    ]);
  });

  it("question masks the active shape and, with oi, the others", () => {
    page(RECT + OTHER);
    expect(visibleMasks(readMasks(document), "question")).toHaveLength(2);
  });

  it("hides inactive shapes without oi and highlights on the answer", () => {
    const plain = (s: string) => s.replace(' data-occludeInactive="1"', "");
    page(plain(RECT) + plain(OTHER) + HIGH);
    const q = readMasks(document);
    page(plain(OTHER) + HIGH);
    const m = readMasks(document);
    expect(visibleMasks(q, "question").map((x) => x.kind)).toEqual(["active"]);
    expect(visibleMasks(m, "question")).toEqual([]);
    expect(visibleMasks(m, "answer").map((x) => x.kind)).toEqual(["highlight"]);
  });

  it("toggle button flips aria-pressed", () => {
    page(RECT, true);
    setupImageOcclusion(document);
    const t = document.getElementById("toggle");
    expect(t?.getAttribute("aria-pressed")).toBe("false");
    t?.click();
    expect(t?.getAttribute("aria-pressed")).toBe("true");
  });

  it("gives a bare image a text alternative and keeps an authored one", () => {
    page(RECT);
    setupImageOcclusion(document);
    expect(document.querySelector("img")?.alt).toBe("Image with hidden areas");
    document.querySelector("img")?.setAttribute("alt", "Heart");
    setupImageOcclusion(document);
    expect(document.querySelector("img")?.alt).toBe("Heart");
  });

  it("detects the answer side by the stock Toggle Masks button (no hr#answer)", () => {
    // Only the highlight shape and an inactive one: question rules would paint just the inactive.
    page(OTHER + HIGH);
    setupImageOcclusion(document);
    expect(document.getElementById("image-occlusion-canvas")?.getAttribute("aria-label")).toBe(
      "2 occluded areas",
    );
  });

  // CARD-BASE-CSS: the reference's review.ts:142-149 gives the container the picture's shape; the frame's own
  // CSS then stretches the picture over it. Jade's note type sizes its container to the picture itself.
  describe("the container takes the picture's shape", () => {
    function set(width: number, height: number, display: string) {
      page(RECT);
      const box = document.getElementById("image-occlusion-container");
      const img = box?.querySelector("img");
      if (!box || !img) throw new Error("no picture");
      box.style.display = display;
      Object.defineProperties(img, {
        complete: { value: true },
        naturalWidth: { value: width },
        naturalHeight: { value: height },
      });
      setupImageOcclusion(document);
      return box;
    }

    it("in a block container, as the reference's note type has", () => {
      const box = set(400, 300, "block");
      expect(box.style.aspectRatio).toBe("400 / 300");
      expect(box.hasAttribute("data-jade-fit")).toBe(true);
    });

    it.each([
      ["an inline-block container (Jade's note type)", 400, 300, "inline-block"],
      ["a broken picture, whose text must show", 0, 0, "block"],
    ])("not for %s", (_name, width, height, display) => {
      const box = set(width, height, display);
      expect(box.style.aspectRatio).toBe("");
      expect(box.hasAttribute("data-jade-fit")).toBe(false);
    });
  });

  it("throws a readable error when the image is missing (template shows it)", () => {
    document.body.innerHTML = "";
    expect(() => setupImageOcclusion(document)).toThrow(/image occlusion/);
  });
});
