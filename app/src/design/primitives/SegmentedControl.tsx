/**
 * SegmentedControl (DESIGN_SYSTEM §3): a single choice among 2–5 short options, with a selection
 * indicator that slides between segments on the snappy spring (Motion shared layout, transform
 * only). Reduce Motion: the indicator crossfades instead of sliding.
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
import { AnimatePresence, motion } from "motion/react";
import { type ReactNode, useId } from "react";
import { crossfade, spring, useReducedMotion } from "../motion";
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

export const SEGMENTED_TRACK =
  "relative auto-cols-fr grid-flow-col gap-0.5 rounded-sm bg-fill-3 p-0.5";

/** Inner radius = outer (r-sm 6) − padding (2) = r-xs 4 (concentric rule, §2.3). */
export const SEGMENT =
  "press relative inline-flex cursor-default select-none items-center justify-center gap-1 rounded-xs text-label data-disabled:text-label-disabled [&_svg]:size-4 [&_svg]:shrink-0";

export const SEGMENT_SIZES: Readonly<Record<SegmentedSize, string>> = {
  sm: "min-h-6 px-2 text-subheadline",
  md: "min-h-7 px-3 text-body",
};

/** Light: a raised white pill. Dark: a lighter fill (Apple's dark segmented style). */
export const SEGMENT_INDICATOR =
  "absolute inset-0 -z-10 rounded-xs bg-elevated shadow-raised dark:bg-fill-1";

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
  const layoutId = useId();
  const segmentIdBase = useId();
  const reduced = useReducedMotion();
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
            {reduced ? (
              // Reduce Motion: the old indicator fades out while the new one fades in.
              <AnimatePresence initial={false}>
                {selected && (
                  <motion.span
                    key="indicator"
                    data-indicator=""
                    aria-hidden="true"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={crossfade}
                    className={SEGMENT_INDICATOR}
                  />
                )}
              </AnimatePresence>
            ) : (
              selected && (
                // One indicator shared across segments: Motion animates it with transforms.
                <motion.span
                  data-indicator=""
                  aria-hidden="true"
                  layoutId={`segmented-${layoutId}`}
                  transition={spring.snappy}
                  className={SEGMENT_INDICATOR}
                />
              )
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
