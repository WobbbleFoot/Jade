// Plugin-side SDK (P14.01, docs/PLUGINS.md). Runs inside the sandboxed plugin frame (opaque
// origin, no IPC, no network). The only door out is postMessage to the host, which checks every
// call against the permissions the user approved.
(() => {
  "use strict";
  // The frame document loads only this file; the plugin's entry script is added below, and only
  // inside a frame. As a top-level page this document defines nothing and loads nothing.
  if (globalThis.top === globalThis) return;
  const V = 1;
  const pending = new Map();
  const hooks = new Map();
  let nextId = 1;
  const post = (m) => parent.postMessage(m, "*");
  addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const m = e.data;
    if (!m || m.v !== V) return;
    if (m.type === "result" && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.ok) p.resolve(m.value);
      else p.reject(new Error(String(m.error)));
    } else if (m.type === "hook") {
      const fn = hooks.get(m.hook);
      Promise.resolve()
        .then(() => (fn ? fn(m.payload) : undefined))
        .then(
          (value) => post({ v: V, type: "hook:result", id: m.id, ok: true, value }),
          (err) => post({ v: V, type: "hook:result", id: m.id, ok: false, error: String(err) }),
        );
    }
  });
  const api = {
    apiVersion: V,
    call(method, params) {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        post({ v: V, type: "call", id, method: String(method), params });
      });
    },
    on(hook, fn) {
      hooks.set(String(hook), fn);
      post({ v: V, type: "hook:register", hook: String(hook) });
    },
  };
  Object.defineProperty(globalThis, "athena", { value: Object.freeze(api), configurable: false });
  post({ v: V, type: "hello" });
  // The entry named on this script's own tag (a path of the plugin scheme, set by the host).
  const own = typeof document === "object" ? document.currentScript : null;
  const entry = own && own.dataset ? own.dataset.entry : "";
  if (typeof entry === "string" && entry.startsWith("/") && !entry.startsWith("//")) {
    const el = document.createElement("script");
    el.type = "module";
    el.src = entry;
    document.head.appendChild(el);
  }
})();
