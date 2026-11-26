/**
 * Versioned postMessage protocol between the app (host) and a sandboxed plugin frame (P14.01).
 * Plugin to host messages are untrusted: strictly validated, size-capped, and dropped on any
 * deviation. The frame has an opaque origin, so the host authenticates by `event.source`.
 */

export const PLUGIN_PROTOCOL_VERSION = 1;
/** Largest accepted message (serialised), to bound memory a hostile plugin can make us hold. */
export const MAX_MESSAGE_BYTES = 256 * 1024;

export type PluginToHost =
  | { v: 1; type: "hello" }
  | { v: 1; type: "call"; id: number; method: string; params: unknown }
  | { v: 1; type: "hook:register"; hook: string }
  | { v: 1; type: "hook:result"; id: number; ok: true; value: unknown }
  | { v: 1; type: "hook:result"; id: number; ok: false; error: string };

export type HostToPlugin =
  | { v: 1; type: "result"; id: number; ok: true; value: unknown }
  | { v: 1; type: "result"; id: number; ok: false; error: string }
  | { v: 1; type: "hook"; id: number; hook: string; payload: unknown };

interface RawMessage {
  v?: unknown;
  type?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
  hook?: unknown;
  ok?: unknown;
  value?: unknown;
  error?: unknown;
}
const isRecord = (x: unknown): x is RawMessage =>
  typeof x === "object" && x !== null && !Array.isArray(x);
const isId = (x: unknown): x is number =>
  typeof x === "number" && Number.isSafeInteger(x) && x >= 0;
const NAME = /^[A-Za-z][A-Za-z0-9.]{0,63}$/;

function sizeOk(data: unknown): boolean {
  try {
    return JSON.stringify(data).length <= MAX_MESSAGE_BYTES;
  } catch {
    return false;
  }
}

/** Validates an untrusted message; `null` means drop it. */
export function parsePluginMessage(data: unknown): PluginToHost | null {
  if (!isRecord(data) || data.v !== PLUGIN_PROTOCOL_VERSION || typeof data.type !== "string") {
    return null;
  }
  if (!sizeOk(data)) return null;
  switch (data.type) {
    case "hello":
      return { v: 1, type: "hello" };
    case "call":
      if (!isId(data.id) || typeof data.method !== "string" || !NAME.test(data.method)) {
        return null;
      }
      return { v: 1, type: "call", id: data.id, method: data.method, params: data.params };
    case "hook:register":
      if (typeof data.hook !== "string" || !NAME.test(data.hook)) return null;
      return { v: 1, type: "hook:register", hook: data.hook };
    case "hook:result":
      if (!isId(data.id)) return null;
      if (data.ok === true)
        return { v: 1, type: "hook:result", id: data.id, ok: true, value: data.value };
      if (data.ok === false && typeof data.error === "string") {
        return {
          v: 1,
          type: "hook:result",
          id: data.id,
          ok: false,
          error: data.error.slice(0, 500),
        };
      }
      return null;
    default:
      return null;
  }
}
