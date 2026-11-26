/**
 * Host side of the card sandbox (ADR-0006, ARCHITECTURE §6). Renders a `RenderedCard` side into
 * `<iframe sandbox="allow-scripts">` (no `allow-same-origin`), sizes itself to the frame's reported
 * height and surfaces type-in, audio and link events. Card HTML never touches the app DOM.
 */
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { AvTag, RenderedCard } from "../ipc/bindings";
import { FRAME_STRINGS } from "./frame-strings";
import {
  type CardPlatform,
  type CardSide,
  type CardTheme,
  type FrameAvTag,
  type FrameKey,
  type FrameToHost,
  type HostToFrame,
  type RenderPayload,
  parseFrameMessage,
} from "./protocol";

/**
 * Where the frame document lives. Vite serves (and builds) it at this path. Integration point for
 * P09.04: switch to `athena-card://localhost/frame.html` with the frame CSP in Tauri builds.
 */
export const CARD_FRAME_URL = "/src/card-frame/frame.html";

/** Media prefix until P09.04 provides `athena-media://`. */
export const DEFAULT_MEDIA_BASE = "/media/";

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

export function buildRenderPayload(
  card: RenderedCard,
  side: CardSide,
  opts: {
    theme: CardTheme;
    platform: CardPlatform;
    fontScale: number;
    autoplay: boolean;
    mediaBase: string;
  },
): RenderPayload {
  return {
    html: side === "question" ? card.questionHtml : card.answerHtml,
    css: card.css,
    side,
    ord: card.ord,
    avTags: toFrameAvTags(side === "question" ? card.questionAvTags : card.answerAvTags),
    ...opts,
  };
}

export interface CardFrameHandle {
  replayAudio(): void;
  stopAudio(): void;
  /** Tell the frame a host-side TTS utterance finished (P12.05). */
  ttsDone(): void;
}

export interface CardFrameProps {
  card: RenderedCard;
  side: CardSide;
  theme: CardTheme;
  platform: CardPlatform;
  fontScale?: number;
  autoplay?: boolean;
  mediaBase?: string;
  /** Accessible name of the frame. */
  title?: string;
  className?: string;
  onHeight?: (height: number, answerTop: number | null) => void;
  onTypeAnswer?: (value: string, submit: boolean) => void;
  /** Already scheme-checked; the app must still confirm before opening (ADR-0006). */
  onLinkOpen?: (url: string) => void;
  onAudio?: (event: Extract<FrameToHost, { type: `audio:${string}` }>) => void;
  /** A key pressed inside the frame outside text fields (the host handles shortcuts). */
  onKey?: (key: FrameKey) => void;
  ref?: Ref<CardFrameHandle>;
}

export function CardFrame({
  card,
  side,
  theme,
  platform,
  fontScale = 1,
  autoplay = true,
  mediaBase = DEFAULT_MEDIA_BASE,
  title = FRAME_STRINGS.frameTitle,
  className,
  onHeight,
  onTypeAnswer,
  onLinkOpen,
  onAudio,
  onKey,
  ref,
}: CardFrameProps) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [height, setHeight] = useState(0);
  const handlers = useRef({ onHeight, onTypeAnswer, onLinkOpen, onAudio, onKey });
  useEffect(() => {
    handlers.current = { onHeight, onTypeAnswer, onLinkOpen, onAudio, onKey };
  });

  const send = (msg: HostToFrame) => {
    // An opaque-origin frame can only be addressed with "*"; it is our own iframe element.
    iframe.current?.contentWindow?.postMessage(msg, "*");
  };

  useImperativeHandle(ref, () => ({
    replayAudio: () => {
      send({ v: 1, type: "audio:replay" });
    },
    stopAudio: () => {
      send({ v: 1, type: "audio:stop" });
    },
    ttsDone: () => {
      send({ v: 1, type: "audio:ttsDone" });
    },
  }));

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const win = iframe.current?.contentWindow;
      if (!win || event.source !== win) return;
      const msg = parseFrameMessage(event.data);
      if (!msg) return;
      const h = handlers.current;
      switch (msg.type) {
        case "ready":
          setReady(true);
          break;
        case "resize":
          setHeight(msg.height);
          h.onHeight?.(msg.height, msg.answerTop);
          break;
        case "typeAnswer":
          h.onTypeAnswer?.(msg.value, msg.submit);
          break;
        case "link:open":
          h.onLinkOpen?.(msg.url);
          break;
        case "key":
          h.onKey?.(msg);
          break;
        default:
          h.onAudio?.(msg);
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const payload = buildRenderPayload(card, side, {
      theme,
      platform,
      fontScale,
      autoplay,
      mediaBase,
    });
    iframe.current?.contentWindow?.postMessage({ v: 1, type: "render", payload }, "*");
  }, [ready, card, side, theme, platform, fontScale, autoplay, mediaBase]);

  return (
    <iframe
      ref={iframe}
      src={CARD_FRAME_URL}
      sandbox={CARD_SANDBOX}
      title={title}
      data-ready={ready}
      className={["block w-full border-0 bg-transparent", className].filter(Boolean).join(" ")}
      style={{ height }}
    />
  );
}
