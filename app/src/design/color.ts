/**
 * Small, dependency-free sRGB colour maths used by the token contrast checks (DESIGN_SYSTEM §7)
 * and available to the charts kit. Channels are 0–255 floats, alpha 0–1.
 */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB = /^rgba?\(\s*([^)]*)\)$/i;

function channel(text: string): number {
  return text.endsWith("%") ? (Number.parseFloat(text) / 100) * 255 : Number.parseFloat(text);
}

function alpha(text: string): number {
  return text.endsWith("%") ? Number.parseFloat(text) / 100 : Number.parseFloat(text);
}

/** Parses `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()`/`rgba()` (both syntaxes) and `transparent`. */
export function parseColor(input: string): Rgba {
  const text = input.trim();
  if (text.toLowerCase() === "transparent") return { r: 0, g: 0, b: 0, a: 0 };

  const hex = HEX.exec(text)?.[1];
  if (hex !== undefined) {
    const full = hex.length <= 4 ? hex.replace(/./g, "$&$&") : hex;
    const n = (i: number) => Number.parseInt(full.slice(i * 2, i * 2 + 2), 16);
    return { r: n(0), g: n(1), b: n(2), a: full.length === 8 ? n(3) / 255 : 1 };
  }

  const body = RGB.exec(text)?.[1];
  if (body !== undefined) {
    const [rgbPart = "", alphaPart] = body.includes("/") ? body.split("/") : [body, undefined];
    const parts = rgbPart.split(/[\s,]+/).filter(Boolean);
    let a = alphaPart === undefined ? undefined : alpha(alphaPart.trim());
    if (parts.length === 4 && a === undefined) a = alpha(parts.pop() ?? "1");
    const [r, g, b] = parts.map(channel);
    if (parts.length === 3 && r !== undefined && g !== undefined && b !== undefined) {
      const out = { r, g, b, a: a ?? 1 };
      if (Object.values(out).every(Number.isFinite)) return out;
    }
  }

  throw new Error(`Unsupported colour: ${input}`);
}

/** Source-over compositing of `top` on an opaque `bottom`. */
export function composite(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a;
  return {
    r: top.r * a + bottom.r * (1 - a),
    g: top.g * a + bottom.g * (1 - a),
    b: top.b * a + bottom.b * (1 - a),
    a: a + bottom.a * (1 - a),
  };
}

/**
 * `color-mix(in srgb, a p, b)` per CSS Color 5: premultiplied interpolation, so mixing with
 * `transparent` keeps the hue and only scales alpha.
 */
export function mixSrgb(a: Rgba, p: number, b: Rgba): Rgba {
  const q = 1 - p;
  const outA = a.a * p + b.a * q;
  if (outA === 0) return { r: 0, g: 0, b: 0, a: 0 };
  const ch = (x: number, y: number) => (x * a.a * p + y * b.a * q) / outA;
  return { r: ch(a.r, b.r), g: ch(a.g, b.g), b: ch(a.b, b.b), a: outA };
}

function linear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/** WCAG 2.2 relative luminance of an opaque colour (alpha is ignored). */
export function relativeLuminance(c: Rgba): number {
  return 0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b);
}

/** WCAG 2.2 contrast ratio (1–21) between two opaque colours. */
export function contrastRatio(a: Rgba, b: Rgba): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
