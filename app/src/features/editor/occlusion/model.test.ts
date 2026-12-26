import { describe, expect, it } from "vitest";
import type { Occlusion, OcclusionShape } from "../../../ipc/bindings";
import {
  boundsOf,
  commit,
  defaultShape,
  group,
  highestOrdinal,
  initHistory,
  moveShape,
  nextOrdinal,
  pick,
  redo,
  resizeShape,
  shapeFromDrag,
  toItems,
  toOcclusions,
  undo,
  ungroup,
} from "./model";

const sample: Occlusion[] = [
  {
    ordinal: 1,
    shapes: [
      { rect: { left: 0.1, top: 0.2, width: 0.3, height: 0.1, angle: "0.25", fill: "crimson" } },
      { ellipse: { left: 0.5, top: 0.5, rx: 0.1, ry: 0.05 } },
    ],
  },
  {
    ordinal: 3,
    shapes: [
      {
        polygon: {
          points: [
            [0.6, 0.6],
            [0.8, 0.6],
            [0.7, 0.9],
          ],
        },
      },
      { text: { left: 0.1, top: 0.8, text: "label", scale: 1, fs: 0.05 } },
    ],
  },
];

describe("occlusion model", () => {
  it("round-trips core occlusions, preserving unknown props", () => {
    expect(toOcclusions(toItems(sample))).toEqual(sample);
  });

  it("moves within the image and never past an edge", () => {
    const s = moveShape({ rect: { left: 0.1, top: 0.1, width: 0.3, height: 0.3 } }, 5, -5);
    expect(boundsOf(s)).toEqual({ left: 0.7, top: 0, right: 1, bottom: 0.3 });
  });

  it("moves a long label at the right only where asked (IO-KEEP)", () => {
    // Anki draws this label inside the picture; its width can only be guessed here.
    const label = {
      text: { left: 0.75, top: 0.1234567, text: "Superior vena cava", scale: 1, fs: 0.05 },
    };
    expect(moveShape(label, 0, 0.01)).toEqual({ text: { ...label.text, top: 0.1335 } });
    expect(moveShape(label, 0.1, 0)).toEqual({ text: { ...label.text, left: 0.85 } });
    // Its corner stays in the picture.
    expect(moveShape(label, 5, -5)).toEqual({ text: { ...label.text, left: 1, top: 0 } });
  });

  const overhanging: [string, OcclusionShape][] = [
    ["rectangle, right and bottom", { rect: { left: 0.8, top: 0.9, width: 0.22, height: 0.13 } }],
    ["rectangle, left and top", { rect: { left: -0.02, top: -0.03, width: 0.2, height: 0.2 } }],
    ["ellipse", { ellipse: { left: 0.9, top: -0.01, rx: 0.06, ry: 0.1 } }],
    [
      "polygon",
      {
        polygon: {
          points: [
            [0.9, 0.5],
            [1.03, 0.5],
            [0.95, -0.02],
          ],
        },
      },
    ],
    ["text", { text: { left: 1.02, top: -0.04, text: "x", scale: 1, fs: 0.05 } }],
  ];

  it.each(overhanging)("a shape past an edge stays or comes back: %s", (_name, shape) => {
    const before = boundsOf(shape);
    const by = (dx: number, dy: number) => {
      const after = boundsOf(moveShape(shape, dx, dy));
      return [after.left - before.left, after.top - before.top] as const;
    };
    for (const [dx, dy] of [
      [0, 0.01],
      [0.01, 0],
      [0, -0.01],
      [-0.01, 0],
      [0.01, -0.01],
    ] as const) {
      const [x, y] = by(dx, dy);
      // Never further than asked, nor the other way: each axis moves by 0 or by what was asked.
      expect(Math.min(Math.abs(x), Math.abs(x - dx))).toBeLessThan(1e-9);
      expect(Math.min(Math.abs(y), Math.abs(y - dy))).toBeLessThan(1e-9);
    }
    // Inwards on both axes is always possible.
    const inX = before.left < 0 ? 0.01 : -0.01;
    const inY = before.top < 0 ? 0.01 : -0.01;
    const [x, y] = by(inX, inY);
    expect(x).toBeCloseTo(inX, 9);
    expect(y).toBeCloseTo(inY, 9);
    // Further out never.
    expect(by(-inX, -inY).map((d) => Math.abs(d) < 1e-9)).toEqual([true, true]);
  });

  it.each(overhanging.filter(([name]) => name !== "text"))(
    "resizing a shape past an edge moves only the side asked for: %s",
    (_name, shape) => {
      const before = boundsOf(shape);
      for (const [dw, dh] of [
        [0.01, 0],
        [-0.01, 0],
        [0, 0.01],
        [0, -0.01],
        [0.01, -0.01],
        [5, 5],
        [-5, -5],
      ] as const) {
        const after = boundsOf(resizeShape(shape, dw, dh));
        // The left and top sides stay, to the last digit.
        expect([after.left, after.top]).toEqual([before.left, before.top]);
        for (const [was, is, d] of [
          [before.right, after.right, dw],
          [before.bottom, after.bottom, dh],
        ] as const) {
          const by = is - was;
          if (d === 0) expect(by).toBe(0);
          // Never the other way, and never further out than the edge.
          else if (d < 0) expect(by).toBeLessThan(0);
          else expect(by).toBeGreaterThanOrEqual(0);
          if (d > 0) expect(is).toBeLessThanOrEqual(Math.max(1, was));
          if (Math.abs(d) < 1 && by !== 0) expect(by).toBeCloseTo(d, 9);
        }
      }
    },
  );

  it("resizing a label changes only its size, and only with the height", () => {
    const low = { text: { left: 0.75, top: 0.98, text: "Superior vena cava", scale: 2, fs: 0.05 } };
    // Its guessed box passes the right and bottom edges: that alone must not shrink it.
    for (const [dw, dh] of [
      [0.01, 0],
      [-0.01, 0],
      [0, 0.01],
    ] as const)
      expect(resizeShape(low, dw, dh)).toEqual(low);
    expect(resizeShape(low, 0, -0.01)).toEqual({ text: { ...low.text, fs: 0.04 } });
    const unset = { text: { left: 0.1, top: 0.1, text: "a", scale: 1 } };
    expect(resizeShape(unset, 0.01, 0)).toEqual(unset);
  });

  it("resizing keeps the exact numbers of what wasn't resized", () => {
    const rect = { left: 0.1234567, top: 0.7654321, width: 0.2222222, height: 0.005 };
    expect(resizeShape({ rect }, 0.1, 0)).toEqual({ rect: { ...rect, width: 0.3222 } });
    // Already below the minimum: shrinking further is refused, not turned into growing.
    expect(resizeShape({ rect }, 0, -0.01)).toEqual({ rect });
    const polygon = {
      points: [
        [0.1234567, 0.2],
        [0.3, 0.7654321],
        [0.2, 0.4],
      ] as [number, number][],
    };
    expect(resizeShape({ polygon }, 0.1, 0)).toEqual({
      polygon: {
        points: [
          [0.1234567, 0.2],
          [0.4, 0.7654321],
          [0.2434, 0.4],
        ],
      },
    });
    expect(resizeShape({ polygon }, 0, 0)).toEqual({ polygon });
  });

  it("a drag of nothing changes nothing, not even the digits", () => {
    const fine: OcclusionShape = {
      rect: { left: 0.1234567, top: 0.7654321, width: 0.2, height: 0.1 },
    };
    for (const shape of [fine, ...overhanging.map(([, s]) => s)])
      expect(moveShape(shape, 0, 0)).toEqual(shape);
  });

  it("keeps angle and fill when moving and resizing", () => {
    const first = sample[0]?.shapes[0];
    if (!first) throw new Error("fixture");
    const moved = resizeShape(moveShape(first, 0.1, 0), 0.1, 0);
    expect(moved).toMatchObject({ rect: { angle: "0.25", fill: "crimson", width: 0.4 } });
  });

  it("resizes ellipses, polygons and text, never below the minimum", () => {
    const e = resizeShape({ ellipse: { left: 0.5, top: 0.5, rx: 0.1, ry: 0.1 } }, -5, 0.1);
    expect(boundsOf(e).right - boundsOf(e).left).toBeCloseTo(0.01);
    const p = resizeShape(defaultShape("polygon"), 0.2, 0);
    expect(boundsOf(p).right).toBeCloseTo(0.8);
    const t = resizeShape({ text: { left: 0, top: 0, text: "a", scale: 1, fs: 0.1 } }, 0, 0.1);
    expect(t).toMatchObject({ text: { fs: 0.2 } });
  });

  it("treats null (non-finite) numbers as 0 instead of throwing", () => {
    const s = { rect: { left: null, top: null, width: null, height: 0.2 } };
    expect(boundsOf(s)).toEqual({ left: 0, top: 0, right: 0, bottom: 0.2 });
    // A move starts from 0, not from the bad value (TEST-AUDIT-1). `null + 0.1` is 0.1 in JS,
    // so the NaN row is the one that proves `num` runs.
    for (const bad of [null, Number.NaN]) {
      const moved = moveShape({ rect: { left: bad, top: bad, width: 0.3, height: 0.2 } }, 0.1, 0.1);
      expect(moved).toMatchObject({ rect: { left: 0.1, top: 0.1 } });
      const b = boundsOf(moved);
      expect([b.left, b.top, b.right, b.bottom].map((n) => Math.round(n * 1e4) / 1e4)).toEqual([
        0.1, 0.1, 0.4, 0.3,
      ]);
    }
  });

  it("normalises any drag direction", () => {
    expect(shapeFromDrag("rect", 0.5, 0.5, 0.25, 0.1)).toEqual({
      rect: { left: 0.25, top: 0.1, width: 0.25, height: 0.4 },
    });
  });

  it("a new group is above every group in the field, also one whose mask isn't shown", () => {
    const occlusions = [
      { ordinal: 1, shapes: sample[0]?.shapes ?? [] },
      { ordinal: 4, shapes: [] },
    ];
    const items = toItems(occlusions);
    expect(nextOrdinal(items, highestOrdinal(occlusions))).toBe(5);
    expect(ungroup(items, [1, 2], highestOrdinal(occlusions)).map((i) => i.ordinal)).toEqual([
      5, 6,
    ]);
  });

  it("groups into the lowest ordinal and ungroups into fresh ones", () => {
    const items = toItems(sample);
    const g = group(items, [1, 3]);
    expect(g.map((i) => i.ordinal)).toEqual([1, 1, 1, 3]);
    const u = ungroup(g, [1, 2]);
    expect(u.map((i) => i.ordinal)).toEqual([4, 5, 1, 3]);
    expect(group(items, [1])).toEqual(items);
  });

  it("picks the topmost shape", () => {
    const items = toItems([
      { ordinal: 1, shapes: [{ rect: { left: 0, top: 0, width: 1, height: 1 } }] },
      { ordinal: 2, shapes: [{ rect: { left: 0.2, top: 0.2, width: 0.2, height: 0.2 } }] },
    ]);
    expect(pick(items, 0.3, 0.3)?.id).toBe(2);
    expect(pick(items, 0.9, 0.9)?.id).toBe(1);
  });

  it("undoes and redoes", () => {
    const a = toItems(sample);
    let h = initHistory(a);
    h = commit(h, group(a, [1, 3]));
    h = undo(h);
    expect(h.present).toEqual(a);
    h = redo(h);
    expect(h.present.map((i) => i.ordinal)).toEqual([1, 1, 1, 3]);
    expect(undo(initHistory(a)).present).toEqual(a);
  });

  // IO-PARITY: Anki stores an ellipse by the corner of its box, like a rectangle.
  describe("ellipses, stored as Anki stores them", () => {
    const anki = { left: 0.5, top: 0.25, rx: 0.0625, ry: 0.125, angle: "1250", fill: "#00ff00" };

    it("left and top are the box's corner", () => {
      expect(boundsOf({ ellipse: anki })).toEqual({
        left: 0.5,
        top: 0.25,
        right: 0.625,
        bottom: 0.5,
      });
    });

    it("a drag stores the corner it started from", () => {
      expect(shapeFromDrag("ellipse", 0.2, 0.2, 0.6, 0.4)).toEqual({
        ellipse: { left: 0.2, top: 0.2, rx: 0.2, ry: 0.1 },
      });
    });

    it("resizing keeps the corner; moving keeps the size, angle and colour", () => {
      expect(resizeShape({ ellipse: anki }, 0.1, 0.1)).toEqual({
        ellipse: { ...anki, rx: 0.1125, ry: 0.175 },
      });
      expect(moveShape({ ellipse: anki }, 0.1, 0.1)).toEqual({
        ellipse: { ...anki, left: 0.6, top: 0.35 },
      });
    });
  });
});
