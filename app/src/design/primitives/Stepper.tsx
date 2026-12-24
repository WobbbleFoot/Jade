/**
 * Stepper (DESIGN_SYSTEM §3): a number field with −/+ buttons. Base UI NumberField: `role` text
 * input with ↑/↓ (step), ⇧↑/⇧↓ or PageUp/PageDown (largeStep), Home/End (min/max), clamping on
 * blur, locale-aware formatting, hidden input for forms. Works inside a FormField.
 *
 *   <FormRow label={t("options.newPerDay")}>
 *     <Stepper value={limit} onValueChange={setLimit} min={0} max={9999}
 *       decrementLabel={t("common.decrease")} incrementLabel={t("common.increase")} />
 *   </FormRow>
 *
 * The buttons are skipped by Tab (the arrow keys do the same), like macOS steppers.
 */
import { NumberField } from "@base-ui/react/number-field";
import { Minus, Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { cx } from "./cx";
import {
  INPUT_ADORNMENT,
  INPUT_CONTROL,
  INPUT_FRAME,
  INPUT_SIZES,
  type TextFieldSize,
} from "./TextField";
import { formatLocale, westernDigits } from "../../i18n/numbers";

export interface StepperProps {
  value?: number | null | undefined;
  defaultValue?: number | undefined;
  /**
   * Every change (typing, keys, buttons). `null` while the field is empty. `reason` tells what
   * changed it; "input-blur" is the field's own rounding and clamping as focus leaves.
   */
  onValueChange?:
    ((value: number | null, reason: NumberField.Root.ChangeEventReason) => void) | undefined;
  /** Once per gesture: on blur, Enter, button release. Persist here. */
  onValueCommitted?: ((value: number | null) => void) | undefined;
  min?: number | undefined;
  max?: number | undefined;
  /** Default 1. */
  step?: number | undefined;
  /** ⇧ + arrow / PageUp/PageDown. Default 10. */
  largeStep?: number | undefined;
  format?: Intl.NumberFormatOptions | undefined;
  locale?: string | undefined;
  /** Accessible names of the −/+ buttons (already translated). */
  decrementLabel: string;
  incrementLabel: string;
  /** A unit shown after the number ("days"). Include it in the label/description for AT. */
  unit?: ReactNode | undefined;
  size?: TextFieldSize | undefined;
  disabled?: boolean | undefined;
  readOnly?: boolean | undefined;
  required?: boolean | undefined;
  name?: string | undefined;
  id?: string | undefined;
  "aria-label"?: string | undefined;
  "aria-labelledby"?: string | undefined;
  className?: string | undefined;
}

export const STEPPER_BUTTONS =
  "flex self-stretch divide-x divide-separator border-s border-separator rtl:divide-x-reverse";
export const STEPPER_BUTTON =
  "press flex w-7 cursor-default items-center justify-center text-label-2 last:rounded-e-sm data-disabled:text-label-disabled [&_svg]:size-3.5";

/**
 * The characters the field must show: its widest end, formatted as the field formats it; without
 * a maximum, room for 99,999. One `ch` more holds the caret. In `ch`, so it grows with the text.
 */
function fieldChars(
  min: number | undefined,
  max: number | undefined,
  format: Intl.NumberFormatOptions | undefined,
  locale: string | undefined,
): number {
  const formatter = new Intl.NumberFormat(formatLocale(locale), format);
  const ends = [min, max ?? 99_999].filter(
    (n): n is number => n !== undefined && Number.isFinite(n),
  );
  return Math.max(...ends.map((n) => formatter.format(n).length)) + 1;
}

const hasLocalDigit = (text: string) => westernDigits(text) !== text;

/**
 * Digits typed in another script become 0-9 before the field reads its text (A-I18N-DIGITS).
 * Base UI refuses Bengali ones at the key press, so its handler is skipped for them: the browser
 * inserts the digit itself and the change arrives here.
 */
function toWesternDigits(input: HTMLInputElement): void {
  if (!hasLocalDigit(input.value)) return;
  const { selectionStart, selectionEnd } = input;
  input.value = westernDigits(input.value); // same length, so the caret keeps its place
  input.setSelectionRange(selectionStart, selectionEnd);
}

export function Stepper({
  value,
  defaultValue,
  onValueChange,
  onValueCommitted,
  decrementLabel,
  incrementLabel,
  unit,
  size = "md",
  min,
  max,
  step,
  largeStep,
  format,
  locale,
  disabled,
  readOnly,
  required,
  name,
  id,
  className,
  ...aria
}: StepperProps) {
  /**
   * The text while an input method composes local digits, shown untouched: rewriting it then makes
   * the input method insert the digit twice. It is converted once, when the composition ends.
   */
  const [composing, setComposing] = useState<string | null>(null);
  const width = `${String(fieldChars(min, max, format, locale))}ch`;
  return (
    <NumberField.Root
      value={value}
      defaultValue={defaultValue}
      onValueChange={
        onValueChange
          ? (next, { reason }) => {
              onValueChange(next, reason);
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
      format={format}
      locale={formatLocale(locale)}
      disabled={disabled}
      readOnly={readOnly}
      required={required}
      name={name}
      id={id}
      // As wide as its content: a fixed width clipped the value once the text grew (AW-PRIM review).
      className={cx("inline-flex", className)}
    >
      {/* pe-0: the buttons sit flush at the end, whatever inline padding the input frame has. */}
      <NumberField.Group
        className={cx(INPUT_FRAME, INPUT_SIZES[size], "w-full overflow-hidden pe-0")}
      >
        <NumberField.Input
          {...aria}
          {...(composing !== null && { value: composing })}
          onKeyDown={(e) => {
            if (hasLocalDigit(e.key)) e.preventBaseUIHandler();
          }}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text/plain");
            if (!hasLocalDigit(text)) return;
            // Base UI's own handler reads the number out of the pasted text ("25 days") next.
            const western: Pick<DataTransfer, "getData"> = { getData: () => westernDigits(text) };
            e.clipboardData = western as DataTransfer;
          }}
          onChange={(e) => {
            const { value: text } = e.currentTarget;
            if ((e.nativeEvent as InputEvent).isComposing && hasLocalDigit(text)) {
              setComposing(text);
              e.preventBaseUIHandler();
              return;
            }
            setComposing(null);
            toWesternDigits(e.currentTarget);
          }}
          onCompositionEnd={(e) => {
            const input = e.currentTarget;
            if (!hasLocalDigit(input.value)) {
              setComposing(null);
              return;
            }
            // `setRangeText` keeps the caret and, unlike `value`, lets React see the change.
            input.setRangeText(westernDigits(input.value), 0, input.value.length, "preserve");
            input.dispatchEvent(new Event("input", { bubbles: true }));
          }}
          className={cx(INPUT_CONTROL, "text-end tabular-nums")}
          style={{ width, minWidth: width }}
        />
        {unit !== undefined && <span className={INPUT_ADORNMENT}>{unit}</span>}
        <span className={STEPPER_BUTTONS}>
          <NumberField.Decrement
            aria-label={decrementLabel}
            tabIndex={-1}
            className={STEPPER_BUTTON}
          >
            <Minus aria-hidden="true" />
          </NumberField.Decrement>
          <NumberField.Increment
            aria-label={incrementLabel}
            tabIndex={-1}
            className={STEPPER_BUTTON}
          >
            <Plus aria-hidden="true" />
          </NumberField.Increment>
        </span>
      </NumberField.Group>
    </NumberField.Root>
  );
}
