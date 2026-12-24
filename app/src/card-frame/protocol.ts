/**
 * Versioned postMessage protocol between the app (host) and the sandboxed card frame
 * (ADR-0006, ARCHITECTURE §6). Every message carries `v: PROTOCOL_VERSION` and is validated on
 * receipt; anything that fails validation is dropped. The frame runs with an opaque (`null`)
 * origin, so both sides authenticate by `event.source` identity, not by origin string.
 */

export const PROTOCOL_VERSION = 1;

export type CardSide = "question" | "answer";
export type CardTheme = "light" | "dark";
export type CardPlatform = "mac" | "win" | "linux" | "ios" | "android";

/** One playable item of the card's audio playlist (mirrors bindings `AvTag`). */
export type FrameAvTag =
  | { kind: "sound"; filename: string }
  | { kind: "tts"; text: string; lang: string; voices: string[]; speed: number | null };

/**
 * STUDY-CARD-THEME: the app's resolved colours, set in the frame as `--jade-card-fg|bg|muted|
 * hairline|accent` for the built-in note types' CSS (core `notetype/stock.rs`). All or none.
 */
export interface CardColors {
  fg: string;
  bg: string;
  muted: string;
  hairline: string;
  accent: string;
}

export interface RenderPayload {
  html: string;
  css: string;
  side: CardSide;
  /** 0-based template ordinal; the frame applies `card{ord+1}`. */
  ord: number;
  theme: CardTheme;
  platform: CardPlatform;
  /** Card content zoom (DESIGN_SYSTEM §1 text size × per-note-type zoom). */
  fontScale: number;
  /** Playlist of the side being shown, in template order. */
  avTags: FrameAvTag[];
  /** Play the playlist once rendered (deck option `disable_autoplay` inverted). */
  autoplay: boolean;
  /** URL prefix for media files (`jade-media://localhost/` once P09.04 lands). */
  mediaBase: string;
  /** Host counter for this render; the frame echoes it in `drawn` so stale acks are ignored. */
  seq: number;
  /** The app's colours (STUDY-CARD-THEME); absent = the note type CSS's own fallbacks apply. */
  colors?: CardColors;
  /**
   * Same card and side, new look only (STUDY-CARD-THEME): the frame keeps its audio playing and
   * does not autoplay again.
   */
  lookOnly?: boolean;
  /**
   * The same card, side and playlist drawn again (zoom, an edited note): its audio goes on, as with
   * `lookOnly`, and `autoplay` doesn't count.
   */
  keepAudio?: boolean;
  /**
   * The same card and side are drawn again (theme, zoom): the type-in box keeps what was typed,
   * its caret and its focus (STUDY-WIRE). Otherwise a box starts empty.
   */
  keepTyped?: boolean;
  /**
   * The app page plays the files that the frame can't (SOUND-UBUNTU). Set on Linux only, by the
   * system the app runs on: `platform` is what the card is drawn for.
   */
  hostPlays?: boolean;
  /** The other side has a formula: load MathJax once this one is drawn (MATHJAX). */
  mathAhead?: boolean;
}

/**
 * The HTML has a formula, `\(…\)` or `\[…\]`, as the reference's `mathjaxRegex` decides (ts/reviewer/index.ts:43).
 * Not that regex: on untrusted HTML full of unclosed openers it takes quadratic time.
 */
export const hasMath = (html: string): boolean =>
  [
    ["\\(", "\\)"],
    ["\\[", "\\]"],
  ].some(([open = "", close = ""]) => {
    const at = html.indexOf(open);
    return at >= 0 && html.includes(close, at + open.length);
  });

/** The question has a type-in box: the core writes `<input id="typeans">` (STUDY-WIRE). */
export const hasTypeBox = (card: { questionHtml: string }): boolean =>
  card.questionHtml.includes('id="typeans"');

export type HostToFrame =
  | { v: 1; type: "render"; payload: RenderPayload }
  /** Play the side on screen again, or `avTags` when given (question and answer together). */
  | { v: 1; type: "audio:replay"; avTags?: FrameAvTag[] }
  | { v: 1; type: "audio:stop" }
  /** The host finished a TTS utterance the frame asked for (P12.05); the queue advances. */
  | { v: 1; type: "audio:ttsDone" }
  /** The host has the frame's `audio:host` and will say how it ended. */
  | { v: 1; type: "audio:hostHeard"; id: number }
  /** How that sound ended. Never its bytes. */
  | { v: 1; type: "audio:hostDone"; id: number; played: boolean }
  /** Put the keyboard in the question's type-in box, if it has one (STUDY-WIRE). */
  | { v: 1; type: "focus" };

export type FrameToHost =
  | { v: 1; type: "ready" }
  /** `answerTop`: offset of `#answer` in CSS pixels on the answer side, else null. */
  | { v: 1; type: "resize"; height: number; answerTop: number | null }
  /**
   * The render with this `seq` is complete: HTML in place, scripts run, MathJax typeset, fonts and
   * images settled (or given up on), size measured. Carries that size, so the host swaps its
   * placeholder for the card in one step. Later size changes arrive as `resize`.
   */
  | { v: 1; type: "drawn"; seq: number; height: number; answerTop: number | null }
  /**
   * The text in the type-in box. `submit` (↩ was pressed) counts only on the private MessagePort,
   * like `key`: on the window card JS can forge it, and it moves focus into the app (T1).
   */
  | { v: 1; type: "typeAnswer"; value: string; submit: boolean }
  /** The browser did not let the frame focus its type-in box when the host asked (TYPE-FOCUS). */
  | { v: 1; type: "focusRefused" }
  | { v: 1; type: "audio:start"; index: number }
  | { v: 1; type: "audio:end" }
  | { v: 1; type: "audio:error"; index: number }
  | {
      v: 1;
      type: "audio:tts";
      index: number;
      text: string;
      lang: string;
      voices: string[];
      speed: number | null;
    }
  /** A `[sound:]` file this engine can't play in the frame: the host plays it (Linux only). */
  | { v: 1; type: "audio:host"; id: number; filename: string }
  /** Stop that sound; no answer is awaited. */
  | { v: 1; type: "audio:hostStop" }
  /** The user opened a link. Sent and accepted only on the private port, like `key` (STUDY-WIRE B). */
  | { v: 1; type: "link:open"; url: string }
  /**
   * A real (trusted) key pressed while the frame has focus and no text field is focused (P11.04),
   * so the reviewer stays keyboard-complete after a click into the card; from the type-answer box
   * only Mod+B, Mod+F, Mod+1 to Mod+7 and F5 (KEYS-GUARD). F4: sent ONLY over the
   * frame's private MessagePort (handed over in the first `ready`); a `key` posted on the window
   * is forgeable by card JS and the host ignores it.
   */
  | ({ v: 1; type: "key" } & FrameKey);

export interface FrameKey {
  key: string;
  /** The physical key (`KeyboardEvent.code`); the frame always sends it, v1 does not require it. */
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
  /** When it was pressed (`Date.now()`); the frame always sends it, v1 does not require it. */
  at?: number;
}

/** Untrusted message object: every field we read is optional and unknown. */
type Obj = Partial<
  Record<
    | "text"
    | "lang"
    | "voices"
    | "speed"
    | "kind"
    | "filename"
    | "html"
    | "css"
    | "side"
    | "ord"
    | "theme"
    | "platform"
    | "fontScale"
    | "avTags"
    | "autoplay"
    | "mediaBase"
    | "seq"
    | "v"
    | "type"
    | "payload"
    | "height"
    | "answerTop"
    | "value"
    | "submit"
    | "index"
    | "url"
    | "key"
    | "code"
    | "ctrlKey"
    | "metaKey"
    | "altKey"
    | "shiftKey"
    | "repeat"
    | "at"
    | "id"
    | "played",
    unknown
  >
>;

/** The longest link a card may open: one can't carry a whole card's text away. */
export const MAX_LINK = 2048;

const MAX_STRING = 1_000_000;
/** The longest sound name both ways: one that only the frame took would never get its answer. */
const MAX_SOUND_NAME = 4096;
/**
 * The longest typed answer the host accepts, in UTF-16 units; a longer one is dropped. Card scripts
 * can forge it, and the core's comparison is quadratic (STUDY-WIRE).
 */
export const MAX_TYPED = 10_000;
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);
const isStr = (x: unknown, max = MAX_STRING): x is string =>
  typeof x === "string" && x.length <= max;
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isIndex = (x: unknown): x is number => isNum(x) && Number.isInteger(x) && x >= 0;
/** The tallest frame (CSS px) the host lays out; forged sizes are clamped to it (SEC-CARD-NET). */
export const MAX_FRAME_HEIGHT = 1_000_000;
const clampExtent = (n: number): number => Math.min(Math.max(n, 0), MAX_FRAME_HEIGHT);
const clampTop = (n: number | null): number | null => (n === null ? null : clampExtent(n));
const oneOf = <T extends string>(x: unknown, values: readonly T[]): x is T =>
  typeof x === "string" && (values as readonly string[]).includes(x);

const SIDES = ["question", "answer"] as const;
const THEMES = ["light", "dark"] as const;
const PLATFORMS = ["mac", "win", "linux", "ios", "android"] as const;

export const CARD_COLOR_KEYS = ["fg", "bg", "muted", "hairline", "accent"] as const;

/**
 * A colour value that cannot leave its custom property: no `;`, `:`, braces or quotes, so it can't
 * start another declaration or rule, and none of the functions that load or reference something.
 */
const COLOR_VALUE = /^[a-z0-9(),.%/ #+-]+$/i;
const COLOR_DENY = /url|image|var|expr/i;
const isColorValue = (x: unknown): x is string =>
  isStr(x, 64) && COLOR_VALUE.test(x) && !COLOR_DENY.test(x);

/** The five colours if every one is a safe colour value, else undefined (shared by host and frame). */
export function sanitizeCardColors(x: unknown): CardColors | undefined {
  if (!isObj(x)) return undefined;
  const c = x as Partial<Record<(typeof CARD_COLOR_KEYS)[number], unknown>>;
  if (!CARD_COLOR_KEYS.every((k) => isColorValue(c[k]))) return undefined;
  const { fg, bg, muted, hairline, accent } = c as CardColors;
  return { fg, bg, muted, hairline, accent };
}

/** Only these schemes may be handed to the app, which opens http(s) alone (`open-link.ts`). */
export const LINK_SCHEMES: readonly string[] = ["http:", "https:", "mailto:"];

export function isSafeExternalUrl(url: string): boolean {
  try {
    return LINK_SCHEMES.includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

function isTts(x: Obj): boolean {
  return (
    isStr(x.text) &&
    isStr(x.lang, 64) &&
    Array.isArray(x.voices) &&
    x.voices.every((v) => isStr(v, 256)) &&
    (x.speed === null || isNum(x.speed))
  );
}

function isAvTag(x: unknown): x is FrameAvTag {
  if (!isObj(x)) return false;
  if (x.kind === "sound") return isStr(x.filename, MAX_SOUND_NAME);
  if (x.kind === "tts") return isTts(x);
  return false;
}

function isRenderPayload(x: unknown): x is RenderPayload {
  return (
    isObj(x) &&
    isStr(x.html) &&
    isStr(x.css) &&
    oneOf(x.side, SIDES) &&
    isIndex(x.ord) &&
    oneOf(x.theme, THEMES) &&
    oneOf(x.platform, PLATFORMS) &&
    isNum(x.fontScale) &&
    x.fontScale > 0 &&
    x.fontScale <= 4 &&
    Array.isArray(x.avTags) &&
    x.avTags.every(isAvTag) &&
    typeof x.autoplay === "boolean" &&
    isStr(x.mediaBase, 2048) &&
    isIndex(x.seq)
  );
}

/** Validates a message received by the frame from the host. */
export function parseHostMessage(data: unknown): HostToFrame | null {
  if (!isObj(data) || data.v !== PROTOCOL_VERSION) return null;
  switch (data.type) {
    case "render": {
      if (!isRenderPayload(data.payload)) return null;
      // A bad colour or flag is dropped, never the render (STUDY-CARD-THEME).
      const { colors, lookOnly, keepAudio, keepTyped, hostPlays, mathAhead, ...rest } =
        data.payload;
      const safe = sanitizeCardColors(colors);
      const payload: RenderPayload = safe ? { ...rest, colors: safe } : rest;
      if (typeof lookOnly === "boolean") payload.lookOnly = lookOnly;
      if (typeof keepAudio === "boolean") payload.keepAudio = keepAudio;
      if (typeof keepTyped === "boolean") payload.keepTyped = keepTyped;
      if (typeof hostPlays === "boolean") payload.hostPlays = hostPlays;
      if (typeof mathAhead === "boolean") payload.mathAhead = mathAhead;
      return { v: 1, type: "render", payload };
    }
    case "audio:replay":
      if (data.avTags === undefined) return { v: 1, type: "audio:replay" };
      return Array.isArray(data.avTags) && data.avTags.every(isAvTag)
        ? { v: 1, type: "audio:replay", avTags: data.avTags }
        : null;
    case "audio:hostHeard":
      return isIndex(data.id) ? { v: 1, type: "audio:hostHeard", id: data.id } : null;
    case "audio:hostDone":
      return isIndex(data.id) && typeof data.played === "boolean"
        ? { v: 1, type: "audio:hostDone", id: data.id, played: data.played }
        : null;
    case "audio:stop":
    case "audio:ttsDone":
    case "focus":
      return { v: 1, type: data.type };
    default:
      return null;
  }
}

/**
 * Validates a message received by the host from the frame. Card JS can forge these too, so every
 * field is bounded and links are restricted to safe schemes.
 */
export function parseFrameMessage(data: unknown): FrameToHost | null {
  if (!isObj(data) || data.v !== PROTOCOL_VERSION) return null;
  switch (data.type) {
    case "ready":
    case "focusRefused":
    case "audio:end":
    case "audio:hostStop":
      return { v: 1, type: data.type };
    case "resize":
      return isNum(data.height) &&
        data.height >= 0 &&
        (data.answerTop === null || isNum(data.answerTop))
        ? {
            v: 1,
            type: "resize",
            height: clampExtent(data.height),
            answerTop: clampTop(data.answerTop),
          }
        : null;
    case "drawn":
      return isIndex(data.seq) &&
        isNum(data.height) &&
        data.height >= 0 &&
        (data.answerTop === null || isNum(data.answerTop))
        ? {
            v: 1,
            type: "drawn",
            seq: data.seq,
            height: clampExtent(data.height),
            answerTop: clampTop(data.answerTop),
          }
        : null;
    case "typeAnswer":
      return isStr(data.value, MAX_TYPED) && typeof data.submit === "boolean"
        ? { v: 1, type: "typeAnswer", value: data.value, submit: data.submit }
        : null;
    case "audio:start":
    case "audio:error":
      return isIndex(data.index) ? { v: 1, type: data.type, index: data.index } : null;
    case "audio:host":
      return isIndex(data.id) && isStr(data.filename, MAX_SOUND_NAME)
        ? { v: 1, type: "audio:host", id: data.id, filename: data.filename }
        : null;
    case "audio:tts":
      return isIndex(data.index) && isTts(data)
        ? {
            v: 1,
            type: "audio:tts",
            index: data.index,
            text: data.text as string,
            lang: data.lang as string,
            voices: data.voices as string[],
            speed: data.speed as number | null,
          }
        : null;
    case "link:open":
      return isStr(data.url, MAX_LINK) && isSafeExternalUrl(data.url)
        ? { v: 1, type: "link:open", url: data.url }
        : null;
    case "key": {
      const { key, code, ctrlKey, metaKey, altKey, shiftKey, repeat, at } = data;
      if (
        !isStr(key, 32) ||
        (code !== undefined && !isStr(code, 32)) ||
        typeof ctrlKey !== "boolean" ||
        typeof metaKey !== "boolean" ||
        typeof altKey !== "boolean" ||
        typeof shiftKey !== "boolean" ||
        typeof repeat !== "boolean" ||
        (at !== undefined && !(typeof at === "number" && Number.isFinite(at)))
      )
        return null;
      const msg: FrameToHost = {
        v: 1,
        type: "key",
        key,
        ctrlKey,
        metaKey,
        altKey,
        shiftKey,
        repeat,
      };
      if (code !== undefined) msg.code = code;
      if (at !== undefined) msg.at = at;
      return msg;
    }
    default:
      return null;
  }
}
