/**
 * Sync when closing (SYNC_PROTOCOL §6 "Sync on open/close (default on)"; SYNC-ON-CLOSE).
 *
 * While armed (main window, settings loaded, "Sync when opening and closing" on, signed in), a
 * close request is held: an overlay shows, the collection and then media sync, and the window is
 * destroyed when that ends, whatever the result. Errors close quietly; a full sync required is
 * never asked about while closing (both sides have content, §6) and is left for the next launch
 * (closeRecord.ts).
 *
 * Bounds: an incremental sync gets 30 s, then it is cancelled and the window closes after a 2 s
 * grace. A full sync is not cut off (master change 3: cancelling one mid-transfer is not proven
 * safe, see the SYNC-ON-CLOSE report): it is waited for, and "Close now" asks before abandoning
 * it. A second close request while syncing cancels and closes at once (no grace), except during a
 * full sync, where it asks first; a third closes at once. Either way the window is destroyed by
 * us, so a refused destroy gives the window back instead of leaving the overlay stuck.
 *
 * In the background (SYNC-CLOSE-BG-b, A-SYNC-CLOSE-BG): when no full sync runs, the window asks
 * the shell to hide it, so the close looks instant while the same bounded sync finishes behind
 * it. The shell answers false where an OS keeps the overlay (no answer within 2 s counts as false;
 * a later "hidden" shows the window again), and destroys main itself 45 s after hiding
 * (shell/close.rs). A full sync starting while hidden shows the window again, with the overlay,
 * and it is never hidden again; a refused destroy shows it again too. Opening the app again while
 * the window is hidden (second launch, Dock, menu) cancels the close: the shell shows the window
 * and says so (`close_sync_reopened`), the window is kept, and the sync finishes in it as in an
 * open window: no close record, and a full sync required opens the choice.
 */
import { useEffect, useRef, useState } from "react";
import type { Progress } from "../../ipc/bindings";
import { noop } from "./api";
import { leaving } from "../../platform/leave";
import { type CloseWindowApi, loadCloseWindow, MAIN_WINDOW } from "./closeWindow";
import type { CloseSyncOutcome, SyncController } from "./useSync";

export type { CloseRequest, CloseWindowApi } from "./closeWindow";

/** How long an incremental close sync may take before it is cancelled. */
export const CLOSE_SYNC_LIMIT_MS = 30_000;
/** After cancelling, how long the job gets to stop before the window goes anyway. */
export const CLOSE_SYNC_GRACE_MS = 2_000;
/** Past the limit, how often a running full sync is checked for having ended. */
export const CLOSE_SYNC_FULL_POLL_MS = 1_000;
/** How long the shell gets to answer a hide request; no answer by then counts as "kept visible". */
export const CLOSE_SYNC_HIDE_ANSWER_MS = 2_000;

export interface Timers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

const REAL_TIMERS: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

/** `syncing`: the overlay; `confirmAbandon`: asking before a full sync is abandoned. */
export type ClosePhase = "idle" | "syncing" | "confirmAbandon";

/** How the close ended: the sync's own outcome, or how it was cut short. */
export type CloseResult = CloseSyncOutcome | "timedOut" | "forced" | "destroyFailed" | "reopened";

export interface CloseSyncDeps {
  closeSync: () => Promise<CloseSyncOutcome>;
  cancel: () => Promise<void>;
  isFullRunning: () => boolean;
  destroy: () => Promise<void>;
  /** `CloseWindowApi.background`: hide for the sync (true) or show again (false). */
  background: (on: boolean) => Promise<boolean>;
  /** `SyncController.closeCancelled`: a reopen cancelled the close, the sync goes on in the window. */
  closeCancelled: () => void;
  timers: Timers;
  onPhase: (phase: ClosePhase) => void;
}

export interface CloseSession {
  /** Another close request arrived: true when it must be held (prevented). */
  closeAgain: () => boolean;
  /** The overlay's "Close now". */
  closeNow: () => void;
  confirmAbandon: () => void;
  keepWaiting: () => void;
  /** The shell showed the window again while hidden: true when this cancelled the close. */
  cancelOnReopen: () => boolean;
  done: Promise<CloseResult>;
}

/** Runs one close: sync, bounded, then destroy. */
export function runCloseSync(d: CloseSyncDeps): CloseSession {
  let phase: ClosePhase = "idle";
  // The window is being destroyed, or a close request was let through.
  let ending = false;
  let forcing: "timedOut" | "forced" | null = null;
  let outcome: CloseSyncOutcome | null = null;
  let resolveDone: (r: CloseResult) => void = noop;
  const done = new Promise<CloseResult>((resolve) => {
    resolveDone = resolve;
  });
  const handles: unknown[] = [];
  const later = (fn: () => void, ms: number) => {
    handles.push(d.timers.set(fn, ms));
  };
  const stopTimers = () => {
    for (const h of handles) d.timers.clear(h);
    handles.length = 0;
  };
  const setPhase = (next: ClosePhase) => {
    phase = next;
    d.onPhase(next);
  };

  // The window's part in a background close sync (SYNC-CLOSE-BG-b): "asking" while the shell is
  // asked to hide it, "hidden" once it is, "shown" once the page showed it again itself. Any
  // failure to ask counts as not hidden.
  let hide: "none" | "asking" | "hidden" | "shown" = "none";
  const background = (on: boolean): Promise<boolean> =>
    Promise.resolve()
      .then(() => d.background(on))
      .catch(() => false);
  const show = async () => {
    if (hide !== "hidden") return;
    hide = "shown";
    // The overlay first, so the window comes back showing it.
    setPhase("syncing");
    await background(false);
  };

  // finish() has started: the window is being destroyed (or given back if that fails).
  let destroying = false;
  const finish = async () => {
    if (ending) return;
    ending = true;
    destroying = true;
    stopTimers();
    const result: CloseResult = forcing ?? outcome ?? "failed";
    try {
      await d.destroy();
      resolveDone(result);
    } catch {
      // Not allowed to close (no destroy permission yet): give the window back to the user. The
      // shell shows it if hidden and drops a quit that waited for this close (r1 finding 7).
      await hiding;
      if (hide === "hidden") hide = "shown";
      await background(false);
      setPhase("idle");
      resolveDone("destroyFailed");
    }
  };

  const force = (why: "timedOut" | "forced") => {
    if (ending || forcing) return;
    forcing = why;
    d.cancel().catch(noop);
    later(() => void finish(), CLOSE_SYNC_GRACE_MS);
  };

  const onLimit = () => {
    if (ending || forcing) return;
    if (d.isFullRunning()) later(onLimit, CLOSE_SYNC_FULL_POLL_MS);
    else force("timedOut");
  };

  // While hidden, a full sync starting brings the window back with its overlay, for good.
  const watchFull = () => {
    if (ending || hide !== "hidden") return;
    if (d.isFullRunning()) void show();
    else later(watchFull, CLOSE_SYNC_FULL_POLL_MS);
  };

  void d
    .closeSync()
    .catch((): CloseSyncOutcome => "failed")
    .then((o) => {
      outcome = o;
      void finish();
    });
  later(onLimit, CLOSE_SYNC_LIMIT_MS);
  // A full sync shows the overlay at once; an incremental one first asks to hide the window, and
  // the overlay shows only if the shell keeps it. Asked only after closeSync() has started, so its
  // pessimistic "failed" record is written before the hide: a watchdog destroy then reads at the
  // next launch like any interrupted close sync.
  let hiding: Promise<void> = Promise.resolve();
  if (!d.isFullRunning()) {
    hide = "asking";
    // Not once the window is being destroyed (a second close came first): a hide after the
    // destroy could only leave the shell a background stay for a window that is gone.
    const asked = Promise.resolve().then(() => (ending ? false : background(true)));
    // Bounded (r2 item 8): no answer within CLOSE_SYNC_HIDE_ANSWER_MS counts as "kept visible", so
    // the overlay shows and the visible close goes on, and a refused destroy never waits on it.
    // Its own timer, not `later`: finish() stops those, and its catch path waits for this.
    let late = false;
    const answer = new Promise<boolean>((resolve) => {
      const timer = d.timers.set(() => {
        late = true;
        resolve(false);
      }, CLOSE_SYNC_HIDE_ANSWER_MS);
      void asked.then((h) => {
        d.timers.clear(timer);
        resolve(h);
      });
    });
    // The shell hid the window after the page stopped waiting: show it again (the overlay is up),
    // unless it is being destroyed anyway.
    void asked.then((h) => {
      if (h && late && !destroying) void background(false);
    });
    hiding = answer.then((h) => {
      // Reopened while asking: the shell already showed the window again.
      if (hide !== "asking") return;
      hide = h ? "hidden" : "none";
      if (ending) return;
      if (h) later(watchFull, CLOSE_SYNC_FULL_POLL_MS);
      // The shell keeps the window: now the overlay (r1 finding 6: never a frame of it before a
      // hide).
      else setPhase("syncing");
    });
  } else {
    setPhase("syncing");
  }

  return {
    done,
    closeNow: () => {
      if (ending || forcing) return;
      if (d.isFullRunning()) setPhase("confirmAbandon");
      else force("forced");
    },
    confirmAbandon: () => {
      force("forced");
    },
    keepWaiting: () => {
      if (!ending && !forcing && phase === "confirmAbandon") setPhase("syncing");
    },
    cancelOnReopen: () => {
      // Only a window hidden for this close (or being hidden) can be brought back; the shell also
      // reports the page's own show, which is not the user coming back.
      if (ending || (hide !== "asking" && hide !== "hidden")) return false;
      // D1: the user brought the window back, so the close is cancelled. The window is kept and
      // the sync finishes in it like any sync in an open window: the close bound stops here.
      ending = true;
      hide = "none";
      stopTimers();
      setPhase("idle");
      // No close record, and a full sync required opens the choice (r2 item 6).
      d.closeCancelled();
      resolveDone("reopened");
      return true;
    },
    closeAgain: () => {
      if (ending) return false;
      if (!forcing && phase !== "confirmAbandon" && d.isFullRunning()) {
        setPhase("confirmAbandon");
        return true;
      }
      // Close at once, but through finish() rather than letting the request through: Tauri would
      // destroy unobserved, and a refused destroy must still give the window back.
      if (!forcing) {
        forcing = "forced";
        d.cancel().catch(noop);
      }
      void finish();
      return true;
    },
  };
}

export interface SyncOnCloseOptions {
  /** Main-window conditions hold: settings loaded, the setting on, signed in. */
  armed: boolean;
  /** The window; `undefined` loads the current Tauri window, `null` means none. */
  window?: CloseWindowApi | null | undefined;
  timers?: Timers | undefined;
}

export interface CloseSyncView {
  phase: ClosePhase;
  fullRunning: boolean;
  progress: Progress | null;
  closeNow: () => void;
  confirmAbandon: () => void;
  keepWaiting: () => void;
}

/** Holds the main window's close for a sync while armed; the overlay's state and actions. */
export function useSyncOnClose(
  sync: SyncController,
  { armed, window: given, timers = REAL_TIMERS }: SyncOnCloseOptions,
): CloseSyncView {
  const [phase, setPhase] = useState<ClosePhase>("idle");
  // Destroying failed once: stop holding closes for the rest of this window's life.
  const [broken, setBroken] = useState(false);
  const session = useRef<CloseSession | null>(null);
  const latest = useRef(sync);
  useEffect(() => {
    latest.current = sync;
  });

  useEffect(() => {
    if (!armed || broken || given === null) return;
    // Read through a function: the cleanup may run while the async body awaits.
    const life: { disposed: boolean; off: (() => void) | null } = { disposed: false, off: null };
    const gone = () => life.disposed;
    void (async () => {
      const win = given ?? (await loadCloseWindow());
      if (gone() || win?.label !== MAIN_WINDOW) return;
      const unlistenClose = await win.onCloseRequested((event) => {
        const running = session.current;
        if (running) {
          if (running.closeAgain()) event.preventDefault();
          return;
        }
        event.preventDefault();
        // Unsaved work is asked about first (platform/leave.ts); if it may go, the sync starts.
        leaving(() => {
          if (session.current) return;
          const s = latest.current;
          const next = runCloseSync({
            closeSync: s.closeSync,
            cancel: s.cancel,
            isFullRunning: s.isFullRunning,
            destroy: () => win.destroy(),
            background: (on) => win.background(on),
            closeCancelled: s.closeCancelled,
            timers,
            onPhase: setPhase,
          });
          session.current = next;
          void next.done.then((result) => {
            if (result !== "destroyFailed") return;
            session.current = null;
            setBroken(true);
          });
        });
      });
      // D1: the shell showed the window again while it was hidden for its close sync (second
      // launch, Dock, menu): the close is cancelled and the next close starts a new one. A window
      // without the event (a test fake) just never reports it.
      const unlistenReopen = await Promise.resolve()
        .then(() =>
          win.onReopened(() => {
            if (session.current?.cancelOnReopen()) session.current = null;
          }),
        )
        .catch(() => noop);
      const unlisten = () => {
        unlistenClose();
        unlistenReopen();
      };
      if (gone()) unlisten();
      else life.off = unlisten;
    })();
    return () => {
      life.disposed = true;
      life.off?.();
    };
  }, [armed, broken, given, timers]);

  return {
    phase,
    fullRunning: sync.state.fullRunning,
    progress: sync.state.progress,
    closeNow: () => session.current?.closeNow(),
    confirmAbandon: () => session.current?.confirmAbandon(),
    keepWaiting: () => session.current?.keepWaiting(),
  };
}
