/**
 * Host side of the card sandbox (ADR-0006, ARCHITECTURE §6). Renders a `RenderedCard` side into
 * `<iframe sandbox="allow-scripts">` (no `allow-same-origin`), sizes itself to the frame's reported
 * height and surfaces type-in, audio and link events. Card HTML never touches the app DOM.
 */
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import { t } from "../i18n/ns/study";
import type { AvTag, CardId, EmptyCard, RenderedCard } from "../ipc/bindings";
import { FRAME_STRINGS } from "./frame-strings";
import {
  CARD_COLOR_KEYS,
  type CardColors,
  type CardPlatform,
  type CardSide,
  type CardTheme,
  type FrameAvTag,
  type FrameKey,
  type FrameToHost,
  type HostToFrame,
  type RenderPayload,
  hasMath,
  hasTypeBox,
  parseFrameMessage,
  sanitizeCardColors,
} from "./protocol";
import { detectPlatform } from "../design/theme/system";
import { useOptionalAppearance } from "../design/theme/ThemeProvider";
import { cardFrameUrl, mediaBase as defaultMediaBase } from "../platform/protocols";
import { createHostSound } from "./host-sound";
import { createWebSpeechTts, type TtsEngine } from "./tts";
import { inUserGesture, onceBack } from "./user-gesture";

let sharedTts: TtsEngine | null = null;
/** The app-wide Web Speech engine (one voice at a time across frames). */
export function defaultTts(): TtsEngine {
  sharedTts ??= createWebSpeechTts();
  return sharedTts;
}

/**
 * Where the frame document and media live (P09.04, ADR-0006): the CSP-protected `jade-card`
 * protocol and `jade-media` in Tauri builds (scheme or `http://<scheme>.frame.localhost/` form per
 * webview), the Vite paths in the dev server and tests.
 */
export { cardFrameUrl, mediaBase as defaultMediaBase } from "../platform/protocols";

/** Sandbox flags: scripts only. Never add `allow-same-origin` (it would void the sandbox). */
export const CARD_SANDBOX = "allow-scripts";

export function toFrameAvTags(tags: readonly AvTag[]): FrameAvTag[] {
  return tags.map((t) =>
    t.sound
      ? { kind: "sound", filename: t.sound.filename }
      : {
          kind: "tts",
          text: t.tts.text,
          lang: t.tts.lang,
          voices: t.tts.voices,
          speed: t.tts.speed,
        },
  );
}

/**
 * Inline style of the empty-card block. The card frame has no app tokens and app/src allows no raw
 * colours or px, so it is sized in em and tinted from the card's own text colour (works on light
 * and dark cards alike).
 */
const EMPTY_STYLE =
  "display:inline-block;max-width:36em;margin:1em auto;padding:.75em 1em;" +
  "border:thin solid color-mix(in srgb,currentColor 35%,transparent);border-radius:.625em;" +
  "background:color-mix(in srgb,currentColor 6%,transparent);" +
  "font:.9375em/1.45 system-ui,sans-serif;text-align:left";

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c] ?? c);

/**
 * Why the card shows nothing, appended to the question and as the whole answer, like the
 * reference renderer (rslib template.rs:623-647). Its "More info" link is left out
 * (A-SCOPE-NONCOMMERCIAL item 2); the hint line stands in for it.
 */
function emptyCardHtml(empty: EmptyCard): string {
  const reason =
    empty === "emptyFront"
      ? t("study.emptyCard.front")
      : t("study.emptyCard.cloze", { number: empty.missingCloze.number });
  return (
    `<div class="empty-card" role="note" style="${EMPTY_STYLE}">` +
    `${escapeHtml(reason)}<br>${escapeHtml(t("study.emptyCard.hint"))}</div>`
  );
}

/** The app token each card colour follows (STUDY-CARD-THEME; card on `--bg-content`, no seam). */
const CARD_COLOR_TOKENS: Record<keyof CardColors, string> = {
  fg: "--label",
  bg: "--bg-content",
  muted: "--label-2",
  hairline: "--separator",
  accent: "--accent-text",
};

/**
 * The app's current colours for built-in note types, read from the root's computed style. Undefined
 * unless all five are safe colour values (the frame checks again).
 */
export function appCardColors(root: Element = document.documentElement): CardColors | undefined {
  const style = getComputedStyle(root);
  return sanitizeCardColors(
    Object.fromEntries(
      CARD_COLOR_KEYS.map((k) => [k, style.getPropertyValue(CARD_COLOR_TOKENS[k]).trim()]),
    ),
  );
}

export function buildRenderPayload(
  card: RenderedCard,
  side: CardSide,
  opts: {
    theme: CardTheme;
    platform: CardPlatform;
    fontScale: number;
    autoplay: boolean;
    mediaBase: string;
    seq: number;
  },
  answerHtml = card.answerHtml,
): RenderPayload {
  return {
    html:
      (side === "question" ? card.questionHtml : answerHtml) +
      (card.empty ? emptyCardHtml(card.empty) : ""),
    css: card.css,
    side,
    ord: card.ord,
    avTags: toFrameAvTags(side === "question" ? card.questionAvTags : card.answerAvTags),
    ...(side === "question" && hasMath(answerHtml) && { mathAhead: true }),
    ...opts,
  };
}

/** The same card to the eye: a refetch that returns a new object must not blank the frame. */
export function sameRenderedCard(a: RenderedCard, b: RenderedCard): boolean {
  return (
    a === b ||
    (a.questionHtml === b.questionHtml &&
      a.answerHtml === b.answerHtml &&
      a.css === b.css &&
      a.ord === b.ord)
  );
}

const sideAudio = (card: RenderedCard, side: CardSide): string =>
  JSON.stringify(side === "question" ? card.questionAvTags : card.answerAvTags);

export interface CardFrameHandle {
  replayAudio(): void;
  stopAudio(): void;
  /** Tell the frame a host-side TTS utterance finished (P12.05). */
  ttsDone(): void;
  /** Move focus into the frame and onto the question's type-in box (STUDY-WIRE). */
  focusTypeBox(): void;
}

export interface CardFrameProps {
  card: RenderedCard;
  /**
   * Which card this is. The same one drawn with other text (its note was edited) keeps what is typed
   * in its box, and plays its audio again only if that changed.
   */
  cardId?: number | undefined;
  /**
   * Shown on the answer side instead of `card.answerHtml`: the same answer with the typed-answer
   * comparison filled in (STUDY-WIRE). Kept apart so `card` stays the same card at the reveal.
   */
  answerHtml?: string | undefined;
  side: CardSide;
  theme: CardTheme;
  platform: CardPlatform;
  fontScale?: number;
  autoplay?: boolean;
  /**
   * Replay on the answer side plays the question's audio first, then the answer's (the reference's
   * default; deck option "Skip question when replaying answer"). Default: only the side shown.
   */
  replayQuestion?: boolean;
  mediaBase?: string;
  /**
   * Leave the card before on screen until the new one is drawn: for a preview of one note while it
   * is typed. Off elsewhere, where the card before is another card.
   */
  keepPrevious?: boolean;
  /** Accessible name of the frame. */
  title?: string;
  className?: string;
  onHeight?: (height: number, answerTop: number | null) => void;
  /**
   * The frame has drawn `card` (HTML, scripts, fonts and images are in and it is at its final
   * size). Until then the frame shows nothing of a previous card: hosts keep their placeholder.
   */
  onDrawn?: (card: RenderedCard) => void;
  /** `submit`: a real ↩ in the box, never one a card script sent. */
  onTypeAnswer?: (value: string, submit: boolean) => void;
  /** The user (never a card script) opened a link; pass it to `openCardLink`. */
  onLinkOpen?: (url: string) => void;
  onAudio?: (event: Extract<FrameToHost, { type: `audio:${string}` }>) => void;
  /** A key pressed inside the frame (see the protocol's `key`); the host handles shortcuts. */
  onKey?: (key: FrameKey) => void;
  /**
   * Speaks `{{tts}}` items on the host (P12.05) and answers `ttsDone`. Default: the Web Speech
   * engine. `null` = the caller speaks (via `onAudio`) and calls `ttsDone()` itself.
   */
  tts?: TtsEngine | null;
  /** Off for a card the user can't see: the app then reads and plays no sound for it (`audio:host`). */
  onStage?: boolean;
  /**
   * Has the native side fire `USER_GESTURE_EVENT` (TYPE-FOCUS). Only the question on stage has it;
   * without it a refused focus stays so.
   */
  askUserGesture?: () => Promise<unknown>;
  ref?: Ref<CardFrameHandle>;
}

export function CardFrame({
  card,
  cardId,
  answerHtml,
  side,
  theme,
  platform,
  fontScale = 1,
  autoplay = true,
  replayQuestion = false,
  mediaBase = defaultMediaBase(),
  keepPrevious = false,
  title = FRAME_STRINGS.frameTitle,
  className,
  onHeight,
  onDrawn,
  onTypeAnswer,
  onLinkOpen,
  onAudio,
  onKey,
  tts,
  onStage = true,
  askUserGesture,
  ref,
}: CardFrameProps) {
  // Computed once per frame: the URL must not change under a mounted iframe.
  const [frameUrl] = useState(() => cardFrameUrl());
  const engine = tts === undefined ? defaultTts() : tts;
  const [hostSound] = useState(() => createHostSound());
  // Not the `platform` prop, which is only what the card is drawn for.
  const [hostPlays] = useState(() => detectPlatform() === "linux");
  const iframe = useRef<HTMLIFrameElement>(null);
  // `booted`: the frame document is loaded and can take a `render`. Not the same as drawn.
  const [booted, setBooted] = useState(false);
  // The last render the frame acknowledged as drawn, and the card it showed.
  const [drawn, setDrawn] = useState<{ seq: number; card: RenderedCard } | null>(null);
  // STUDY-CARD-THEME: what the app's colours depend on (scheme, theme, accent, contrast and the
  // user theme's contents), so a change re-renders with the colours read after it is applied.
  const appearance = useOptionalAppearance();
  const look = appearance
    ? `${appearance.resolved.theme} ${appearance.resolved.scheme} ${appearance.resolved.accent} ${String(appearance.resolved.increaseContrast)}`
    : "";
  const userTheme = appearance?.activeUserTheme ?? null;
  // Every change of what the frame must show is one numbered render; `drawn` echoes the number.
  const inputs = [
    card,
    side,
    theme,
    platform,
    fontScale,
    autoplay,
    mediaBase,
    look,
    userTheme,
    side === "answer" ? answerHtml : undefined,
    cardId,
  ] as const;
  const [rendering, setRendering] = useState({ seq: 1, inputs });
  if (rendering.inputs.some((v, i) => !Object.is(v, inputs[i])))
    setRendering({ seq: rendering.seq + 1, inputs });
  const seqRef = useRef(rendering.seq);
  // What the frame was last sent apart from its look (card, side, platform, zoom, autoplay, media).
  const lastSent = useRef<readonly [RenderedCard, CardSide, ...unknown[]] | null>(null);
  const keyPort = useRef<MessagePort | null>(null);
  // F4 hardening: the frame sends `ready` exactly once per load. A second one means card JS
  // reloaded or navigated the frame, so it is treated as compromised: blanked, ignored, and the
  // key port closed, until the next card gets a fresh element.
  const readySeen = useRef(false);
  const taintedRef = useRef(false);
  const [taint, setTaint] = useState<{ card: RenderedCard; n: number } | null>(null);
  const tainted = taint?.card === card;
  const cardRef = useRef(card);
  const cardIdRef = useRef(cardId);
  useEffect(() => {
    cardRef.current = card;
    cardIdRef.current = cardId;
    taintedRef.current = tainted;
    seqRef.current = rendering.seq;
  });
  useEffect(() => {
    // A new element (first mount, compromise or recovery) starts with no ready and no port.
    readySeen.current = false;
    keyPort.current = null;
  }, [tainted, taint?.n]);
  /** The app has asked for the box, and that may be tried once more in a user gesture (TYPE-FOCUS). */
  const mayAskAgain = useRef(false);
  /** The card that had its one try. */
  const gestureFor = useRef<CardId | RenderedCard | null>(null);
  const [height, setHeight] = useState(0);
  const handlers = useRef({
    onHeight,
    onDrawn,
    onTypeAnswer,
    onLinkOpen,
    onAudio,
    onKey,
    engine,
    onStage,
    askUserGesture,
  });
  useEffect(() => {
    handlers.current = {
      onHeight,
      onDrawn,
      onTypeAnswer,
      onLinkOpen,
      onAudio,
      onKey,
      engine,
      onStage,
      askUserGesture,
    };
  });

  const send = (msg: HostToFrame) => {
    // An opaque-origin frame can only be addressed with "*"; it is our own iframe element.
    iframe.current?.contentWindow?.postMessage(msg, "*");
  };

  useImperativeHandle(ref, () => ({
    replayAudio: () => {
      engine?.stop();
      hostSound.stop();
      send(
        replayQuestion && side === "answer"
          ? {
              v: 1,
              type: "audio:replay",
              avTags: toFrameAvTags([...card.questionAvTags, ...card.answerAvTags]),
            }
          : { v: 1, type: "audio:replay" },
      );
    },
    stopAudio: () => {
      engine?.stop();
      hostSound.stop();
      send({ v: 1, type: "audio:stop" });
    },
    ttsDone: () => {
      send({ v: 1, type: "audio:ttsDone" });
    },
    focusTypeBox: () => {
      // The element first: a frame may not take the focus from its host by itself.
      iframe.current?.focus({ preventScroll: true });
      mayAskAgain.current = true;
      send({ v: 1, type: "focus" });
    },
  }));

  useEffect(() => {
    // STUDY-REVEAL-JITTER: the frame takes its new height in this task, not at React's later
    // commit (which writes the same value), so no frame shows new content clipped at the old one.
    // One helper sets both, so the element and the state never disagree.
    const applyHeight = (next: number) => {
      if (iframe.current) iframe.current.style.height = `${String(next)}px`;
      setHeight(next);
    };
    let away: { stop: () => void } | null = null;
    // TYPE-FOCUS: a card's script can say `focusRefused` too. So it counts only after the app asked for
    // the box, once per card, for a card that has one, and while the user is here.
    const askAgain = (win: Window) => {
      const id = cardIdRef.current ?? cardRef.current;
      const { askUserGesture: ask } = handlers.current;
      const here = () =>
        document.hasFocus() &&
        document.activeElement === iframe.current &&
        iframe.current?.contentWindow === win;
      if (!mayAskAgain.current || !ask || gestureFor.current === id) return;
      if (!hasTypeBox(cardRef.current)) return;
      if (!document.hasFocus()) {
        // Once the user is back, if this question is still on stage then.
        away?.stop();
        away = onceBack(() => {
          if ((cardIdRef.current ?? cardRef.current) === id) askAgain(win);
        });
        return;
      }
      if (!here()) return;
      mayAskAgain.current = false;
      gestureFor.current = id;
      inUserGesture(ask, () => {
        if (here()) win.postMessage({ v: 1, type: "focus" } satisfies HostToFrame, "*");
      });
    };
    const onMessage = (event: MessageEvent) => {
      const win = iframe.current?.contentWindow;
      if (!win || event.source !== win || taintedRef.current) return;
      const msg = parseFrameMessage(event.data);
      if (!msg) return;
      const h = handlers.current;
      switch (msg.type) {
        case "ready":
          // F4: the first `ready` carries the frame's private key port. Keys and links are
          // accepted only from that port.
          if (readySeen.current) {
            taintedRef.current = true;
            if (keyPort.current) {
              keyPort.current.onmessage = null;
              keyPort.current.close();
            }
            keyPort.current = null;
            hostSound.stop();
            setBooted(false);
            setDrawn(null);
            setTaint((t) => ({ card: cardRef.current, n: (t?.n ?? 0) + 1 }));
            break;
          }
          readySeen.current = true;
          if (event.ports[0]) {
            const port = event.ports[0];
            keyPort.current = port;
            port.onmessage = (e: MessageEvent) => {
              const m = parseFrameMessage(e.data);
              if (m?.type === "key") handlers.current.onKey?.(m);
              // T1: a real ↩ in the type-in box.
              else if (m?.type === "typeAnswer" && m.submit)
                handlers.current.onTypeAnswer?.(m.value, true);
              else if (m?.type === "link:open") handlers.current.onLinkOpen?.(m.url);
            };
          }
          setBooted(true);
          break;
        case "drawn":
          // An ack for a render the host has since replaced says nothing about what is on screen.
          if (msg.seq !== seqRef.current) break;
          applyHeight(msg.height);
          h.onHeight?.(msg.height, msg.answerTop);
          setDrawn({ seq: msg.seq, card: cardRef.current });
          h.onDrawn?.(cardRef.current);
          break;
        case "resize":
          applyHeight(msg.height);
          h.onHeight?.(msg.height, msg.answerTop);
          break;
        case "typeAnswer":
          // T1: `submit` here is forgeable by card JS, like `key`: only the text is taken.
          h.onTypeAnswer?.(msg.value, false);
          break;
        case "focusRefused":
          askAgain(win);
          break;
        case "link:open":
        case "key":
          // F4: posted on the window, these are forgeable by card JS: never acted on.
          break;
        case "audio:tts": {
          h.onAudio?.(msg);
          const target = win;
          h.engine?.speak(
            { text: msg.text, lang: msg.lang, voices: msg.voices, speed: msg.speed },
            () => {
              // Only the frame that asked gets the answer (it may have been replaced).
              if (iframe.current?.contentWindow === target)
                target.postMessage({ v: 1, type: "audio:ttsDone" } satisfies HostToFrame, "*");
            },
          );
          break;
        }
        case "audio:host": {
          if (!h.onStage) break;
          // Any script of the card can send this. Where the engine needs no help it does nothing:
          // on Windows and macOS here, on a newer WebKitGTK in `render_card_sound`.
          if (!hostPlays) break;
          const target = win;
          target.postMessage(
            { v: 1, type: "audio:hostHeard", id: msg.id } satisfies HostToFrame,
            "*",
          );
          hostSound.play(msg.filename, (played) => {
            if (iframe.current?.contentWindow === target)
              target.postMessage(
                { v: 1, type: "audio:hostDone", id: msg.id, played } satisfies HostToFrame,
                "*",
              );
          });
          break;
        }
        case "audio:hostStop":
          hostSound.stop();
          break;
        default:
          h.onAudio?.(msg);
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      away?.stop();
      keyPort.current?.close();
      handlers.current.engine?.stop();
      hostSound.stop();
    };
  }, [hostSound, hostPlays]);

  useEffect(() => {
    if (!booted) {
      // A new frame document has played nothing yet.
      lastSent.current = null;
      return;
    }
    const [c, s, t, p, f, a, m, , , filled, id] = rendering.inputs;
    // STUDY-CARD-THEME: a change of look only (theme, accent, contrast, user theme) redraws the
    // same card: its speech keeps going and its audio does not play again.
    const content = [c, s, p, f, a, m, filled, id] as const;
    const prev = lastSent.current;
    const lookOnly = prev !== null && content.every((v, i) => Object.is(v, prev[i]));
    const sameSide =
      prev !== null &&
      prev[1] === s &&
      (sameRenderedCard(prev[0], c) || (id !== undefined && prev[7] === id));
    // Nothing about its audio is new: what plays goes on, and what was to play once it is drawn still
    // does (the frame knows whether it has). Autoplay turned off (the card leaves) ends both.
    const keepAudio = sameSide && prev[4] === a && sideAudio(prev[0], s) === sideAudio(c, s);
    lastSent.current = content;
    // A new card or side silences the previous one's speech.
    if (!lookOnly && !keepAudio) {
      handlers.current.engine?.stop();
      hostSound.stop();
    }
    const payload = buildRenderPayload(
      c,
      s,
      {
        theme: t,
        platform: p,
        fontScale: f,
        autoplay: a && !lookOnly && !keepAudio,
        mediaBase: m,
        seq: rendering.seq,
      },
      filled,
    );
    // Read here, after ThemeProvider's layout effect has put the new theme on <html>.
    const colors = appCardColors();
    if (colors) payload.colors = colors;
    if (lookOnly) payload.lookOnly = true;
    else if (keepAudio) payload.keepAudio = true;
    if (hostPlays) payload.hostPlays = true;
    // Only a question with a box has something to keep (STUDY-WIRE).
    if (sameSide && s === "question" && hasTypeBox(c)) payload.keepTyped = true;
    iframe.current?.contentWindow?.postMessage({ v: 1, type: "render", payload }, "*");
  }, [booted, rendering, hostSound, hostPlays]);

  // The one "this card is drawn" signal (`data-ready`): the frame acknowledged the render for
  // exactly what is being asked of it now. While it is false the previous side stays on screen
  // (no flash on a reveal), but never the pixels of a previous card, unless `keepPrevious`.
  const isDrawn = booted && drawn?.seq === rendering.seq;
  const showing =
    !tainted && drawn !== null && (keepPrevious || sameRenderedCard(drawn.card, card));

  return (
    <iframe
      // A new element for every compromise and recovery, so no state survives into the next.
      key={`${taint?.n ?? 0}-${tainted}`}
      ref={iframe}
      src={tainted ? "about:blank" : frameUrl}
      sandbox={CARD_SANDBOX}
      title={title}
      data-ready={isDrawn}
      className={["block w-full border-0 bg-transparent", className].filter(Boolean).join(" ")}
      style={showing ? { height } : { height, opacity: 0 }}
    />
  );
}
