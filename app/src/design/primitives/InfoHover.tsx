/**
 * InfoHover (DESIGN_SYSTEM §3; owner, 2026-12-03: "Move into an info hover and make the info hover
 * Jade themed", "Hover, focus or click (Recommended)"): a small Jade ⓘ beside a setting's name.
 *
 *   <InfoHover label={t("settings.about", { name })}>{t("settings.study.learnAheadNote")}</InfoHover>
 *
 * - Pointing at it (300 ms) or reaching it with the keyboard shows the explanation in a soft
 *   Jade-tinted bubble; the bubble can be hovered too (WCAG 1.4.13), and it hides 150 ms after
 *   the pointer leaves both, or when focus moves on.
 * - A click (or Enter/Space) keeps it open until a click outside or Escape.
 * - Focus never moves into the bubble (it holds only text) and Escape leaves it on the ⓘ.
 *
 * In a grouped-form row use `FormRow`'s `info`, which also makes the text the control's accessible
 * description, so screen readers hear it with the setting without opening anything.
 */
import { Popover as BasePopover } from "@base-ui/react/popover";
import { Info } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { cx } from "./cx";
import { IconButton } from "./IconButton";
import type { MenuAlign, MenuSide } from "./Menu";
import { POPOVER_OFFSET } from "./Popover";

/** The bubble: the popover surface with a Jade edge and a faint Jade wash (solid in high contrast). */
export const INFO_HOVER_POPUP =
  // eslint-disable-next-line jade/no-bare-outline-none -- text only: focus never enters the bubble
  "max-w-72 rounded-lg bg-elevated bg-linear-to-b from-accent/8 to-accent/4 p-3 text-ui text-label shadow-popover ring-1 ring-accent/30 outline-none origin-(--transform-origin) transition-[opacity,scale] spring-smooth data-starting-style:scale-96 data-starting-style:opacity-0 data-ending-style:scale-96 data-ending-style:opacity-0 motion-reduce:scale-100 contrast-more:from-transparent contrast-more:to-transparent contrast-more:ring-accent";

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
  /** How it opened: a press pins it; hover or keyboard focus only shows it. */
  const how = useRef<"show" | "press" | null>(defaultOpen ? "press" : null);
  return (
    <BasePopover.Root
      open={open}
      onOpenChange={(next, details) => {
        if (next) {
          how.current = details.reason === "trigger-press" ? "press" : "show";
          setOpen(true);
          return;
        }
        // A press on an ⓘ that hover or focus opened pins it instead of closing it.
        if (details.reason === "trigger-press" && how.current === "show") {
          how.current = "press";
          return;
        }
        // Pinned: the pointer leaving doesn't close it; a click outside, Escape or a press does.
        if (details.reason === "trigger-hover" && how.current === "press") return;
        how.current = null;
        setOpen(false);
      }}
    >
      <BasePopover.Trigger
        openOnHover
        delay={300}
        closeDelay={150}
        render={
          <IconButton
            label={label}
            size="sm"
            tooltip={false}
            className={INFO_HOVER_TRIGGER}
            // Reached with the keyboard: show it as hovering would (a click opens it anyway).
            onFocus={(event) => {
              if (!event.currentTarget.matches(":focus-visible")) return;
              how.current = "show";
              setOpen(true);
            }}
            onBlur={() => {
              how.current = null;
              setOpen(false);
            }}
            // Tab moves on: close first, so the bubble's focus guards are gone before the browser
            // picks the next stop (with them, Tab came straight back to the ⓘ: a trap).
            onKeyDown={(event) => {
              if (event.key !== "Tab" || !open) return;
              how.current = null;
              flushSync(() => {
                setOpen(false);
              });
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
            initialFocus={false}
            aria-label={label}
            className={cx(INFO_HOVER_POPUP)}
          >
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}
