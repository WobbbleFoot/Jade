/**
 * Button (DESIGN_SYSTEM §3): primary, secondary, plain, destructive, tinted · sizes sm/md/lg ·
 * loading.
 *
 *   <Button variant="primary" onClick={study}>{t("study.now")}</Button>
 *   <Button variant="destructive" loading={deleting}>{t("deck.delete")}</Button>
 *   <Button icon={<Plus />} size="sm">{t("add")}</Button>
 *
 * Every variant is a pill (`--r-full`), flat at rest; a group of pills wraps, a label never
 * truncates. Built on Base UI's Button (native <button>, `type="button"` by default). Hover and
 * press feedback are the `press` utility (scale 0.97 + a --fill-2 wash within one frame). While `loading`, the button stays
 * focusable but inert (`aria-disabled`, `aria-busy`), keeps its width and shows a spinner.
 * Labels are passed in already translated (i18n lives with the caller).
 */
import { Button as BaseButton } from "@base-ui/react/button";
import { ChevronRight } from "lucide-react";
import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "./cx";
import { Spinner } from "./Spinner";

export type ButtonVariant = "primary" | "secondary" | "plain" | "destructive" | "tinted";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends Omit<ComponentPropsWithRef<"button">, "className"> {
  /** Visual weight. One `primary` per view (§1: one obvious next action). Default `secondary`. */
  variant?: ButtonVariant | undefined;
  /** `sm` 28 px · `md` 32 px · `lg` 44 px minimum height (grows with the text size). */
  size?: ButtonSize | undefined;
  /** Busy: spinner, inert but focusable, width preserved. */
  loading?: boolean | undefined;
  /** Leading icon (e.g. a Lucide icon); sized to the text. */
  icon?: ReactNode | undefined;
  /** Stretch to the container's width. */
  fullWidth?: boolean | undefined;
  /**
   * A navigation link ("All decks ›"): a trailing chevron that mirrors in right-to-left (§3,
   * `plain` as a navigation link).
   */
  chevron?: boolean | undefined;
  className?: string | undefined;
}

export const BUTTON_BASE =
  "press inline-flex shrink-0 items-center justify-center gap-1.5 font-sans whitespace-nowrap select-none cursor-default [&_svg]:shrink-0";

/**
 * Every variant is a pill with no resting shadow. The quiet `secondary` fill gains an edge under
 * increased contrast (§2.3: flatness never costs a boundary someone needs).
 */
export const BUTTON_VARIANTS: Readonly<Record<ButtonVariant, string>> = {
  primary: "bg-accent text-accent-fg",
  secondary:
    "bg-fill-3 text-label contrast-more:ring-1 contrast-more:ring-inset contrast-more:ring-control-border",
  plain: "bg-transparent text-accent-text",
  destructive: "bg-danger-fill text-danger-fg",
  /* Study's Show Answer (owner, 2026-12-05: "Tinted, not filled"): accent text and a 1 px accent
     edge on the quiet fill. A border, not a ring: rings are box-shadows and pills are flat at rest.
     Not a primary: it never counts as the view's one filled action. */
  tinted: "border border-accent bg-fill-3 text-accent-text",
};

/** Disabled look: the hue drops away; `label-disabled` is for inactive controls only. */
export const BUTTON_DISABLED: Readonly<Record<ButtonVariant, string>> = {
  primary: "bg-fill-3 text-label-disabled",
  secondary: "bg-fill-3 text-label-disabled",
  plain: "bg-transparent text-label-disabled",
  destructive: "bg-fill-3 text-label-disabled",
  /* The border stays, clear, so the box keeps its size. */
  tinted: "border border-transparent bg-fill-3 text-label-disabled",
};

export const BUTTON_SIZES: Readonly<Record<ButtonSize, string>> = {
  sm: "min-h-(--control-sm) px-3 py-0.5 rounded-full text-ui [&_svg]:size-4",
  md: "min-h-(--control-md) px-4 py-1 rounded-full text-ui [&_svg]:size-4",
  lg: "min-h-(--control-lg) px-6 py-2 rounded-full text-reading [&_svg]:size-5",
};

export function buttonClassName(
  variant: ButtonVariant,
  size: ButtonSize,
  disabled: boolean,
  className?: string,
): string {
  return cx(
    BUTTON_BASE,
    disabled ? BUTTON_DISABLED[variant] : BUTTON_VARIANTS[variant],
    BUTTON_SIZES[size],
    className,
  );
}

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  icon,
  fullWidth = false,
  chevron = false,
  disabled = false,
  type = "button",
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <BaseButton
      {...rest}
      type={type}
      disabled={disabled || loading}
      focusableWhenDisabled={loading}
      aria-busy={loading || undefined}
      data-variant={variant}
      data-size={size}
      className={buttonClassName(variant, size, disabled, cx(fullWidth && "w-full", className))}
    >
      <span className={cx("inline-flex items-center gap-1.5", loading && "opacity-0")}>
        {icon}
        {children}
        {chevron && <ChevronRight aria-hidden="true" className="-me-1 rtl:-scale-x-100" />}
      </span>
      {loading && (
        <span className="absolute inset-0 flex items-center justify-center">
          <Spinner />
        </span>
      )}
    </BaseButton>
  );
}
