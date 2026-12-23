/**
 * Source of the custom-scheduling sandbox (P14.02b, ADR-0006, P14.02 security design).
 *
 * Layers, outermost first:
 * 1. `<iframe sandbox="allow-scripts">` without `allow-same-origin`: opaque origin, no access to
 *    the app window, its DOM, storage or the Tauri IPC bridge. The page comes from its own URL
 *    (`scriptSandboxUrl`), because a srcdoc frame inherits the app's CSP (SCRIPT-SANDBOX-CSP).
 * 2. A CSP inside that frame: `default-src 'none'; connect-src 'none'`, scripts only inline/blob.
 * 3. A dedicated Web Worker per run (built from a Blob URL): no DOM at all, and it can be
 *    `terminate()`d after the time limit even when the script loops forever.
 * 4. A worker prelude that hides network/messaging globals before the user script is defined.
 *
 * The user script is the body of `async (states, customData, ctx) => { … }`, exactly like the
 * reference reviewer, which wraps the `cardStateCustomizer` config string as
 * `<bridge>.mutateNextCardStates(key, async (states, customData, ctx) => { <script> })`
 * (qt/aqt/reviewer.py `_run_state_mutation_hook`; ts/reviewer/answering.ts
 * `mutateNextCardStates`). The script mutates `states` and `customData` in place; its return
 * value is ignored.
 */

/** Globals the script must not see (defence in depth: the CSP already blocks the network). */
export const HIDDEN_GLOBALS = [
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "WebSocketStream",
  "EventSource",
  "WebTransport",
  "importScripts",
  "indexedDB",
  "caches",
  "BroadcastChannel",
  "Worker",
  "SharedWorker",
  "postMessage",
  "close",
  "__TAURI__",
  "__TAURI_INTERNALS__",
  "__TAURI_IPC__",
  "ipc",
] as const;

/**
 * Worker source for one run. `script` goes in as a JSON string literal, so the prelude always
 * compiles whatever it contains. The prelude makes a blob of `"use strict"; const __run = async
 * (states, customData, ctx) => {<script>};` inside the worker and loads it with the
 * `importScripts` it kept before hiding the globals. A script that fails to compile then throws
 * its SyntaxError into the prelude's `try`, which posts `{ loadError }` instead of `ready`: the
 * script's own error, on every engine (STUDY-BACKSTOP-FOLLOW-b: webkit2gtk reports a worker whose
 * source fails to compile only as a plain `error` Event, which the frame takes for a failed load
 * and retries). The same goes for a throw from the script's own top level. Any other load failure
 * (the blob refused by the network or CSP, the blob store failing) posts `{ hostError }`, which
 * the frame tags retry (FOLLOW-b r1). The script still runs only inside the worker, inside the
 * sandboxed frame; escaped top-level code runs at import time, after the globals are hidden.
 */
export function workerSource(script: string, hidden: readonly string[]): string {
  // `__began` marks that the script compiled and its top level started: a throw after that is
  // the script's own, whatever its type.
  const body = `"use strict";\n__began = true;\nconst __run = async (states, customData, ctx) => {\n${script}\n};\n`;
  return `"use strict";
const __post = self.postMessage.bind(self);
const __listen = self.addEventListener.bind(self);
// Kept before the script exists, so it can't swap the clock the prelude times it with.
const __now = self.performance.now.bind(self.performance);
// Error text for a reply: its message, or with \`full\` its name too ("SyntaxError: …"); capped.
const __describe = (e, full) => {
  let s = "error";
  try { s = String((!full && e && e.message) || e); } catch (_) {}
  return s.length > 500 ? s.slice(0, 500) + "…" : s;
};
let __began = false;
let __loaded = false;
{
  // Block-scoped: the script (a separate script sharing only the top level) never sees it.
  const __import = self.importScripts.bind(self);
  for (const name of ${JSON.stringify(hidden)}) {
    for (let o = self; o; o = Object.getPrototypeOf(o)) {
      try { Object.defineProperty(o, name, { value: undefined, writable: false, configurable: false }); } catch (_) {}
    }
  }
  let url = null;
  try {
    url = URL.createObjectURL(new Blob([${JSON.stringify(body)}], { type: "text/javascript" }));
    __import(url);
    __loaded = true;
  } catch (e) {
    // The script's fault: it failed to compile, or its top level ran and threw. Anything else
    // (the blob refused by the network or CSP, the blob store failing) is the host's: the frame
    // tags it retry. (Escaped top-level code could fake this, but it can already force a retry by
    // looping until the boot timeout; nothing it posts after ready is honoured.)
    let compile = false;
    try { compile = e.name === "SyntaxError"; } catch (_) {}
    if (__began || compile) __post({ loadError: __describe(e, true) });
    else __post({ hostError: __describe(e, true) });
  } finally {
    if (url !== null) URL.revokeObjectURL(url);
  }
}
if (__loaded) {
  __listen("message", async (event) => {
    const { states, customData, ctx } = event.data;
    try {
      const t0 = __now();
      await __run(states, customData, ctx);
      __post({ ok: true, states, customData, ms: __now() - t0 });
    } catch (e) {
      __post({ ok: false, error: __describe(e) });
    }
  }, { once: true });
  __post({ ready: true });
}
`;
}

/** The page's path in the build, on the dev server and on the card protocol. */
export const SANDBOX_PATH = "/script-sandbox.html";

/** Time a worker may take to start before the run is abandoned (not script time). */
export const WORKER_BOOT_TIMEOUT_MS = 1000;

/**
 * CSP of the sandbox document (and so of its blob workers). `connect-src` doesn't cover WebRTC;
 * `webrtc 'block'` is defence in depth only, as Chromium 159 ignores it. What keeps a script off
 * WebRTC is that workers have no `RTCPeerConnection` (SEC-CUSTOM-SCRIPT-WEBRTC, tested in e2e).
 */
export const SANDBOX_CSP =
  "default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; connect-src 'none'; " +
  "webrtc 'block'; img-src 'none'; style-src 'none'; font-src 'none'; media-src 'none'; frame-src 'none'; " +
  "form-action 'none'; base-uri 'none'";

/**
 * The header the sandbox page is served with: the same policy, plus `sandbox`, which a `<meta>` tag
 * can't set, so the page stays sandboxed outside the iframe too.
 * `e2e/fixtures/script-sandbox-csp.txt` pins it to csp.rs `SCRIPT_SANDBOX_CSP`.
 */
export const SANDBOX_RESPONSE_CSP = `${SANDBOX_CSP}; sandbox allow-scripts`;

/**
 * The frame document. Protocol (host ⇄ frame, `postMessage`):
 * - frame → host `{ type: "jade-sched-ready" }` once;
 * - host → frame `{ type: "jade-sched-run", id, script, input, timeoutMs }`;
 * - frame → host `{ type: "jade-sched-result", id, reply }`, where `reply` is the worker's
 *   `{ ok: true, states, customData }` / `{ ok: false, error }` rebuilt from those fields only, or
 *   a failure of the frame's own making `{ ok: false, error, retry: true }`
 *   (STUDY-BACKSTOP-FOLLOW): a timeout (also a worker that never starts), a Worker that can't be
 *   constructed, the worker's prelude failing to load (a plain `error` Event), or the prelude
 *   failing to load the script for a host reason (its `{ hostError }` before ready, FOLLOW-b r1).
 *   A later run may succeed. The script's own errors never carry the tag: a throw, a compile error (the
 *   prelude's `{ loadError }` before ready, STUDY-BACKSTOP-FOLLOW-b), or anything the worker
 *   posts (r1).
 *
 * Time limits (FLAKE-CUSTOM-SCRIPT-WEBKIT). The worker has `WORKER_BOOT_TIMEOUT_MS` to post
 * ready and the script then has `timeoutMs`, both on this frame's clock. In webkit2gtk and
 * WKWebView the frame shares the app's main thread, and WebKit runs an overdue timer ahead of a
 * worker message that is already queued, so a busy app used to turn a valid 1 ms script into a
 * timeout. Now a timer that runs out takes one more task turn (`expire`) before it ends the run,
 * so a ready or reply already queued is handled first; the worker is killed in `finish` after
 * that turn either way. An ok reply also carries `ms`, the script's own time measured by the
 * prelude inside the worker, and one with `ms` missing or over `timeoutMs` is a timeout, so a
 * late-handled reply can't stretch the limit. The bound a lying script gains: it can post a fake
 * small `ms` through the prelude's `__post` (it can already post any result), but that reply is
 * honoured only if it is already queued when the hop runs, i.e. at most one task turn past the
 * limit, and the worker is killed at the hop whatever it posts. The endless-script cut-off, the
 * 1000 ms boot cap and the script limit are otherwise unchanged.
 */
export function sandboxDocument(): string {
  const frameScript = `
const workerSource = ${workerSource.toString()};
const HIDDEN_GLOBALS = ${JSON.stringify(HIDDEN_GLOBALS)};
const BOOT_TIMEOUT_MS = ${String(WORKER_BOOT_TIMEOUT_MS)};
const send = (msg) => parent.postMessage(msg, "*");
addEventListener("message", (event) => {
  if (event.source !== parent) return;
  const data = event.data || {};
  if (data.type !== "jade-sched-run") return;
  const { id, script, input, timeoutMs } = data;
  let done = false;
  let worker = null;
  let url = null;
  const finish = (reply) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    if (worker) worker.terminate();
    if (url) URL.revokeObjectURL(url);
    send({ type: "jade-sched-result", id, reply });
  };
  const retry = (error) => finish({ ok: false, error: String(error), retry: true });
  // A timer that runs out takes one more task turn before it ends the run: WebKit runs an overdue
  // timer ahead of a worker message already queued, so a stall of this (shared) main thread would
  // otherwise turn a ready or a reply that arrived in time into a timeout. The worker is killed in
  // finish, after the hop; terminating it first throws the queued message away.
  const expire = () => {
    timer = setTimeout(() => retry("timeout"), 0);
  };
  // Worker start-up doesn't count against the script: its limit starts once the worker is ready.
  let timer = setTimeout(expire, BOOT_TIMEOUT_MS);
  let started = false;
  try {
    url = URL.createObjectURL(new Blob([workerSource(String(script), HIDDEN_GLOBALS)], { type: "text/javascript" }));
    worker = new Worker(url);
    worker.onmessage = (m) => {
      if (!started && m.data && m.data.ready === true) {
        started = true;
        clearTimeout(timer);
        timer = setTimeout(expire, timeoutMs);
        worker.postMessage(input);
        return;
      }
      // The script shares the worker with the prelude's __post: whatever the worker sends is the
      // script's word, so only the known fields pass, never a retry tag (r1 Must 1). Before ready
      // the prelude posts only a load error (the script failed to compile or its top level threw:
      // its own error) or a host error (it couldn't load the script: retry); anything else then
      // comes from a script that escaped its function body.
      const d = m.data || {};
      const error = typeof d.error === "string" ? d.error : "error";
      // An ok reply is held to the script time the prelude measured, not to when this thread got
      // round to it: a missing or non-numeric ms fails the check too.
      if (!started && typeof d.hostError === "string") retry(d.hostError);
      else if (!started) finish({ ok: false, error: typeof d.loadError === "string" ? d.loadError : "protocol" });
      else if (d.ok === true && (typeof d.ms !== "number" || !(d.ms <= timeoutMs))) retry("timeout");
      else finish(d.ok === true ? { ok: true, states: d.states, customData: d.customData } : { ok: false, error });
    };
    // An ErrorEvent (it has a message) comes from running the worker's code; the prelude itself
    // can't fail, so it is the script's own error, also before ready. A compile error doesn't
    // come this way: the prelude catches it (loadError above), as webkit2gtk would report it as a
    // plain Event. Only the prelude's own blob failing to load (a plain Event) is worth another
    // try (r1 Should 4).
    worker.onerror = (e) => {
      e.preventDefault();
      if (typeof e.message === "string") finish({ ok: false, error: e.message || "error" });
      else retry("worker failed to load");
    };
    worker.onmessageerror = () => finish({ ok: false, error: "unclonable result" });
  } catch (e) {
    retry((e && e.message) || e);
  }
});
send({ type: "jade-sched-ready" });
`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${SANDBOX_CSP}"></head><body><script>${frameScript}</script></body></html>`;
}
