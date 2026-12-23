/**
 * Files dropped on a field in the app (DROP-MEDIA). The native window takes every file drop, so
 * the page gets no `drop` event: the shell sends `files_dropped` with the names and the point, and
 * stores the files this window asks for (`app/src-tauri/src/shell/dropped.rs`).
 */
import { type RefObject, useEffect, useRef } from "react";
import { detectPlatform, type Platform } from "../../design/theme";
import { events, type FilesDroppedEvent } from "../../ipc/bindings";
import { webviewZoom } from "../../platform/zoom";

/**
 * A point of the window as a point of the page. Windows reports physical pixels, and its
 * `devicePixelRatio` includes the zoom; macOS and Linux report logical pixels, unzoomed.
 */
export function windowPoint(
  x: number,
  y: number,
  platform: Platform = detectPlatform(),
): [number, number] {
  const scale = platform === "win" ? window.devicePixelRatio : webviewZoom();
  return [x / scale, y / scale];
}

/** Calls `onDrop` for the files dropped on `target` (not on something drawn over it). */
export function useDroppedFiles(
  target: RefObject<HTMLElement | null>,
  onDrop: (drop: FilesDroppedEvent) => void,
): void {
  const latest = useRef(onDrop);
  useEffect(() => {
    latest.current = onDrop;
  });
  useEffect(() => {
    let live = true;
    const listening = import("@tauri-apps/api/webviewWindow").then(
      ({ getCurrentWebviewWindow }) => {
        const received = ({ payload }: { payload: FilesDroppedEvent }) => {
          const at = document.elementFromPoint(...windowPoint(payload.x, payload.y));
          if (live && target.current?.contains(at)) latest.current(payload);
        };
        let win: ReturnType<typeof getCurrentWebviewWindow>;
        try {
          win = getCurrentWebviewWindow();
        } catch {
          return events.filesDropped.listen(received); // a plain browser (the mock)
        }
        return events.filesDropped(win).listen(received);
      },
    );
    listening.catch(() => undefined); // no shell to listen to
    return () => {
      live = false;
      listening
        // `unlisten` is async inside, so its result is awaited here for the catch below.
        .then((unlisten: () => unknown) => unlisten())
        .catch(() => undefined); // the webview (or a test's IPC mock) is already gone
    };
  }, [target]);
}
