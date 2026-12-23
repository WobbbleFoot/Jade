/** Option rows for the deck options screen: label, footnote, control and an ⓘ popover. */
import { Info } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { FIELD_LAYOUT, FormRow } from "../../design/primitives/Field";
import { IconButton } from "../../design/primitives/IconButton";
import { Popover } from "../../design/primitives/Popover";
import { Select, type SelectOption } from "../../design/primitives/Select";
import { Slider } from "../../design/primitives/Slider";
import { Stepper } from "../../design/primitives/Stepper";
import { TextField } from "../../design/primitives/TextField";
import { Toggle } from "../../design/primitives/Toggle";
import { formatSteps, parseSteps } from "./logic";
import { type OptionText, STRINGS } from "./strings";

export function InfoButton({ text }: { text: OptionText }) {
  return (
    <Popover
      title={text.label}
      label={text.label}
      side="bottom"
      align="end"
      trigger={
        <IconButton label={STRINGS.info(text.label)} size="sm" tooltip={false}>
          <Info aria-hidden />
        </IconButton>
      }
    >
      <p className="max-w-72 text-ui text-label-2">{text.info}</p>
    </Popover>
  );
}

/** A FormRow whose control column ends with the ⓘ button (kept outside the Field label). */
export function OptionRow({
  text,
  disabled,
  error,
  children,
}: {
  text: OptionText;
  disabled?: boolean | undefined;
  error?: ReactNode;
  children: ReactNode;
}) {
  return (
    <FormRow label={text.label} description={text.note} disabled={disabled} error={error}>
      <div className="flex items-center gap-1">
        {children}
        <InfoButton text={text} />
      </div>
    </FormRow>
  );
}

export function ToggleOption({
  text,
  checked,
  onChange,
  disabled,
}: {
  text: OptionText;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean | undefined;
}) {
  return (
    <OptionRow text={text} disabled={disabled}>
      <Toggle checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </OptionRow>
  );
}

export function NumberOption({
  text,
  value,
  onChange,
  min,
  max,
  step = 1,
  unit,
  decimals = 0,
  disabled,
}: {
  text: OptionText;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  decimals?: number;
  disabled?: boolean | undefined;
}) {
  // The value this field last set. Leaving it rounds what was typed here, never a stored value
  // that has more digits than the field shows.
  const typed = useRef<number | null>(null);
  return (
    <OptionRow text={text} disabled={disabled}>
      <Stepper
        value={value}
        min={min}
        max={max}
        step={step}
        unit={unit}
        disabled={disabled}
        format={{ maximumFractionDigits: decimals, minimumFractionDigits: decimals }}
        decrementLabel={STRINGS.decrement(text.label)}
        incrementLabel={STRINGS.increment(text.label)}
        onValueChange={(v, reason) => {
          if (v === null || v === value) return;
          if (reason === "input-blur" && typed.current !== value) return;
          typed.current = v;
          onChange(v);
        }}
      />
    </OptionRow>
  );
}

export function SelectOptionRow<V extends string>({
  text,
  value,
  options,
  onChange,
}: {
  text: OptionText;
  value: V;
  options: readonly SelectOption<V>[];
  onChange: (v: V) => void;
}) {
  return (
    <OptionRow text={text}>
      <Select<V> options={options} value={value} onValueChange={onChange} />
    </OptionRow>
  );
}

/** Told by each text field whether it holds text that can't be read, so can't be saved. */
export const UnreadableContext = createContext<(field: string, unreadable: boolean) => void>(
  () => undefined,
);

/**
 * The draft of a field that shows `text` and commits what was typed when it loses focus. `typed`:
 * the draft is not just `text`, which is rounded, so committing that would count as an edit. A
 * new `text` (an undo elsewhere, new parameters) replaces the draft, unless someone is typing.
 */
export function useTypedText(text: string, parse: (draft: string) => { ok: boolean }) {
  const [draft, setDraft] = useState(text);
  const [shown, setShown] = useState(text);
  const [focused, setFocused] = useState(false);
  if (shown !== text) {
    setShown(text);
    if (!focused || draft === shown) setDraft(text);
  }
  const typed = draft !== text;
  const unreadable = typed && !parse(draft).ok;
  const tell = useContext(UnreadableContext);
  const id = useId();
  useLayoutEffect(() => {
    tell(id, unreadable);
    return () => {
      tell(id, false);
    };
  }, [tell, id, unreadable]);
  return { draft, setDraft, typed, setFocused };
}

/**
 * Steps editor ("1m 10m 1h 1d"): keeps the typed text, commits parsed minutes on blur/Enter and
 * shows an inline error for invalid steps. `preview` restates the steps (no scheduling here).
 */
export function StepsOption({
  text,
  steps,
  onChange,
  preview,
  warning,
}: {
  text: OptionText;
  steps: readonly (number | null)[];
  onChange: (minutes: number[]) => void;
  preview: (formatted: string) => string;
  warning?: string | null;
}) {
  const { draft, setDraft, typed, setFocused } = useTypedText(formatSteps(steps), parseSteps);
  const parsed = parseSteps(draft);
  const error = parsed.ok ? undefined : STRINGS.steps.invalid(parsed.bad);
  const commit = () => {
    if (parsed.ok && typed) {
      onChange(parsed.minutes);
      setDraft(formatSteps(parsed.minutes));
    }
  };
  return (
    <div className="flex flex-col">
      <OptionRow text={text} error={error}>
        <TextField
          value={draft}
          onValueChange={setDraft}
          invalid={!parsed.ok}
          spellCheck={false}
          className="w-44"
          onFocus={() => {
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
            commit();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
          }}
        />
      </OptionRow>
      <p className="px-3 pb-2 text-ui text-label-2 tabular-nums" aria-live="polite">
        {parsed.ok ? preview(formatSteps(parsed.minutes)) : null}
        {parsed.ok && warning ? <span className="block text-warning-text">{warning}</span> : null}
      </p>
    </div>
  );
}

export function SliderRow({
  label,
  value,
  onChange,
  format,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  format: (v: number) => string;
}) {
  return (
    <FormRow label={label}>
      <Slider
        value={value}
        min={0}
        max={1}
        step={0.05}
        formatValue={format}
        className="w-56"
        onValueCommitted={(v) => {
          if (v !== value) onChange(v);
        }}
      />
    </FormRow>
  );
}

/**
 * A row for radio-group controls (SegmentedControl). Not a Base UI Field: inside a Field every
 * radio is labelled by the row label instead of its own text (reported to design-system).
 */
export function GroupRow({
  label,
  children,
}: {
  label: string;
  children: (labelId: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={FIELD_LAYOUT.row}>
      <span id={id} className="min-w-0 flex-1 basis-40 text-reading text-label">
        {label}
      </span>
      {children(id)}
    </div>
  );
}
