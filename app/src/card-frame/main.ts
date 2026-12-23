/**
 * Card frame entry (frame.html). Loaded only inside the sandboxed iframe; once P09.04 lands it is
 * served from `jade-card://` with a strict CSP instead of the Vite dev server.
 */
import { createAudioBackend } from "./audio-player";
import * as native from "./native";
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

// F4: real key presses and opened links travel over a private MessageChannel. `port1` lives only in this module's
// closure (the bootstrap runs before any card script), so card JS cannot post on it; `port2` is
// handed to the host once, in the first `ready`. Methods are captured now so later prototype
// patching by card scripts has no effect.
const keyChannel = new MessageChannel();
const keyPort = keyChannel.port1;
const sendOnKeyPort = keyPort.postMessage.bind(keyPort) as (msg: FrameToHost) => void;
const postMessageToParent = parent.postMessage.bind(parent) as (
  msg: unknown,
  target: string,
  transfer?: Transferable[],
) => void;

const audio = createAudioBackend((name) => new Audio(mediaUrl(name, document.baseURI)));

installImageOcclusion(window);

const runtime = createFrameRuntime({
  doc: document,
  post,
  postKey: sendOnKeyPort,
  audio,
  mathJax: () => (window as unknown as { MathJax?: MathJaxLike }).MathJax,
});

window.addEventListener("message", (event) => {
  // A card script can make an event with any `source`, but not a trusted one; and it can redefine the
  // getters, but not the captured ones (K1).
  if (!event.isTrusted || native.messageSource(event) !== parent) return;
  runtime.receive(native.messageData(event));
});

if (typeof ResizeObserver !== "undefined") {
  new ResizeObserver(() => {
    runtime.reportSize();
  }).observe(document.body);
}

postMessageToParent({ v: 1, type: "ready" } satisfies FrameToHost, "*", [keyChannel.port2]);
