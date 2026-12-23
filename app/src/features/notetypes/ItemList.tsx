/**
 * Reorderable, renamable list used for fields and card types: drag to reorder (pointer), move
 * up/down buttons (keyboard and assistive tech), inline rename with validation, delete.
 */
import { ArrowDown, ArrowUp, GripVertical, X } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { IconButton } from "../../design/primitives/IconButton";
import { Tile } from "../../design/primitives/Tile";
import { TextField } from "../../design/primitives/TextField";
import type { NameProblem } from "../../ipc/bindings";
import { STRINGS } from "./strings";

const DRAG_TYPE = "application/x-jade-notetype-item";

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
  /** Core's answer for `name` as item `idx` (`null` = fine). */
  validate: (name: string, idx: number) => Promise<NameProblem | null>;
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
    // A tile (§3) with inset hairlines between the rows, as in a grouped form.
    <Tile
      as="ul"
      padding="none"
      aria-label={props.label}
      className="flex min-h-0 flex-col divide-y divide-separator overflow-y-auto px-3 py-1"
    >
      {names.map((name, idx) => (
        // Drag-and-drop is a pointer shortcut; the move buttons are the keyboard/AT path.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
        <li
          // Index keys: names are being edited, ordinals are null for new items.
          key={idx}
          data-selected={idx === selected ? "" : undefined}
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
          className={`flex items-center gap-1 rounded-md px-2 py-1 ${
            dropAt === idx ? "bg-fill-2" : idx === selected ? "bg-fill-3" : ""
          }`}
        >
          {props.canReorder && (
            <GripVertical aria-hidden className="size-4 shrink-0 cursor-grab text-label-3" />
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
                <ArrowUp aria-hidden />
              </IconButton>
              <IconButton
                label={props.moveDownLabel(name)}
                size="sm"
                disabled={idx === names.length - 1}
                onClick={() => {
                  props.onMove(idx, idx + 1);
                }}
              >
                <ArrowDown aria-hidden />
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
            <X aria-hidden />
          </IconButton>
        </li>
      ))}
    </Tile>
  );
}

/**
 * Inline name editor: asks core about each change, commits a clean name when the answer comes
 * back, and shows a problem while the field still has focus. Only the newest answer counts.
 */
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
  problem: (name: string) => Promise<NameProblem | null>;
  label: string;
  onFocus: () => void;
  onCommit: (name: string) => void;
}) {
  const [text, setText] = useState(name);
  const [prev, setPrev] = useState(name);
  const [issue, setIssue] = useState<NameProblem | null>(null);
  /** Bumped by every change: an answer for older text is dropped. */
  const reqSeq = useRef(0);
  const focused = useRef(false);
  /** The newest `onCommit`: an answer that lands later must edit the current draft. */
  const commit = useRef(onCommit);
  useEffect(() => {
    commit.current = onCommit;
  });
  if (prev !== name) {
    setPrev(name);
    setText(name);
    setIssue(null);
  }
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <TextField
        aria-label={`${label}: ${name}`}
        value={text}
        size="sm"
        invalid={issue !== null}
        spellCheck={false}
        onFocus={() => {
          focused.current = true;
          onFocus();
        }}
        onValueChange={(v) => {
          setText(v);
          const mine = ++reqSeq.current;
          if (v.trim() === name) {
            setIssue(null);
            return;
          }
          void problem(v).then((p) => {
            if (reqSeq.current !== mine) return;
            if (p === null) {
              setIssue(null);
              commit.current(v.trim());
            } else if (focused.current) {
              setIssue(p);
            }
          });
        }}
        onBlur={() => {
          // A check still in flight is kept: a clean answer still commits what was typed.
          focused.current = false;
          setText(name);
          setIssue(null);
        }}
        className={active ? "font-semibold" : ""}
      />
      {issue && <p className="px-2 text-ui text-danger-text">{STRINGS.name[issue]}</p>}
    </div>
  );
}
