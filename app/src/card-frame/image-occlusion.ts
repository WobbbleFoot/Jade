/**
 * Image-occlusion card script (P12.03b). Runs inside the sandboxed card frame (ADR-0006) and is
 * what `anki.imageOcclusion.setup()` in the stock note type's template calls. It reads the shape
 * `<div>`s the core renders (`cloze`, `cloze-inactive`, `cloze-highlight`, `data-*` attributes,
 * ANALYSIS §13/§19) and paints masks on `#image-occlusion-canvas` over the image:
 *   - question: the active shape is masked; inactive shapes too when `data-occludeInactive=1`;
 *   - answer: the active shape is outlined (revealed), inactive ones stay masked if asked to;
 *   - `#toggle` shows or hides every mask.
 * Colours come from the CSS custom properties `--io-mask`, `--io-inactive`, `--io-highlight` so a
 * card's CSS can restyle them; the fallbacks are plain colour names.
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
  fontSize: number;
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
      fontSize: n(el, "fontSize"),
      angle: n(el, "angle"),
      fill: el.dataset["fill"] ?? null,
      occludeInactive: el.dataset["occludeinactive"] === "1",
    });
  }
  return out;
}

/** Which masks are painted, and how, on this side. */
export function visibleMasks(masks: readonly Mask[], side: "question" | "answer"): Mask[] {
  const oi = masks.some((m) => m.occludeInactive);
  return masks.filter((m) => {
    if (m.kind === "inactive") return oi;
    if (m.kind === "highlight") return side === "answer";
    return true;
  });
}

function colour(doc: Document, name: string, fallback: string): string {
  const v = doc.defaultView?.getComputedStyle(doc.documentElement).getPropertyValue(name).trim();
  if (!v) return fallback;
  return v;
}

function paint(ctx: CanvasRenderingContext2D, m: Mask, w: number, h: number, doc: Document): void {
  ctx.save();
  const fill =
    m.kind === "inactive"
      ? colour(doc, "--io-inactive", "dimgray")
      : (m.fill ?? colour(doc, "--io-mask", "tomato"));
  ctx.translate(m.left * w, m.top * h);
  ctx.rotate((m.angle * Math.PI) / 180);
  ctx.translate(-m.left * w, -m.top * h);
  ctx.beginPath();
  if (m.shape === "rect") ctx.rect(m.left * w, m.top * h, m.width * w, m.height * h);
  else if (m.shape === "ellipse")
    ctx.ellipse(m.left * w, m.top * h, m.rx * w, m.ry * h, 0, 0, Math.PI * 2);
  else if (m.shape === "polygon") {
    m.points.forEach(([x, y], i) => {
      if (i === 0) ctx.moveTo(x * w, y * h);
      else ctx.lineTo(x * w, y * h);
    });
    ctx.closePath();
  }
  if (m.kind === "highlight") {
    ctx.lineWidth = Math.max(2, w * 0.004);
    ctx.strokeStyle = colour(doc, "--io-highlight", "gold");
    ctx.setLineDash([ctx.lineWidth * 3, ctx.lineWidth * 2]);
    if (m.shape === "text") ctx.strokeText(m.text, m.left * w, m.top * h);
    else ctx.stroke();
  } else if (m.shape === "text") {
    ctx.fillStyle = fill;
    ctx.font = `${Math.max(m.fontSize, 0.02) * h}px sans-serif`;
    ctx.textBaseline = "top";
    ctx.fillText(m.text, m.left * w, m.top * h);
  } else {
    ctx.fillStyle = fill;
    ctx.fill();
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
    for (const m of masks) paint(ctx, m, w, h, doc);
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
