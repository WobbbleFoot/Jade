/**
 * Pure image-occlusion editing model (P12.03b). Shapes use the core's normalised 0–1 coordinates
 * (`Occlusion`/`OcclusionShape` from the bindings). Everything not edited here (`angle`, `fill`,
 * `fs`) is carried through untouched so notes made elsewhere survive a round trip.
 * An ellipse's `left`/`top` are the corner of its box, not its centre (ANALYSIS §19).
 * Grouping = sharing a cloze ordinal.
 */
import type { Occlusion, OcclusionShape } from "../../../ipc/bindings";

export type ShapeKind = "rect" | "ellipse" | "polygon" | "text";

/** A shape with a stable editor id; `ordinal` is its group (cloze number, 1-based). */
export interface Item {
  id: number;
  ordinal: number;
  shape: OcclusionShape;
}

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const MIN_SIZE = 0.01;
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
/** Core numbers can arrive as `null` (non-finite); treat them as 0. */
const num = (n: number | null | undefined): number =>
  typeof n === "number" && Number.isFinite(n) ? n : 0;
const round = (n: number) => Math.round(n * 10000) / 10000;

export function kindOf(s: OcclusionShape): ShapeKind {
  if ("rect" in s) return "rect";
  if ("ellipse" in s) return "ellipse";
  if ("polygon" in s) return "polygon";
  return "text";
}

/** Flattens core occlusions to editor items (ids are positional, starting at `firstId`). */
export function toItems(occlusions: readonly Occlusion[], firstId = 1): Item[] {
  let id = firstId;
  const items: Item[] = [];
  for (const o of occlusions)
    for (const shape of o.shapes) items.push({ id: id++, ordinal: o.ordinal, shape });
  return items;
}

/** Groups items back into occlusions sorted by ordinal; shape order is preserved. */
export function toOcclusions(items: readonly Item[]): Occlusion[] {
  const by = new Map<number, OcclusionShape[]>();
  for (const it of items) by.set(it.ordinal, [...(by.get(it.ordinal) ?? []), it.shape]);
  return [...by.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([ordinal, shapes]) => ({ ordinal, shapes }));
}

/** The highest group that holds only masks not shown here (core sends it empty). */
export const highestHidden = (occlusions: readonly Occlusion[]): number =>
  occlusions.reduce((m, o) => (o.shapes.length === 0 ? Math.max(m, o.ordinal) : m), 0);

/** A group no mask has, above `taken`. */
export function nextOrdinal(items: readonly Item[], taken = 0): number {
  return items.reduce((m, i) => Math.max(m, i.ordinal), taken) + 1;
}

export function nextId(items: readonly Item[]): number {
  return items.reduce((m, i) => Math.max(m, i.id), 0) + 1;
}

export function boundsOf(s: OcclusionShape): Bounds {
  if ("rect" in s) {
    const l = num(s.rect.left);
    const t = num(s.rect.top);
    return { left: l, top: t, right: l + num(s.rect.width), bottom: t + num(s.rect.height) };
  }
  if ("ellipse" in s) {
    const { left, top, rx, ry } = s.ellipse;
    return {
      left: num(left),
      top: num(top),
      right: num(left) + 2 * num(rx),
      bottom: num(top) + 2 * num(ry),
    };
  }
  if ("polygon" in s) {
    const pts = s.polygon.points.map(([x, y]) => [num(x), num(y)] as const);
    if (pts.length === 0) return { left: 0, top: 0, right: 0, bottom: 0 };
    return {
      left: Math.min(...pts.map((p) => p[0])),
      top: Math.min(...pts.map((p) => p[1])),
      right: Math.max(...pts.map((p) => p[0])),
      bottom: Math.max(...pts.map((p) => p[1])),
    };
  }
  const l = num(s.text.left);
  const t = num(s.text.top);
  const h = num(s.text.fs) || 0.05;
  return {
    left: l,
    top: t,
    right: l + Math.max(h * s.text.text.length * 0.6, MIN_SIZE),
    bottom: t + h,
  };
}

/**
 * Moves a shape by (dx, dy), up to the image's edges. Never further than asked nor the other way: a
 * shape already past an edge (made elsewhere) stays there or comes back in. Text is held by its
 * corner, because `boundsOf` only guesses its size.
 */
export function moveShape(s: OcclusionShape, dx: number, dy: number): OcclusionShape {
  const b = boundsOf(s);
  const corner = "text" in s;
  const x = within(dx, b.left, corner ? b.left : b.right);
  const y = within(dy, b.top, corner ? b.top : b.bottom);
  if ("rect" in s)
    return { rect: { ...s.rect, left: shift(s.rect.left, x), top: shift(s.rect.top, y) } };
  if ("ellipse" in s)
    return {
      ellipse: { ...s.ellipse, left: shift(s.ellipse.left, x), top: shift(s.ellipse.top, y) },
    };
  if ("polygon" in s)
    return {
      polygon: {
        ...s.polygon,
        points: s.polygon.points.map(([px, py]) => [shift(px, x), shift(py, y)]),
      },
    };
  return { text: { ...s.text, left: shift(s.text.left, x), top: shift(s.text.top, y) } };
}

/** The part of `d` that keeps [low, high] inside 0–1; 0 for a side that is already out. */
const within = (d: number, low: number, high: number) =>
  Math.min(Math.max(0, 1 - high), Math.max(Math.min(0, -low), d));

/** An axis that doesn't move keeps its exact number. */
const shift = (n: number | null, d: number) => (d === 0 ? n : round(num(n) + d));

/**
 * Grows (positive) or shrinks a shape by its right and bottom sides, up to the image's edges and
 * down to `MIN_SIZE`. As in `moveShape`, never more than asked nor the other way; the left and top
 * sides, and a side that isn't resized, keep their exact numbers.
 */
export function resizeShape(s: OcclusionShape, dw: number, dh: number): OcclusionShape {
  const b = boundsOf(s);
  const width = b.right - b.left;
  const height = b.bottom - b.top;
  const w = within(dw, width - MIN_SIZE, b.right);
  const h = within(dh, height - MIN_SIZE, b.bottom);
  if ("rect" in s)
    return { rect: { ...s.rect, width: shift(s.rect.width, w), height: shift(s.rect.height, h) } };
  if ("ellipse" in s)
    return {
      ellipse: { ...s.ellipse, rx: shift(s.ellipse.rx, w / 2), ry: shift(s.ellipse.ry, h / 2) },
    };
  if ("polygon" in s) {
    // Each point moves by its share of the change: none at the left or top side.
    const share = (n: number | null, low: number, size: number, d: number) =>
      shift(n, size === 0 ? 0 : (d * (num(n) - low)) / size);
    return {
      polygon: {
        ...s.polygon,
        points: s.polygon.points.map(([px, py]) => [
          share(px, b.left, width, w),
          share(py, b.top, height, h),
        ]),
      },
    };
  }
  return h === 0 ? s : { text: { ...s.text, fs: round((num(s.text.fs) || 0.05) + h) } };
}

export function setText(s: OcclusionShape, text: string): OcclusionShape {
  return "text" in s ? { text: { ...s.text, text } } : s;
}

/** True when the point lies inside the shape's bounds (good enough for picking). */
export function hit(s: OcclusionShape, x: number, y: number): boolean {
  const b = boundsOf(s);
  return x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;
}

/** Topmost item under a point. */
export function pick(items: readonly Item[], x: number, y: number): Item | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it && hit(it.shape, x, y)) return it;
  }
  return undefined;
}

/** A new shape from a drag rectangle (normalised, any corner order). */
export function shapeFromDrag(
  kind: Exclude<ShapeKind, "polygon">,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  label = "Text",
): OcclusionShape {
  const l = clamp01(Math.min(x0, x1));
  const t = clamp01(Math.min(y0, y1));
  const w = Math.max(MIN_SIZE, clamp01(Math.max(x0, x1)) - l);
  const h = Math.max(MIN_SIZE, clamp01(Math.max(y0, y1)) - t);
  if (kind === "rect")
    return { rect: { left: round(l), top: round(t), width: round(w), height: round(h) } };
  if (kind === "ellipse")
    return {
      ellipse: {
        left: round(l),
        top: round(t),
        rx: round(w / 2),
        ry: round(h / 2),
      },
    };
  return {
    text: { left: round(l), top: round(t), text: label, scale: 1, fs: round(Math.max(h, 0.04)) },
  };
}

export function polygonFrom(points: readonly (readonly [number, number])[]): OcclusionShape {
  return { polygon: { points: points.map(([x, y]) => [round(clamp01(x)), round(clamp01(y))]) } };
}

/** A default shape centred on the image, for keyboard creation. */
export function defaultShape(kind: ShapeKind, label = "Text"): OcclusionShape {
  if (kind === "polygon")
    return polygonFrom([
      [0.4, 0.6],
      [0.5, 0.4],
      [0.6, 0.6],
    ]);
  return shapeFromDrag(kind, 0.4, 0.4, 0.6, 0.6, label);
}

/** Merges the chosen items into the lowest ordinal among them. */
export function group(items: readonly Item[], ids: readonly number[]): Item[] {
  const chosen = items.filter((i) => ids.includes(i.id));
  if (chosen.length < 2) return [...items];
  const target = Math.min(...chosen.map((i) => i.ordinal));
  return items.map((i) => (ids.includes(i.id) ? { ...i, ordinal: target } : i));
}

/** Gives every chosen item its own new ordinal. */
export function ungroup(items: readonly Item[], ids: readonly number[], taken = 0): Item[] {
  let n = nextOrdinal(items, taken);
  return items.map((i) => (ids.includes(i.id) ? { ...i, ordinal: n++ } : i));
}

/** Linear undo/redo history of item lists. */
export interface History {
  past: Item[][];
  present: Item[];
  future: Item[][];
}
export const initHistory = (present: Item[]): History => ({ past: [], present, future: [] });
export function commit(h: History, next: Item[]): History {
  return { past: [...h.past, h.present].slice(-100), present: next, future: [] };
}
export function undo(h: History): History {
  const prev = h.past[h.past.length - 1];
  return prev ? { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] } : h;
}
export function redo(h: History): History {
  const next = h.future[0];
  return next ? { past: [...h.past, h.present], present: next, future: h.future.slice(1) } : h;
}
