/**
 * Button (DESIGN_SYSTEM §3): primary, secondary, plain, destructive · sizes sm/md/lg · loading.
 *
 *   <Button variant="primary" onClick={study}>{t("study.now")}</Button>
 *   <Button variant="destructive" loading={deleting}>{t("deck.delete")}</Button>
 *   <Button icon={<Plus />} size="sm">{t("add")}</Button>
 *
 * Built on Base UI's Button (native <button>, `type="button"` by default). Press feedback is the
 * `press` utility (scale 0.97 + --fill-2 within one frame). While `loading`, the button stays
 * focusable but inert (`aria-disabled`, `aria-busy`), keeps its width and shows a spinner.
 * Labels are passed in already translated (i18n lives with the caller).
 */
import { Button as BaseButton } from "@base-ui/react/button";
import type { ComponentPropsWithRef, ReactNode } from "react";
import { cx } from "./cx";
import { Spinner } from "./Spinner";

export type ButtonVariant = "primary" | "secondary" | "plain" | "destructive";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends Omit<ComponentPropsWithRef<"button">, "className"> {
  /** Visual weight. One `primary` per view (§1: one obvious next action). Default `secondary`. */
  variant?: ButtonVariant | undefined;
  /** `sm` 28 px · `md` 32 px · `lg` 40 px minimum height (grows with the text size). */
  size?: ButtonSize | undefined;
  /** Busy: spinner, inert but focusable, width preserved. */
  loading?: boolean | undefined;
  /** Leading icon (e.g. a Lucide icon); sized to the text. */
  icon?: ReactNode | undefined;
  /** Stretch to the container's width. */
  fullWidth?: boolean | undefined;
  className?: string | undefined;
}

export const BUTTON_BASE =
  "press inline-flex shrink-0 items-center justify-center gap-1.5 font-sans whitespace-nowrap select-none cursor-default [&_svg]:shrink-0";

export const BUTTON_VARIANTS: Readonly<Record<ButtonVariant, string>> = {
  primary: "bg-accent text-accent-fg shadow-raised",
  secondary: "bg-elevated text-label shadow-raised",
  plain: "bg-transparent text-accent-text",
  destructive: "bg-danger-fill text-danger-fg shadow-raised",
};

/** Disabled look: hue and elevation drop away; `label-disabled` is for inactive controls only. */
export const BUTTON_DISABLED: Readonly<Record<ButtonVariant, string>> = {
  primary: "bg-fill-3 text-label-disabled",
  secondary: "bg-fill-3 text-label-disabled",
  plain: "bg-transparent text-label-disabled",
  destructive: "bg-fill-3 text-label-disabled",
};

export const BUTTON_SIZES: Readonly<Record<ButtonSize, string>> = {
  sm: "min-h-7 px-2 py-0.5 rounded-sm text-subheadline [&_svg]:size-3.5",
  md: "min-h-8 px-3 py-1 rounded-sm text-body [&_svg]:size-4",
  lg: "min-h-10 px-4 py-1.5 rounded-md text-headline [&_svg]:size-5",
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
      <span className={cx("inline-flex items-center gap-1.5", loading && "invisible")}>
        {icon}
        {children}
      </span>
      {loading && (
        <span className="absolute inset-0 flex items-center justify-center">
          <Spinner />
        </span>
      )}
    </BaseButton>
  );
}
