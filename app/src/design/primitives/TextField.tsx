/**
 * TextField and TextArea (DESIGN_SYSTEM §3). Base UI Field.Control: inside a FormField the label,
 * help, error (`aria-describedby`) and `aria-invalid` are wired automatically; standalone, pass
 * `aria-label` and `invalid`.
 *
 *   <FormField label={t("deck.name")} error={error}>
 *     <TextField value={name} onValueChange={setName} clearLabel={t("common.clear")} />
 *   </FormField>
 *   <TextArea aria-label={t("note.comment")} autoGrow />
 *
 * The clear button appears while there's text and `clearLabel` is given; it is skipped by Tab
 * (macOS behaviour) and returns focus to the field. Invalid fields get a danger ring + the error.
 */
import { Field } from "@base-ui/react/field";
import { CircleX } from "lucide-react";
import {
  type CSSProperties,
  type FocusEventHandler,
  type KeyboardEventHandler,
  type ReactNode,
  type Ref,
  useRef,
} from "react";
import { cx } from "./cx";
import { mergeRefs } from "./refs";
import { useControllableState } from "./useControllableState";

export type TextFieldSize = "sm" | "md";
export type TextFieldType = "text" | "email" | "url" | "password" | "tel";

interface TextInputCommon {
  value?: string | undefined;
  defaultValue?: string | undefined;
  onValueChange?: ((value: string) => void) | undefined;
  placeholder?: string | undefined;
  disabled?: boolean | undefined;
  readOnly?: boolean | undefined;
  required?: boolean | undefined;
  /** Standalone invalid look (inside a FormField the field decides). */
  invalid?: boolean | undefined;
  name?: string | undefined;
  id?: string | undefined;
  maxLength?: number | undefined;
  minLength?: number | undefined;
  spellCheck?: boolean | undefined;
  onKeyDown?: KeyboardEventHandler | undefined;
  onFocus?: FocusEventHandler | undefined;
  onBlur?: FocusEventHandler | undefined;
  "aria-label"?: string | undefined;
  "aria-labelledby"?: string | undefined;
  "aria-describedby"?: string | undefined;
  className?: string | undefined;
}

export interface TextFieldProps extends TextInputCommon {
  type?: TextFieldType | undefined;
  /** One look (§3): both are at least 36 px with `reading` text. `sm` only pads less inline. */
  size?: TextFieldSize | undefined;
  /** Accessible label of the clear button; giving one turns the button on. */
  clearLabel?: string | undefined;
  /** Icon or text before the input (decorative). */
  leading?: ReactNode | undefined;
  /** Icon, unit or button after the input. */
  trailing?: ReactNode | undefined;
  autoComplete?: string | undefined;
  inputMode?: "text" | "numeric" | "decimal" | "email" | "url" | "tel" | "search" | undefined;
  pattern?: string | undefined;
  inputRef?: Ref<HTMLInputElement> | undefined;
}

/** The field frame. Fill + inset control border; the ring sits on the frame (focus-ring-within). */
export const INPUT_FRAME =
  "focus-ring-within relative flex min-w-0 items-center gap-1.5 rounded-sm bg-content text-label ring-1 ring-control-border ring-inset has-[[aria-invalid=true]]:ring-2 has-[[aria-invalid=true]]:ring-danger-text has-[:is(input,textarea):disabled]:bg-fill-3 has-[:is(input,textarea):disabled]:text-label-disabled has-[:is(input,textarea):disabled]:ring-separator [&_svg]:size-4 [&_svg]:shrink-0";

export const INPUT_SIZES: Readonly<Record<TextFieldSize, string>> = {
  sm: "min-h-(--control-field) px-2 text-reading",
  md: "min-h-(--control-field) px-3 text-reading",
};

/** The bare input inside a frame. */
export const INPUT_CONTROL =
  // eslint-disable-next-line athena/no-bare-outline-none -- the frame shows focus (focus-within ring), the bare input does not
  "min-w-0 flex-1 self-stretch bg-transparent text-inherit outline-none placeholder:text-label-3 disabled:cursor-default";

export const INPUT_ADORNMENT = "flex shrink-0 items-center text-label-2";

/** The clear button: a 16 px glyph with a 28 px hit area (§7), skipped by Tab. */
export const INPUT_CLEAR =
  "relative -me-1 flex size-5 shrink-0 cursor-default items-center justify-center rounded-full text-label-3 before:absolute before:-inset-1 before:content-[''] hover:text-label-2";

export function ClearButton({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      className={INPUT_CLEAR}
      // Keep focus (and the caret) in the field.
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={onClear}
    >
      <CircleX aria-hidden="true" />
    </button>
  );
}

function invalidProp(invalid: boolean | undefined) {
  return invalid === undefined ? {} : { "aria-invalid": invalid };
}

export function TextField({
  value,
  defaultValue,
  onValueChange,
  size = "md",
  clearLabel,
  leading,
  trailing,
  invalid,
  inputRef,
  className,
  ...rest
}: TextFieldProps) {
  const [current, setCurrent] = useControllableState(value, defaultValue ?? "", onValueChange);
  const localRef = useRef<HTMLInputElement | null>(null);
  const canClear = clearLabel !== undefined && current !== "" && !rest.disabled && !rest.readOnly;
  return (
    <div className={cx(INPUT_FRAME, INPUT_SIZES[size], className)}>
      {leading !== undefined && <span className={INPUT_ADORNMENT}>{leading}</span>}
      <Field.Control
        {...rest}
        {...invalidProp(invalid)}
        ref={mergeRefs(localRef, inputRef)}
        value={current}
        onValueChange={(next) => {
          setCurrent(next);
        }}
        className={INPUT_CONTROL}
      />
      {canClear && (
        <ClearButton
          label={clearLabel}
          onClear={() => {
            setCurrent("");
            localRef.current?.focus();
          }}
        />
      )}
      {trailing !== undefined && <span className={INPUT_ADORNMENT}>{trailing}</span>}
    </div>
  );
}

export interface TextAreaProps extends TextInputCommon {
  /** Visible lines. Default 3. */
  rows?: number | undefined;
  /** Grow with the content (CSS `field-sizing: content`); cap it with a max-height class. */
  autoGrow?: boolean | undefined;
  textAreaRef?: Ref<HTMLTextAreaElement> | undefined;
  /** `reading` (default) for prose; `ui` for dense or technical text such as a script. */
  text?: TextAreaText | undefined;
  wrap?: "soft" | "hard" | "off" | undefined;
  autoCapitalize?: string | undefined;
  autoCorrect?: string | undefined;
}

export type TextAreaText = "reading" | "ui";

export const TEXT_AREA_TEXT: Readonly<Record<TextAreaText, string>> = {
  reading: "text-reading",
  ui: "text-ui",
};

/**
 * At least a field tall, and at least `rows` lines plus the block padding (py-1.5 twice): with
 * `autoGrow` the browser ignores the `rows` attribute, so the minimum comes from `--rows`.
 */
export const TEXT_AREA =
  "block min-h-[max(var(--control-field),calc(var(--rows)*1lh+--spacing(3)))] w-full min-w-0 resize-y rounded-sm bg-content px-3 py-1.5 text-label ring-1 ring-control-border ring-inset placeholder:text-label-3 aria-invalid:ring-2 aria-invalid:ring-danger-text disabled:bg-fill-3 disabled:text-label-disabled disabled:ring-separator";

export function TextArea({
  value,
  defaultValue,
  onValueChange,
  rows = 3,
  autoGrow = false,
  invalid,
  textAreaRef,
  text = "reading",
  className,
  "aria-describedby": describedBy,
  ...rest
}: TextAreaProps) {
  const [current, setCurrent] = useControllableState(value, defaultValue ?? "", onValueChange);
  return (
    <Field.Control
      // On the control, not on the rendered textarea: Base UI then adds the field's own help
      // and error ids to the caller's instead of losing them.
      aria-describedby={describedBy}
      {...invalidProp(invalid)}
      value={current}
      onValueChange={(next) => {
        setCurrent(next);
      }}
      className={cx(
        TEXT_AREA,
        TEXT_AREA_TEXT[text],
        autoGrow && "field-sizing-content resize-none",
        className,
      )}
      render={
        <textarea
          {...rest}
          ref={textAreaRef}
          rows={rows}
          style={{ "--rows": rows } as CSSProperties}
        />
      }
    />
  );
}
