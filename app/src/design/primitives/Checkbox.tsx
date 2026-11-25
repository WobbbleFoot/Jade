/**
 * Checkbox (DESIGN_SYSTEM §3). Base UI Checkbox: `role="checkbox"`, Space, `aria-checked="mixed"`
 * when indeterminate, hidden input for forms.
 *
 *   <Checkbox label={t("import.keepScheduling")} checked={keep} onCheckedChange={setKeep} />
 *   <Checkbox aria-label={t("browse.selectAll")} indeterminate={some && !all} checked={all} />
 *
 * 16 px box with a 28 px hit area (§7). The mark pops in on the snappy spring (scale + opacity);
 * Reduce Motion fades it.
 */
import { Checkbox as BaseCheckbox } from "@base-ui/react/checkbox";
import type { ReactNode } from "react";
import { cx } from "./cx";

export interface CheckboxProps {
  checked?: boolean | undefined;
  defaultChecked?: boolean | undefined;
  onCheckedChange?: ((checked: boolean) => void) | undefined;
  /** Mixed state (some children selected). Shows a dash; `aria-checked="mixed"`. */
  indeterminate?: boolean | undefined;
  disabled?: boolean | undefined;
  /** Visible label (already translated); clicking it toggles. */
  label?: ReactNode | undefined;
  "aria-label"?: string | undefined;
  "aria-labelledby"?: string | undefined;
  "aria-describedby"?: string | undefined;
  name?: string | undefined;
  value?: string | undefined;
  id?: string | undefined;
  className?: string | undefined;
}

export const CHECK_BOX =
  "relative inline-flex size-4 shrink-0 cursor-default items-center justify-center rounded-xs bg-content text-accent-fg ring-1 ring-control-border ring-inset before:absolute before:-inset-1.5 before:content-[''] data-checked:bg-accent data-checked:ring-0 data-indeterminate:bg-accent data-indeterminate:ring-0 data-disabled:opacity-50";

export const CHECK_MARK =
  "flex scale-50 opacity-0 transition-[opacity,scale] spring-snappy data-checked:scale-100 data-checked:opacity-100 data-indeterminate:scale-100 data-indeterminate:opacity-100 motion-reduce:scale-100";

export function CheckIcon({ indeterminate = false }: { indeterminate?: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" className="size-3">
      <path
        d={indeterminate ? "M4 8h8" : "M3.5 8.5l3 3 6-7"}
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Checkbox({
  checked,
  defaultChecked,
  onCheckedChange,
  indeterminate = false,
  disabled,
  label,
  className,
  ...rest
}: CheckboxProps) {
  const control = (
    <BaseCheckbox.Root
      {...rest}
      checked={checked}
      defaultChecked={defaultChecked}
      indeterminate={indeterminate}
      onCheckedChange={
        onCheckedChange
          ? (next) => {
              onCheckedChange(next);
            }
          : undefined
      }
      disabled={disabled}
      className={cx(CHECK_BOX, label ? undefined : className)}
    >
      <BaseCheckbox.Indicator keepMounted className={CHECK_MARK}>
        <CheckIcon indeterminate={indeterminate} />
      </BaseCheckbox.Indicator>
    </BaseCheckbox.Root>
  );
  if (!label) return control;
  return (
    <label
      className={cx(
        "inline-flex cursor-default items-center gap-2 text-body text-label",
        disabled && "text-label-disabled",
        className,
      )}
    >
      {control}
      <span>{label}</span>
    </label>
  );
}
