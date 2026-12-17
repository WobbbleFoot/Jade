/**
 * Small labelled form rows shared by the import and export sheets. A group is a FormSection on the
 * sheet surface (§3 Tile, "On a sheet or dialog"); its rows are FormRows (or use their layout and
 * label classes), between the group's hairlines: labels in `reading`, hints in `fine`.
 */
import { type ReactNode, useId } from "react";
import { FIELD_LABEL, FIELD_LAYOUT, FormRow, FormSection } from "../../design/primitives/Field";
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
    <div className={FIELD_LAYOUT.row}>
      <span id={id} className={FIELD_LABEL.row}>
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

/** A switch with its label and optional one-line hint (the switch's description), as in Settings. */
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
    <FormRow label={label} description={hint} disabled={disabled}>
      <Toggle size="sm" checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </FormRow>
  );
}

/** A titled group of rows: one tile on the sheet, with an optional footnote under it. */
export function Group({
  title,
  footer,
  children,
}: {
  title: string;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <FormSection header={title} footer={footer} surface="sheet">
      {children}
    </FormSection>
  );
}
