/**
 * SegmentedControl (DESIGN_SYSTEM §3): a single choice among 2–5 short options, with a selection
 * indicator that fades in on the selected segment (CSS, opacity only; SIZE-1 dropped the Motion
 * shared-layout slide to keep the layout engine out of the bundle).
 *
 *   <SegmentedControl
 *     aria-label={t("stats.range")}
 *     options={[{ value: "month", label: t("range.month") }, { value: "year", label: t("range.year") }]}
 *     value={range}
 *     onValueChange={setRange}
 *   />
 *
 * Semantics: a radio group (Base UI) — one tab stop, arrow keys move the selection.
 */
import { Radio as BaseRadio } from "@base-ui/react/radio";
import { RadioGroup as BaseRadioGroup } from "@base-ui/react/radio-group";
import { type ReactNode, useId } from "react";
import { cx } from "./cx";
import { useControllableState } from "./useControllableState";

export interface SegmentedOption<V extends string = string> {
  value: V;
  /** Visible label (already translated). May be omitted for icon-only segments. */
  label?: ReactNode | undefined;
  icon?: ReactNode | undefined;
  /** Required for icon-only segments. */
  "aria-label"?: string | undefined;
  disabled?: boolean | undefined;
}

export type SegmentedSize = "sm" | "md";

export interface SegmentedControlProps<V extends string = string> {
  options: readonly SegmentedOption<V>[];
  value?: V | undefined;
  /** Uncontrolled initial value. Default: the first option. */
  defaultValue?: V | undefined;
  onValueChange?: ((value: V) => void) | undefined;
  /** `sm` 28 px · `md` 32 px tall. */
  size?: SegmentedSize | undefined;
  /** Stretch to the container's width (segments stay equal). */
  fullWidth?: boolean | undefined;
  disabled?: boolean | undefined;
  "aria-label"?: string | undefined;
  "aria-labelledby"?: string | undefined;
  name?: string | undefined;
  className?: string | undefined;
}

/** A pill track; the segments stretch to its height, so the track carries the size. */
export const SEGMENTED_TRACK =
  "relative auto-cols-fr grid-flow-col gap-0.5 rounded-full bg-fill-3 p-0.5";

/** The whole control's height (28 / 32 px × text size), track padding included. */
export const SEGMENTED_SIZES: Readonly<Record<SegmentedSize, string>> = {
  sm: "min-h-(--control-sm)",
  md: "min-h-(--control-md)",
};

/** A pill inside a pill is concentric at any padding (§2.3). */
export const SEGMENT =
  "press relative inline-flex cursor-default select-none items-center justify-center gap-1 rounded-full text-label data-disabled:text-label-disabled [&_svg]:size-4 [&_svg]:shrink-0";

export const SEGMENT_SIZES: Readonly<Record<SegmentedSize, string>> = {
  sm: "px-3 text-ui",
  md: "px-4 text-ui",
};

/**
 * The thumb: flat, with the edge a moving thumb needs (§2.3): a hairline always, the control
 * border under increased contrast. Light: a white pill. Dark: a lighter fill.
 */
export const SEGMENT_INDICATOR =
  "absolute inset-0 -z-10 rounded-full bg-elevated ring-1 ring-separator contrast-more:ring-control-border dark:bg-fill-1";

export function SegmentedControl<V extends string = string>({
  options,
  value,
  defaultValue,
  onValueChange,
  size = "md",
  fullWidth = false,
  disabled,
  name,
  className,
  ...aria
}: SegmentedControlProps<V>) {
  const segmentIdBase = useId();
  const first = options[0]?.value;
  const [current, setCurrent] = useControllableState<V | undefined>(
    value,
    defaultValue ?? first,
    onValueChange as ((next: V | undefined) => void) | undefined,
  );

  return (
    <BaseRadioGroup<V>
      {...aria}
      // Inside a FormRow/FormField, Base UI labels the group with the field label. An explicit
      // aria-label must win, so drop the inherited labelledby then (FIX-DS-1).
      {...(aria["aria-label"] !== undefined && aria["aria-labelledby"] === undefined
        ? { "aria-labelledby": undefined }
        : {})}
      value={current}
      onValueChange={(next) => {
        setCurrent(next);
      }}
      disabled={disabled}
      name={name}
      className={cx(
        SEGMENTED_TRACK,
        SEGMENTED_SIZES[size],
        fullWidth ? "grid w-full" : "inline-grid w-max max-w-full",
        className,
      )}
    >
      {options.map((option) => {
        const selected = option.value === current;
        // Each segment names itself through its own text. Without this, a surrounding Base UI
        // Field labels every radio with the row label (FIX-DS-1).
        const nameId = `${segmentIdBase}-${option.value}`;
        return (
          <BaseRadio.Root
            key={option.value}
            value={option.value}
            disabled={option.disabled}
            aria-labelledby={nameId}
            className={cx(SEGMENT, SEGMENT_SIZES[size])}
          >
            {selected && (
              // CSS fade-in on mount (opacity only; fine under Reduce Motion).
              <span
                data-indicator=""
                aria-hidden="true"
                className={cx(SEGMENT_INDICATOR, "animate-fade-in")}
              />
            )}
            {option.icon}
            {option["aria-label"] !== undefined ? (
              <>
                {option.label !== undefined && <span aria-hidden="true">{option.label}</span>}
                <span id={nameId} className="sr-only">
                  {option["aria-label"]}
                </span>
              </>
            ) : (
              option.label !== undefined && <span id={nameId}>{option.label}</span>
            )}
          </BaseRadio.Root>
        );
      })}
    </BaseRadioGroup>
  );
}
