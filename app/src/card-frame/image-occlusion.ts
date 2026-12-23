/**
 * Image-occlusion card script (P12.03b). Runs inside the sandboxed card frame (ADR-0006) and is
 * what `anki.imageOcclusion.setup()` in the stock note type's template calls. It reads the shape
 * `<div>`s the core renders (`cloze`, `cloze-inactive`, `cloze-highlight`, `data-*` attributes,
 * ANALYSIS §13/§19) and paints masks on `#image-occlusion-canvas` over the image:
 *   - question: the active shape is masked; inactive shapes too when `data-occludeInactive=1`;
 *   - answer: the active shape is outlined (revealed), inactive ones stay masked if asked to;
 *   - `#toggle` shows or hides every mask.
 * Shapes are read and drawn as the reference app does (ANALYSIS §19, IO-PARITY; its review.ts):
 * whole canvas pixels, an ellipse placed by its box's corner, angles in 1/10000 of a turn, a polygon
 * moved to its own left/top. Colours and borders are the deck's: the custom properties on the
 * canvas (`--active-shape-color`, `--active-shape-border`, …), then Jade's `--io-mask`,
 * `--io-inactive`, `--io-highlight`, then plain colour names.
 */

import { FRAME_STRINGS } from "./frame-strings";

export type MaskKind = "active" | "inactive" | "highlight";

export interface Mask {
  kind: MaskKind;
  shape: "rect" | "ellipse" | "polygon" | "text";
  left: number;
  top: number;
  width: number;
  height: number;
  rx: number;
  ry: number;
  points: [number, number][];
  text: string;
  scale: number;
  /** Part of the picture's height; 0 when the label has none. */
  fontSize: number;
  /** Clockwise, in radians. */
  angle: number;
  fill: string | null;
  occludeInactive: boolean;
}

const KIND_BY_CLASS: [string, MaskKind][] = [
  ["cloze-inactive", "inactive"],
  ["cloze-highlight", "highlight"],
  ["cloze", "active"],
];

/** Finite number from a data attribute, else 0 (external data: never trust it). */
function n(el: HTMLElement, key: string): number {
  const v = Number.parseFloat(el.dataset[key] ?? "");
  return Number.isFinite(v) ? v : 0;
}

/** The stored angle in radians: 10000 is a full turn; anything but a number is no turn. */
function angleOf(el: HTMLElement): number {
  const v = Number(el.dataset["angle"] ?? 0);
  return Number.isFinite(v) ? ((v % 10000) / 10000) * 2 * Math.PI : 0;
}

/** Parses the rendered shape divs. Unknown or malformed shapes are skipped. */
export function readMasks(root: ParentNode): Mask[] {
  const out: Mask[] = [];
  for (const el of Array.from(
    root.querySelectorAll<HTMLElement>(".cloze, .cloze-inactive, .cloze-highlight"),
  )) {
    const shape = el.dataset["shape"];
    if (shape !== "rect" && shape !== "ellipse" && shape !== "polygon" && shape !== "text")
      continue;
    const kind = KIND_BY_CLASS.find(([c]) => el.classList.contains(c))?.[1] ?? "active";
    const points = (el.dataset["points"] ?? "")
      .split(" ")
      .map((p) => p.split(",").map(Number))
      .filter((p): p is [number, number] => p.length === 2 && p.every(Number.isFinite));
    out.push({
      kind,
      shape,
      left: n(el, "left"),
      top: n(el, "top"),
      width: n(el, "width"),
      height: n(el, "height"),
      rx: n(el, "rx"),
      ry: n(el, "ry"),
      points,
      text: el.dataset["text"] ?? "",
      scale: n(el, "scale") || 1,
      fontSize: n(el, "fontSize"),
      angle: angleOf(el),
      fill: el.dataset["fill"] ?? null,
      occludeInactive: el.dataset["occludeinactive"] === "1",
    });
  }
  return out;
}

/** Which masks are painted, and how, on this side. */
export function visibleMasks(masks: readonly Mask[], side: "question" | "answer"): Mask[] {
  return masks.filter((m) => {
    if (m.kind === "inactive") return m.occludeInactive;
    if (m.kind === "highlight") return side === "answer";
    return true;
  });
}

/** How one kind of mask is painted; no `fill` or no `border` leaves that part out. */
interface Look {
  fill: string | null;
  border: { width: number; color: string; dashed: boolean } | null;
}

/** The stock mask colour: a mask stored with it has no colour of its own. */
const DEFAULT_MASK = "#ffeba2";
const LOOKS: Record<MaskKind, { border: string; own: string; fallback: string }> = {
  active: { border: "#212121", own: "--io-mask", fallback: "tomato" },
  inactive: { border: "#212121", own: "--io-inactive", fallback: "dimgray" },
  highlight: { border: "#ff8e8e", own: "--io-highlight", fallback: "gold" },
};

/**
 * The look of `kind` from the canvas's own style, where a deck sets it. One that sets
 * neither variable of that kind gets Jade's look: no border, or a dashed outline for the answer.
 */
function lookOf(canvas: HTMLCanvasElement, kind: MaskKind): Look {
  const style = canvas.ownerDocument.defaultView?.getComputedStyle(canvas);
  const read = (name: string) => style?.getPropertyValue(name).trim() ?? "";
  const { border, own, fallback } = LOOKS[kind];
  const deckColour = read(`--${kind}-shape-color`);
  const deckBorder = read(`--${kind}-shape-border`);
  const colour = deckColour || read(own) || fallback;
  if (!deckColour && !deckBorder) {
    if (kind !== "highlight") return { fill: colour, border: null };
    const width = Math.max(2, canvas.width * 0.004);
    return { fill: null, border: { width, color: colour, dashed: true } };
  }
  const [size = "", color = border] = deckBorder.split(" ").filter(Boolean);
  const width = Number.parseFloat(size);
  return {
    // Without its own colour a revealed shape stays clear.
    fill: kind === "highlight" ? deckColour || null : colour,
    border: { width: Number.isFinite(width) ? width : 1, color, dashed: false },
  };
}

/** Traces the shape's outline in whole canvas pixels. */
function trace(ctx: CanvasRenderingContext2D, m: Mask, w: number, h: number): void {
  const px = (v: number) => Math.round(v * w);
  const py = (v: number) => Math.round(v * h);
  ctx.beginPath();
  if (m.shape === "rect") ctx.rect(px(m.left), py(m.top), px(m.width), py(m.height));
  else if (m.shape === "ellipse") {
    const [rx, ry] = [px(m.rx), py(m.ry)];
    ctx.ellipse(px(m.left) + rx, py(m.top) + ry, rx, ry, 0, 0, Math.PI * 2);
  } else {
    const points = m.points.map(([x, y]) => [px(x), py(y)] as const);
    // The points can be stale (moving a group updates only left/top): left/top say where they belong.
    const dx = px(m.left) - Math.min(...points.map(([x]) => x));
    const dy = py(m.top) - Math.min(...points.map(([, y]) => y));
    points.forEach(([x, y], i) => {
      if (i === 0) ctx.moveTo(x + dx, y + dy);
      else ctx.lineTo(x + dx, y + dy);
    });
    ctx.closePath();
  }
}

/** Turns the canvas about (x, y). */
function turn(ctx: CanvasRenderingContext2D, angle: number, x: number, y: number): void {
  if (!angle) return;
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.translate(-x, -y);
}

/** A label: its text on a white box, the same on both sides, never in a mask's colour. */
function paintText(ctx: CanvasRenderingContext2D, m: Mask, w: number, h: number): void {
  ctx.font = `${m.fontSize ? m.fontSize * h : 40}px Arial`;
  ctx.textBaseline = "top";
  ctx.scale(m.scale, m.scale);
  const x = Math.round(m.left * w) / m.scale;
  const y = Math.round(m.top * h) / m.scale;
  const lines = m.text.split("\n");
  const letter = ctx.measureText("M");
  const lineHeight = 1.5 * (letter.actualBoundingBoxAscent + letter.actualBoundingBoxDescent);
  const width = Math.max(...lines.map((line) => ctx.measureText(line).width));
  const padding = 5;
  turn(ctx, m.angle, x, y);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(x, y, width + padding, lines.length * lineHeight + padding);
  ctx.fillStyle = m.fill ?? "#000000";
  lines.forEach((line, i) => {
    ctx.fillText(line, x, y + i * lineHeight);
  });
}

function paint(ctx: CanvasRenderingContext2D, m: Mask, look: Look, w: number, h: number): void {
  if (m.shape === "polygon" && m.points.length === 0) return;
  ctx.save();
  if (m.shape === "text") paintText(ctx, m, w, h);
  else {
    // Polygons have no angle; one that is stored is ignored (ANALYSIS §19).
    if (m.shape !== "polygon") turn(ctx, m.angle, Math.round(m.left * w), Math.round(m.top * h));
    trace(ctx, m, w, h);
    const own = m.kind === "inactive" && m.fill !== DEFAULT_MASK ? m.fill : null;
    const fill = own ?? look.fill;
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (look.border?.width) {
      ctx.lineWidth = look.border.width;
      ctx.strokeStyle = look.border.color;
      if (look.border.dashed) ctx.setLineDash([ctx.lineWidth * 3, ctx.lineWidth * 2]);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/**
 * Gives the container the picture's shape; frame.html then stretches the picture over it, as the
 * reference does (tools/parity, ts/routes/image-occlusion/review.ts:142-149). Left alone: a broken
 * picture, whose text must show, and an inline-block container (Jade's note type), which already
 * has the picture's own size.
 */
function fitContainer(img: HTMLImageElement): void {
  const box = img.closest<HTMLElement>("#image-occlusion-container");
  if (!box || !img.naturalWidth || !img.naturalHeight) return;
  if (img.ownerDocument.defaultView?.getComputedStyle(box).display === "inline-block") return;
  box.style.aspectRatio = `${img.naturalWidth} / ${img.naturalHeight}`;
  box.dataset["jadeFit"] = "";
}

/** Wires the canvas, toggle button and resize handling; returns a redraw function. */
export function setupImageOcclusion(doc: Document, side?: "question" | "answer"): () => void {
  const canvas = doc.getElementById("image-occlusion-canvas");
  const img = doc.querySelector<HTMLImageElement>("#image-occlusion-container img");
  if (!(canvas instanceof HTMLCanvasElement) || !img)
    throw new Error("image occlusion: image or canvas missing");
  // The stock answer template has no `<hr id=answer>`; its Toggle Masks button marks the answer.
  const the =
    side ?? (doc.getElementById("answer") || doc.getElementById("toggle") ? "answer" : "question");
  const masks = visibleMasks(readMasks(doc), the);
  let hidden = false;
  // `{{Image}}` is a bare `<img>`; WCAG 1.1.1 needs a text alternative.
  if (!img.hasAttribute("alt")) img.alt = FRAME_STRINGS.occlusionImage;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", `${masks.length} occluded areas`);

  const draw = () => {
    const w = img.clientWidth || img.naturalWidth;
    const h = img.clientHeight || img.naturalHeight;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx || hidden) return;
    const looks = {
      active: lookOf(canvas, "active"),
      inactive: lookOf(canvas, "inactive"),
      highlight: lookOf(canvas, "highlight"),
    };
    // One kind over the other, whatever order they are stored in: another card's mask covers a
    // label, and the revealed outline lies on top.
    for (const kind of ["active", "inactive", "highlight"] as const)
      for (const m of masks) if (m.kind === kind) paint(ctx, m, looks[kind], w, h);
  };
  const start = () => {
    fitContainer(img);
    draw();
  };
  if (img.complete) start();
  else img.addEventListener("load", start, { once: true });
  doc.defaultView?.addEventListener("resize", draw);
  const toggle = doc.getElementById("toggle");
  toggle?.setAttribute("aria-pressed", "false");
  toggle?.addEventListener("click", () => {
    hidden = !hidden;
    toggle.setAttribute("aria-pressed", String(hidden));
    draw();
  });
  return draw;
}

/** Defines `anki.imageOcclusion.setup` for the stock template (called once from main.ts). */
export function installImageOcclusion(win: Window & { anki?: unknown }): void {
  win.anki = { imageOcclusion: { setup: () => setupImageOcclusion(win.document) } };
}
