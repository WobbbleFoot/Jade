/**
 * Small labelled form rows shared by the import and export sheets. A group is a FormSection on the
 * sheet surface (§3 Tile, "On a sheet or dialog"); its rows carry the row inset (`px-3`) and sit
 * between the group's hairlines, labels in `reading`, hints in `fine`.
 */
import { type ReactNode, useId } from "react";
import { FormSection } from "../../design/primitives/Field";
import { Select, type SelectOption } from "../../design/primitives/Select";
import { Toggle } from "../../design/primitives/Toggle";

/** A row inside a Group: the FormRow inset and height (`FIELD_LAYOUT.row`). */
export const ROW = "flex min-h-(--row-list) items-center justify-between gap-4 px-3 py-2";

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
    <div className={ROW}>
      <span id={id} className="text-reading text-label">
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
    <div className="flex min-h-(--row-list) flex-col justify-center gap-0.5 px-3 py-2">
      <Toggle
        size="sm"
        label={label}
        labelPosition="start"
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        // The label is a row label (`reading`), like the Select rows beside it.
        className="justify-between [&>span]:text-reading"
      />
      {hint && <p className="text-fine text-label-2">{hint}</p>}
    </div>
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
