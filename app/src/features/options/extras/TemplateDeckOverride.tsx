/**
 * Template deck override picker (P12.08). A controlled field the note types manager (P11.13)
 * places in the template options; `null` means "use the current deck".
 */
import { useId } from "react";
import { Select } from "../../../design/primitives/Select";
import type { Deck, DeckId } from "../../../ipc/bindings";
import { normalOf } from "../logic";
import { EXTRAS } from "./strings";

const NONE = "none";

export function TemplateDeckOverride({
  value,
  decks,
  onChange,
  disabled,
}: {
  value: DeckId | null;
  decks: readonly Deck[];
  onChange: (next: DeckId | null) => void;
  disabled?: boolean;
}) {
  const s = EXTRAS.template;
  const id = useId();
  const normal = decks.filter((d) => normalOf(d) !== null);
  const missing = value !== null && !normal.some((d) => d.id === value);
  const options = [
    { value: NONE, label: s.none },
    ...(missing ? [{ value: String(value), label: s.missing(value) }] : []),
    ...normal.map((d) => ({ value: String(d.id), label: d.name })),
  ];
  return (
    <div className="flex flex-col gap-1">
      <span id={id} className="text-body text-label">
        {s.label}
      </span>
      <Select
        aria-labelledby={id}
        disabled={disabled}
        options={options}
        value={value === null ? NONE : String(value)}
        onValueChange={(v) => {
          onChange(v === NONE ? null : Number(v));
        }}
      />
      <span className="text-footnote text-label-2">{s.note}</span>
    </div>
  );
}
