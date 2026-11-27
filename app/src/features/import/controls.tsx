/** Small labelled form rows shared by the import and export sheets. */
import { type ReactNode, useId } from "react";
import { Select, type SelectOption } from "../../design/primitives/Select";
import { Toggle } from "../../design/primitives/Toggle";

/** A label on the left, a Select on the right; the Select is named by the visible label. */
export function SelectRow<V extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: V | null;
  options: readonly SelectOption<V>[];
  onChange: (value: V) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex min-h-9 items-center justify-between gap-4">
      <span id={id} className="text-body text-label">
        {label}
      </span>
      <Select
        aria-labelledby={id}
        size="sm"
        value={value}
        options={options}
        onValueChange={onChange}
        disabled={disabled}
        className="max-w-64 min-w-40"
      />
    </div>
  );
}

/** A switch with its label and optional one-line hint. */
export function ToggleRow({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-col gap-0.5 py-1">
      <Toggle
        size="sm"
        label={label}
        labelPosition="start"
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        className="justify-between"
      />
      {hint && <p className="text-footnote text-label-2">{hint}</p>}
    </div>
  );
}

/** A titled group of rows. */
export function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <h3 id={id} className="text-subheadline font-semibold text-label-2">
        {title}
      </h3>
      <div className="flex flex-col gap-1 rounded-md bg-fill-3 px-3 py-2">{children}</div>
    </section>
  );
}
