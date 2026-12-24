/**
 * What stored field HTML may show in the app window (SEC-S03, ADR-0006).
 *
 * The editor renders a field as live elements in the app document, so what it shows is an
 * allowlist: element names come from the schema's fixed lists, and attributes from the per-tag
 * table below, each value checked. Everything else a field holds stays in the document model and
 * is written back unchanged (`serialize.ts` reads the model, never the DOM).
 *
 * Each rendered node and mark also carries its model attributes in one inert attribute, the
 * carrier, so when ProseMirror re-reads its own DOM (IME, spellcheck, some deletions) nothing is
 * lost or replaced by the shown values. Only the editor's own DOM is read this way: pasted and
 * dropped HTML goes through the paste allowlist (`paste.ts`) first.
 */
import { Extension } from "@tiptap/core";
import type { Mark as PMMark, Node as PMNode } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";
import { type HtmlAttrs, getAttr, isCssColor, isUnsafeAttr } from "./html";

/** The editor's bookkeeping attribute (see `encodeCarrier`). */
export const CARRIER = "data-jade-attrs";
/**
 * Longer carriers are ignored when a paste brings them (`paste.ts`). The editor's own DOM is read
 * without a limit: its carriers were written by `carrierOf`, and a field with a large embedded
 * picture has one as large as the picture.
 */
export const CARRIER_MAX_LENGTH = 8 * 1024 * 1024;

// ---------------------------------------------------------------------------------------------
// Value checks: each returns the value to show, or null to leave the attribute out.

type Check = (value: string) => string | null;

const matching =
  (re: RegExp): Check =>
  (value) =>
    re.test(value) ? value : null;
const anyText: Check = (value) => value;

const color: Check = (value) => (isCssColor(value) ? value : null);
/** One font name, bare or in closed quotes: no functions, escapes or comments. */
const FONT_NAME = String.raw` *(?:[\p{L}\p{N}-]+(?: +[\p{L}\p{N}-]+)*|"[\p{L}\p{N} -]+"|'[\p{L}\p{N} -]+') *`;
/** A plain list of font names (an open quote would swallow the declarations shown after it). */
const family = matching(new RegExp(`^(?=.{1,120}$)${FONT_NAME}(?:,${FONT_NAME})*$`, "u"));
const decoration = matching(
  /^(none|underline|overline|line-through)( (underline|overline|line-through))*$/i,
);

/** Shown font sizes stay between these bounds (about 8 to 72 px); the stored value is unchanged. */
const SIZE_BOUNDS: Readonly<Record<string, readonly [number, number]>> = {
  px: [8, 72],
  pt: [6, 54],
  em: [0.5, 4.5],
  rem: [0.5, 4.5],
  "%": [50, 450],
};
const SIZE_WORDS =
  /^(xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger)$/i;

function fontSize(value: string): string | null {
  if (SIZE_WORDS.test(value)) return value;
  const match = /^(\d{1,4}(?:\.\d{1,3})?)(px|pt|em|rem|%)$/i.exec(value);
  const unit = match?.[2]?.toLowerCase() ?? "";
  const bounds = SIZE_BOUNDS[unit];
  if (!match || !bounds) return null;
  return `${String(Math.min(bounds[1], Math.max(bounds[0], Number(match[1]))))}${unit}`;
}

/** Style properties a field may show, with their value checks. */
const SHOWN_STYLES: ReadonlyMap<string, Check> = new Map([
  ["color", color],
  ["background-color", color],
  ["font-weight", matching(/^(normal|bold|bolder|lighter|[1-9]00)$/i)],
  ["font-style", matching(/^(normal|italic|oblique)$/i)],
  ["text-decoration", decoration],
  ["text-decoration-line", decoration],
  ["font-size", fontSize],
  ["font-family", family],
  ["text-align", matching(/^(left|right|center|justify|start|end)$/i)],
]);

/**
 * Keeps the declarations of `style` whose property is in `checks` and whose value passes its
 * check (no `url()`, `!important`, escapes or comments get through the checks above).
 */
export function filterStyle(style: string, checks: ReadonlyMap<string, Check>): string {
  const kept: string[] = [];
  for (const decl of style.split(";")) {
    const colon = decl.indexOf(":");
    if (colon < 0) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const shown = checks.get(prop)?.(decl.slice(colon + 1).trim()) ?? null;
    if (shown !== null) kept.push(`${prop}: ${shown};`);
  }
  return kept.join(" ");
}

const style: Check = (value) => filterStyle(value, SHOWN_STYLES) || null;

// ---------------------------------------------------------------------------------------------
// Attributes per tag. Never shown: href, target, contenteditable, tabindex, id, name, class,
// srcset, popover, autofocus, role, aria-*, data-* and event handlers, and any style property
// not listed above.

const COMMON: ReadonlyMap<string, Check> = new Map([
  ["dir", matching(/^(ltr|rtl|auto)$/i)],
  ["lang", matching(/^[a-z]{1,8}(-[a-z0-9]{1,8})*$/i)],
  ["title", anyText],
  ["style", style],
]);

const integer = matching(/^-?\d{1,6}$/);
const PER_TAG: ReadonlyMap<string, ReadonlyMap<string, Check>> = new Map([
  [
    "ol",
    new Map([
      ["type", matching(/^[1aAiI]$/)],
      ["start", integer],
    ]),
  ],
  ["li", new Map([["value", integer]])],
  [
    "font",
    new Map([
      ["color", color],
      ["face", family],
      ["size", matching(/^[+-]?[1-7]$/)],
    ]),
  ],
  [
    "img",
    new Map([
      ["alt", anyText],
      ["width", matching(/^\d{1,4}$/)],
      ["height", matching(/^\d{1,4}$/)],
    ]),
  ],
]);

/** The attributes of `tag` the editor shows, from the field's `attrs`. */
export function displayAttrs(tag: string, attrs: HtmlAttrs): Record<string, string> {
  const own = PER_TAG.get(tag);
  const out: Record<string, string> = {};
  for (const [name, value] of attrs) {
    const shown = (own?.get(name) ?? COMMON.get(name))?.(value) ?? null;
    if (shown !== null && !(name in out)) out[name] = shown;
  }
  return out;
}

/**
 * A link shows as a link with its target as a tooltip (script URLs get none); it has no `href`,
 * so it goes nowhere. Without an href it has no implicit role, so it is given the link role.
 */
export function displayLink(attrs: HtmlAttrs): Record<string, string> {
  const out = displayAttrs("a", attrs);
  out["role"] = "link";
  const href = getAttr(attrs, "href");
  if (out["title"] === undefined && href !== null && !isUnsafeAttr("a", "href", href)) {
    out["title"] = href;
  }
  return out;
}

const DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml|x-icon)[;,]/i;

/** Control characters and backslashes: URL parsing drops or rewrites them. */
const hasControlOrBackslash = (s: string): boolean =>
  Array.from(s).some((c) => c === "\\" || c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f);

/**
 * What an `<img src>` shows: embedded pictures as they are, media files through `mediaUrl`, and
 * nothing for any other place (the picture shows its description).
 */
function imageSource(src: string, mediaUrl: (filename: string) => string): string | null {
  if (DATA_IMAGE.test(src)) return src;
  const elsewhere =
    src === "" ||
    src !== src.trim() ||
    /^[a-z][a-z0-9+.-]*:/i.test(src) ||
    src.startsWith("/") ||
    hasControlOrBackslash(src);
  return elsewhere ? null : mediaUrl(src);
}

export function displayImage(
  attrs: HtmlAttrs,
  mediaUrl: (filename: string) => string,
): Record<string, string> {
  const out = displayAttrs("img", attrs);
  const src = getAttr(attrs, "src") ?? "";
  const shown = imageSource(src, mediaUrl);
  // Images without alt text are announced by their filename in the editor only.
  out["alt"] ??= src.replace(/^.*\//, "");
  if (shown !== null) out["src"] = shown;
  out["draggable"] = "true";
  return out;
}

// ---------------------------------------------------------------------------------------------
// The carrier.

/**
 * A carrier value: `{"n": type, "a": attrs}` as JSON, base64 of its UTF-8. Opaque on purpose: no
 * stored value (a handler, a URL) appears as text anywhere in the editor's DOM. It holds nothing
 * else, so a copy puts nothing on the clipboard that could vouch for another carrier: whether a
 * pasted carrier was copied out of a field is the carrier ledger's to say (`carrier-check.ts`).
 */
export function encodeCarrier(type: string, attrs: Readonly<Record<string, unknown>>): string {
  return encodeJson({ n: type, a: attrs });
}

/** Base64 of the UTF-8 of a value's JSON. */
export function encodeJson(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** The carrier attribute for a node or mark (its type name and model attributes). */
export function carrierOf(item: PMNode | PMMark): Record<string, string> {
  return { [CARRIER]: encodeCarrier(item.type.name, item.attrs) };
}

interface Carried {
  n: string;
  a: Record<string, unknown>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const read = new WeakMap<Element, { raw: string; value: Carried | null }>();

/** The value `encodeJson` encoded; throws if `raw` is anything else. */
export function decodeJson(raw: string): unknown {
  const bytes = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

function parseCarrier(raw: string): Carried | null {
  try {
    const value = decodeJson(raw);
    if (!isRecord(value) || typeof value["n"] !== "string" || !isRecord(value["a"])) return null;
    return { n: value["n"], a: value["a"] };
  } catch {
    return null;
  }
}

/** The carrier on `el`, if any and well formed. `type` limits it to one node or mark type. */
export function readCarrier(el: Element, type?: string): Carried | null {
  const raw = el.getAttribute(CARRIER);
  if (raw === null) return null;
  let entry = read.get(el);
  if (entry?.raw !== raw) {
    entry = { raw, value: parseCarrier(raw) };
    read.set(el, entry);
  }
  return type === undefined || entry.value?.n === type ? entry.value : null;
}

/**
 * An attribute name as the HTML parser can produce it: anything but ASCII whitespace, `/` and
 * `>` (a leading `=` and other spaces are kept; NUL becomes U+FFFD).
 */
const ATTR_NAME = /^[^\t\n\f\r />]+$/;

export function isHtmlAttrs(value: unknown): value is HtmlAttrs {
  return (
    Array.isArray(value) &&
    value.every(
      (pair: unknown) =>
        Array.isArray(pair) &&
        pair.length === 2 &&
        typeof pair[0] === "string" &&
        typeof pair[1] === "string" &&
        ATTR_NAME.test(pair[0]),
    )
  );
}

/** One model attribute from the carrier of `el`, if present and of the right shape. */
export function carried<T>(
  el: Element,
  type: string,
  key: string,
  guard: (value: unknown) => value is T,
): T | undefined {
  const a = readCarrier(el, type)?.a;
  if (!a || !Object.hasOwn(a, key)) return undefined;
  const value = a[key];
  return guard(value) ? value : undefined;
}

/** A parse rule that matches only elements whose carrier names `type`; it wins over tag rules. */
export function carrierRule(type: string) {
  return {
    tag: `[${CARRIER}]`,
    priority: 1100,
    getAttrs: (el: HTMLElement) => (readCarrier(el, type) ? null : false),
  };
}

// ---------------------------------------------------------------------------------------------
// Links are never followed: no href is rendered, and clicks on them are cancelled as well.

const GUARDED_EVENTS = ["click", "auxclick"] as const;

export const FieldLinkGuard = Extension.create({
  name: "fieldLinkGuard",
  addProseMirrorPlugins: () => [
    new Plugin({
      view(view) {
        const dom = view.dom;
        const cancel = (event: Event) => {
          const target = event.target;
          const el = target instanceof Element ? target : (target as Node | null)?.parentElement;
          if (el?.closest("a") && dom.contains(el)) event.preventDefault();
        };
        for (const type of GUARDED_EVENTS) dom.addEventListener(type, cancel, true);
        return {
          destroy() {
            for (const type of GUARDED_EVENTS) dom.removeEventListener(type, cancel, true);
          },
        };
      },
    }),
  ],
});
