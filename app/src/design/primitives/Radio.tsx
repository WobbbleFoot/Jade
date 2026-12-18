/**
 * Radio group (DESIGN_SYSTEM §3). Base UI RadioGroup + Radio: `role="radiogroup"`/`"radio"`,
 * arrow keys move the selection, one tab stop, hidden inputs for forms.
 *
 *   <RadioGroup label={t("settings.newCardOrder")} value={order} onValueChange={setOrder}>
 *     <Radio value="due" label={t("order.due")} />
 *     <Radio value="random" label={t("order.random")} />
 *   </RadioGroup>
 *
 * `variant="grouped"` lays the choices out as rows of a grouped form (§3): the list drops its gap
 * and draws a hairline between rows, and each Radio takes the form row's height and inset.
 */
import { Radio as BaseRadio } from "@base-ui/react/radio";
import { RadioGroup as BaseRadioGroup } from "@base-ui/react/radio-group";
import { createContext, type ReactNode, useContext, useId } from "react";
import { cx } from "./cx";

export interface RadioGroupProps<V extends string = string> {
  value?: V | undefined;
  defaultValue?: V | undefined;
  onValueChange?: ((value: V) => void) | undefined;
  /** Visible group label (already translated). Or use `aria-label`/`aria-labelledby`. */
  label?: ReactNode | undefined;
  "aria-label"?: string | undefined;
  "aria-labelledby"?: string | undefined;
  disabled?: boolean | undefined;
  /** Layout only; arrow keys work in both directions. Default vertical. */
  orientation?: "vertical" | "horizontal" | undefined;
  name?: string | undefined;
  /** `grouped`: rows of a grouped form with hairlines between them (vertical only). */
  variant?: "default" | "grouped" | undefined;
  children: ReactNode;
  className?: string | undefined;
}

/** The grouped list: no gap, a hairline between rows. */
export const RADIO_LIST_GROUPED = "flex flex-col divide-y divide-separator";
/** A Radio inside a grouped list: the form row's height and inset. */
export const RADIO_ROW_GROUPED = "w-full min-h-(--row-list) px-3 py-2";

const RadioVariantContext = createContext<"default" | "grouped">("default");

export function RadioGroup<V extends string = string>({
  value,
  defaultValue,
  onValueChange,
  label,
  disabled,
  orientation = "vertical",
  name,
  variant = "default",
  children,
  className,
  ...aria
}: RadioGroupProps<V>) {
  const labelId = useId();
  return (
    <BaseRadioGroup<V>
      aria-labelledby={label ? labelId : aria["aria-labelledby"]}
      aria-label={label ? undefined : aria["aria-label"]}
      value={value}
      defaultValue={defaultValue}
      onValueChange={
        onValueChange
          ? (next) => {
              onValueChange(next);
            }
          : undefined
      }
      disabled={disabled}
      name={name}
      className={cx("flex flex-col gap-2", className)}
    >
      {label && (
        <div id={labelId} className="text-ui text-label">
          {label}
        </div>
      )}
      <div
        className={
          variant === "grouped"
            ? RADIO_LIST_GROUPED
            : cx(
                "flex gap-2",
                orientation === "vertical" ? "flex-col" : "flex-row flex-wrap gap-x-4",
              )
        }
      >
        <RadioVariantContext.Provider value={variant}>{children}</RadioVariantContext.Provider>
      </div>
    </BaseRadioGroup>
  );
}

export interface RadioProps<V extends string = string> {
  value: V;
  /** Visible label (already translated). */
  label: ReactNode;
  disabled?: boolean | undefined;
  className?: string | undefined;
}

export const RADIO_CIRCLE =
  "relative inline-flex size-4 shrink-0 cursor-default items-center justify-center rounded-full bg-content ring-1 ring-control-border ring-inset before:absolute before:-inset-1.5 before:content-[''] data-checked:bg-accent data-checked:ring-0 data-disabled:opacity-50";

export const RADIO_DOT =
  "size-1.5 scale-0 rounded-full bg-accent-fg opacity-0 transition-[opacity,scale] spring-snappy data-checked:scale-100 data-checked:opacity-100 motion-reduce:scale-100";

export function Radio<V extends string = string>({
  value,
  label,
  disabled,
  className,
}: RadioProps<V>) {
  const grouped = useContext(RadioVariantContext) === "grouped";
  return (
    <label
      className={cx(
        "inline-flex cursor-default items-center gap-2 text-ui",
        disabled ? "text-label-disabled" : "text-label",
        grouped && RADIO_ROW_GROUPED,
        className,
      )}
    >
      <BaseRadio.Root value={value} disabled={disabled} className={RADIO_CIRCLE}>
        <BaseRadio.Indicator keepMounted className={RADIO_DOT} />
      </BaseRadio.Root>
      <span>{label}</span>
    </label>
  );
}
