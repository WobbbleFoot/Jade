/**
 * Toasts (DESIGN_SYSTEM §3, §7): bottom-centre, auto-dismiss after 4 s, paused while hovered or
 * focused, with an optional action (Undo). Render one viewport per window, near the root:
 *
 *   <ToastViewport label={t("toasts.region")} closeLabel={t("toasts.dismiss")} />
 *
 * and show toasts from anywhere with the imperative API in ./toast-store (`toast.show(…)`).
 *
 * Accessibility: the viewport is a labelled landmark; each new toast's text is announced through
 * live regions that are always mounted (polite; assertive for `error`). Escape on a focused toast
 * dismisses it. Toasts never take focus. Motion: a smooth spring rise, a crossfade under Reduce
 * Motion (CSS transitions; a leaving toast stays mounted, inert, until its exit has played).
 */
import { CircleAlert, CircleCheck, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { durationMs, presence, presenceStyle, SPRING_MS, useReducedMotion } from "../motion";
import { usePresenceList } from "../presence";
import { Button } from "./Button";
import { cx } from "./cx";
import { IconButton } from "./IconButton";
import {
  type ToastKind,
  type Toaster,
  type ToastRecord,
  toast as defaultToaster,
} from "./toast-store";

export * from "./toast-store";

export interface ToastViewportProps {
  /** Landmark name ("Notifications"), already translated. */
  label: string;
  /** Accessible name of each toast's close button ("Dismiss"). */
  closeLabel: string;
  /** Default: the app's `toast`. */
  toaster?: Toaster | undefined;
}

/**
 * At the bottom of the window, or above a bar that reports its height in `--toast-room` on <html>
 * (./toast-room.ts: Study's answer bar, the Add window's; a message there would cover the button to
 * press next). It moves at once.
 */
export const TOAST_VIEWPORT =
  "pointer-events-none fixed inset-x-0 bottom-(--toast-room,0) z-50 flex justify-center p-4";
export const TOAST_LIST = "pointer-events-auto flex max-w-full flex-col items-center gap-2";
export const TOAST =
  "material flex w-max max-w-md min-w-72 gap-3 rounded-md bg-material-popover py-2 ps-4 pe-2 text-ui text-label shadow-popover";

/** The rise and its exit: the smooth spring, or the crossfade under Reduce Motion (tokens). */
export const TOAST_MOTION = "transition-[opacity,transform] spring-smooth";
export const TOAST_ICON: Readonly<Record<ToastKind, string>> = {
  info: "",
  success: "text-success-text",
  error: "text-danger-text",
};

export function ToastViewport({ label, closeLabel, toaster = defaultToaster }: ToastViewportProps) {
  const toasts = useSyncExternalStore(toaster.subscribe, toaster.getVisible, toaster.getVisible);
  const reduced = useReducedMotion();
  const entries = usePresenceList(
    toasts,
    (record) => record.id,
    reduced ? durationMs.crossfade : SPRING_MS.smooth,
  );

  // Pause while the pointer is over the toasts or focus is inside them.
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const shouldPause = toasts.length > 0 && (hovered || focused);
  const listRef = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const list = listRef.current;
    if (!list) return undefined;
    const enter = () => {
      setHovered(true);
    };
    const leave = () => {
      setHovered(false);
    };
    const focusIn = () => {
      setFocused(true);
    };
    const focusOut = (event: FocusEvent) => {
      if (!list.contains(event.relatedTarget as Node | null)) setFocused(false);
    };
    list.addEventListener("pointerenter", enter);
    list.addEventListener("pointerleave", leave);
    list.addEventListener("focusin", focusIn);
    list.addEventListener("focusout", focusOut);
    return () => {
      list.removeEventListener("pointerenter", enter);
      list.removeEventListener("pointerleave", leave);
      list.removeEventListener("focusin", focusIn);
      list.removeEventListener("focusout", focusOut);
    };
  }, []);
  useEffect(() => {
    if (shouldPause) toaster.pause();
    else toaster.resume();
  }, [shouldPause, toaster]);

  // Escape on a focused control inside a toast dismisses that toast (and goes no further).
  useEffect(() => {
    const list = listRef.current;
    if (!list) return undefined;
    const keyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !(event.target instanceof Element)) return;
      const id = event.target.closest<HTMLElement>("[data-toast-id]")?.dataset["toastId"];
      if (id === undefined) return;
      event.stopPropagation();
      toaster.dismiss(id, "close");
    };
    list.addEventListener("keydown", keyDown);
    return () => {
      list.removeEventListener("keydown", keyDown);
    };
  }, [toaster]);

  // Announce each toast once per version, through always-mounted live regions.
  const [polite, setPolite] = useState("");
  const [assertive, setAssertive] = useState("");
  useEffect(() => {
    const announced = new Map<string, number>();
    const announce = () => {
      const visible = toaster.getVisible();
      if (visible.length === 0) {
        // Clear, so that the same message shown again is announced again.
        setPolite("");
        setAssertive("");
      }
      for (const record of visible) {
        if (announced.get(record.id) === record.version) continue;
        announced.set(record.id, record.version);
        const text = record.description ? `${record.title}. ${record.description}` : record.title;
        if (record.kind === "error") setAssertive(text);
        else setPolite(text);
      }
      const live = new Set(visible.map((record) => record.id));
      for (const id of announced.keys()) if (!live.has(id)) announced.delete(id);
    };
    const unsubscribe = toaster.subscribe(announce);
    // Toasts shown before the viewport mounted.
    queueMicrotask(announce);
    return unsubscribe;
  }, [toaster]);

  return (
    <section aria-label={label} className={TOAST_VIEWPORT}>
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {polite}
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="true" className="sr-only">
        {assertive}
      </div>
      <ol ref={listRef} className={TOAST_LIST}>
        {entries.map(({ key, item, present, appear }) => (
          <ToastItem
            key={key}
            record={item}
            toaster={toaster}
            closeLabel={closeLabel}
            reduced={reduced}
            present={present}
            appear={appear}
          />
        ))}
      </ol>
    </section>
  );
}

interface ToastItemProps {
  record: ToastRecord;
  toaster: Toaster;
  closeLabel: string;
  reduced: boolean;
  /** False while the toast plays its exit. */
  present: boolean;
  /** Whether it animates in (not for toasts that were there when the viewport mounted). */
  appear: boolean;
}

function ToastItem({ record, toaster, closeLabel, reduced, present, appear }: ToastItemProps) {
  // Enter: paint the initial state once, then let the CSS transition run to the resting state.
  const [entered, setEntered] = useState(!appear);
  useEffect(() => {
    if (entered) return undefined;
    const frame = requestAnimationFrame(() => {
      setEntered(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [entered]);
  const variants = presence("rise", reduced);
  const state = !present ? variants.exit : entered ? variants.animate : variants.initial;
  // Beside two lines of text a button leaves them half the width, and the toast grows tall: then it
  // goes under them, and the icon and the close button stay with the title.
  const below = record.action !== undefined && Boolean(record.description);
  const action = record.action && (
    <Button
      variant="plain"
      size="sm"
      // Its text starts where the message does: the margin takes back the button's own padding.
      className={below ? "-ms-3 mt-1" : ""}
      onClick={() => {
        record.action?.onAction();
        toaster.dismiss(record.id, "action");
      }}
    >
      {record.action.label}
    </Button>
  );
  const icon = cx("size-4 shrink-0", below && "mt-1.5");
  return (
    <li
      // While leaving, the toast is out of the accessibility tree and inert.
      aria-hidden={present ? undefined : true}
      inert={!present}
      style={presenceStyle(state)}
      className={cx(TOAST, TOAST_MOTION, below ? "items-start" : "items-center")}
      data-kind={record.kind}
      data-toast-id={record.id}
    >
      {record.kind === "success" && (
        <CircleCheck aria-hidden="true" className={cx(icon, TOAST_ICON.success)} />
      )}
      {record.kind === "error" && (
        <CircleAlert aria-hidden="true" className={cx(icon, TOAST_ICON.error)} />
      )}
      <div className="min-w-0 flex-1 py-1">
        <p className="text-ui text-label">{record.title}</p>
        {record.description && <p className="text-ui text-label-2">{record.description}</p>}
        {below && action}
      </div>
      {!below && action}
      <IconButton
        label={closeLabel}
        size="sm"
        tooltip={false}
        onClick={() => {
          toaster.dismiss(record.id, "close");
        }}
      >
        <X aria-hidden="true" />
      </IconButton>
    </li>
  );
}
