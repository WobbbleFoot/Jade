/**
 * Toggle — the on/off switch (DESIGN_SYSTEM §3). Base UI Switch: `role="switch"`, Space/Enter,
 * hidden input for forms, works inside an enclosing <label>.
 *
 *   <Toggle label={t("settings.sounds")} checked={on} onCheckedChange={setOn} />
 *   <Toggle aria-label={t("deck.enabled")} size="sm" />          // label elsewhere
 *
 * Motion: the thumb slides on the snappy spring (transform), the accent layer fades (opacity).
 * Reduce Motion: the thumb jumps and the colour crossfades.
 *
 * The thumb is flat. Its hairline is the edge it needs (§2.3); increased contrast makes it strong.
 */
import { Switch } from "@base-ui/react/switch";
import type { ReactNode } from "react";
import { cx } from "./cx";

export type ToggleSize = "sm" | "md";

export interface ToggleProps {
  checked?: boolean | undefined;
  defaultChecked?: boolean | undefined;
  onCheckedChange?: ((checked: boolean) => void) | undefined;
  disabled?: boolean | undefined;
  /** `md` 48×28 (default) · `sm` 32×20 with a 28 px hit area. */
  size?: ToggleSize | undefined;
  /** Visible label (already translated); clicking it toggles. */
  label?: ReactNode | undefined;
  /** Label before (default, Settings-row style) or after the switch. */
  labelPosition?: "start" | "end" | undefined;
  "aria-label"?: string | undefined;
  "aria-labelledby"?: string | undefined;
  "aria-describedby"?: string | undefined;
  name?: string | undefined;
  id?: string | undefined;
  className?: string | undefined;
}

export const TOGGLE_TRACK: Readonly<Record<ToggleSize, string>> = {
  md: "h-7 w-12",
  sm: "h-5 w-8 before:absolute before:-inset-1 before:content-['']",
};

export const TOGGLE_THUMB: Readonly<Record<ToggleSize, string>> = {
  md: "size-6 data-checked:translate-x-5 rtl:data-checked:-translate-x-5",
  sm: "size-4 data-checked:translate-x-3 rtl:data-checked:-translate-x-3",
};

export function Toggle({
  checked,
  defaultChecked,
  onCheckedChange,
  disabled,
  size = "md",
  label,
  labelPosition = "start",
  className,
  ...aria
}: ToggleProps) {
  const control = (
    <Switch.Root
      {...aria}
      checked={checked}
      defaultChecked={defaultChecked}
      onCheckedChange={
        onCheckedChange
          ? (next) => {
              onCheckedChange(next);
            }
          : undefined
      }
      disabled={disabled}
      className={cx(
        "group relative inline-flex shrink-0 cursor-default items-center rounded-full bg-fill-1 p-0.5 ring-1 ring-control-border ring-inset data-checked:ring-0 data-disabled:opacity-50",
        TOGGLE_TRACK[size],
        label ? undefined : className,
      )}
    >
      <span
        aria-hidden="true"
        className="absolute inset-0 rounded-full bg-accent opacity-0 transition-opacity spring-snappy group-data-checked:opacity-100"
      />
      <Switch.Thumb
        className={cx(
          "relative rounded-full bg-control-knob ring-1 ring-separator contrast-more:ring-control-border transition-transform spring-snappy motion-reduce:transition-none",
          TOGGLE_THUMB[size],
        )}
      />
    </Switch.Root>
  );
  if (!label) return control;
  return (
    <label
      className={cx(
        "inline-flex cursor-default items-center gap-2 text-ui text-label",
        labelPosition === "end" && "flex-row-reverse",
        disabled && "text-label-disabled",
        className,
      )}
    >
      <span>{label}</span>
      {control}
    </label>
  );
}
