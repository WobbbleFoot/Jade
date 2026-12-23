/**
 * IO-PARITY: what the masks look like, checked against Anki's own drawing code
 * (tools/parity/anki-ref/ts/routes/image-occlusion/review.ts). jsdom has no canvas, so a recording
 * 2D context stands in; the picture is 400x300. Pixels are checked in e2e/card-media.security.spec.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupImageOcclusion } from "./image-occlusion";

type Call = [string, ...unknown[]];

/** Records every method call and property write, in order. `M` is 10 px tall, a letter 8 px wide. */
function recorder(): { ctx: unknown; calls: Call[] } {
  const calls: Call[] = [];
  const written = new Map<string | symbol, unknown>();
  const ctx = new Proxy<Record<string, unknown>>(
    {},
    {
      get: (_t, name) =>
        written.get(name) ??
        ((...args: unknown[]) => {
          if (name === "measureText")
            return {
              width: String(args[0]).length * 8,
              actualBoundingBoxAscent: -2,
              actualBoundingBoxDescent: 12,
            };
          calls.push([String(name), ...args]);
          return undefined;
        }),
      set: (_t, name, value) => {
        written.set(name, value);
        calls.push([String(name), value]);
        return true;
      },
    },
  );
  return { ctx, calls };
}

let calls: Call[] = [];

beforeEach(() => {
  vi.spyOn(HTMLImageElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLImageElement.prototype, "clientHeight", "get").mockReturnValue(300);
  vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
});
afterEach(() => {
  vi.restoreAllMocks();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

/** Draws one card and returns what reached the canvas. */
function draw(shapes: string, css = ""): Call[] {
  const r = recorder();
  calls = r.calls;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(r.ctx as never);
  document.head.innerHTML = `<style>${css}</style>`;
  document.body.innerHTML = `<div>${shapes}</div>
    <div id="image-occlusion-container"><img src="x.png"><canvas id="image-occlusion-canvas"></canvas></div>`;
  setupImageOcclusion(document);
  return calls;
}
const named = (name: string) => calls.filter((c) => c[0] === name).map((c) => c.slice(1));
const div = (kind: string, attrs: string) =>
  `<div class="${kind}" data-ordinal="1" ${attrs}></div>`;
const RECT = `data-shape="rect" data-left=".5" data-top=".5" data-width=".25" data-height=".125"`;
const TEXT = `data-shape="text" data-left=".5" data-top=".5" data-text="Vein"`;

/** Anki's note type CSS, the colours changed so that each one is recognisable. */
const ANKI = `#image-occlusion-canvas {
  --inactive-shape-color: #111111; --active-shape-color: #222222;
  --inactive-shape-border: 2px #333333; --active-shape-border: 3px #444444;
  --highlight-shape-color: #55555500; --highlight-shape-border: 4px #666666;
}`;

describe("where a mask is drawn", () => {
  it("an ellipse's left and top are the corner of its box, not its centre", () => {
    draw(
      div(
        "cloze",
        `data-shape="ellipse" data-left=".5" data-top=".25" data-rx=".0625" data-ry=".125"`,
      ),
    );
    expect(named("ellipse")).toEqual([[225, 113, 25, 38, 0, 0, Math.PI * 2]]);
  });

  it.each([
    ["1250", Math.PI / 4],
    ["-1250", -Math.PI / 4],
    ["12500", Math.PI / 2],
  ])("angle=%s is in 1/10000 of a turn, about the box's corner", (stored, radians) => {
    draw(div("cloze", `${RECT} data-angle="${stored}"`));
    expect(named("rotate")).toHaveLength(1);
    expect(named("rotate")[0]?.[0]).toBeCloseTo(radians);
    expect(named("translate")).toEqual([
      [200, 150],
      [-200, -150],
    ]);
  });

  it("does not turn a shape whose angle is not a number", () => {
    for (const bad of ["abc", "1250abc", ""]) {
      draw(div("cloze", `${RECT} data-angle="${bad}"`));
      expect(named("rotate").every(([a]) => a === 0)).toBe(true);
    }
  });

  const POINTS = `data-shape="polygon" data-points=".1,.1 .3,.1 .3,.3"`;
  it("a polygon lies where its left and top say, even when its points are stale", () => {
    draw(div("cloze", `${POINTS} data-left=".5" data-top=".5"`));
    expect(named("moveTo")).toEqual([[200, 150]]);
    expect(named("lineTo")).toEqual([
      [280, 150],
      [280, 210],
    ]);
  });

  it("a polygon's angle is ignored", () => {
    draw(div("cloze", `${POINTS} data-left=".1" data-top=".1" data-angle="1250"`));
    expect(named("rotate").every(([a]) => a === 0)).toBe(true);
    expect(named("moveTo")).toEqual([[40, 30]]);
  });

  it("a polygon with no usable point draws nothing and doesn't stop the others", () => {
    draw(div("cloze", `data-shape="polygon" data-points="x"`) + div("cloze", RECT));
    expect(named("rect")).toEqual([[200, 150, 100, 38]]);
    expect(named("moveTo")).toEqual([]);
  });

  it("another card's shape shows only if its own oi is set", () => {
    const oval = `data-shape="ellipse" data-left=".1" data-top=".1" data-rx=".1" data-ry=".1"`;
    draw(div("cloze-inactive", `${RECT} data-occludeInactive="1"`) + div("cloze-inactive", oval));
    expect(named("rect")).toHaveLength(1);
    expect(named("ellipse")).toHaveLength(0);
  });
});

describe("mask colours", () => {
  const all = (fill = "") =>
    div("cloze", RECT + fill) +
    div("cloze-inactive", `${RECT}${fill} data-occludeInactive="1"`) +
    div("cloze-highlight", RECT + fill);
  const html = document.documentElement;
  afterEach(() => {
    html.removeAttribute("style");
  });
  const answer = (shapes: string, css = "") => draw(`${shapes}<i id="toggle"></i>`, css);

  it("uses the deck's own variables, set on the canvas, with their borders", () => {
    answer(all(), ANKI);
    expect(named("fillStyle")).toEqual([["#222222"], ["#111111"], ["#55555500"]]);
    expect(named("strokeStyle")).toEqual([["#444444"], ["#333333"], ["#666666"]]);
    expect(named("lineWidth")).toEqual([[3], [2], [4]]);
    expect(named("stroke")).toHaveLength(3);
    expect(named("setLineDash")).toHaveLength(0);
  });

  it("draws no border when the deck sets its width to 0", () => {
    draw(div("cloze", RECT), "#image-occlusion-canvas { --active-shape-border: 0px #444444; }");
    expect(named("fillStyle")).toEqual([["tomato"]]);
    expect(named("stroke")).toHaveLength(0);
  });

  it("without the deck's variables a card looks as it always did in Jade", () => {
    answer(all());
    expect(named("fillStyle")).toEqual([["tomato"], ["dimgray"]]);
    expect(named("strokeStyle")).toEqual([["gold"]]);
    expect(named("stroke")).toHaveLength(1);
    expect(named("setLineDash")).toEqual([[[6, 4]]]);
  });

  it("still reads Jade's own names from the page, after the deck's", () => {
    const own = ":root { --io-mask: red; --io-inactive: blue; --io-highlight: green; }";
    answer(all(), own);
    expect(named("fillStyle")).toEqual([["red"], ["blue"]]);
    expect(named("strokeStyle")).toEqual([["green"]]);
    answer(all(), own + ANKI);
    expect(named("fillStyle")).toEqual([["#222222"], ["#111111"], ["#55555500"]]);
  });

  it("a mask's own colour is for the other cards' shapes only", () => {
    answer(all(` data-fill="#00ff00"`));
    expect(named("fillStyle")).toEqual([["tomato"], ["#00ff00"]]);
  });

  it("Anki's default mask colour does not override the deck's", () => {
    answer(all(` data-fill="#ffeba2"`), ANKI);
    expect(named("fillStyle")[1]).toEqual(["#111111"]);
  });
});

describe("which mask lies on top", () => {
  // Stored the other way round than it is painted, so document order fails.
  const oval = `data-shape="ellipse" data-left=".5" data-top=".5" data-rx=".1" data-ry=".1"`;
  const hidden = div("cloze-inactive", `${RECT} data-occludeInactive="1"`);
  const order = (...names: string[]) => calls.map((c) => c[0]).filter((c) => names.includes(c));

  it("another card's mask covers a label and an active shape stored after it", () => {
    // A c0 label has the class `cloze` on both sides (rslib/src/cloze.rs, render_image_occlusion).
    draw(hidden + div("cloze", TEXT) + div("cloze", oval));
    expect(order("rect", "ellipse", "fillText")).toEqual(["fillText", "ellipse", "rect"]);
  });

  it("the revealed outline lies over another card's mask stored after it", () => {
    draw(`${div("cloze-highlight", oval)}${hidden}<i id="toggle"></i>`);
    expect(order("rect", "ellipse")).toEqual(["rect", "ellipse"]);
  });

  it("masks of one kind keep the order they are stored in", () => {
    draw(div("cloze", oval) + div("cloze", RECT) + div("cloze", TEXT));
    expect(order("rect", "ellipse", "fillText")).toEqual(["ellipse", "rect", "fillText"]);
  });
});

describe("text labels", () => {
  it("are black Arial on a white box, scaled, their size a part of the picture's height", () => {
    draw(div("cloze", `${TEXT} data-scale="2." data-font-size=".1"`), ANKI);
    expect(named("font")).toEqual([["30px Arial"]]);
    expect(named("scale")).toEqual([[2, 2]]);
    // One line is 1.5 x the height of an M (10 px); the box is 5 px larger than the text.
    expect(named("fillRect")).toEqual([[100, 75, 37, 20]]);
    expect(named("fillText")).toEqual([["Vein", 100, 75]]);
    expect(named("fillStyle")).toEqual([["#ffffff"], ["#000000"]]);
    expect(named("stroke")).toHaveLength(0);
  });

  it("without a size or a scale are 40 px and unscaled", () => {
    draw(div("cloze", TEXT));
    expect(named("font")).toEqual([["40px Arial"]]);
    expect(named("scale")).toEqual([[1, 1]]);
  });

  it("keep their own colour, turn about their corner, and break at line ends", () => {
    draw(
      div("cloze", `${TEXT.replace("Vein", "Vein\nleft one")} data-fill="blue" data-angle="2500"`),
    );
    expect(named("fillStyle")).toEqual([["#ffffff"], ["blue"]]);
    expect(named("rotate")).toEqual([[Math.PI / 2]]);
    expect(named("fillRect")).toEqual([[200, 150, 69, 35]]);
    expect(named("fillText")).toEqual([
      ["Vein", 200, 150],
      ["left one", 200, 165],
    ]);
  });

  it("are readable on the answer too, not outlined", () => {
    draw(`${div("cloze-highlight", TEXT)}<i id="toggle"></i>`);
    expect(named("fillText")).toHaveLength(1);
    expect(named("strokeText")).toHaveLength(0);
  });
});
