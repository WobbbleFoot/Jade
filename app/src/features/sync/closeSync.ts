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
 */
import { useEffect, useRef, useState } from "react";
import type { Progress } from "../../ipc/bindings";
import { noop } from "./api";
import { type CloseWindowApi, loadCloseWindow, MAIN_WINDOW } from "./closeWindow";
import type { CloseSyncOutcome, SyncController } from "./useSync";

export type { CloseRequest, CloseWindowApi } from "./closeWindow";

/** How long an incremental close sync may take before it is cancelled. */
export const CLOSE_SYNC_LIMIT_MS = 30_000;
/** After cancelling, how long the job gets to stop before the window goes anyway. */
export const CLOSE_SYNC_GRACE_MS = 2_000;
/** Past the limit, how often a running full sync is checked for having ended. */
export const CLOSE_SYNC_FULL_POLL_MS = 1_000;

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
export type CloseResult = CloseSyncOutcome | "timedOut" | "forced" | "destroyFailed";

export interface CloseSyncDeps {
  closeSync: () => Promise<CloseSyncOutcome>;
  cancel: () => Promise<void>;
  isFullRunning: () => boolean;
  destroy: () => Promise<void>;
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

  const finish = async () => {
    if (ending) return;
    ending = true;
    stopTimers();
    const result: CloseResult = forcing ?? outcome ?? "failed";
    try {
      await d.destroy();
      resolveDone(result);
    } catch {
      // Not allowed to close (no destroy permission yet): give the window back to the user.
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

  setPhase("syncing");
  void d
    .closeSync()
    .catch((): CloseSyncOutcome => "failed")
    .then((o) => {
      outcome = o;
      void finish();
    });
  later(onLimit, CLOSE_SYNC_LIMIT_MS);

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
      const unlisten = await win.onCloseRequested((event) => {
        const running = session.current;
        if (running) {
          if (running.closeAgain()) event.preventDefault();
          return;
        }
        event.preventDefault();
        const s = latest.current;
        const next = runCloseSync({
          closeSync: s.closeSync,
          cancel: s.cancel,
          isFullRunning: s.isFullRunning,
          destroy: () => win.destroy(),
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
