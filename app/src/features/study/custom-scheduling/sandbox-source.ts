/**
 * Source of the custom-scheduling sandbox (P14.02b, ADR-0006, P14.02 security design).
 *
 * Layers, outermost first:
 * 1. `<iframe sandbox="allow-scripts" srcdoc=…>` without `allow-same-origin`: opaque origin, no
 *    access to the app window, its DOM, storage or the Tauri IPC bridge.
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
 * Worker source for one run. `script` is inserted verbatim as a function body: whatever it
 * contains, it still runs only inside the worker, inside the sandboxed frame.
 */
export function workerSource(script: string, hidden: readonly string[]): string {
  return `"use strict";
const __post = self.postMessage.bind(self);
const __listen = self.addEventListener.bind(self);
for (const name of ${JSON.stringify(hidden)}) {
  for (let o = self; o; o = Object.getPrototypeOf(o)) {
    try { Object.defineProperty(o, name, { value: undefined, writable: false, configurable: false }); } catch (_) {}
  }
}
const __describe = (e) => { try { return String((e && e.message) || e); } catch (_) { return "error"; } };
const __run = async (states, customData, ctx) => {
${script}
};
__listen("message", async (event) => {
  const { states, customData, ctx } = event.data;
  try {
    await __run(states, customData, ctx);
    __post({ ok: true, states, customData });
  } catch (e) {
    __post({ ok: false, error: __describe(e) });
  }
}, { once: true });
__post({ ready: true });
`;
}

/** Time a worker may take to start before the run is abandoned (not script time). */
export const WORKER_BOOT_TIMEOUT_MS = 1000;

/** CSP of the sandbox document (and so of its blob workers). */
export const SANDBOX_CSP =
  "default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; connect-src 'none'; " +
  "img-src 'none'; style-src 'none'; font-src 'none'; media-src 'none'; frame-src 'none'; " +
  "form-action 'none'; base-uri 'none'";

/**
 * The frame document. Protocol (host ⇄ frame, `postMessage`):
 * - frame → host `{ type: "jade-sched-ready" }` once;
 * - host → frame `{ type: "jade-sched-run", id, script, input, timeoutMs }`;
 * - frame → host `{ type: "jade-sched-result", id, reply }`, where `reply` is the worker's
 *   `{ ok: true, states, customData }` / `{ ok: false, error }` rebuilt from those fields only, or
 *   a failure of the frame's own making `{ ok: false, error, retry: true }`
 *   (STUDY-BACKSTOP-FOLLOW): a timeout (also a worker that never starts), a Worker that can't be
 *   constructed, or a worker script that failed to load. A later run may succeed. The script's
 *   own errors never carry the tag: a throw, a compile error, or anything the worker posts (r1).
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
  // Worker start-up doesn't count against the script: its limit starts once the worker is ready.
  let timer = setTimeout(() => retry("timeout"), BOOT_TIMEOUT_MS);
  let started = false;
  try {
    url = URL.createObjectURL(new Blob([workerSource(String(script), HIDDEN_GLOBALS)], { type: "text/javascript" }));
    worker = new Worker(url);
    worker.onmessage = (m) => {
      if (!started && m.data && m.data.ready === true) {
        started = true;
        clearTimeout(timer);
        timer = setTimeout(() => retry("timeout"), timeoutMs);
        worker.postMessage(input);
        return;
      }
      // The script shares the worker with the prelude's __post: whatever the worker sends is the
      // script's word, so only the known fields pass, never a retry tag (r1 Must 1). Before ready
      // only a script that escaped its function body can post.
      const d = m.data || {};
      const error = typeof d.error === "string" ? d.error : "error";
      if (!started) finish({ ok: false, error: "protocol" });
      else finish(d.ok === true ? { ok: true, states: d.states, customData: d.customData } : { ok: false, error });
    };
    // An ErrorEvent (it has a message) comes from running the worker's code; the prelude itself
    // can't fail, so it is the script's own error, also before ready (a compile error). Only a
    // worker script that failed to load (a plain Event) is worth another try (r1 Should 4).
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
