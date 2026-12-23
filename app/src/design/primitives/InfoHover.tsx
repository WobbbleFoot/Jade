/**
 * InfoHover (DESIGN_SYSTEM §3; owner, 2026-12-03: "Move into an info hover and make the info hover
 * Jade themed", "Hover, focus or click (Recommended)"): a small Jade ⓘ beside a setting's name.
 *
 *   <InfoHover label={t("settings.common.about", { name })}>{note}</InfoHover>
 *
 * - Pointing at it, or reaching it with the keyboard, shows the explanation after a short pause
 *   (300 ms) in a soft Jade-tinted bubble. The bubble can be hovered too (WCAG 1.4.13); it hides
 *   150 ms after the pointer leaves both, or when focus moves on. While the ⓘ has keyboard focus,
 *   the pointer passing over it doesn't close it.
 * - A press (click, Enter, Space) pins it: then only a click outside (Base UI's outside press),
 *   Escape or another press closes it (clicking or selecting its own text doesn't). Tab closes
 *   it and moves on.
 * - Focus never moves into the bubble on its own; a click inside a pinned one may focus it (it
 *   stays open, with the focus ring if the keyboard put it there). Escape leaves focus on the ⓘ.
 *
 * Wherever the ⓘ explains something, that thing must also carry the text as its accessible
 * description, so screen readers hear it without opening anything: `FormRow` and `FormSection`
 * do this through `info`; elsewhere use `InfoBeside`.
 */
import { Popover as BasePopover } from "@base-ui/react/popover";
import { Info } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { IconButton } from "./IconButton";
import type { MenuAlign, MenuSide } from "./Menu";
import { POPOVER_OFFSET } from "./Popover";

/** An explanation behind an ⓘ: its text, and the ⓘ's own name ("About Learn-ahead limit"). */
export interface InfoProp {
  text: ReactNode;
  label: string;
}

/** Hover and keyboard focus wait this long before showing the bubble (ms). */
export const INFO_HOVER_DELAY = 300;
/** A hover bubble hides this long after the pointer leaves the ⓘ and the bubble (ms). */
export const INFO_HOVER_CLOSE_DELAY = 150;

/**
 * The bubble: the popover surface with a Jade edge and a faint Jade wash (solid in high contrast).
 * A small element, so it moves on `spring.snappy` (§2.5), and it scrolls when the window is short.
 */
export const INFO_HOVER_POPUP =
  // No outline-none: a pinned bubble can take focus (a click inside it, or Shift+Tab back into it),
  // and then shows the app's focus ring like any focusable surface.
  "max-w-72 max-h-(--available-height) overflow-y-auto rounded-lg bg-elevated bg-linear-to-b from-accent/8 to-accent/4 p-3 text-ui text-label shadow-popover ring-1 ring-accent/30 origin-(--transform-origin) transition-[opacity,scale] spring-snappy data-starting-style:scale-96 data-starting-style:opacity-0 data-ending-style:scale-96 data-ending-style:opacity-0 motion-reduce:scale-100 contrast-more:from-transparent contrast-more:to-transparent contrast-more:ring-accent";

/** The ⓘ: the accent colour, so it reads as part of the Jade look and as something to press. */
export const INFO_HOVER_TRIGGER = "[&_svg]:text-accent-text";

export interface InfoHoverProps {
  /** The ⓘ's accessible name, already translated: "About Learn-ahead limit". */
  label: string;
  /** The explanation. */
  children: ReactNode;
  /** Default `bottom`; flips on collision. */
  side?: MenuSide | undefined;
  /** Default `start`. */
  align?: MenuAlign | undefined;
  /** Open (pinned) on mount: the gallery's open state. */
  defaultOpen?: boolean | undefined;
}

export function InfoHover({
  label,
  children,
  side = "bottom",
  align = "start",
  defaultOpen = false,
}: InfoHoverProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [pinned, setPinned] = useState(defaultOpen);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * The ⓘ has focus from the keyboard (not from a click: WebView2 and WebKitGTK focus a clicked
   * button, and that must not keep hover bubbles open).
   */
  const keyboardFocus = useRef(false);
  /** A pointer is pressing the ⓘ right now (cleared on release, cancel and blur). */
  const pointerDown = useRef(false);
  /** Escape just closed it and focus is coming back to the ⓘ: don't reopen it after the pause. */
  const skipNextFocusOpen = useRef(false);

  const cancelFocusOpen = () => {
    if (focusTimer.current !== null) clearTimeout(focusTimer.current);
    focusTimer.current = null;
  };
  const close = () => {
    cancelFocusOpen();
    setPinned(false);
    setOpen(false);
  };
  const inside = (node: EventTarget | null) =>
    node instanceof Node &&
    ((trigger.current?.contains(node) ?? false) || (popup.current?.contains(node) ?? false));

  useEffect(
    () => () => {
      if (focusTimer.current !== null) clearTimeout(focusTimer.current);
    },
    [],
  );

  return (
    <BasePopover.Root
      open={open}
      onOpenChange={(next, details) => {
        if (next) {
          setOpen(true);
          if (details.reason === "trigger-press") setPinned(true);
          return;
        }
        switch (details.reason) {
          case "escape-key":
            // Focus may come back to the ⓘ now (from inside a pinned bubble): don't reopen.
            skipNextFocusOpen.current = true;
            break;
          case "trigger-press":
            // A press on a bubble that hover or focus opened pins it instead of closing it.
            if (pinned) close();
            else setPinned(true);
            return;
          case "trigger-hover":
            // The pointer leaving doesn't close a pinned bubble, nor one the keyboard is reading.
            if (pinned || keyboardFocus.current) return;
            break;
          case "focus-out":
            if (pinned) return;
            break;
        }
        close();
      }}
    >
      <BasePopover.Trigger
        openOnHover
        delay={INFO_HOVER_DELAY}
        closeDelay={INFO_HOVER_CLOSE_DELAY}
        render={
          <IconButton
            ref={trigger}
            label={label}
            size="sm"
            tooltip={false}
            className={INFO_HOVER_TRIGGER}
            // Reached with the keyboard: show it after the same pause as hovering would.
            onPointerDown={() => {
              pointerDown.current = true;
            }}
            onPointerUp={() => {
              pointerDown.current = false;
            }}
            onPointerCancel={() => {
              pointerDown.current = false;
            }}
            onFocus={(event) => {
              const byPointer = pointerDown.current;
              pointerDown.current = false;
              keyboardFocus.current = !byPointer && event.currentTarget.matches(":focus-visible");
              if (skipNextFocusOpen.current) {
                skipNextFocusOpen.current = false;
                return;
              }
              if (!keyboardFocus.current) return;
              cancelFocusOpen();
              focusTimer.current = setTimeout(() => {
                focusTimer.current = null;
                setOpen(true);
              }, INFO_HOVER_DELAY);
            }}
            onBlur={(event) => {
              cancelFocusOpen();
              keyboardFocus.current = false;
              pointerDown.current = false;
              // The skip is for the focus that comes straight back after Escape, not a later one.
              skipNextFocusOpen.current = false;
              // Pinned, or focus went into the bubble (a click on its text): stay.
              if (pinned || inside(event.relatedTarget)) return;
              setOpen(false);
            }}
            // Tab moves on: close first, so the bubble's focus guards are gone before the browser
            // picks the next stop (with them, Tab came straight back to the ⓘ: a trap).
            onKeyDown={(event) => {
              // Escape during the pause cancels the opening (Base UI closes an open bubble).
              if (event.key === "Escape") cancelFocusOpen();
              if (event.key !== "Tab") return;
              cancelFocusOpen();
              if (!open) return;
              flushSync(close);
            }}
          >
            <Info aria-hidden />
          </IconButton>
        }
      />
      <BasePopover.Portal>
        <BasePopover.Positioner
          side={side}
          align={align}
          sideOffset={POPOVER_OFFSET}
          className="z-50"
        >
          <BasePopover.Popup
            ref={popup}
            // Not a sheet, so it stops no keys (`modalOpen`, platform/bus.ts).
            data-popover=""
            initialFocus={false}
            aria-label={label}
            className={INFO_HOVER_POPUP}
          >
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}

/**
 * An ⓘ beside a title or a label that isn't a form control's own (a list, a region, a tab), with
 * the same text rendered visually hidden under `descriptionId`, for the described element's
 * `aria-describedby`.
 */
export function InfoBeside({ info, descriptionId }: { info: InfoProp; descriptionId: string }) {
  return (
    <>
      <InfoHover label={info.label}>{info.text}</InfoHover>
      <span id={descriptionId} className="sr-only">
        {info.text}
      </span>
    </>
  );
}
