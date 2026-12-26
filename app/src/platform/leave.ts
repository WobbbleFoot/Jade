/**
 * Asking before unsaved work is lost (ASK-BEFORE-LOSING). A page with something to lose calls
 * `useLeaveGuard`; whatever would throw the page away (another screen, another item, closing the
 * window) goes through `leaving`, or, for the window, through the close request held here.
 *
 * The page shows its own question. One is open at a time: a move asked for meanwhile is dropped,
 * and a close takes the place of the move it was opened for (Quit waits for this window to go).
 *
 * Closing needs no permission to destroy the window (only main may, capability_lock.rs): the
 * request is prevented, and once the user has agreed the page stops listening and asks to close
 * again. Nothing holds that request, so the window closes by itself.
 *
 * The window has one listener for its close, which hands each request to the newest page that asks,
 * and closes at once if there is none. It listens from the moment such a page opens
 * (`useCloseHold`), not from the first change: starting to listen takes a lazy import and a round
 * trip to the shell, and a close within that time would take what was just typed with it. Stopping
 * has a gap too: Tauri removes the page's handler at once, the shell's entry only when its command
 * has run, and a close in between is held and reaches nobody. So a window stops only to close, or
 * when its last such page goes. If the page hangs, its first close is held, and the shell closes the
 * window at a later one (shell/close.rs watches main, Deck Options, Add, Note Types and Browse).
 *
 * In a build with sync, main listens only while something is unsaved: its close sync has a listener
 * of its own, which asks through `leaving` and takes a second request as "close now".
 *
 * Quit closes the windows that can ask one at a time (shell/close.rs). Staying in one of them ends
 * the quit, so the shell is told (`windows_cancel_quit`). So is it when the page goes while a close
 * still waits here (a profile switch loads the screens anew).
 *
 * Grades need no question (QUIT-KEEPS): a close gives the one that still waits (`beforeClose`), then
 * waits until the core has written them all (`closeAfter`), also when Study was left meanwhile. One
 * that fails or takes too long keeps the window open, once, and the user is told. The close sync of a
 * build with sync doesn't wait for them yet.
 */
import { isTauri } from "@tauri-apps/api/core";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { commands, type WindowKind } from "../ipc/bindings";
import { featureEnabled } from "./features";
import { currentWindowKind } from "./windows";

type Go = () => void;

interface Guard {
  /** Asks before running `go`. */
  ask: (go: Go) => void;
  /** Asks before the window closes. */
  close: () => void;
  /** Whether something is unsaved now. */
  unsaved: () => boolean;
}

/**
 * One per page here with something to lose. The newest asks: a sheet lies over the screen it was
 * opened on.
 */
const guards: Guard[] = [];

/** Runs `go` now if nothing here is unsaved; otherwise the page asks, and `go` runs if it may. */
export function leaving(go: Go): void {
  const guard = guards.at(-1);
  if (guard) guard.ask(go);
  else go();
}

/** Something here is unsaved, so `leaving` would ask (or may be: a `commitsOnBlur` page). */
export const wouldLose = (): boolean => guards.length > 0;

/** Something here is unsaved, for a caller that can't ask. */
export const hasUnsaved = (): boolean => guards.some((guard) => guard.unsaved());

/** The current window, or null outside Tauri (nothing to hold there). */
async function currentWindow() {
  if (!isTauri()) return null;
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

/** The user stays: a quit that waited for this window is over. */
function cancelQuit(): void {
  if (!isTauri()) return;
  commands.windowsCancelQuit().catch((error: unknown) => {
    console.error("could not drop the quit", error);
  });
}

/** Holds this window's close requests and reports each; `release` resolves once it no longer does. */
function holdClose(onRequest: () => void): { release: () => Promise<void> } {
  let holding = true;
  const listening = currentWindow().then((win) =>
    win && holding
      ? win.onCloseRequested((event) => {
          event.preventDefault();
          if (holding) onRequest();
        })
      : undefined,
  );
  listening.catch((error: unknown) => {
    console.error("could not hold the window's close", error);
  });
  return {
    release: async () => {
      holding = false;
      const off = (await listening) as (() => void | Promise<void>) | undefined;
      // Tauri types the unlisten function as returning nothing, but it resolves once the shell
      // has dropped the listener. Closing before that would be held again, by nobody.
      await off?.();
    },
  };
}

/** The windows that hold their close from the start: the shell watches them (shell/close.rs). */
const HELD: ReadonlySet<WindowKind> = new Set(["add", "browse", "deckOptions", "noteTypes"]);
const heldFromStart = (): boolean => {
  const kind = currentWindowKind();
  return HELD.has(kind) || (kind === "main" && !featureEnabled("sync"));
};

/** This window's listener, while it has one. */
let hold: ReturnType<typeof holdClose> | null = null;
/** Resolves once the listener dropped last is gone from the shell. */
let dropped: Promise<void> = Promise.resolve();
/** How many pages here can have something to lose (`useCloseHold`). */
let pages = 0;
/** What to do when closing failed: the pages that agreed to it ask again. */
const failed = new Set<() => void>();

function dropHold(): void {
  if (!hold) return;
  dropped = hold.release();
  hold = null;
  dropped.catch(() => undefined);
}

/** Whether a close has to be held now. */
const holds = (): boolean =>
  guards.length > 0 || ((pages > 0 || writes.size > 0) && heldFromStart());

/** Starts or stops listening, by what is on screen now. */
function updateHold(): void {
  if (holds()) hold ??= holdClose(requestClose);
  // Not at once: a page that is built anew is gone for a moment only.
  else
    queueMicrotask(() => {
      if (!holds()) dropHold();
    });
}

/** Writes a close waits for: whether each worked, and how to tell the user that it didn't. */
const writes = new Map<Promise<boolean>, () => void>();
/** What gives the core work that still waits in a page. */
const flushes = new Set<() => void>();
/** A close waits for `writes`. */
let writing = false;

/** Runs `flush` first whenever this window is asked to close. Returns how to stop. */
export function beforeClose(flush: () => void): () => void {
  flushes.add(flush);
  return () => {
    flushes.delete(flush);
  };
}

/**
 * This window closes only once `write` has settled. If it resolves to false, or takes longer than
 * `SAVE_LIMIT_MS`, the window stays open and `tell` runs; the next close doesn't wait for it again.
 */
export function closeAfter(write: Promise<boolean>, tell: () => void): void {
  writes.set(write, tell);
  updateHold();
  void write.then(() => {
    writes.delete(write);
    updateHold();
  });
}

async function closeOnceWritten(): Promise<void> {
  if (writing) return;
  writing = true;
  const waiting = [...writes];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<boolean>((resolve) => {
    timer = setTimeout(resolve, SAVE_LIMIT_MS, false);
  });
  const all = Promise.all(waiting.map(([write]) => write)).then((r) => r.every(Boolean));
  const written = await Promise.race([all, limit]);
  clearTimeout(timer);
  writing = false;
  if (written) {
    requestClose();
    return;
  }
  for (const [write] of waiting) writes.delete(write);
  updateHold();
  cancelQuit();
  // The last one: the earlier ones are written before it, or it isn't either.
  waiting.at(-1)?.[1]();
}

/** The newest page that asks decides; with none left, and nothing to write, the window closes. */
function requestClose(): void {
  for (const flush of flushes) flush();
  const guard = guards.at(-1);
  if (guard) {
    guard.close();
    return;
  }
  if (writes.size > 0) {
    void closeOnceWritten();
    return;
  }
  dropHold();
  dropped
    .then(async () => (await currentWindow())?.close())
    .catch((error: unknown) => {
      console.error("could not close the window", error);
      for (const again of failed) again();
      updateHold();
      cancelQuit();
    });
}

/**
 * Holds this window's close from now on, for a page that can have something to lose (see the file
 * comment). `useLeaveGuard` does it too; a page whose guarded part comes and goes calls it itself.
 */
export function useCloseHold(): void {
  useEffect(() => {
    pages += 1;
    updateHold();
    return () => {
      pages -= 1;
      updateHold();
    };
  }, []);
}

/**
 * Commits the text field being edited (some commit only when they lose focus) and gives it focus
 * back, for a user who stays or keeps typing. What it changed has rendered on return.
 */
export function commitField(): void {
  const field = document.activeElement;
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
  flushSync(() => {
    field.blur();
  });
  field.focus({ preventScroll: true });
}

/** What waits for the answer, or for the save; `closes`: it closes the window. */
interface Asked {
  go: Go;
  closes?: boolean;
}

/** How long leaving waits for the page's own save (`saveNow`) before the user is asked instead. */
export const SAVE_LIMIT_MS = 5_000;

export interface LeaveGuardOptions {
  /** A save is on its way: whoever wants to leave waits for its outcome before being asked. */
  busy?: boolean;
  /** Drops the unsaved work, for a page that stays on screen after "Discard". */
  onDiscard?: () => void;
  /**
   * Fields here commit what was typed only when they lose focus, so `unsaved` can't see it yet:
   * hold every request, and commit the field being edited before deciding.
   */
  commitsOnBlur?: boolean;
  /**
   * Saves now what an autosave still waits to save, so whoever wants to leave waits less. A save
   * that takes longer than `SAVE_LIMIT_MS` asks, so one that never ends can't hold the window.
   */
  saveNow?: () => void;
}

export interface LeaveQuestion {
  /** Show the question. */
  open: boolean;
  /** "Keep Editing", or the question dismissed (Escape). Does nothing once it is answered. */
  keep: () => void;
  /** "Discard Changes": the work goes, and what was asked for happens. */
  discard: () => void;
  /**
   * The save worked and this page is about to be replaced: what waited for the save happens. A page
   * that stays needn't call it.
   */
  saved: () => void;
}

/** Guards this page while `unsaved` (see the file comment). */
export function useLeaveGuard(
  unsaved: boolean,
  { busy = false, onDiscard, commitsOnBlur = false, saveNow }: LeaveGuardOptions = {},
): LeaveQuestion {
  const [asked, setAsked] = useState<Asked | null>(null);
  // `asked` as it is now: the page may be gone before it renders again.
  const waiting = useRef<Asked | null>(null);
  const wait = useCallback((next: Asked | null) => {
    waiting.current = next;
    setAsked(next);
  }, []);
  // Bumped when the page is still here after "Discard" (closing failed, or only a move was asked
  // for): what is unsaved then is guarded again.
  const [round, setRound] = useState(0);
  const autosave = useRef(saveNow);
  useEffect(() => {
    autosave.current = saveNow;
  });
  const disarm = useRef<() => void>(() => undefined);
  const losing = useRef(unsaved);
  useLayoutEffect(() => {
    losing.current = unsaved;
  });
  const pending = unsaved || busy;
  const armed = pending || commitsOnBlur;
  useCloseHold();

  // Before the browser takes the next event, which may be the close.
  useLayoutEffect(() => {
    if (!armed) return;
    const start = (next: Asked) => {
      if (commitsOnBlur) commitField();
      wait(next);
      autosave.current?.();
    };
    const guard: Guard = {
      ask: (go) => {
        if (!waiting.current) start({ go });
      },
      close: () => {
        if (!waiting.current?.closes) start({ go: requestClose, closes: true });
      },
      unsaved: () => {
        if (commitsOnBlur) commitField();
        return losing.current;
      },
    };
    guards.push(guard);
    updateHold();
    const off = () => {
      const at = guards.indexOf(guard);
      if (at >= 0) guards.splice(at, 1);
    };
    disarm.current = off;
    const again = () => {
      if (!guards.includes(guard)) setRound((n) => n + 1);
    };
    failed.add(again);
    return () => {
      failed.delete(again);
      off();
      updateHold();
    };
  }, [armed, commitsOnBlur, round, wait]);

  // Nobody is left to answer a close that waits here; once it was agreed to, or its save worked,
  // nothing waits any more. (StrictMode's extra unmount comes before anything can wait.)
  useEffect(
    () => () => {
      const dropped = waiting.current;
      waiting.current = null;
      if (dropped?.closes) cancelQuit();
    },
    [],
  );

  // Nothing to ask about: the save someone waited for went through, or nothing had been typed.
  useEffect(() => {
    if (!asked || pending) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- runs what was asked for, once
    wait(null);
    // A `commitsOnBlur` page still guards, and would only be asked again.
    if (asked.closes) disarm.current();
    asked.go();
  }, [asked, pending, wait]);

  // The page's own save is taking too long.
  const [late, setLate] = useState<Asked | null>(null);
  const saves = saveNow !== undefined;
  useEffect(() => {
    if (!asked || !saves) return;
    const limit = setTimeout(() => {
      setLate(asked);
    }, SAVE_LIMIT_MS);
    return () => {
      clearTimeout(limit);
    };
  }, [asked, saves]);

  return {
    open: asked !== null && ((unsaved && !busy) || (pending && late === asked)),
    keep: () => {
      // An alert reports that it closed after "Discard" too: nothing waits by then.
      if (!waiting.current) return;
      wait(null);
      cancelQuit();
    },
    discard: () => {
      const now = waiting.current;
      if (!now) return;
      wait(null);
      disarm.current();
      onDiscard?.();
      now.go();
      if (!now.closes) setRound((n) => n + 1);
    },
    saved: () => {
      const now = waiting.current;
      if (!now) return;
      wait(null);
      disarm.current();
      now.go();
    },
  };
}
