/**
 * Card frame entry (frame.html). Loaded only inside the sandboxed iframe; once P09.04 lands it is
 * served from `athena-card://` with a strict CSP instead of the Vite dev server.
 */
import type { AudioBackend } from "./audio-queue";
import type { FrameToHost } from "./protocol";
import { createFrameRuntime, type MathJaxLike } from "./runtime";
import { mediaUrl } from "./media-url";
import { installImageOcclusion } from "./image-occlusion";

const parent = window.parent;
const post = (msg: FrameToHost) => {
  // The host's origin is not observable from an opaque-origin frame; the host authenticates the
  // message by `event.source` and validates it.
  parent.postMessage(msg, "*");
};

let player: HTMLAudioElement | null = null;
const audio: AudioBackend = {
  play(filename, onEnd, onError) {
    player = new Audio(mediaUrl(filename, document.baseURI));
    player.onended = onEnd;
    player.onerror = onError;
    player.play().catch(onError);
  },
  stop() {
    if (!player) return;
    player.onended = null;
    player.onerror = null;
    player.pause();
    player = null;
  },
};

installImageOcclusion(window);

const runtime = createFrameRuntime({
  doc: document,
  post,
  audio,
  mathJax: () => (window as unknown as { MathJax?: MathJaxLike }).MathJax,
});

window.addEventListener("message", (event) => {
  if (event.source !== parent) return;
  runtime.receive(event.data);
});

if (typeof ResizeObserver !== "undefined") {
  new ResizeObserver(() => {
    runtime.reportSize();
  }).observe(document.body);
}

post({ v: 1, type: "ready" });
