/**
 * Card frame runtime (P11.03): runs inside `<iframe sandbox="allow-scripts">` only (ADR-0006).
 * Renders `RenderPayload`s into `<body class="card cardN …"><div id="qa" dir="auto">` (ANALYSIS §14), runs card
 * scripts, wires replay buttons and the audio playlist, hosts the type-in answer, forwards link
 * clicks, tells the host when a render is drawn and reports its height. DOM-only and dependency-injected so it is testable in jsdom.
 */
import { AudioQueue, type AudioBackend } from "./audio-queue";
import { FRAME_STRINGS } from "./frame-strings";
import * as native from "./native";
import {
  CARD_COLOR_KEYS,
  MAX_TYPED,
  type FrameAvTag,
  type FrameToHost,
  type HostToFrame,
  type RenderPayload,
  isSafeExternalUrl,
  parseHostMessage,
  sanitizeCardColors,
} from "./protocol";

/** Replay-button marker emitted by the renderer in place of an AV tag: `[anki:play:q:0]`. */
const PLAY_MARKER = /\[anki:play:([qa]):(\d+)\]/g;

/** Minimal MathJax 3 surface; MathJax is loaded into the frame when bundled (see report). */
export interface MathJaxLike {
  typesetPromise?: (elements?: Element[]) => Promise<unknown>;
  typesetClear?: (elements?: Element[]) => void;
}

export interface FrameRuntimeDeps {
  doc: Document;
  post: (msg: FrameToHost) => void;
  /** Private channel to the host used only for real key presses (F4, T1); `post` is forgeable. */
  postKey: (msg: FrameToHost) => void;
  /** Test seam; defaults to `event.isTrusted` (true only for real user input). */
  isTrusted?: (event: Event) => boolean;
  audio: AudioBackend;
  mathJax?: () => MathJaxLike | undefined;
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
    return `<button type="button" class="replay-button soundLink" data-jade-play="${side}:${idx}" aria-label="${label}" title="${label}"><svg viewBox="0 0 24 24" aria-hidden="true" class="playImage"><path d="M8 5v14l11-7z" fill="currentColor"/></svg></button>`;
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
  if (k.repeat || k.metaKey) return false;
  // On macOS ⌥ types characters.
  if ((k.ctrlKey || (k.altKey && !mac)) && !k.altGraph) return false;
  // One character (two code units from U+D800 up); the named keys are longer, and ASCII.
  const one = k.key.length === 1 || (k.key.length === 2 && k.key >= "\ud800");
  return one || k.key === "Dead" || k.key === "Process";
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
  mathJax,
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
  /** The box just took focus: a key still held from the previous card must not type into it. */
  let heldKey = false;
  /** The box was to have the focus but the browser refused: the next typing key takes it there. */
  let refused = false;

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

  /** The content size, or null while the frame has no width (hidden, collapsed, dragged shut). */
  function measure(): { height: number; answerTop: number | null } | null {
    // At zero width every word wraps: the height would be nonsense and stretch the host's stage.
    if ((doc.defaultView?.innerWidth ?? 1) < 1) return null;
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
      if (p.autoplay && !p.lookOnly && p.avTags.length > 0) queue.play(p.avTags);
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

  function render(p: RenderPayload): void {
    const oldBox = typeBox();
    if (!p.keepTyped) refused = false;
    const typed = oldBox && {
      value: oldBox.value,
      start: oldBox.selectionStart,
      end: oldBox.selectionEnd,
      focused: doc.activeElement === oldBox,
    };
    // STUDY-CARD-THEME: a look-only render keeps the playlist (sound and the TTS handshake).
    if (!p.lookOnly) queue.stop();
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
    const mj = mathJax?.();
    mj?.typesetClear?.([qa]);
    qa.innerHTML = withReplayButtons(p.html);
    const box = typeBox();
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
    if (reveal) startReveal();
    const settle = () => {
      // A newer render replaced this one while it was settling: it acks for itself.
      if (current !== p) return;
      awaiting = p;
      reportSize();
    };
    // Reading the height lays the card out, which starts its font and image loads.
    doc.body.getBoundingClientRect();
    const images = Array.from(qa.getElementsByTagName("img")).filter((img) => !img.complete);
    const fonts = (doc as Partial<Pick<Document, "fonts">>).fonts;
    const waits: Promise<unknown>[] = images.map(imageSettled);
    if (fonts?.status === "loading") waits.push(fonts.ready);
    if (mj?.typesetPromise) waits.push(mj.typesetPromise([qa]).catch(() => undefined));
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
    const target = event.target instanceof Element ? event.target : null;
    const play = target?.closest<HTMLElement>("[data-jade-play]");
    if (play) {
      event.preventDefault();
      const item = itemFor(play.dataset["jadePlay"] ?? "");
      if (item) queue.play([item]);
      return;
    }
    const link = target?.closest<HTMLAnchorElement>("a[href]");
    if (!link) return;
    const href = link.getAttribute("href") ?? "";
    if (href.startsWith("#")) {
      // `<base>` makes `#x` a URL in the media folder, so the browser would leave the card. This
      // listener is on the document, after the card's own handlers: one that cancelled the click
      // keeps it (CARD-MEDIA-BASE).
      if (event.defaultPrevented) return;
      event.preventDefault();
      scrollToFragment(href.slice(1));
      return;
    }
    event.preventDefault();
    if (isSafeExternalUrl(link.href)) post({ v: 1, type: "link:open", url: link.href });
  }

  /** `el` is the type-in box: read natively, as a card script may redefine everything else (T1). */
  const isTypeBox = (el: unknown): boolean =>
    native.localName(el) === "input" && native.elementId(el) === "typeans";

  /** Sends what is in the box as the answer; only for a real ↩, on the private channel (T1). */
  function submit(box: unknown): void {
    postKey({ v: 1, type: "typeAnswer", value: native.inputText(box, MAX_TYPED), submit: true });
  }

  /**
   * Which of the app's two chords that work even in the type-answer box this is: Mod+B (Browse) or
   * Mod+F (Find). Letters as in the app's `eventKey` (platform/shortcuts.ts), which the frame may
   * not import: a Latin letter counts as itself, anything else by its place on the keyboard. The
   * host decides again what a key may do (`frameActionForKey`). Comparisons only: a card script may
   * have replaced the methods of strings and regular expressions (T1).
   */
  function appChord(k: NativeKey): "B" | "F" | null {
    const mac = current?.platform === "mac";
    const mod = mac ? k.metaKey : k.ctrlKey;
    const other = mac ? k.ctrlKey : k.metaKey;
    if (!mod || other || k.altKey || k.shiftKey || k.composing) return null;
    const latin =
      k.key.length === 1 && ((k.key >= "a" && k.key <= "z") || (k.key >= "A" && k.key <= "Z"));
    const is = (lower: string, upper: string, code: string) =>
      latin ? k.key === lower || k.key === upper : k.code === code;
    return is("b", "B", "KeyB") ? "B" : is("f", "F", "KeyF") ? "F" : null;
  }

  // T1: everything here is read through ./native.ts. Keep it so: a card script can replace any
  // built-in looked up on the page, and what is sent on `postKey` acts on the app.
  function onKey(event: KeyboardEvent): void {
    const target = native.eventTarget(event);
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
      const idle = refused && native.activeElement(doc) === native.bodyOf(doc);
      const box = idle && current?.side === "question" ? native.findIn(qa, "input#typeans") : null;
      if (box && typesText(k, current?.platform === "mac")) {
        // Focused before the key's own default action, so the browser types it into the box.
        refused = false;
        heldKey = false;
        native.focusElement(box, { preventScroll: true });
        return;
      }
      if (box && k.key === "Enter" && !k.repeat) {
        submit(box);
        return;
      }
      // WebView2 opens its own Find bar on Ctrl+F unless the page takes the key (KEYS-GUARD).
      if (chord === "F") native.preventDefault(event);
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
      });
      return;
    }
    // The Enter that accepts an input method's text is not an answer.
    if (!isTypeBox(target) || k.composing) return;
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
    post({ v: 1, type: "typeAnswer", value: native.inputText(target, MAX_TYPED), submit: false });
  }

  doc.addEventListener("click", onClick);
  doc.addEventListener("pointerdown", () => {
    refused = false;
  });
  doc.addEventListener("keydown", onKey);
  doc.addEventListener("input", onInput);

  return {
    /** Feed every `message` event whose source is the parent window here. */
    receive(data: unknown): void {
      const msg: HostToFrame | null = parseHostMessage(data);
      if (!msg) return;
      switch (msg.type) {
        case "render":
          render(msg.payload);
          break;
        case "audio:replay":
          if (current) queue.play(current.avTags);
          break;
        case "audio:stop":
          queue.stop();
          break;
        case "audio:ttsDone":
          queue.ttsDone();
          break;
        case "focus": {
          const box = typeBox();
          if (!box) break;
          heldKey = true;
          box.focus({ preventScroll: true });
          // WebKit does not let a script focus anything in a frame the user has not acted in.
          refused = doc.activeElement !== box;
          break;
        }
      }
    },
    reportSize,
  };
}
