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
 * doesn't listen at all, so its window closes even if the page hangs. Except one with
 * `commitsOnBlur`: it always listens, so while it hangs only Quit gets past it (the shell's ping,
 * shell/close.rs).
 *
 * Quit closes the windows that can ask one at a time (shell/close.rs). Staying in one of them ends
 * the quit, so the shell is told (`windows_cancel_quit`).
 */
import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { commands } from "../ipc/bindings";

type Go = () => void;

/** Asks before running `go`, while a page here has something to lose. */
let guard: ((go: Go) => void) | null = null;

/** Runs `go` now if nothing here is unsaved; otherwise the page asks, and `go` runs if it may. */
export function leaving(go: Go): void {
  if (guard) guard(go);
  else go();
}

/** Something here is unsaved, so `leaving` would ask (or may be: a `commitsOnBlur` page). */
export const wouldLose = (): boolean => guard !== null;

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

/** Commits the text field being edited, and gives it focus back for a user who stays. */
function commitField(): void {
  const field = document.activeElement;
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
  flushSync(() => {
    field.blur();
  });
  field.focus({ preventScroll: true });
}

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
}

export interface LeaveQuestion {
  /** Show the question. */
  open: boolean;
  /** "Keep Editing", or the question dismissed (Escape). Does nothing once it is answered. */
  keep: () => void;
  /** "Discard Changes": the work goes, and what was asked for happens. */
  discard: () => void;
}

/** Guards this page while `unsaved` (see the file comment). One page per window uses it. */
export function useLeaveGuard(
  unsaved: boolean,
  { busy = false, onDiscard, commitsOnBlur = false }: LeaveGuardOptions = {},
): LeaveQuestion {
  const [asked, setAsked] = useState<{ go: Go } | null>(null);
  // Bumped when closing failed: the window is still here, so it is guarded again.
  const [round, setRound] = useState(0);
  const disarm = useRef<() => void>(() => undefined);
  // The question on show was answered: an alert reports that it closed after "Discard" too.
  const answered = useRef(false);
  const pending = unsaved || busy;
  const armed = pending || commitsOnBlur;

  useEffect(() => {
    if (!armed) return;
    const ask = (go: Go) => {
      if (commitsOnBlur) commitField();
      setAsked((already) => already ?? { go });
    };
    const close = () => {
      held
        .release()
        .then(async () => (await currentWindow())?.close())
        .catch((error: unknown) => {
          console.error("could not close the window", error);
          setRound((n) => n + 1);
          cancelQuit();
        });
    };
    const held = holdClose(() => {
      if (commitsOnBlur) commitField();
      setAsked((already) => (already?.go === close ? already : { go: close }));
    });
    guard = ask;
    const off = () => {
      if (guard === ask) guard = null;
    };
    disarm.current = off;
    return () => {
      off();
      held.release().catch(() => undefined);
    };
  }, [armed, commitsOnBlur, round]);

  useEffect(() => {
    answered.current = false;
  }, [asked]);

  // Nothing to ask about: the save someone waited for went through, or nothing had been typed.
  useEffect(() => {
    if (!asked || pending) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- runs what was asked for, once
    setAsked(null);
    asked.go();
  }, [asked, pending]);

  return {
    open: asked !== null && unsaved && !busy,
    keep: () => {
      if (!asked || answered.current) return;
      setAsked(null);
      cancelQuit();
    },
    discard: () => {
      if (!asked || answered.current) return;
      answered.current = true;
      setAsked(null);
      // A page that is always held stays guarded: it may still be here afterwards.
      if (!commitsOnBlur) disarm.current();
      onDiscard?.();
      asked.go();
    },
  };
}
