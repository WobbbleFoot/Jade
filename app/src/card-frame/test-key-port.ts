/**
 * Test helper (F4): plays the part of the real frame bootstrap. Dispatches the first `ready` with a
 * fake private key port and returns a function that delivers a key on it, the only path by which a
 * frame key can reach the host.
 */
import { act } from "@testing-library/react";

interface FakePort {
  onmessage: ((e: { data: unknown }) => void) | null;
  close: () => void;
}

export function connectKeyPort(iframe: HTMLIFrameElement | null | undefined) {
  const win = iframe?.contentWindow;
  if (!win) throw new Error("no frame");
  const port: FakePort = { onmessage: null, close: () => undefined };
  const ready = new MessageEvent("message", { source: win, data: { v: 1, type: "ready" } });
  Object.defineProperty(ready, "ports", { value: [port] });
  act(() => {
    window.dispatchEvent(ready);
  });
  const press = (key: string, mods: { ctrlKey?: boolean; code?: string } = {}) => {
    act(() => {
      port.onmessage?.({
        data: {
          v: 1,
          type: "key",
          key,
          ...(mods.code === undefined ? {} : { code: mods.code }),
          ctrlKey: mods.ctrlKey ?? false,
          metaKey: false,
          altKey: false,
          shiftKey: false,
          repeat: false,
        },
      });
    });
  };
  /** A real ↩ in the type-in box (T1): it comes on the port as well. */
  const submit = (value: string) => {
    act(() => {
      port.onmessage?.({ data: { v: 1, type: "typeAnswer", value, submit: true } });
    });
  };
  /** The user opened a link in the card (STUDY-WIRE B). */
  const link = (url: string) => {
    act(() => {
      port.onmessage?.({ data: { v: 1, type: "link:open", url } });
    });
  };
  return Object.assign(press, { submit, link });
}

/** What card JS can do: post a `key` message on the window, which the host must ignore. */
export function forgeWindowKey(iframe: HTMLIFrameElement | null | undefined, key: string) {
  const win = iframe?.contentWindow;
  if (!win) throw new Error("no frame");
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", {
        source: win,
        data: {
          v: 1,
          type: "key",
          key,
          ctrlKey: false,
          metaKey: false,
          altKey: false,
          shiftKey: false,
          repeat: false,
        },
      }),
    );
  });
}
