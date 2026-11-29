/**
 * Popups that load after first paint (SIZE-2).
 *
 * Menus, tooltips and the command palette are built on Base UI's floating layer (~145 KB), and
 * none of it is visible when a window first paints. A popup primitive is therefore split in two:
 * a small gate (`Tooltip.tsx`, `Menu.tsx`) that every screen imports, and the real component in
 * its own chunk (`TooltipPopup.tsx`, `MenuPopup.tsx`), loaded once the window is quiet after the
 * gate's first paint, or at the user's first pointer movement or key press, whichever is first.
 *
 * Until the chunk arrives the gate renders the trigger element alone. It is a real control with
 * its own accessible name, so nothing is missing for assistive tech; only the popup is. When the
 * chunk arrives the gate swaps in the Base UI component, which rebuilds the trigger's DOM once.
 * `useLazyTrigger` makes that swap invisible:
 *   - focus that was on (or inside) the trigger is put back on the same element;
 *   - a pointer resting on the trigger is replayed, so a tooltip still opens;
 *   - an interaction that came first (`force()`: a click on a menu button, a right-click) loads
 *     the chunk at once, and the gate then opens the popup itself;
 *   - the swap waits while a pointer button or a key is held, so it never lands between the
 *     press and the release of a click. Nothing the user did is lost.
 * A gate that mounts after the chunk has loaded renders the real component from the start, with
 * no swap: that is every lazily loaded screen, and every test (test/setup.ts preloads the chunks).
 *
 * Not handled: text being typed inside a trigger at the moment of the swap would be lost. The
 * swap happens within moments of first paint, before anyone can be typing in a sidebar row.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

export interface LazyModule<M> {
  /** The module once it has loaded, else null. */
  get: () => M | null;
  /** Starts loading (once) and resolves with the module. A failed load can be retried. */
  load: () => Promise<M>;
  /** Calls `onLoad` when the module has loaded. Returns the unsubscribe function. */
  subscribe: (onLoad: () => void) => () => void;
}

export function lazyModule<M>(loader: () => Promise<M>): LazyModule<M> {
  let value: M | null = null;
  let pending: Promise<M> | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    load: () =>
      (pending ??= loader().then(
        (module) => {
          value = module;
          for (const listener of [...listeners]) listener();
          return module;
        },
        (error: unknown) => {
          pending = null;
          throw error;
        },
      )),
    subscribe: (onLoad) => {
      listeners.add(onLoad);
      return () => {
        listeners.delete(onLoad);
      };
    },
  };
}

/** Runs `task` once the current frame has been painted. Returns a cancel function. */
export function afterPaint(task: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A timeout queued from inside a frame callback runs after that frame is on screen.
  const frame = requestAnimationFrame(() => {
    timer = setTimeout(task, 0);
  });
  return () => {
    cancelAnimationFrame(frame);
    if (timer !== undefined) clearTimeout(timer);
  };
}

/** How long after a paint the window must have been left alone before popup code is fetched. */
const QUIET_MS = 400;
const FIRST_INPUT = ["pointermove", "pointerdown", "keydown", "focusin"] as const;
const quietTasks = new Set<() => void>();
let listeningForFirstInput = false;

function runQuietTasks(): void {
  const tasks = [...quietTasks];
  quietTasks.clear();
  for (const task of tasks) task();
}

/**
 * Runs `task` when the window is quiet: `QUIET_MS` after the next paint and then at the first idle
 * moment, so popup code never competes with the first screen's own loading and rendering (measured:
 * fetched straight after first paint, it delayed the first screen by as much as it had saved). The
 * user's first pointer movement, press, key or focus change runs it at once instead: someone who is
 * about to hover or click must not wait. Returns a cancel function.
 */
export function whenQuiet(task: () => void): () => void {
  quietTasks.add(task);
  if (!listeningForFirstInput) {
    listeningForFirstInput = true;
    const onFirstInput = () => {
      for (const type of FIRST_INPUT) window.removeEventListener(type, onFirstInput, true);
      listeningForFirstInput = false;
      runQuietTasks();
    };
    for (const type of FIRST_INPUT) {
      window.addEventListener(type, onFirstInput, { capture: true, passive: true });
    }
  }
  let idle: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    if (quietTasks.delete(task)) task();
  };
  const cancelPaint = afterPaint(() => {
    timer = setTimeout(() => {
      // WKWebView and WebKitGTK have no requestIdleCallback: the delay alone is the signal there.
      if (typeof requestIdleCallback === "function")
        idle = requestIdleCallback(run, { timeout: 3000 });
      else run();
    }, QUIET_MS);
  });
  return () => {
    quietTasks.delete(task);
    cancelPaint();
    if (timer !== undefined) clearTimeout(timer);
    if (idle !== undefined) cancelIdleCallback(idle);
  };
}

/** Loads a module and ignores failure: the popup stays unavailable and the next attempt retries. */
export function preload(module: LazyModule<unknown>): void {
  module.load().catch(() => undefined);
}

/** The module once loaded, else null; loading starts when the window is quiet (`whenQuiet`). */
export function useLazyModule<M>(module: LazyModule<M>): M | null {
  const [loaded, setLoaded] = useState(() => module.get() !== null);
  useEffect(() => {
    if (loaded) return undefined;
    const unsubscribe = module.subscribe(() => {
      setLoaded(true);
    });
    const cancel = whenQuiet(() => {
      preload(module);
    });
    // Loaded between render and this effect.
    if (module.get() !== null)
      queueMicrotask(() => {
        setLoaded(true);
      });
    return () => {
      unsubscribe();
      cancel();
    };
  }, [loaded, module]);
  return loaded ? module.get() : null;
}

/**
 * Each lazy trigger marks its element with an attribute of its own (`data-lazy-popup-<id>`), so
 * two triggers that share one element (a Menu button inside a Tooltip) never overwrite each other.
 */
const MARKER = "data-lazy-popup-";

// ── Input in progress ──────────────────────────────────────────────────────────────────────────
// A click is a press and a release on the same element. Rebuilding the element in between would
// drop the click, so a swap waits until nothing is held.

/** A hold older than this is taken as a missed release (the window lost focus meanwhile). */
const HOLD_EXPIRES_MS = 3000;
let pointerHeldAt: number | null = null;
const keysHeldAt = new Map<string, number>();
const waitingForRelease = new Set<() => void>();
let watching = false;

function inputHeld(): boolean {
  const now = Date.now();
  if (pointerHeldAt !== null && now - pointerHeldAt < HOLD_EXPIRES_MS) return true;
  for (const at of keysHeldAt.values()) if (now - at < HOLD_EXPIRES_MS) return true;
  return false;
}

function released(): void {
  if (waitingForRelease.size === 0 || inputHeld()) return;
  // After this event's own dispatch (and the click that follows a release).
  setTimeout(() => {
    if (inputHeld()) return;
    const tasks = [...waitingForRelease];
    waitingForRelease.clear();
    for (const task of tasks) task();
  }, 0);
}

function watchInput(): void {
  if (watching) return;
  watching = true;
  const capture = { capture: true, passive: true };
  document.addEventListener("pointerdown", () => (pointerHeldAt = Date.now()), capture);
  for (const type of ["pointerup", "pointercancel"]) {
    document.addEventListener(
      type,
      () => {
        pointerHeldAt = null;
        released();
      },
      capture,
    );
  }
  document.addEventListener("keydown", (event) => keysHeldAt.set(event.code, Date.now()), capture);
  document.addEventListener(
    "keyup",
    (event) => {
      keysHeldAt.delete(event.code);
      released();
    },
    capture,
  );
  window.addEventListener("blur", () => {
    pointerHeldAt = null;
    keysHeldAt.clear();
    released();
  });
}

/** Runs `task` now, or as soon as no pointer button or key is held. Returns a cancel function. */
function whenInputIdle(task: () => void): () => void {
  if (!inputHeld()) {
    task();
    return () => undefined;
  }
  waitingForRelease.add(task);
  // A release that was missed must not strand the task.
  const expiry = setTimeout(() => {
    if (waitingForRelease.delete(task)) task();
  }, HOLD_EXPIRES_MS);
  return () => {
    clearTimeout(expiry);
    waitingForRelease.delete(task);
  };
}

/** Child indexes that lead from `root` down to `node` (null if `node` is not inside it). */
export function pathWithin(root: Element, node: Element): number[] | null {
  const path: number[] = [];
  let current = node;
  while (current !== root) {
    const parent = current.parentElement;
    if (!parent) return null;
    path.push(Array.prototype.indexOf.call(parent.children, current));
    current = parent;
  }
  return path.reverse();
}

/** The element at `path` under `root`: the same place after `root`'s DOM was rebuilt. */
export function follow(root: Element, path: readonly number[]): Element | null {
  let current: Element = root;
  for (const index of path) {
    const child = current.children[index];
    if (!child) return null;
    current = child;
  }
  return current;
}

/** Tells React's hover handlers that the pointer is over `element` (it was rebuilt under it). */
function replayHover(element: Element): void {
  const init = { bubbles: true, cancelable: true };
  const pointer = typeof PointerEvent === "function";
  if (pointer)
    element.dispatchEvent(new PointerEvent("pointerover", { ...init, pointerType: "mouse" }));
  element.dispatchEvent(new MouseEvent("mouseover", init));
  if (pointer)
    element.dispatchEvent(new PointerEvent("pointermove", { ...init, pointerType: "mouse" }));
  element.dispatchEvent(new MouseEvent("mousemove", init));
}

/**
 * Remembers the focused element now and returns a function that finds it again later. A lazy
 * trigger is rebuilt when its popup code arrives (the swap below), so the remembered node can be
 * gone by the time focus must go back to it (a palette or sheet closing): this follows the
 * trigger's marker to the rebuilt node. Null when it is gone for good.
 */
export function rememberFocus(): () => HTMLElement | null {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement)) return () => null;
  // Every lazy marker on the element and its ancestors, with the way down from there to `el`.
  const marks: { name: string; path: number[] }[] = [];
  for (let node: HTMLElement | null = el; node; node = node.parentElement) {
    for (const name of node.getAttributeNames()) {
      if (!name.startsWith(MARKER)) continue;
      const path = pathWithin(node, el);
      if (path) marks.push({ name, path });
    }
  }
  return () => {
    if (el.isConnected) return el;
    for (const { name, path } of marks) {
      const fresh = document.querySelector(`[${name}]`);
      const target = fresh ? follow(fresh, path) : null;
      if (target instanceof HTMLElement) return target;
    }
    return null;
  };
}

export interface LazyTrigger<M> {
  /** The module once this trigger may render the real component, else null (render the stand-in). */
  impl: M | null;
  /** Spread onto the trigger element in both states, so it can be found again after the swap. */
  marker: Record<string, string>;
  /** This trigger's id (stable across the swap). */
  key: string;
  /** The trigger's DOM element, or null before mount. */
  element: () => HTMLElement | null;
  /** The user asked for the popup before it loaded: load it now. */
  force: () => void;
  /** True once `force()` was called: the caller opens the popup when `impl` arrives. */
  forced: boolean;
}

export function useLazyTrigger<M>(module: LazyModule<M>): LazyTrigger<M> {
  const id = useId();
  const [upgraded, setUpgraded] = useState(() => module.get() !== null);
  const [forced, setForced] = useState(false);
  // What to put back after the swap: where focus was (a path from the trigger) and hover.
  const before = useRef<{ focus: number[] | null; hovered: boolean } | null>(null);
  const element = () => document.querySelector<HTMLElement>(`[${MARKER}${id}]`);

  useEffect(() => {
    if (upgraded) return undefined;
    watchInput();
    let cancelWait: () => void = () => undefined;
    const swap = () => {
      const root = element();
      const active = document.activeElement;
      before.current = {
        focus: root && active && root.contains(active) ? pathWithin(root, active) : null,
        hovered: root?.matches(":hover") ?? false,
      };
      // Rebuild now: focus that lands between recording it and a later commit would be lost.
      flushSync(() => {
        setUpgraded(true);
      });
    };
    const upgrade = () => {
      cancelWait();
      cancelWait = whenInputIdle(swap);
    };
    const unsubscribe = module.subscribe(upgrade);
    const cancel = whenQuiet(() => {
      preload(module);
    });
    // Loaded between render and this effect.
    if (module.get() !== null) queueMicrotask(upgrade);
    return () => {
      unsubscribe();
      cancel();
      cancelWait();
    };
    // `element` only reads the DOM by id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upgraded, module]);

  useLayoutEffect(() => {
    const state = before.current;
    if (!upgraded || state === null) return;
    before.current = null;
    const root = element();
    if (!root) return;
    if (state.focus !== null) {
      const target = follow(root, state.focus);
      if (target instanceof HTMLElement) target.focus({ preventScroll: true });
    }
    if (state.hovered) replayHover(root);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upgraded]);

  return {
    impl: upgraded ? module.get() : null,
    marker: { [`${MARKER}${id}`]: "" },
    key: id,
    element,
    force: () => {
      setForced(true);
      preload(module);
    },
    forced,
  };
}
