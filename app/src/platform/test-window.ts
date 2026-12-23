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
  api: {
    onCloseRequested: (
      handler: (event: { preventDefault: () => void }) => void,
    ) => Promise<() => Promise<void>>;
    close: () => Promise<void>;
    destroy: () => Promise<void>;
  };
}

export function fakeWindow(): FakeWindow {
  const handlers = new Set<(event: { preventDefault: () => void }) => void>();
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
    api: {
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
