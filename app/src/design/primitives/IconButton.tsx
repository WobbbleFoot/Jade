/**
 * IconButton (DESIGN_SYSTEM §3, §2.6): an icon-only button with a required accessible label,
 * shown as a tooltip (with the shortcut, if any) after the tooltip delay.
 *
 *   <IconButton label={t("deck.add")} shortcut="Mod+N" onClick={add}><Plus /></IconButton>
 *   <IconButton label={t("sidebar.toggle")} pressed={open}>…</IconButton>   // toggle button
 *
 * A circle of 28 / 32 / 44 px, flat at rest (≥ 28 px hit target, §7). Icons use `currentColor`.
 */
import { Button as BaseButton } from "@base-ui/react/button";
import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "./cx";
import { Tooltip, type TooltipSide } from "./Tooltip";

export type IconButtonVariant = "plain" | "secondary";
export type IconButtonSize = "sm" | "md" | "lg";

export interface IconButtonProps extends Omit<
  ComponentPropsWithRef<"button">,
  "className" | "children" | "aria-label"
> {
  /** Accessible name and tooltip text (already translated). Required. */
  label: string;
  /** The icon. */
  children: ReactNode;
  /** Default `plain` (toolbar style). */
  variant?: IconButtonVariant | undefined;
  size?: IconButtonSize | undefined;
  /** Toggle button state (`aria-pressed`), e.g. a sidebar toggle. */
  pressed?: boolean | undefined;
  /** Shortcut shown in the tooltip ("Mod+N"). */
  shortcut?: string | undefined;
  /** Show the label as a tooltip. Default true. */
  tooltip?: boolean | undefined;
  tooltipSide?: TooltipSide | undefined;
  className?: string | undefined;
}

export const ICON_BUTTON_BASE =
  "press inline-flex shrink-0 items-center justify-center rounded-full cursor-default select-none [&_svg]:shrink-0";

export const ICON_BUTTON_VARIANTS: Readonly<Record<IconButtonVariant, string>> = {
  plain: "bg-transparent text-label-2 aria-pressed:bg-fill-2 aria-pressed:text-label",
  secondary:
    "bg-fill-3 text-label aria-pressed:bg-fill-1 contrast-more:ring-1 contrast-more:ring-inset contrast-more:ring-control-border",
};

export const ICON_BUTTON_SIZES: Readonly<Record<IconButtonSize, string>> = {
  sm: "size-(--control-sm) [&_svg]:size-4",
  md: "size-(--control-md) [&_svg]:size-4",
  lg: "size-(--control-lg) [&_svg]:size-5",
};

export function IconButton({
  label,
  children,
  variant = "plain",
  size = "md",
  pressed,
  shortcut,
  tooltip = true,
  tooltipSide,
  disabled = false,
  type = "button",
  className,
  ...rest
}: IconButtonProps) {
  const button = (
    <BaseButton
      {...rest}
      type={type}
      disabled={disabled}
      aria-label={label}
      aria-pressed={pressed}
      className={cx(
        ICON_BUTTON_BASE,
        disabled ? "bg-transparent text-label-disabled" : ICON_BUTTON_VARIANTS[variant],
        ICON_BUTTON_SIZES[size],
        className,
      )}
    >
      {children}
    </BaseButton>
  );
  // Always wrapped (stable tree, no remount/focus loss when `disabled` flips).
  return (
    <Tooltip content={label} shortcut={shortcut} side={tooltipSide} disabled={!tooltip || disabled}>
      {button}
    </Tooltip>
  );
}
