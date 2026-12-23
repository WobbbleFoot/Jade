/**
 * A window that treats close requests as Tauri does (tests): a request is held while a page
 * listens, else the window closes; `destroy` is refused, as in every window but main.
 *
 * Dropping a listener takes two steps, as in Tauri (@tauri-apps/api event.js `_unlisten`): the page's
 * handler goes at once, the shell's entry when its command has run. A request in between is held by
 * the shell and reaches nobody.
 */
export interface FakeWindow {
  closed: boolean;
  /** Every listener the shell knows of (it holds close requests while there is one). */
  listeners: number;
  /** How many times the page registered a listener. */
  registered: number;
  /** The shell drops a listener only once this resolves (its command is on its way). */
  dropping: Promise<void>;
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
  let shell = 0;
  const w: FakeWindow = {
    closed: false,
    refuseClose: false,
    registered: 0,
    dropping: Promise.resolve(),
    get listeners() {
      return shell;
    },
    requestClose: () => {
      if (shell === 0) {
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
        w.registered += 1;
        shell += 1;
        handlers.add(handler);
        return async () => {
          if (!handlers.delete(handler)) return;
          await w.dropping;
          shell -= 1;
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
