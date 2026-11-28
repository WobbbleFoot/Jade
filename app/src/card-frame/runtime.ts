/**
 * Card frame runtime (P11.03): runs inside `<iframe sandbox="allow-scripts">` only (ADR-0006).
 * Renders `RenderPayload`s into `<div id="qa" class="card cardN …">` (ANALYSIS §14), runs card
 * scripts, wires replay buttons and the audio playlist, hosts the type-in answer, forwards link
 * clicks and reports its height. DOM-only and dependency-injected so it is testable in jsdom.
 */
import { AudioQueue, type AudioBackend } from "./audio-queue";
import { FRAME_STRINGS } from "./frame-strings";
import {
  type FrameAvTag,
  type FrameToHost,
  type HostToFrame,
  type RenderPayload,
  isSafeExternalUrl,
  parseHostMessage,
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
  /** Private channel to the host used only for real key presses (F4); `post` is forgeable. */
  postKey: (msg: FrameToHost) => void;
  /** Test seam; defaults to `event.isTrusted` (true only for real user input). */
  isTrusted?: (event: Event) => boolean;
  audio: AudioBackend;
  mathJax?: () => MathJaxLike | undefined;
}

export function classesFor(p: RenderPayload): string {
  const classes = ["card", `card${p.ord + 1}`, p.platform];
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
    return `<button type="button" class="replay-button soundLink" data-athena-play="${side}:${idx}" aria-label="${label}" title="${label}"><svg viewBox="0 0 24 24" aria-hidden="true" class="playImage"><path d="M8 5v14l11-7z" fill="currentColor"/></svg></button>`;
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

export function createFrameRuntime({
  doc,
  post,
  postKey,
  isTrusted = (e) => e.isTrusted,
  audio,
  mathJax,
}: FrameRuntimeDeps) {
  const queue = new AudioQueue(audio, post);
  let current: RenderPayload | null = null;
  let lastHeight = -1;

  const style = doc.createElement("style");
  style.id = "athena-notetype-css";
  doc.head.appendChild(style);
  const base = doc.createElement("base");
  doc.head.prepend(base);
  const qa = doc.createElement("div");
  qa.id = "qa";
  doc.body.appendChild(qa);

  function reportSize(force = false): void {
    const height = Math.ceil(doc.body.scrollHeight);
    if (!force && height === lastHeight) return;
    lastHeight = height;
    const marker = current?.side === "answer" ? doc.getElementById("answer") : null;
    const answerTop = marker
      ? marker.getBoundingClientRect().top + (doc.defaultView?.scrollY ?? 0)
      : null;
    post({ v: 1, type: "resize", height, answerTop });
  }

  function itemFor(ref: string): FrameAvTag | undefined {
    const [, idx] = ref.split(":");
    return current?.avTags[Number(idx)];
  }

  function render(p: RenderPayload): void {
    queue.stop();
    current = p;
    base.href = p.mediaBase;
    style.textContent = p.css;
    qa.className = classesFor(p);
    doc.body.className = classesFor(p);
    // Match the app's scheme: Chromium/WebKit paint an iframe opaque (white) when its colour
    // scheme differs from the embedder's, and system colours (CanvasText) follow it.
    doc.documentElement.style.colorScheme = p.theme;
    qa.style.setProperty("zoom", String(p.fontScale));
    const mj = mathJax?.();
    mj?.typesetClear?.([qa]);
    qa.innerHTML = withReplayButtons(p.html);
    runScripts(qa, doc);
    const typeans = qa.querySelector<HTMLInputElement>("input#typeans");
    if (typeans && p.side === "question") typeans.focus();
    const done = () => {
      reportSize(true);
      if (p.autoplay && p.avTags.length > 0) queue.play(p.avTags);
    };
    if (mj?.typesetPromise) void mj.typesetPromise([qa]).then(done, done);
    else done();
  }

  function onClick(event: MouseEvent): void {
    const target = event.target instanceof Element ? event.target : null;
    const play = target?.closest<HTMLElement>("[data-athena-play]");
    if (play) {
      event.preventDefault();
      const item = itemFor(play.dataset["athenaPlay"] ?? "");
      if (item) queue.play([item]);
      return;
    }
    const link = target?.closest<HTMLAnchorElement>("a[href]");
    if (!link) return;
    const href = link.getAttribute("href") ?? "";
    if (href.startsWith("#")) return;
    event.preventDefault();
    if (isSafeExternalUrl(link.href)) post({ v: 1, type: "link:open", url: link.href });
  }

  function onKey(event: KeyboardEvent): void {
    const t = event.target;
    const editable =
      t instanceof HTMLInputElement ||
      t instanceof HTMLTextAreaElement ||
      t instanceof HTMLSelectElement ||
      (t instanceof HTMLElement && t.isContentEditable);
    if (!editable) {
      // F4: scripted `dispatchEvent` keys are never forwarded; only real input reaches the host.
      if (!isTrusted(event)) return;
      postKey({
        v: 1,
        type: "key",
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        repeat: event.repeat,
      });
      return;
    }
    if (!(t instanceof HTMLInputElement) || t.id !== "typeans") return;
    if (event.key === "Enter") {
      event.preventDefault();
      post({ v: 1, type: "typeAnswer", value: t.value, submit: true });
    }
  }

  function onInput(event: Event): void {
    const t = event.target;
    if (t instanceof HTMLInputElement && t.id === "typeans")
      post({ v: 1, type: "typeAnswer", value: t.value, submit: false });
  }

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
      }
    },
    reportSize,
  };
}
