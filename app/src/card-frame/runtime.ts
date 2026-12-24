/**
 * Card frame runtime (P11.03): runs inside `<iframe sandbox="allow-scripts">` only (ADR-0006).
 * Renders `RenderPayload`s into `<body class="card cardN …"><div id="qa" dir="auto">` (ANALYSIS §14), runs card
 * scripts, wires replay buttons and the audio playlist, hosts the type-in answer, forwards link
 * clicks, tells the host when a render is drawn and reports its height. DOM-only and dependency-injected so it is testable in jsdom.
 */
import { AudioQueue, type AudioBackend } from "./audio-queue";
import { FRAME_STRINGS } from "./frame-strings";
import type { MathLoader } from "./mathjax";
import * as native from "./native";
import {
  CARD_COLOR_KEYS,
  MAX_TYPED,
  type FrameAvTag,
  type FrameToHost,
  type HostToFrame,
  type RenderPayload,
  hasMath,
  isSafeExternalUrl,
  parseHostMessage,
  sanitizeCardColors,
} from "./protocol";

/** Replay-button marker emitted by the renderer in place of an AV tag: `[anki:play:q:0]`. */
const PLAY_MARKER = /\[anki:play:([qa]):(\d+)\]/g;

export interface FrameRuntimeDeps {
  doc: Document;
  post: (msg: FrameToHost) => void;
  /** Private channel to the host for what only the user may do: real keys (F4, T1) and links. */
  postKey: (msg: FrameToHost) => void;
  /** Test seam; defaults to `event.isTrusted` (true only for real user input). */
  isTrusted?: (event: Event) => boolean;
  audio: AudioBackend;
  /** Loads MathJax for the first card with a formula (MATHJAX). */
  math?: MathLoader;
}

/**
 * The reference's body classes: `card card{ord+1}`, then isWin / isMac / isLin, then night mode
 * (theme.py body_class :163-185, reference 26.09.4 cached package, not vendored; reviewer.py:393-397; the sass
 * users ts/lib/sass/buttons.scss:8-19, base.scss:49). Our platform class stays; ios/android get none.
 */
const PLATFORM_CLASS: Partial<Record<RenderPayload["platform"], string>> = {
  mac: "isMac",
  win: "isWin",
  linux: "isLin",
};

export function classesFor(p: RenderPayload): string {
  const classes = ["card", `card${p.ord + 1}`, p.platform];
  const ref = PLATFORM_CLASS[p.platform];
  if (ref) classes.push(ref);
  if (p.theme === "dark") classes.push("nightMode", "night_mode");
  return classes.join(" ");
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/** Turns `[anki:play:…]` markers into accessible replay buttons. */
export function withReplayButtons(html: string): string {
  return html.replace(PLAY_MARKER, (_m, side: string, idx: string) => {
    const label = escapeAttr(FRAME_STRINGS.replay);
    return `<button type="button" class="replay-button soundLink" data-jade-play="${side}:${idx}" aria-label="${label}" title="${label}"><svg viewBox="0 0 24 24" aria-hidden="true" class="playImage"><circle cx="12" cy="12" r="11"/><path d="M8 5v14l11-7z" fill="currentColor"/></svg></button>`;
  });
}

/** `innerHTML` doesn't run scripts; re-create them so card JS executes in document order. */
function runScripts(root: Element, doc: Document): void {
  for (const old of Array.from(root.querySelectorAll("script"))) {
    const fresh = doc.createElement("script");
    for (const attr of Array.from(old.attributes)) fresh.setAttribute(attr.name, attr.value);
    fresh.text = old.text;
    old.replaceWith(fresh);
  }
}

type NativeKey = ReturnType<typeof native.readKey>;

/** A key that puts text in a field: a character (AltGr's too) or a dead key, not a shortcut. */
function typesText(k: NativeKey, mac: boolean): boolean {
  if (k.metaKey) return false;
  // On macOS ⌥ types characters.
  if ((k.ctrlKey || (k.altKey && !mac)) && !k.altGraph) return false;
  // One character (two code units from U+D800 up); the named keys are longer, and ASCII.
  const one = k.key.length === 1 || (k.key.length === 2 && k.key >= "\ud800");
  return one || k.key === "Dead" || k.key === "Process";
}

const linkAt = (at: unknown) => (native.closest(at, "a[href]") ?? null) as Element | null;

/**
 * A link's full address. `\href` in a formula makes an SVG link, which has only what was written
 * (MATHJAX).
 */
const addressOf = (link: Element): unknown =>
  native.linkAddress(link) ?? native.attribute(link, "href");

/** A link and the address it had when the user reached it. */
interface Chosen {
  link: Element;
  url: unknown;
}
const choose = (link: Element | null): Chosen | null => link && { link, url: addressOf(link) };

/**
 * The events of one Tab, newest first: its keydown (or the frame getting the focus), then what the
 * browser sends the element that loses it. Not an array: a card script can replace `push`.
 */
interface Step {
  event: Event;
  before: Step | null;
}

/** How long `drawn` waits for images, fonts and MathJax before giving up on them. */
const SETTLE_MS = 1500;

/** Resolves when an image has loaded or failed (a broken image is as settled as it gets). */
function imageSettled(img: HTMLImageElement): Promise<void> {
  return new Promise((resolve) => {
    img.addEventListener(
      "load",
      () => {
        resolve();
      },
      { once: true },
    );
    img.addEventListener(
      "error",
      () => {
        resolve();
      },
      { once: true },
    );
  });
}

/** Reveal fade (CARDFRAME-REVEAL): opacity only, the same under Reduce Motion. */
const REVEAL_MS = 120;
/**
 * STUDY-REVEAL-JITTER: the longest the fade waits at opacity 0, from `drawn`, for the host to grow
 * the frame to the answer's height, so an answer is never stuck hidden.
 */
const REVEAL_HOLD_MS = 300;
/** Unknown hyphenated element: wraps a bare text run during the fade; no class, id or style. */
const REVEAL_WRAPPER = "jade-reveal";

/** The nodes that appear below `#answer`: later siblings of it and of each ancestor up to `#qa`. */
function revealTargets(qa: Element, marker: Element): Node[] {
  const out: Node[] = [];
  for (let node: Element | null = marker; node && node !== qa; node = node.parentElement) {
    for (let n = node.nextSibling; n; n = n.nextSibling) {
      if (n.nodeType === 1) {
        const tag = (n as Element).tagName;
        if (tag === "SCRIPT" || tag === "STYLE" || tag === "LINK") continue;
        out.push(n);
      } else if (n.nodeType === 3 && (n.textContent ?? "").trim() !== "") out.push(n);
    }
  }
  return out;
}

/**
 * The reference's `html { font-family }` (qt/aqt/webview.py:644-675, :688-695): Segoe UI on Windows, Helvetica
 * on macOS, and on Linux the Qt app font, then sans-serif. `system-ui` is the desktop font that Qt app font
 * comes from; `sans-serif` is the reference's own fallback.
 */
export function defaultFontFamily(platform: RenderPayload["platform"]): string {
  if (platform === "win") return '"Segoe UI", sans-serif';
  if (platform === "mac") return "Helvetica, sans-serif";
  return "system-ui, sans-serif";
}

export function createFrameRuntime({
  doc,
  post,
  postKey,
  isTrusted = (e) => e.isTrusted,
  audio,
  math,
}: FrameRuntimeDeps) {
  const queue = new AudioQueue(audio, post);
  /** Tears down the running reveal fade (cancels animations, unwraps text runs). */
  let endFade: (() => void) | null = null;
  /** Lets a held reveal fade go once its render's `drawn` is out, with the drawn height. */
  let releaseFade: ((height: number) => void) | null = null;
  let current: RenderPayload | null = null;
  let lastHeight = -1;
  /** The render whose content has settled but whose `drawn` is not sent yet (no width). */
  let awaiting: RenderPayload | null = null;
  /** The playlist is to play when the card is drawn: a redraw that comes before that inherits it. */
  let autoplayDue = false;
  /** The render that waits for MathJax to load; what was on screen stays there meanwhile. */
  let waiting: RenderPayload | null = null;
  /** The box just took focus: a key still held from the previous card must not type into it. */
  let heldKey = false;
  /**
   * The question's type-in box has the keyboard (K1): the app gave it the focus, or the user clicked
   * or typed in it. Then what the user types goes there, wherever the focus is: a script can move
   * it, and WebKit gives it to no box in a frame the user has not acted in. It ends when the user
   * clicks elsewhere or presses Tab, and with the question.
   */
  let boxOwnsKeys = false;
  /**
   * STUDY-WIRE B: a click the browser makes from a key (↩ on a focused link) is as trusted as a
   * mouse click, and a card script can move the focus. So after a key only `chosen`, the link the
   * user tabbed to or clicked, may open, and only at the address it had then. Any later move of
   * the focus and any render end that.
   */
  let byKey = false;
  let chosen: Chosen | null = null;
  /** The Tab under way, until it has moved the focus. */
  let tab: Step | null = null;
  /** That Tab began in the app, so its own keydown was never seen here. */
  let fromApp = false;
  /** What had the focus in here when such a Tab came in. */
  let activeBefore: unknown = null;
  /** Where it landed: `chosen` once the keyup shows that it was a Tab. */
  let entering: Chosen | null = null;
  const isChosen = (link: Element) => chosen?.link === link && chosen.url === addressOf(link);

  // Before the note's CSS, so the note wins (stdHtml puts user stylesheets after the standard one, :722-725).
  const defaultFont = doc.createElement("style");
  defaultFont.id = "jade-default-font";
  doc.head.appendChild(defaultFont);
  const style = doc.createElement("style");
  style.id = "jade-notetype-css";
  doc.head.appendChild(style);
  const base = doc.createElement("base");
  doc.head.prepend(base);
  const qa = doc.createElement("div");
  qa.id = "qa";
  qa.dir = "auto"; // the reference reviewer (tools/parity, qt/aqt/reviewer.py:338)
  doc.body.appendChild(qa);

  /** A table or code line that runs past the card's edge, where it would be cut off, scrolls instead. */
  function scrollWide(): void {
    // A right-to-left card overflows to the left, which only the element with that direction counts.
    if ([doc.body, qa].every((el) => el.scrollWidth <= el.clientWidth)) return;
    const card = doc.body.getBoundingClientRect();
    const range = doc.createRange();
    for (const el of Array.from(qa.querySelectorAll<HTMLElement>("table, pre"))) {
      if (el.parentElement?.closest("[data-jade-scroll]")) continue;
      range.selectNodeContents(el);
      const { left, right, width } = range.getBoundingClientRect();
      // No width: hidden, and `[data-jade-scroll]` would show it.
      if (width === 0 || (left >= card.left && right <= card.right)) continue;
      el.dataset["jadeScroll"] = "";
      el.tabIndex = 0; // the keyboard can scroll it
    }
  }

  /** The content size, or null while the frame has no width (hidden, collapsed, dragged shut). */
  function measure(): { height: number; answerTop: number | null } | null {
    // At zero width every word wraps: the height would be nonsense and stretch the host's stage.
    if ((doc.defaultView?.innerWidth ?? 1) < 1) return null;
    scrollWide();
    // The body's margins (20 px in frame.html, as in the reference reviewer) are part of the frame's height. Not
    // `documentElement.scrollHeight`: that never drops below the viewport, so a card could not shrink.
    const margins = doc.defaultView?.getComputedStyle(doc.body);
    const px = (v: string | undefined) => Number.parseFloat(v ?? "") || 0;
    const height = Math.ceil(
      doc.body.scrollHeight + px(margins?.marginTop) + px(margins?.marginBottom),
    );
    const marker = current?.side === "answer" ? doc.getElementById("answer") : null;
    const answerTop = marker
      ? marker.getBoundingClientRect().top + (doc.defaultView?.scrollY ?? 0)
      : null;
    return { height, answerTop };
  }

  /**
   * Called when the body's size may have changed. The first call after a render settles sends
   * `drawn` (with the size); later calls send `resize` when the height changed.
   */
  function reportSize(): void {
    const size = measure();
    if (!size) return;
    if (awaiting) {
      const p = awaiting;
      awaiting = null;
      lastHeight = size.height;
      post({ v: 1, type: "drawn", seq: p.seq, ...size });
      releaseFade?.(size.height);
      if (autoplayDue && p.avTags.length > 0) queue.play(p.avTags);
      autoplayDue = false;
      if (p.mathAhead) void math?.load();
      return;
    }
    if (size.height === lastHeight) return;
    lastHeight = size.height;
    post({ v: 1, type: "resize", ...size });
  }

  function itemFor(ref: string): FrameAvTag | undefined {
    const [, idx] = ref.split(":");
    return current?.avTags[Number(idx)];
  }

  /**
   * Fades in what `#answer` introduces. Created in the render task, so no frame shows it unfaded.
   * STUDY-REVEAL-JITTER: the frame draws the answer before the host has grown it to the answer's
   * height. The fade waits at its start (opacity 0) until the render has settled (images, fonts,
   * MathJax: the moment `drawn` goes out) and the frame's own viewport fits that drawn height
   * (checked then and on each `resize`), so no frame shows the answer cut off. Same under Reduce
   * Motion (§5.3). With nothing to wait for, `drawn` goes out in the render task.
   */
  function startReveal(): void {
    const marker = doc.getElementById("answer");
    if (!marker || !qa.contains(marker) || typeof marker.animate !== "function") return;
    const wrappers: Element[] = [];
    const animations: Animation[] = [];
    for (const node of revealTargets(qa, marker)) {
      let el: Element;
      if (node.nodeType === 3) {
        el = doc.createElement(REVEAL_WRAPPER);
        node.parentNode?.insertBefore(el, node);
        el.appendChild(node);
        wrappers.push(el);
      } else el = node as Element;
      // One keyframe at offset 0: from opacity 0 to the element's own. Without `offset` a lone
      // keyframe sits at offset 1 (Web Animations "compute missing keyframe offsets"): a fade OUT
      // from 1 to 0, then a snap back to 1 (STUDY-REVEAL-JITTER, seen in WebKit and Chromium).
      animations.push(
        el.animate([{ opacity: 0, offset: 0 }], {
          duration: REVEAL_MS,
          easing: "ease-out",
          fill: "backwards",
        }),
      );
    }
    if (animations.length === 0) return;
    const win = doc.defaultView;
    let holdTimer = 0;
    let ceilingTimer = 0;
    let drawnHeight = Infinity;
    const play = () => {
      releaseFade = null;
      win?.removeEventListener("resize", onResize);
      win?.clearTimeout(holdTimer);
      win?.clearTimeout(ceilingTimer);
      // Card JS may have finished or cancelled one: replaying it would count it twice.
      for (const a of animations) if (a.playState === "paused") a.play();
    };
    // 1 px for zoom and device-pixel rounding between the drawn height and the frame's viewport.
    const fits = () => (win?.innerHeight ?? Infinity) + 1 >= drawnHeight;
    function onResize() {
      if (fits()) play();
    }
    for (const a of animations) a.pause();
    // A render that never sends `drawn` (no width when it settles) must not hide the answer for
    // good: the longest settle plus the longest hold, counted from the reveal.
    if (win) ceilingTimer = win.setTimeout(play, SETTLE_MS + REVEAL_HOLD_MS);
    releaseFade = (height: number) => {
      releaseFade = null;
      drawnHeight = height;
      if (!win || fits()) {
        play();
        return;
      }
      win.addEventListener("resize", onResize);
      holdTimer = win.setTimeout(play, REVEAL_HOLD_MS);
    };
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      endFade = null;
      releaseFade = null;
      win?.removeEventListener("resize", onResize);
      win?.clearTimeout(holdTimer);
      win?.clearTimeout(ceilingTimer);
      for (const a of animations) {
        a.onfinish = null;
        a.oncancel = null;
        a.cancel();
      }
      for (const w of wrappers) {
        while (w.firstChild) w.parentNode?.insertBefore(w.firstChild, w);
        w.remove();
      }
    };
    endFade = end;
    let pending = animations.length;
    for (const a of animations) {
      const one = () => {
        if (--pending <= 0) end();
      };
      a.onfinish = one;
      a.oncancel = one;
    }
  }

  /** The question's type-in box (core writes `<input id="typeans">`), or null. */
  function typeBox(): HTMLInputElement | null {
    return current?.side === "question"
      ? qa.querySelector<HTMLInputElement>("input#typeans")
      : null;
  }

  /**
   * Typesets the formulas in the render task, so no frame shows their source. Returns a promise only
   * when a formula needs an asynchronous step (the first `\require{physics}`).
   */
  function typeset(): Promise<unknown> | undefined {
    const mj = math?.api();
    if (!mj) return undefined;
    // A formula wider than the card scrolls (frame.html); WebKit gives a scroller no tab stop.
    const reachable = () => {
      for (const el of qa.querySelectorAll<HTMLElement>('mjx-container[display="true"]'))
        if (el.scrollWidth > el.clientWidth) el.tabIndex = 0;
    };
    const clear = () => {
      mj.typesetClear();
      mj.texReset();
    };
    clear();
    try {
      mj.typeset([qa]);
      reachable();
      return undefined;
    } catch {
      clear();
      return mj.typesetPromise([qa]).then(reachable, () => undefined);
    }
  }

  function render(next: RenderPayload): void {
    let p = next;
    // STUDY-CARD-THEME: a redraw of the same card keeps the playlist (sound and the TTS handshake).
    if (!next.lookOnly && !next.keepAudio) {
      queue.stop();
      autoplayDue = next.autoplay;
    }
    if (waiting) {
      // It replaces a render that was never drawn, so it is a new card or side if that one was.
      p = {
        ...next,
        lookOnly: (next.lookOnly ?? false) && (waiting.lookOnly ?? false),
        keepTyped: (next.keepTyped ?? false) && (waiting.keepTyped ?? false),
      };
      waiting = null;
    }
    if (!math || math.api() || !hasMath(p.html)) {
      draw(p);
      return;
    }
    awaiting = null;
    waiting = p;
    void math.load().then(() => {
      if (waiting !== p) return;
      waiting = null;
      draw(p);
    });
  }

  function draw(p: RenderPayload): void {
    chosen = entering = tab = null;
    const oldBox = typeBox();
    const oldSide = current?.side;
    const typed = oldBox && {
      value: oldBox.value,
      start: oldBox.selectionStart,
      end: oldBox.selectionEnd,
      focused: doc.activeElement === oldBox,
    };
    endFade?.();
    const reveal = current?.side === "question" && p.side === "answer";
    current = p;
    awaiting = null;
    base.href = p.mediaBase;
    defaultFont.textContent = `html { font-family: ${defaultFontFamily(p.platform)}; }`;
    style.textContent = p.css;
    // `.card` goes on <body> only, as the reference reviewer (tools/parity, ts/reviewer/index.ts:238-241;
    // qt/aqt/reviewer.py:393-397): on #qa as well, a note's padding and max-width applied twice
    // (CARD-QA-CLASS). `night-mode` on <html> as qt/aqt/webview.py:738-752, :1005-1006.
    doc.body.className = classesFor(p);
    doc.documentElement.classList.toggle("night-mode", p.theme === "dark");
    // Match the app's scheme: Chromium/WebKit paint an iframe opaque (white) when its colour
    // scheme differs from the embedder's, and system colours (CanvasText) follow it.
    doc.documentElement.style.colorScheme = p.theme;
    // STUDY-CARD-THEME: the app's colours for the built-in note types, inherited by `.card` on
    // <body>. Validated again here; without them the note type CSS's own fallbacks apply.
    const colors = sanitizeCardColors(p.colors);
    for (const k of CARD_COLOR_KEYS) {
      if (colors) doc.documentElement.style.setProperty(`--jade-card-${k}`, colors[k]);
      else doc.documentElement.style.removeProperty(`--jade-card-${k}`);
    }
    qa.style.setProperty("zoom", String(p.fontScale));
    qa.innerHTML = withReplayButtons(p.html);
    const box = typeBox();
    // Kept while one question replaces another (the card was edited): the user is still typing.
    boxOwnsKeys &&= oldSide === "question" && box !== null;
    if (box) {
      if (!box.labels?.length && !box.hasAttribute("aria-label"))
        box.setAttribute("aria-label", FRAME_STRINGS.typeBox);
      if (typed && p.keepTyped) {
        // Before the card's scripts, which may read it.
        box.value = typed.value;
        // A deck script may have given the box a type with no caret (`number`).
        if (typed.start !== null) box.setSelectionRange(typed.start, typed.end);
      } else if (typed?.value) post({ v: 1, type: "typeAnswer", value: "", submit: false });
      if (typed?.focused) box.focus({ preventScroll: true });
    }
    runScripts(qa, doc);
    const typesetting = hasMath(p.html) ? typeset() : undefined;
    if (reveal) startReveal();
    const settle = () => {
      // A newer render replaced this one while it was settling: it acks for itself.
      if (current !== p || waiting) return;
      awaiting = p;
      reportSize();
    };
    // Reading the height lays the card out, which starts its font and image loads.
    doc.body.getBoundingClientRect();
    const images = Array.from(qa.getElementsByTagName("img")).filter((img) => !img.complete);
    const fonts = (doc as Partial<Pick<Document, "fonts">>).fonts;
    const waits: Promise<unknown>[] = images.map(imageSettled);
    if (fonts?.status === "loading") waits.push(fonts.ready);
    if (typesetting) waits.push(typesetting);
    if (waits.length === 0) {
      settle();
      return;
    }
    // A card with an image that never answers must still appear: its size follows via `resize`.
    const win = doc.defaultView;
    let timer = 0;
    const giveUp = new Promise<void>((resolve) => {
      timer = (win ?? window).setTimeout(resolve, SETTLE_MS);
    });
    void Promise.race([Promise.all(waits), giveUp]).then(() => {
      (win ?? window).clearTimeout(timer);
      settle();
    });
  }

  /** What the browser does for `#fragment`: an id, then a name, then the top for "" and "top". */
  function scrollToFragment(fragment: string): void {
    let decoded = fragment;
    try {
      decoded = decodeURIComponent(fragment);
    } catch {
      // Not percent-encoded ("100%"): the raw text is the name.
    }
    const target = decoded
      ? (doc.getElementById(decoded) ?? doc.getElementsByName(decoded)[0])
      : undefined;
    if (target) target.scrollIntoView();
    else if (decoded === "" || decoded.toLowerCase() === "top") doc.defaultView?.scrollTo(0, 0);
  }

  function onClick(event: MouseEvent): void {
    const target = native.eventTarget(event);
    const play = native.closest(target, "[data-jade-play]") as HTMLElement | null | undefined;
    if (play) {
      native.preventDefault(event);
      const item = itemFor(play.dataset["jadePlay"] ?? "");
      if (item) queue.play([item]);
      return;
    }
    const link = linkAt(target);
    // This listener is on the document, after the card's own handlers: one that cancelled the
    // click keeps it (CARD-MEDIA-BASE).
    if (!link || native.isPrevented(event)) return;
    native.preventDefault(event);
    const byUser = isTrusted(event) && (!byKey || isChosen(link));
    if (byUser) chosen = choose(link);
    const written = native.attribute(link, "href");
    const href = typeof written === "string" ? written : "";
    if (href.startsWith("#")) {
      // `<base>` makes `#x` a URL in the media folder, so the browser would leave the card.
      scrollToFragment(href.slice(1));
      return;
    }
    // Never on the window channel, which a card script can post on.
    const url = addressOf(link);
    if (byUser && typeof url === "string" && isSafeExternalUrl(url))
      postKey({ v: 1, type: "link:open", url });
  }

  /** `el` is the type-in box: read natively, as a card script may redefine everything else (T1). */
  const isTypeBox = (el: unknown): boolean =>
    native.localName(el) === "input" && native.elementId(el) === "typeans";

  /**
   * The answer: the text of the first type-in box, whichever box was `used`, as in the reference
   * (ts/reviewer/index.ts:213); the comparison is with the first field.
   */
  const answerText = (used: unknown): string =>
    native.inputText(native.findIn(qa, "input#typeans") ?? used, MAX_TYPED);

  /** Sends the answer; only for a real ↩, on the private channel (T1). */
  function submit(box: unknown): void {
    postKey({ v: 1, type: "typeAnswer", value: answerText(box), submit: true });
  }

  /**
   * Which of the app's keys that work even in the type-answer box this is: Mod+B (Browse), Mod+F
   * (Find), a flag's (Mod+1 to Mod+7) or a bare F5 (Replay Audio). Letters as in the app's
   * `eventKey` (platform/shortcuts.ts), which the frame may not import: a Latin letter counts as
   * itself, anything else by its place on the keyboard. The host decides again what a key may do
   * (`frameActionForKey`). Comparisons only: a card script may have replaced the methods of strings
   * and regular expressions (T1).
   */
  function appChord(k: NativeKey): "B" | "F" | "F5" | "flag" | null {
    const mac = current?.platform === "mac";
    const mod = mac ? k.metaKey : k.ctrlKey;
    const other = mac ? k.ctrlKey : k.metaKey;
    if (other || k.altKey || k.shiftKey || k.composing) return null;
    if (!mod) return k.key === "F5" ? "F5" : null;
    const latin =
      k.key.length === 1 && ((k.key >= "a" && k.key <= "z") || (k.key >= "A" && k.key <= "Z"));
    const is = (lower: string, upper: string, code: string) =>
      latin ? k.key === lower || k.key === upper : k.code === code;
    if (is("b", "B", "KeyB")) return "B";
    if (is("f", "F", "KeyF")) return "F";
    if (latin) return null;
    // The digit typed, or its place in the row; never the numpad's place (End without Num Lock).
    const typed = k.key.length === 1 && k.key >= "1" && k.key <= "7";
    const placed = k.code.length === 6 && k.code >= "Digit1" && k.code <= "Digit7";
    return typed || placed ? "flag" : null;
  }

  /**
   * A key pressed outside the type-in box while the box has the keyboard (K1): true when it is the
   * box's, or a button's, and so not the reviewer's. `on`: the element it was pressed on.
   */
  function keyForBox(event: KeyboardEvent, k: NativeKey, on: unknown): boolean {
    const text = typesText(k, current?.platform === "mac");
    if (!text && k.key !== "Enter") return false;
    // The browser presses a focused button itself.
    const presses = k.key === " " || k.key === "Enter";
    if (presses && (on === "button" || on === "summary")) return true;
    // Null when a script has taken the box out: then the text has nowhere to go.
    const box = native.findIn(qa, "input#typeans") ?? null;
    if (k.repeat && (heldKey || !text)) native.preventDefault(event);
    else if (text) {
      // Focused before the key's own default action, so the browser types it into the box.
      heldKey = false;
      if (box) native.focusElement(box, { preventScroll: true });
    } else if (box) submit(box);
    else return false;
    return true;
  }

  // T1: everything here is read through ./native.ts. Keep it so: a card script can replace any
  // built-in looked up on the page, and what is sent on `postKey` acts on the app.
  function onKey(event: KeyboardEvent): void {
    const target = native.innerTarget(event);
    const k = native.readKey(event);
    const name = native.localName(target);
    const editable =
      name === "input" ||
      name === "textarea" ||
      name === "select" ||
      native.isContentEditable(target) === true;
    const chord = appChord(k);
    if (!editable || (chord !== null && isTypeBox(target))) {
      // F4: scripted `dispatchEvent` keys are never forwarded; only real input reaches the host.
      if (!isTrusted(event)) return;
      const link = k.key === "Enter" ? linkAt(native.eventTarget(event)) : null;
      if (link) {
        // ↩ on the user's own link opens it (once), and is not also a reveal or a grade. On a link
        // a script focused it is an ordinary ↩.
        const own = isChosen(link);
        if (!own || k.repeat) native.preventDefault(event);
        if (own) return;
      }
      if (boxOwnsKeys && current?.side === "question" && keyForBox(event, k, name)) return;
      // Unless the page takes the key, WebView2 opens its own Find bar on Ctrl+F, and a browser
      // reloads on F5 (KEYS-GUARD).
      if (chord === "F" || chord === "F5") native.preventDefault(event);
      postKey({
        v: 1,
        type: "key",
        key: k.key,
        code: k.code,
        ctrlKey: k.ctrlKey,
        metaKey: k.metaKey,
        altKey: k.altKey,
        shiftKey: k.shiftKey,
        repeat: k.repeat,
        at: native.happenedAt(event),
      });
      return;
    }
    // The Enter that accepts an input method's text is not an answer.
    if (!isTypeBox(target)) return;
    if (k.key !== "Tab" && isTrusted(event)) boxOwnsKeys = current?.side === "question";
    if (k.composing) return;
    if (k.repeat && (heldKey || k.key === "Enter")) {
      native.preventDefault(event);
      return;
    }
    heldKey = false;
    if (k.key === "Enter") {
      native.preventDefault(event);
      if (isTrusted(event)) submit(target);
    }
  }

  function onInput(event: Event): void {
    const target = native.eventTarget(event);
    if (!isTypeBox(target)) return;
    post({ v: 1, type: "typeAnswer", value: answerText(target), submit: false });
  }

  // On the window, capturing, and added before any card script runs: no handler of a card's can
  // stop these from seeing an event first.
  const win = doc.defaultView;
  const later = win?.setTimeout.bind(win);
  /** The event is the window's own: at a listener on the window, its phase is AT_TARGET. */
  const atWindow = (event: Event) => native.eventPhase(event) === 2;
  /** Waits for the focus that the browser moves next, in this same task. */
  const awaitTab = (event: Event) => {
    const first: Step = { event, before: null };
    tab = first;
    entering = null;
    later?.(() => {
      let s = tab;
      while (s?.before) s = s.before;
      if (s === first) tab = null;
    }, 0);
  };
  /**
   * The browser moves the focus between events, never inside one: during the Tab's own events only
   * a script's focus() can. A cancelled Tab moves nothing.
   */
  const movedByBrowser = (): boolean => {
    for (let s = tab; s; s = s.before)
      if (!isTrusted(s.event) || native.eventPhase(s.event) !== 0 || native.isPrevented(s.event))
        return false;
    return tab !== null;
  };
  const onPointer = (event: Event) => {
    if (!isTrusted(event)) return;
    byKey = false;
    tab = null;
    boxOwnsKeys = current?.side === "question" && isTypeBox(native.innerTarget(event));
  };
  const onAnyKey = (event: KeyboardEvent) => {
    if (!isTrusted(event)) return;
    byKey = true;
    tab = null;
    if (native.readKey(event).key !== "Tab") return;
    boxOwnsKeys = false;
    fromApp = false;
    awaitTab(event);
  };
  /** A button is pressed on these; its keydown may have gone to a frame inside the card. */
  const onKeyPress = (event: Event) => {
    if (isTrusted(event)) byKey = true;
  };
  const onKeyUp = (event: KeyboardEvent) => {
    onKeyPress(event);
    // The keyup, because a Tab pressed in the app is let go in here.
    if (!isTrusted(event) || native.readKey(event).key !== "Tab" || !entering) return;
    chosen = entering;
    entering = null;
  };
  const onFocus = (event: Event) => {
    if (!isTrusted(event)) return;
    const target = native.eventTarget(event);
    if (atWindow(event)) {
      chosen = null;
      fromApp = true;
      activeBefore = native.activeElement(doc);
      awaitTab(event);
      return;
    }
    // What had the focus all along (the window came back) is not where a Tab went.
    const real = movedByBrowser() && !(fromApp && target === activeBefore);
    const at = real ? choose(linkAt(target)) : null;
    tab = null;
    chosen = fromApp ? null : at;
    entering = fromApp ? at : null;
  };
  /** `change`, `blur` and `focusout` on the element that had the focus come before the new one's. */
  const onChange = (event: Event) => {
    if (tab && isTrusted(event)) tab = { event, before: tab };
  };
  const onLeave = (event: Event) => {
    if (!isTrusted(event)) return;
    chosen = entering = null;
    onChange(event);
    if (atWindow(event)) tab = null;
  };
  win?.addEventListener("pointerdown", onPointer, true);
  win?.addEventListener("keydown", onAnyKey, true);
  win?.addEventListener("keypress", onKeyPress, true);
  win?.addEventListener("keyup", onKeyUp, true);
  win?.addEventListener("focus", onFocus, true);
  win?.addEventListener("change", onChange, true);
  win?.addEventListener("blur", onLeave, true);
  win?.addEventListener("focusout", onLeave, true);
  doc.addEventListener("click", onClick);
  doc.addEventListener("keydown", onKey);
  doc.addEventListener("input", onInput);

  return {
    /** Feed every `message` event whose source is the parent window here. */
    receive(data: unknown): void {
      const msg: HostToFrame | null = parseHostMessage(data);
      if (!msg) return;
      switch (msg.type) {
        case "render":
          queue.hostPlays = msg.payload.hostPlays === true;
          render(msg.payload);
          break;
        case "audio:replay":
          if (current) queue.play(msg.avTags ?? current.avTags);
          break;
        case "audio:stop":
          queue.stop();
          autoplayDue = false;
          break;
        case "audio:ttsDone":
          queue.ttsDone();
          break;
        case "audio:hostHeard":
          queue.hostHeard(msg.id);
          break;
        case "audio:hostDone":
          queue.hostDone(msg.id, msg.played);
          break;
        case "focus": {
          const box = typeBox();
          if (!box) break;
          heldKey = true;
          boxOwnsKeys = true;
          native.focusElement(box, { preventScroll: true });
          // Without the focus the box has no input method, so no composed text and no dead keys.
          if (native.activeElement(doc) !== box) post({ v: 1, type: "focusRefused" });
          break;
        }
      }
    },
    reportSize,
  };
}
