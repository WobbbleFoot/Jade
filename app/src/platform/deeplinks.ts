// Deep links, file opens and drops (P09.06). Rust validates every link before it is emitted
// (app/src-tauri/src/shell/open.rs); this parses the two allowed forms for the UI:
//   athena://import?file=<encoded path>  → open the Import sheet for a local package
//   athena://study/<encoded deck name>   → study that deck
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { commands, events } from "../ipc/bindings";

export type DeepLink = { kind: "import"; file: string } | { kind: "study"; deck: string };

/** Parses a validated link; anything else (or malformed encoding) is `null`. */
export function parseDeepLink(url: string): DeepLink | null {
  const importPrefix = "athena://import?file=";
  const studyPrefix = "athena://study/";
  try {
    if (url.startsWith(importPrefix)) {
      const file = decodeURIComponent(url.slice(importPrefix.length));
      return file ? { kind: "import", file } : null;
    }
    if (url.startsWith(studyPrefix)) {
      const deck = decodeURIComponent(url.slice(studyPrefix.length));
      return deck ? { kind: "study", deck } : null;
    }
  } catch {
    return null; // malformed percent-encoding
  }
  return null;
}

/**
 * Delivers links to `handler`: first the ones queued before the UI was ready (first-launch
 * file arguments), then live `deep_link` events for this window. Returns an unsubscribe.
 * Call once from the main window (the Import sheet / study routing owns `handler`).
 */
export function installDeepLinks(handler: (link: DeepLink) => void): () => void {
  const handle = (url: string) => {
    const link = parseDeepLink(url);
    if (link) handler(link);
  };
  let unlisten: (() => void) | undefined;
  let cancelled = false;
  void events
    .deepLink(getCurrentWebviewWindow())
    .listen((event) => {
      handle(event.payload.url);
    })
    .then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    })
    .then(async () => {
      // Subscribe first, then drain the queue, so nothing falls between the two.
      for (const url of await commands.appTakeDeepLinks()) handle(url);
    });
  return () => {
    cancelled = true;
    unlisten?.();
  };
}
