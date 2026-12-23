/**
 * A window that treats close requests as Tauri does (tests): a request is held while a page
 * listens, else the window closes; `destroy` is refused, as in every window but main.
 */
export interface FakeWindow {
  closed: boolean;
  /** Every handler the page registered and has not dropped. */
  listeners: number;
  /** `close()` fails. */
  refuseClose: boolean;
  /** The user (or the page) asks to close the window. */
  requestClose: () => void;
  /** Pages listening for `window_target_changed`. */
  readonly targetListeners: number;
  /** The shell sends this window an event. */
  emit: (event: string, payload?: unknown) => void;
  api: {
    listen: (event: string, handler: (event: { payload: unknown }) => void) => Promise<() => void>;
    onCloseRequested: (
      handler: (event: { preventDefault: () => void }) => void,
    ) => Promise<() => Promise<void>>;
    close: () => Promise<void>;
    destroy: () => Promise<void>;
  };
}

export function fakeWindow(): FakeWindow {
  const handlers = new Set<(event: { preventDefault: () => void }) => void>();
  const events = new Map<string, Set<(event: { payload: unknown }) => void>>();
  const w: FakeWindow = {
    closed: false,
    refuseClose: false,
    get listeners() {
      return handlers.size;
    },
    requestClose: () => {
      if (handlers.size === 0) {
        w.closed = true;
        return;
      }
      for (const handler of [...handlers]) {
        const event = { prevented: false };
        handler({
          preventDefault: () => {
            event.prevented = true;
          },
        });
        // The JS wrapper destroys a window whose close wasn't prevented.
        if (!event.prevented) void w.api.destroy();
      }
    },
    get targetListeners() {
      return events.get("window_target_changed")?.size ?? 0;
    },
    emit: (event, payload = null) => {
      for (const handler of [...(events.get(event) ?? [])]) handler({ payload });
    },
    api: {
      listen: async (event, handler) => {
        await Promise.resolve();
        const all = events.get(event) ?? new Set();
        events.set(event, all.add(handler));
        return () => {
          all.delete(handler);
        };
      },
      onCloseRequested: async (handler) => {
        await Promise.resolve();
        handlers.add(handler);
        return async () => {
          await Promise.resolve();
          handlers.delete(handler);
        };
      },
      close: () => {
        if (w.refuseClose) return Promise.reject(new Error("window.close not allowed"));
        w.requestClose();
        return Promise.resolve();
      },
      destroy: () => Promise.reject(new Error("window.destroy not allowed")),
    },
  };
  return w;
}
