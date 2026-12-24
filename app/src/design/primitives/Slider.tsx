/**
 * Slider (DESIGN_SYSTEM §3): tick marks + a value bubble. Base UI Slider: `role="slider"` input in
 * the thumb, ←/→/↑/↓ (step), ⇧+arrow / PageUp/PageDown (largeStep), Home/End, RTL-aware, hidden
 * input for forms. Works inside a FormField.
 *
 *   <Slider label={t("settings.volume")} value={volume} onValueChange={setVolume}
 *     ticks={[0, 25, 50, 75, 100]} formatValue={(v) => `${v} %`} />
 *
 * The bubble shows while dragging or keyboard-focused (`bubble="active"`, default), always, or
 * never. It pops in on the snappy spring (opacity + scale); Reduce Motion keeps only the fade.
 */
import { Slider as BaseSlider } from "@base-ui/react/slider";
import type { ReactNode } from "react";
import { cx } from "./cx";
import { formatLocale } from "../../i18n/numbers";

export interface SliderTick {
  value: number;
  /** Visible label under the tick (decorative; the value text is announced). */
  label?: ReactNode | undefined;
}

export type SliderBubble = "active" | "always" | "never";

export interface SliderProps {
  value?: number | undefined;
  defaultValue?: number | undefined;
  onValueChange?: ((value: number) => void) | undefined;
  /** Once per gesture (pointer up, key). Persist here. */
  onValueCommitted?: ((value: number) => void) | undefined;
  /** Default 0. */
  min?: number | undefined;
  /** Default 100. */
  max?: number | undefined;
  /** Default 1. */
  step?: number | undefined;
  largeStep?: number | undefined;
  /** Tick marks (values or values with labels). */
  ticks?: readonly (number | SliderTick)[] | undefined;
  /** Text of the bubble and of `aria-valuetext` (already translated). */
  formatValue?: ((value: number) => string) | undefined;
  bubble?: SliderBubble | undefined;
  /** Visible label (already translated). Or use `aria-label`. */
  label?: ReactNode | undefined;
  disabled?: boolean | undefined;
  name?: string | undefined;
  "aria-label"?: string | undefined;
  "aria-labelledby"?: string | undefined;
  className?: string | undefined;
}

export const SLIDER_TRACK = "relative h-1 w-full rounded-full bg-fill-1 select-none";
export const SLIDER_INDICATOR = "rounded-full bg-accent group-data-disabled/slider:bg-fill-1";
export const SLIDER_TICK =
  "absolute top-1/2 h-2 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-control-border rtl:translate-x-1/2";
/** 20 px knob with a 28 px hit area (§7). Flat; its ring is the edge it needs (§2.3). */
export const SLIDER_THUMB =
  "focus-ring-within group/thumb relative size-5 rounded-full bg-control-knob ring-1 ring-control-border before:absolute before:-inset-1 before:rounded-full before:content-['']";
export const SLIDER_BUBBLE =
  "pointer-events-none absolute bottom-full start-1/2 mb-2 -translate-x-1/2 rounded-sm bg-elevated px-1.5 py-0.5 text-ui whitespace-nowrap text-label tabular-nums shadow-popover transition-[opacity,scale] spring-snappy origin-bottom rtl:translate-x-1/2";
export const SLIDER_BUBBLE_HIDDEN =
  "opacity-0 motion-safe:scale-90 group-has-focus-visible/thumb:opacity-100 group-has-focus-visible/thumb:scale-100 group-data-dragging/slider:opacity-100 group-data-dragging/slider:scale-100";

function tickOf(tick: number | SliderTick): SliderTick {
  return typeof tick === "number" ? { value: tick } : tick;
}

export function sliderPercent(value: number, min: number, max: number): number {
  if (max <= min) return 0;
  return Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
}

export function Slider({
  value,
  defaultValue,
  onValueChange,
  onValueCommitted,
  min = 0,
  max = 100,
  step,
  largeStep,
  ticks,
  formatValue,
  bubble = "active",
  label,
  disabled,
  name,
  className,
  ...aria
}: SliderProps) {
  const marks = (ticks ?? []).map(tickOf);
  const hasTickLabels = marks.some((t) => t.label !== undefined);
  return (
    <BaseSlider.Root<number>
      locale={formatLocale()}
      value={value}
      defaultValue={defaultValue ?? (value === undefined ? min : undefined)}
      onValueChange={
        onValueChange
          ? (next) => {
              onValueChange(next);
            }
          : undefined
      }
      onValueCommitted={
        onValueCommitted
          ? (next) => {
              onValueCommitted(next);
            }
          : undefined
      }
      min={min}
      max={max}
      step={step}
      largeStep={largeStep}
      disabled={disabled}
      name={name}
      className={cx("group/slider flex w-full min-w-32 flex-col gap-1", className)}
    >
      {label !== undefined && (
        <BaseSlider.Label className="text-ui text-label select-none group-data-disabled/slider:text-label-disabled">
          {label}
        </BaseSlider.Label>
      )}
      <BaseSlider.Control className="flex min-h-(--control-sm) w-full touch-none items-center select-none">
        <BaseSlider.Track className={SLIDER_TRACK}>
          <BaseSlider.Indicator className={SLIDER_INDICATOR} />
          {marks.map((tick) => (
            <span
              key={tick.value}
              aria-hidden="true"
              data-tick=""
              className={SLIDER_TICK}
              style={{ insetInlineStart: `${String(sliderPercent(tick.value, min, max))}%` }}
            />
          ))}
          <BaseSlider.Thumb
            {...aria}
            getAriaValueText={formatValue ? (_formatted, v) => formatValue(v) : undefined}
            className={SLIDER_THUMB}
          >
            {bubble !== "never" && (
              <BaseSlider.Value
                aria-hidden="true"
                data-bubble=""
                className={cx(SLIDER_BUBBLE, bubble === "active" && SLIDER_BUBBLE_HIDDEN)}
              >
                {(formatted, values) =>
                  formatValue ? formatValue(values[0] ?? min) : formatted[0]
                }
              </BaseSlider.Value>
            )}
          </BaseSlider.Thumb>
        </BaseSlider.Track>
      </BaseSlider.Control>
      {hasTickLabels && (
        <div
          aria-hidden="true"
          className="relative h-(--type-fine-leading) text-fine text-label-2 select-none"
        >
          {marks.map(
            (tick) =>
              tick.label !== undefined && (
                <span
                  key={tick.value}
                  className="absolute -translate-x-1/2 whitespace-nowrap rtl:translate-x-1/2"
                  style={{ insetInlineStart: `${String(sliderPercent(tick.value, min, max))}%` }}
                >
                  {tick.label}
                </span>
              ),
          )}
        </div>
      )}
    </BaseSlider.Root>
  );
}
