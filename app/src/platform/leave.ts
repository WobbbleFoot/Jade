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
 * again. Nothing holds that request, so the window closes by itself. A page with nothing to lose
 * doesn't listen at all, so its window closes even if the page hangs. A page with `commitsOnBlur`
 * always listens: if it hangs, its first close is held, and the shell closes the window at a later
 * one (shell/close.rs watches the closes of Deck Options, Add, Note Types and Browse).
 *
 * Dropping the listener has a gap: Tauri removes the page's handler at once, the shell's entry only
 * when its command has run, and a close in between is held and reaches nobody. A page that saves
 * every few words would open that gap after each save, so with `stay` it keeps listening once it had
 * something to lose, and closes at once when all is saved. Not for main: its close sync takes a
 * second request as "close now".
 *
 * Quit closes the windows that can ask one at a time (shell/close.rs). Staying in one of them ends
 * the quit, so the shell is told (`windows_cancel_quit`). So is it when the page goes while a close
 * still waits here (a profile switch loads the screens anew).
 */
import { isTauri } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { commands } from "../ipc/bindings";

type Go = () => void;

/**
 * One per page here with something to lose: asks before running `go`. The newest asks: a sheet lies
 * over the screen it was opened on.
 */
const guards: ((go: Go) => void)[] = [];

/** Runs `go` now if nothing here is unsaved; otherwise the page asks, and `go` runs if it may. */
export function leaving(go: Go): void {
  const guard = guards.at(-1);
  if (guard) guard(go);
  else go();
}

/** Something here is unsaved, so `leaving` would ask (or may be: a `commitsOnBlur` page). */
export const wouldLose = (): boolean => guards.length > 0;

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
  let released: Promise<void> | undefined;
  return {
    release: () => {
      holding = false;
      // Tauri types the unlisten function as returning nothing, but it resolves once the shell
      // has dropped the listener. Closing before that would be held again, by nobody.
      released ??= listening.then(async (off) => {
        await (off as (() => void | Promise<void>) | undefined)?.();
      });
      return released;
    },
  };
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
  /** Keeps holding the window's close from the first edit until the page goes (not in main). */
  stay?: boolean;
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
  { busy = false, onDiscard, commitsOnBlur = false, saveNow, stay = false }: LeaveGuardOptions = {},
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
  const pending = unsaved || busy;
  const armed = pending || commitsOnBlur;
  // The same for the window's close, which is let go only to close: a close that failed.
  const [closeRound, setCloseRound] = useState(0);
  const [stays, setStays] = useState(false);
  if (stay && armed && !stays) setStays(true);
  const holding = armed || stays;
  /** This page's entry in `guards` while it is armed. */
  const entry = useRef<((go: Go) => void) | null>(null);

  useEffect(() => {
    if (!armed) return;
    const ask = (go: Go) => {
      if (waiting.current) return;
      if (commitsOnBlur) commitField();
      wait({ go });
      autosave.current?.();
    };
    entry.current = ask;
    guards.push(ask);
    const off = () => {
      const at = guards.indexOf(ask);
      if (at >= 0) guards.splice(at, 1);
    };
    disarm.current = off;
    return () => {
      entry.current = null;
      off();
    };
  }, [armed, commitsOnBlur, round, wait]);

  useEffect(() => {
    if (!holding) return;
    const close = () => {
      held
        .release()
        .then(async () => (await currentWindow())?.close())
        .catch((error: unknown) => {
          console.error("could not close the window", error);
          setRound((n) => n + 1);
          setCloseRound((n) => n + 1);
          cancelQuit();
        });
    };
    const held = holdClose(() => {
      // A newer page asks first. Agreeing there closes again, and then this one asks.
      if (guards.length > 0 && guards.at(-1) !== entry.current) return;
      if (waiting.current?.closes) return;
      if (!entry.current) {
        // Kept by `stay`: everything is saved.
        close();
        return;
      }
      if (commitsOnBlur) commitField();
      wait({ go: close, closes: true });
      autosave.current?.();
    });
    return () => {
      held.release().catch(() => undefined);
    };
  }, [holding, commitsOnBlur, closeRound, wait]);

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
