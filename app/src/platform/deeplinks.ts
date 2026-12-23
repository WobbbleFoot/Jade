// Deep links, file opens and drops (P09.06). Rust validates every link before it is emitted
// (app/src-tauri/src/shell/open.rs); this parses the two allowed forms for the UI:
//   jade://import?file=<encoded path>  → open the Import sheet for a local package
//   jade://study/<encoded deck name>   → study that deck
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { commands, events } from "../ipc/bindings";

/** A study link's `deck` is null when its name can't be decoded (never from `parseDeepLink`). */
export type DeepLink = ImportLink | { kind: "study"; deck: string | null };
/** `refused` never comes from the shell: a dropped file or folder that Import can't open, by name. */
export type ImportLink = { kind: "import"; file: string } | { kind: "refused"; name: string };

const STUDY_PREFIX = "jade://study/";

/** Parses a validated link; anything else (or malformed encoding) is `null`. */
export function parseDeepLink(url: string): DeepLink | null {
  const importPrefix = "jade://import?file=";
  try {
    if (url.startsWith(importPrefix)) {
      const file = decodeURIComponent(url.slice(importPrefix.length));
      return file ? { kind: "import", file } : null;
    }
    if (url.startsWith(STUDY_PREFIX)) {
      const deck = decodeURIComponent(url.slice(STUDY_PREFIX.length));
      return deck ? { kind: "study", deck } : null;
    }
  } catch {
    return null; // malformed percent-encoding
  }
  return null;
}

/** Opens a link; `false` leaves it waiting (`openWaitingLinks` offers it again). */
export type LinkOpener = (link: DeepLink) => false | Promise<void>;

// The page listens and takes the shell's queue once, and keeps what isn't open yet: a component
// that mounts twice (StrictMode, a remount) neither opens a link twice nor loses one.
let connected = false;
let opener: LinkOpener | null = null;
let opening = false;
let waiting: DeepLink[] = [];

/**
 * Opens a link after the ones that already wait. A web page can send any number of study links,
 * so only the newest of them waits (as in the shell's own queue, `shell/open.rs`); files keep
 * their order.
 */
export function openLink(link: DeepLink): void {
  if (link.kind === "study") waiting = waiting.filter((w) => w.kind !== "study");
  waiting.push(link);
  openWaitingLinks();
}

function receive(url: string): void {
  const link = parseDeepLink(url);
  if (link) openLink(link);
  // The shell passes a study link on without decoding it, so its name can be unreadable.
  else if (url.startsWith(STUDY_PREFIX)) openLink({ kind: "study", deck: null });
}

/** Opens the links that wait, in order, one at a time, until the opener leaves one waiting. */
export function openWaitingLinks(): void {
  const link = waiting[0];
  if (opening || !link || !opener) return;
  const opened = opener(link);
  if (opened === false) return;
  waiting.shift();
  opening = true;
  void opened.finally(() => {
    opening = false;
    openWaitingLinks();
  });
}

/** This window's `deep_link` events; a plain browser (the mock) has no window to listen on. */
function linkEvents() {
  try {
    return events.deepLink(getCurrentWebviewWindow());
  } catch {
    return events.deepLink;
  }
}

async function connect(): Promise<void> {
  // Subscribe first, then drain the queue, so nothing falls between the two.
  await linkEvents().listen(({ payload }) => {
    receive(payload.url);
  });
  for (const url of await commands.appTakeDeepLinks()) receive(url);
}

/**
 * Delivers links to `open`: first the ones queued before the UI was ready (first-launch file
 * arguments), then live `deep_link` events for this window. Main window only. After the returned
 * cleanup, links wait for the next install.
 */
export function installDeepLinks(open: LinkOpener): () => void {
  opener = open;
  openWaitingLinks();
  if (!connected) {
    connected = true;
    connect().catch((error: unknown) => {
      connected = false;
      console.error("could not listen for links", error);
    });
  }
  return () => {
    if (opener === open) opener = null;
  };
}

/** A new page, for tests: nothing connected, nothing waiting. */
export function resetDeepLinks(): void {
  connected = false;
  opener = null;
  opening = false;
  waiting = [];
}
