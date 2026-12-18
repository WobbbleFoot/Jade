/**
 * Keyboard hint (DESIGN_SYSTEM §3, §6): `<kbd>` chips for a shortcut, in the platform's glyphs.
 *
 *   <Kbd shortcut="Mod+Shift+K" />        → ⌘⇧K chips on macOS, Ctrl Shift K elsewhere
 *   <Kbd keys={["1"]} />                   → literal keys
 *
 * Markup follows HTML's nested-<kbd> convention for key combinations.
 */
import { Fragment } from "react";
import { useOptionalAppearance } from "../theme/ThemeProvider";
import { detectPlatform, type Platform } from "../theme/system";
import { cx } from "./cx";
import { formatShortcut } from "./shortcut";

export interface KbdProps {
  /** "Mod+Shift+K" style shortcut (Mod = ⌘ on macOS, Ctrl elsewhere). */
  shortcut?: string | undefined;
  /** Literal key labels, used when `shortcut` is not given. */
  keys?: readonly string[] | undefined;
  /** Platform override. Default: the ThemeProvider's platform, else detected. */
  platform?: Platform | undefined;
  /** Translated key names (e.g. `{ Ctrl: "Strg" }`). */
  names?: Readonly<Record<string, string>> | undefined;
  /**
   * `subtle` drops the chip background (inside menus and tooltips). The flat variants draw one
   * `<kbd>` with no chip wrapper (§5.3, Study): `onButton` is a ring hint in the label's colour
   * inside a filled pill (Show answer), `plain` a bare key that takes its type from the line
   * around it (an answer button's key line).
   */
  variant?: "chip" | "subtle" | "onButton" | "plain" | undefined;
  /** For a hint that only repeats what the label says (a button's own key). */
  "aria-hidden"?: boolean | "true" | undefined;
  className?: string | undefined;
}

type FlatVariant = "onButton" | "plain";
const isFlat = (variant: NonNullable<KbdProps["variant"]>): variant is FlatVariant =>
  variant === "onButton" || variant === "plain";

/** A key hint is `fine` (§3) on the key itself, so it does not depend on where it is placed. */
export const KBD_KEY: Readonly<Record<NonNullable<KbdProps["variant"]>, string>> = {
  chip: "inline-flex min-w-5 items-center justify-center rounded-xs bg-fill-3 px-1 font-sans text-fine text-label-2 ring-1 ring-inset ring-separator",
  subtle: "inline-flex min-w-3 items-center justify-center font-sans text-fine text-label-2",
  onButton:
    "rounded-xs px-1 font-sans text-fine font-normal text-current ring-1 ring-current ring-inset",
  plain: "font-sans tabular-nums",
};

export function Kbd({
  shortcut,
  keys,
  platform,
  names,
  variant = "chip",
  "aria-hidden": ariaHidden,
  className,
}: KbdProps) {
  const appearance = useOptionalAppearance();
  const resolvedPlatform = platform ?? appearance?.resolved.platform ?? detectPlatform();
  const labels = shortcut ? formatShortcut(shortcut, resolvedPlatform, names) : (keys ?? []);
  if (isFlat(variant))
    return (
      <kbd aria-hidden={ariaHidden} className={cx(KBD_KEY[variant], className)}>
        {labels.join("")}
      </kbd>
    );
  // Without chips, Ctrl/Alt/Shift names need a joiner ("Ctrl+N"); macOS glyphs don't ("⌘N").
  const joined = Boolean(shortcut) && variant === "subtle" && resolvedPlatform !== "mac";
  return (
    <kbd
      aria-hidden={ariaHidden}
      className={cx(
        "inline-flex items-center whitespace-nowrap",
        variant === "chip" ? "gap-0.5" : "gap-px",
        className,
      )}
    >
      {labels.map((label, index) => (
        <Fragment key={`${String(index)}-${label}`}>
          {joined && index > 0 && <span className="text-fine text-label-2">+</span>}
          <kbd className={KBD_KEY[variant]}>{label}</kbd>
        </Fragment>
      ))}
    </kbd>
  );
}
