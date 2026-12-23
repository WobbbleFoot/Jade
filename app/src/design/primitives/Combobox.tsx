/**
 * Combobox (DESIGN_SYSTEM §3): a searchable picker for long lists (decks, note types). Base UI
 * Combobox: type to filter, ↑/↓ highlight, Enter picks, Escape closes (restoring the selection's
 * text), Alt+↓ opens, hidden input for forms. Works inside a FormField.
 *
 *   <FormField label={t("add.deck")}>
 *     <Combobox options={decks.map((d) => ({ value: d.id, label: d.name }))} value={deckId}
 *       onValueChange={setDeckId} emptyLabel={t("add.noDecks")} triggerLabel={t("add.showDecks")} />
 *   </FormField>
 *
 * Filtering is accent- and case-insensitive over label + keywords (filter.ts). Lists longer than
 * COMBOBOX_VIRTUALIZE_AT render only the visible rows through the `useVirtualRows` seam
 * (virtual.ts), so 10k-deck collections stay smooth.
 */
import { observeResize } from "./resize";
import { Combobox as BaseCombobox } from "@base-ui/react/combobox";
import { Check, ChevronDown, CircleX } from "lucide-react";
import { type ReactNode, type Ref, type RefObject, useEffect, useRef, useState } from "react";
import { cx } from "./cx";
import { matchesQuery } from "./filter";
import { MENU_ITEM, MENU_OFFSET } from "./Menu";
import {
  INPUT_CLEAR,
  INPUT_CONTROL,
  INPUT_FRAME,
  INPUT_SIZES,
  type TextFieldSize,
} from "./TextField";
import { useControllableState } from "./useControllableState";
import { useVirtualRows } from "./virtual";

export interface ComboboxOption<V extends string = string> {
  value: V;
  /** Visible label (already translated); also what the filter and the input show. */
  label: string;
  /** Secondary text on the same row (e.g. the parent deck). */
  detail?: string | undefined;
  icon?: ReactNode | undefined;
  /** Extra words the filter matches. */
  keywords?: readonly string[] | undefined;
  disabled?: boolean | undefined;
}

export interface ComboboxProps<V extends string = string> {
  options: readonly ComboboxOption<V>[];
  value?: V | null | undefined;
  defaultValue?: V | null | undefined;
  /** `null` when cleared. */
  onValueChange?: ((value: V | null) => void) | undefined;
  placeholder?: string | undefined;
  /** Shown when nothing matches (already translated). */
  emptyLabel: ReactNode;
  /** Accessible name of the chevron button that opens the list. */
  triggerLabel: string;
  /** Accessible name of the clear button; giving one turns the button on. */
  clearLabel?: string | undefined;
  size?: TextFieldSize | undefined;
  disabled?: boolean | undefined;
  required?: boolean | undefined;
  name?: string | undefined;
  id?: string | undefined;
  "aria-label"?: string | undefined;
  "aria-labelledby"?: string | undefined;
  className?: string | undefined;
}

/** Above this many options the list is windowed. */
export const COMBOBOX_VIRTUALIZE_AT = 100;
/** Row height used before the first row is measured (`--row-chrome` at text scale 1). */
export const COMBOBOX_ROW_FALLBACK = 32;

export const COMBOBOX_POPUP =
  // eslint-disable-next-line jade/no-bare-outline-none -- non-tabbable popup wrapper: focus lives on the options inside
  "material w-(--anchor-width) min-w-48 max-w-(--available-width) overflow-hidden rounded-lg bg-material-popover p-1 text-ui text-label shadow-popover outline-none origin-(--transform-origin) transition-[opacity,scale] spring-snappy data-starting-style:scale-96 data-starting-style:opacity-0 data-ending-style:opacity-0 motion-reduce:scale-100";
export const COMBOBOX_SCROLL =
  "max-h-[min(--spacing(80),var(--available-height))] overflow-y-auto overscroll-contain";
/** A fixed height, not a minimum: the windowed list needs equal rows. */
export const COMBOBOX_ITEM = cx(MENU_ITEM, "h-(--row-chrome) ps-1");
/** Secondary text in a row; follows the highlight so it stays legible on the accent. */
export const OPTION_DETAIL =
  "max-w-1/2 shrink-0 truncate text-ui text-label-2 in-data-highlighted:text-accent-fg";
export const COMBOBOX_EMPTY = "px-2 py-1.5 text-ui text-label-2 empty:hidden";
export const COMBOBOX_TRIGGER =
  "relative -me-1 flex size-5 shrink-0 cursor-default items-center justify-center rounded-xs text-label-2 before:absolute before:-inset-1 before:content-[''] data-disabled:text-label-disabled";

function OptionRow<V extends string>({
  option,
  index,
  rowRef,
  setSize,
}: {
  option: ComboboxOption<V>;
  index?: number | undefined;
  rowRef?: Ref<HTMLDivElement> | undefined;
  setSize?: number | undefined;
}) {
  return (
    <BaseCombobox.Item
      ref={rowRef}
      value={option}
      index={index}
      disabled={option.disabled}
      aria-setsize={setSize}
      aria-posinset={index === undefined || setSize === undefined ? undefined : index + 1}
      className={COMBOBOX_ITEM}
    >
      <span className="flex w-4 shrink-0 items-center justify-center">
        <BaseCombobox.ItemIndicator>
          <Check aria-hidden="true" />
        </BaseCombobox.ItemIndicator>
      </span>
      {option.icon}
      <span className="min-w-0 flex-1 truncate">{option.label}</span>
      {option.detail !== undefined && <span className={OPTION_DETAIL}>{option.detail}</span>}
    </BaseCombobox.Item>
  );
}

function useMeasuredRow(fallback: number) {
  const [height, setHeight] = useState<number | null>(null);
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!element) return;
    const stop = observeResize([element], () => {
      const measured = element.getBoundingClientRect().height;
      setHeight(measured > 0 ? measured : null);
    });
    return () => {
      stop?.();
    };
  }, [element]);
  return [height ?? fallback, setElement] as const;
}

/** The windowed list: only the visible rows (+ overscan) are mounted. */
function VirtualOptions({
  scrollToRef,
}: {
  scrollToRef: RefObject<((index: number) => void) | null>;
}) {
  const items = BaseCombobox.useFilteredItems<ComboboxOption>();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [rowHeight, measureRow] = useMeasuredRow(COMBOBOX_ROW_FALLBACK);
  const virtual = useVirtualRows({ count: items.length, rowHeight, scrollRef });
  useEffect(() => {
    scrollToRef.current = virtual.scrollToIndex;
  });
  const { start, end } = virtual.range;
  // Mounted (and empty) with no match too: `useVirtualRows` listens to this one scroll element.
  return (
    <div role="presentation" ref={scrollRef} className={COMBOBOX_SCROLL} data-virtual="">
      <div role="presentation" className="relative" style={{ height: virtual.totalHeight }}>
        <div role="presentation" className="absolute inset-x-0" style={{ top: virtual.offset }}>
          {items.slice(start, end).map((option, i) => (
            <OptionRow
              key={option.value}
              option={option}
              index={start + i}
              setSize={items.length}
              rowRef={i === 0 ? measureRow : undefined}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export function Combobox<V extends string = string>({
  options,
  value,
  defaultValue,
  onValueChange,
  placeholder,
  emptyLabel,
  triggerLabel,
  clearLabel,
  size = "md",
  disabled,
  required,
  name,
  id,
  className,
  ...aria
}: ComboboxProps<V>) {
  const [current, setCurrent] = useControllableState<V | null>(
    value,
    defaultValue ?? null,
    onValueChange,
  );
  const selected = options.find((o) => o.value === current) ?? null;
  const virtualized = options.length > COMBOBOX_VIRTUALIZE_AT;
  const scrollTo = useRef<((index: number) => void) | null>(null);
  return (
    <BaseCombobox.Root<ComboboxOption<V>>
      items={options as ComboboxOption<V>[]}
      value={selected}
      onValueChange={(next) => {
        setCurrent(next?.value ?? null);
      }}
      itemToStringLabel={(option) => option.label}
      itemToStringValue={(option) => option.value}
      isItemEqualToValue={(a, b) => a.value === b.value}
      filter={(option, query) => matchesQuery(query, option.label, ...(option.keywords ?? []))}
      virtualized={virtualized}
      onItemHighlighted={
        virtualized
          ? (item, details) => {
              if (item && details.reason !== "pointer") scrollTo.current?.(details.index);
            }
          : undefined
      }
      disabled={disabled}
      required={required}
      name={name}
      id={id}
    >
      <BaseCombobox.InputGroup className={cx(INPUT_FRAME, INPUT_SIZES[size], className)}>
        <BaseCombobox.Input {...aria} placeholder={placeholder} className={INPUT_CONTROL} />
        {clearLabel !== undefined && (
          <BaseCombobox.Clear aria-label={clearLabel} tabIndex={-1} className={INPUT_CLEAR}>
            <CircleX aria-hidden="true" />
          </BaseCombobox.Clear>
        )}
        <BaseCombobox.Trigger aria-label={triggerLabel} tabIndex={-1} className={COMBOBOX_TRIGGER}>
          <ChevronDown aria-hidden="true" />
        </BaseCombobox.Trigger>
      </BaseCombobox.InputGroup>
      <BaseCombobox.Portal>
        {/* eslint-disable-next-line jade/no-bare-outline-none -- non-tabbable popup wrapper: focus lives on the options inside */}
        <BaseCombobox.Positioner sideOffset={MENU_OFFSET} className="z-50 outline-none">
          <BaseCombobox.Popup className={COMBOBOX_POPUP}>
            <BaseCombobox.Empty className={COMBOBOX_EMPTY}>{emptyLabel}</BaseCombobox.Empty>
            {/* eslint-disable-next-line jade/no-bare-outline-none -- non-tabbable popup wrapper: focus lives on the options inside */}
            <BaseCombobox.List className={cx("outline-none", !virtualized && COMBOBOX_SCROLL)}>
              {virtualized ? (
                <VirtualOptions scrollToRef={scrollTo} />
              ) : (
                (option: ComboboxOption<V>) => <OptionRow key={option.value} option={option} />
              )}
            </BaseCombobox.List>
          </BaseCombobox.Popup>
        </BaseCombobox.Positioner>
      </BaseCombobox.Portal>
    </BaseCombobox.Root>
  );
}
