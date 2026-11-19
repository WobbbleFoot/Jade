/**
 * The toast queue (DESIGN_SYSTEM §3, §8): an imperative API that any code can call, rendered by
 * one <ToastViewport /> per window.
 *
 *   toast.show({ title: t("note.saved"), kind: "success" });
 *   toast.show({ title: t("deck.deleted", { name }), action: { label: t("undo"), onAction: undo } });
 *   toast.undoable(t("cards.suspended", { count }), { label: t("undo"), onUndo: undo });
 *   toast.dismiss(id);
 *
 * Rules: at most `maxVisible` toasts on screen (oldest first); the rest wait in the queue and
 * their timers only start when they appear. A toast auto-dismisses after `duration` ms (default
 * 4 s; `Infinity` = until dismissed). Hovering or focusing the toasts pauses every timer; leaving
 * resumes with the remaining time. Showing a toast with an existing `id` replaces it in place
 * and restarts its timer.
 */

export type ToastKind = "info" | "success" | "error";
export type ToastDismissReason = "timeout" | "action" | "close" | "programmatic";

export interface ToastAction {
  /** Button label (already translated), e.g. "Undo". */
  label: string;
  onAction: () => void;
}

export interface ToastOptions {
  /** Stable id: showing the same id again replaces the toast. Default: generated. */
  id?: string | undefined;
  /** The message (already translated). Short: "Deck deleted". */
  title: string;
  /** Optional second line. */
  description?: string | undefined;
  /** `error` toasts are announced assertively. Default `info`. */
  kind?: ToastKind | undefined;
  /** One action button; choosing it also dismisses the toast. */
  action?: ToastAction | undefined;
  /** Auto-dismiss delay in ms. Default 4000; `Infinity` keeps it until dismissed. */
  duration?: number | undefined;
  /** Called once when the toast goes away (not when it is replaced). */
  onDismiss?: ((reason: ToastDismissReason) => void) | undefined;
}

export interface ToastRecord {
  readonly id: string;
  readonly title: string;
  readonly description: string | undefined;
  readonly kind: ToastKind;
  readonly action: ToastAction | undefined;
  readonly duration: number;
  /** Bumped when the toast is replaced (re-announce, restart the timer). */
  readonly version: number;
}

export interface ToasterOptions {
  /** Toasts on screen at once. Default 3. */
  maxVisible?: number | undefined;
  /** Default auto-dismiss delay. Default 4000 ms (§3). */
  defaultDuration?: number | undefined;
}

export interface Toaster {
  /** Shows (or replaces) a toast and returns its id. */
  show: (options: ToastOptions) => string;
  /** Sugar for a toast with an Undo action. */
  undoable: (
    title: string,
    undo: { label: string; onUndo: () => void },
    options?: Omit<ToastOptions, "title" | "action">,
  ) => string;
  /** Dismisses one toast, or all of them (and the queue) without an id. */
  dismiss: (id?: string, reason?: ToastDismissReason) => void;
  /** Pause / resume every visible toast's timer (hover, focus). */
  pause: () => void;
  resume: () => void;
  /** The toasts on screen, oldest first (a stable array for useSyncExternalStore). */
  getVisible: () => readonly ToastRecord[];
  /** Number of toasts waiting. */
  getQueuedCount: () => number;
  subscribe: (listener: () => void) => () => void;
}

export const DEFAULT_TOAST_DURATION_MS = 4000;
export const DEFAULT_MAX_VISIBLE_TOASTS = 3;

interface Entry {
  record: ToastRecord;
  onDismiss: ((reason: ToastDismissReason) => void) | undefined;
  /** Remaining ms of the timer (set once the toast became visible). */
  remaining: number | undefined;
  /** When the running timer started. */
  startedAt: number | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
}

export function createToaster(options: ToasterOptions = {}): Toaster {
  const maxVisible = Math.max(1, options.maxVisible ?? DEFAULT_MAX_VISIBLE_TOASTS);
  const defaultDuration = options.defaultDuration ?? DEFAULT_TOAST_DURATION_MS;
  let entries: Entry[] = [];
  let visible: readonly ToastRecord[] = [];
  let paused = false;
  let counter = 0;
  const listeners = new Set<() => void>();

  const stop = (entry: Entry) => {
    if (entry.timer !== undefined) {
      clearTimeout(entry.timer);
      entry.timer = undefined;
      if (entry.startedAt !== undefined && entry.remaining !== undefined) {
        entry.remaining = Math.max(0, entry.remaining - (Date.now() - entry.startedAt));
      }
      entry.startedAt = undefined;
    }
  };

  const start = (entry: Entry) => {
    if (entry.timer !== undefined || !Number.isFinite(entry.record.duration)) return;
    entry.remaining ??= entry.record.duration;
    entry.startedAt = Date.now();
    const id = entry.record.id;
    entry.timer = setTimeout(() => {
      dismiss(id, "timeout");
    }, entry.remaining);
  };

  /** Starts timers of visible toasts (unless paused), publishes the visible list. */
  const sync = () => {
    const shown = entries.slice(0, maxVisible);
    if (!paused) for (const entry of shown) start(entry);
    const next = shown.map((entry) => entry.record);
    const changed =
      next.length !== visible.length || next.some((record, index) => record !== visible[index]);
    if (changed) visible = next;
    for (const listener of [...listeners]) listener();
  };

  const show = (toast: ToastOptions): string => {
    const id = toast.id ?? `toast-${String((counter += 1))}`;
    const existing = entries.find((entry) => entry.record.id === id);
    const record: ToastRecord = {
      id,
      title: toast.title,
      description: toast.description,
      kind: toast.kind ?? "info",
      action: toast.action,
      duration: toast.duration ?? defaultDuration,
      version: existing ? existing.record.version + 1 : 0,
    };
    if (existing) {
      stop(existing);
      existing.record = record;
      existing.onDismiss = toast.onDismiss;
      existing.remaining = undefined;
    } else {
      entries = [
        ...entries,
        {
          record,
          onDismiss: toast.onDismiss,
          remaining: undefined,
          startedAt: undefined,
          timer: undefined,
        },
      ];
    }
    sync();
    return id;
  };

  const dismiss = (id?: string, reason: ToastDismissReason = "programmatic") => {
    const gone = id === undefined ? entries : entries.filter((entry) => entry.record.id === id);
    if (gone.length === 0) return;
    for (const entry of gone) stop(entry);
    entries = entries.filter((entry) => !gone.includes(entry));
    sync();
    for (const entry of gone) entry.onDismiss?.(reason);
  };

  return {
    show,
    undoable: (title, undo, rest = {}) =>
      show({ ...rest, title, action: { label: undo.label, onAction: undo.onUndo } }),
    dismiss,
    pause: () => {
      if (paused) return;
      paused = true;
      for (const entry of entries) stop(entry);
    },
    resume: () => {
      if (!paused) return;
      paused = false;
      sync();
    },
    getVisible: () => visible,
    getQueuedCount: () => Math.max(0, entries.length - maxVisible),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** The app's toaster (one per window). Render <ToastViewport /> once to show it. */
export const toast: Toaster = createToaster();
