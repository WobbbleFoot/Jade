/**
 * Reorderable, renamable list used for fields and card types: drag to reorder (pointer), move
 * up/down buttons (keyboard and assistive tech), inline rename with validation, delete.
 */
import { type ReactNode, useState } from "react";
import { IconButton } from "../../design/primitives/IconButton";
import { TextField } from "../../design/primitives/TextField";
import type { NameProblem } from "./logic";
import { STRINGS } from "./strings";

const DRAG_TYPE = "application/x-athena-notetype-item";

export interface ItemListProps {
  label: string;
  names: readonly string[];
  selected: number;
  onSelect: (idx: number) => void;
  onRename: (idx: number, name: string) => void;
  onMove: (from: number, to: number) => void;
  onRemove: (idx: number) => void;
  /** Disables delete (last item, cloze template…). */
  canRemove: boolean;
  canReorder: boolean;
  validate: (name: string, idx: number) => NameProblem;
  renameLabel: string;
  moveUpLabel: (name: string) => string;
  moveDownLabel: (name: string) => string;
  removeLabel: (name: string) => string;
  /** Extra content per row (e.g. a "Sort field" badge). */
  badge?: (idx: number) => ReactNode;
}

export function ItemList(props: ItemListProps) {
  const { names, selected } = props;
  const [dropAt, setDropAt] = useState<number | null>(null);
  return (
    <ul
      aria-label={props.label}
      className="flex min-h-0 flex-col divide-y divide-separator overflow-y-auto rounded-md border border-separator bg-content"
    >
      {names.map((name, idx) => (
        // Drag-and-drop is a pointer shortcut; the move buttons are the keyboard/AT path.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
        <li
          // Index keys: names are being edited, ordinals are null for new items.
          key={idx}
          draggable={props.canReorder}
          onDragStart={(e) => {
            e.dataTransfer.setData(DRAG_TYPE, String(idx));
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
            e.preventDefault();
            setDropAt(idx);
          }}
          onDragLeave={() => {
            setDropAt(null);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDropAt(null);
            const from = Number(e.dataTransfer.getData(DRAG_TYPE));
            if (Number.isInteger(from)) props.onMove(from, idx);
          }}
          className={`flex items-center gap-1 px-2 py-1 ${
            dropAt === idx ? "bg-fill-2" : idx === selected ? "bg-fill-3" : ""
          }`}
        >
          {props.canReorder && (
            <span aria-hidden className="cursor-grab px-1 text-label-3 select-none">
              ⠿
            </span>
          )}
          <Row
            name={name}
            active={idx === selected}
            problem={(n) => props.validate(n, idx)}
            label={props.renameLabel}
            onFocus={() => {
              props.onSelect(idx);
            }}
            onCommit={(n) => {
              props.onRename(idx, n);
            }}
          />
          {props.badge?.(idx)}
          {props.canReorder && (
            <>
              <IconButton
                label={props.moveUpLabel(name)}
                size="sm"
                disabled={idx === 0}
                onClick={() => {
                  props.onMove(idx, idx - 1);
                }}
              >
                <span aria-hidden>↑</span>
              </IconButton>
              <IconButton
                label={props.moveDownLabel(name)}
                size="sm"
                disabled={idx === names.length - 1}
                onClick={() => {
                  props.onMove(idx, idx + 1);
                }}
              >
                <span aria-hidden>↓</span>
              </IconButton>
            </>
          )}
          <IconButton
            label={props.removeLabel(name)}
            size="sm"
            disabled={!props.canRemove}
            onClick={() => {
              props.onRemove(idx);
            }}
          >
            <span aria-hidden>✕</span>
          </IconButton>
        </li>
      ))}
    </ul>
  );
}

/** Inline name editor: commits valid names on change, shows the problem otherwise. */
function Row({
  name,
  active,
  problem,
  label,
  onFocus,
  onCommit,
}: {
  name: string;
  active: boolean;
  problem: (name: string) => NameProblem;
  label: string;
  onFocus: () => void;
  onCommit: (name: string) => void;
}) {
  const [text, setText] = useState(name);
  const [prev, setPrev] = useState(name);
  if (prev !== name) {
    setPrev(name);
    setText(name);
  }
  const issue = text === name ? null : problem(text);
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <TextField
        aria-label={`${label}: ${name}`}
        value={text}
        size="sm"
        invalid={issue !== null}
        spellCheck={false}
        onFocus={onFocus}
        onValueChange={(v) => {
          setText(v);
          if (problem(v) === null) onCommit(v.trim());
        }}
        onBlur={() => {
          setText(name);
        }}
        className={active ? "font-semibold" : ""}
      />
      {issue && <p className="px-2 text-footnote text-danger-text">{STRINGS.name[issue]}</p>}
    </div>
  );
}
