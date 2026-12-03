/**
 * The ⌘K command palette (DESIGN_SYSTEM §4, §5.11): fuzzy search over actions and screens,
 * grouped results with recents first and shortcut hints. Built on Base UI's Dialog (focus trap,
 * Escape, focus restore, inert background) plus the WAI-ARIA combobox pattern: focus stays in
 * the input, ↑/↓ move the active option (`aria-activedescendant`), ↩ runs it.
 *
 * Items are read when the palette opens (`getItems`), and again whenever `watchItems` says what is
 * available changed while it is open (an action whose code loaded after the palette opened), so
 * availability is always current.
 */
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { Search } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { MODAL_BACKDROP } from "../design/primitives/Dialog";
import { Kbd } from "../design/primitives/Kbd";
import { useOpenerMemory } from "../design/primitives/opener-memory";
import {
  type PaletteGroupId,
  type PaletteItem,
  type RecentsStorage,
  defaultRecentsStorage,
  pushRecent,
  rankPalette,
  readRecents,
} from "./palette-model";
import { STRINGS } from "./strings";
import { disarmTypeAhead, drainTypeAhead } from "./type-ahead";

/** While open, calls `onChange` when the available items may have changed. Returns the unsubscribe. */
export type WatchItems = (onChange: () => void) => () => void;

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called on every open: the items currently available. */
  getItems: () => readonly PaletteItem[];
  watchItems?: WatchItems | undefined;
  /** Where recents are remembered (default localStorage; null = not remembered). */
  recentsStorage?: RecentsStorage | null | undefined;
}

export const PALETTE_VIEWPORT = "fixed inset-0 z-50 flex justify-center px-6 pt-24";
export const PALETTE_POPUP =
  // eslint-disable-next-line jade/no-bare-outline-none -- popup surface: focus is moved into the input, never rests on the popup
  "material flex h-fit max-h-full w-full max-w-xl flex-col overflow-hidden rounded-xl bg-material-popover text-label shadow-sheet outline-none transition-[opacity,scale] spring-smooth data-starting-style:opacity-0 data-ending-style:opacity-0 motion-safe:data-starting-style:scale-96 motion-safe:data-ending-style:scale-96";
export const PALETTE_INPUT =
  // eslint-disable-next-line jade/no-bare-outline-none -- the field shows focus through the palette frame, not its own outline
  "h-12 min-w-0 flex-1 bg-transparent text-title-3 text-label outline-none placeholder:text-label-3";
export const PALETTE_OPTION =
  "flex h-9 cursor-default items-center gap-3 rounded-md px-3 text-body text-label data-active:bg-fill-2";
export const PALETTE_GROUP_LABEL = "px-3 pt-2 pb-1 text-footnote font-semibold text-label-2";

const GROUP_LABELS: Readonly<Record<PaletteGroupId, string>> = STRINGS.palette.groups;

/** Splits `text` into runs of matched / unmatched UTF-16 positions. */
export function highlightRuns(
  text: string,
  indices: readonly number[],
): { text: string; hit: boolean }[] {
  const hits = new Set(indices);
  const runs: { text: string; hit: boolean }[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const hit = hits.has(i);
    const last = runs.at(-1);
    if (last?.hit === hit) last.text += text.charAt(i);
    else runs.push({ text: text.charAt(i), hit });
  }
  return runs;
}

function Highlighted({ text, indices }: { text: string; indices: readonly number[] }) {
  if (indices.length === 0) return <>{text}</>;
  const runs = highlightRuns(text, indices);
  const starts = runs.map((_, i) =>
    runs.slice(0, i).reduce((sum, run) => sum + run.text.length, 0),
  );
  return (
    <>
      {runs.map((run, i) =>
        run.hit ? (
          <span key={starts[i]} className="font-semibold">
            {run.text}
          </span>
        ) : (
          <span key={starts[i]}>{run.text}</span>
        ),
      )}
    </>
  );
}

interface ActiveOption {
  readonly id: string;
  readonly index: number;
}

function PaletteBody({
  getItems,
  watchItems,
  onClose,
  storage,
  findOpener,
  onRan,
}: {
  /** An item was chosen: the palette no longer restores focus when it closes. */
  onRan: () => void;
  /** The element that had focus before the palette opened (null if none or gone). */
  findOpener: () => HTMLElement | null;
  getItems: () => readonly PaletteItem[];
  watchItems: WatchItems | undefined;
  onClose: () => void;
  storage: RecentsStorage | null;
}) {
  const id = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState(getItems);
  const [recents] = useState(() => readRecents(storage));
  const [query, setQuery] = useState("");
  // The highlighted option, kept by item id so a re-read that lists a new item above it leaves the
  // highlight (and ↩) on the same item; `index` is the fallback when that item is gone. null: the
  // first option (a new query starts there).
  const [active, setActive] = useState<ActiveOption | null>(null);
  // What is highlighted on screen now, and the latest `getItems`, for the re-read below.
  const shownRef = useRef<ActiveOption | null>(null);
  const getItemsRef = useRef(getItems);
  useLayoutEffect(() => {
    getItemsRef.current = getItems;
  });
  // Read again when what is available changes while the palette is open, pinning the highlight on
  // the item shown (even the default first option), so ↩ still runs what the user sees. The first
  // read happened during render: a handler registered between it and this subscription would be
  // missed, so read once more right after subscribing (no pin: nothing has been chosen, and the
  // type-ahead may have just reset the highlight for its query).
  useEffect(() => {
    if (!watchItems) return;
    const unwatch = watchItems(() => {
      setActive(shownRef.current);
      setItems(getItemsRef.current());
    });
    setItems(getItemsRef.current());
    return unwatch;
  }, [watchItems]);
  // What had focus before the palette opened (read during the first render, before focus moves in).

  // Keys typed between the shortcut and this input getting focus (type-ahead.ts): taken once now,
  // and again when the input takes focus, since focus arrives in a later effect.
  const takeTypeAhead = () => {
    const typed = drainTypeAhead();
    if (typed.text !== "") {
      setQuery((current) => current + typed.text);
      setActive(null);
    }
    if (typed.escape) onClose();
  };
  const takeTypeAheadRef = useRef(takeTypeAhead);
  useEffect(() => {
    takeTypeAheadRef.current = takeTypeAhead;
  });
  useLayoutEffect(() => {
    // No cleanup that disarms: StrictMode mounts, unmounts and mounts again, and the keys typed in
    // between must still be caught. The input's focus (or the give-up timer) disarms.
    takeTypeAheadRef.current();
  }, []);

  const sections = rankPalette(items, query, recents);
  const flat = sections.flatMap((section) => section.items);
  const found = active ? flat.findIndex((entry) => entry.item.id === active.id) : -1;
  const activeIndex =
    flat.length === 0 ? -1 : found >= 0 ? found : Math.min(active?.index ?? 0, flat.length - 1);
  const activeEntry = flat[activeIndex];
  const shown = activeEntry ? { id: activeEntry.item.id, index: activeIndex } : null;
  useLayoutEffect(() => {
    shownRef.current = shown;
  });
  const activate = (index: number) => {
    const entry = flat[index];
    setActive(entry ? { id: entry.item.id, index } : null);
  };
  const optionId = (index: number) => `${id}-option-${String(index)}`;

  const run = (index: number) => {
    const entry = flat[index];
    if (!entry) return;
    pushRecent(storage, entry.item.id);
    onRan();
    onClose();
    // An action that opens a sheet or dialog must see the opener as the focused element, or its
    // own focus restore lands on the unmounting palette input and focus falls to <body> (P15.04a).
    // The opener may have been rebuilt under the open palette (a lazy toolbar button getting its
    // tooltip code): `findOpener` follows it to the new node, so the sheet records a real opener.
    findOpener()?.focus({ preventScroll: true });
    // The popup fades out for a moment and keeps its input mounted. If the opener was <body>,
    // focus would stay in that input and swallow the next key (the reviewer ignores keys typed
    // into text fields): drop focus now, so the chosen screen gets the keyboard at once.
    const focused = document.activeElement;
    if (
      focused instanceof HTMLElement &&
      listRef.current?.closest("[data-command-palette]")?.contains(focused)
    )
      focused.blur();
    entry.item.run();
  };

  // Keep the latest `run` and `activate` for the delegated pointer listeners below.
  const runRef = useRef(run);
  const activateRef = useRef(activate);
  useEffect(() => {
    runRef.current = run;
    activateRef.current = activate;
  });

  // Pointer handling is delegated to the listbox (options aren't focusable: focus stays in the
  // input, per the combobox pattern), so jsx-a11y's handler rules don't apply to each option.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const indexOf = (event: Event) => {
      const option = (event.target as Element | null)?.closest<HTMLElement>("[data-index]");
      return option ? Number(option.dataset["index"]) : -1;
    };
    const onMove = (event: PointerEvent) => {
      const index = indexOf(event);
      if (index >= 0) activateRef.current(index);
    };
    const onClick = (event: MouseEvent) => {
      const index = indexOf(event);
      if (index >= 0) runRef.current(index);
    };
    list.addEventListener("pointermove", onMove);
    list.addEventListener("click", onClick);
    return () => {
      list.removeEventListener("pointermove", onMove);
      list.removeEventListener("click", onClick);
    };
  }, []);

  useEffect(() => {
    if (activeIndex < 0) return;
    const option = document.getElementById(optionId(activeIndex));
    // jsdom has no scrollIntoView.
    if (option && "scrollIntoView" in option && typeof option.scrollIntoView === "function") {
      option.scrollIntoView({ block: "nearest" });
    }
  });

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const count = flat.length;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (count === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      activate((activeIndex + step + count) % count);
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      run(activeIndex);
    }
  };

  const sectionStart = sections.map((_, i) =>
    sections.slice(0, i).reduce((sum, section) => sum + section.items.length, 0),
  );
  return (
    <>
      <BaseDialog.Title className="sr-only">{STRINGS.palette.title}</BaseDialog.Title>
      <div className="flex items-center gap-3 border-b border-separator px-4">
        <Search aria-hidden="true" className="size-5 shrink-0 text-label-2" />
        <input
          role="combobox"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
          aria-label={STRINGS.palette.placeholder}
          placeholder={STRINGS.palette.placeholder}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(null);
          }}
          onKeyDown={onKeyDown}
          onFocus={() => {
            takeTypeAhead();
            disarmTypeAhead();
          }}
          className={PALETTE_INPUT}
        />
      </div>
      <div
        ref={listRef}
        id={`${id}-list`}
        role="listbox"
        aria-label={STRINGS.palette.results}
        className="max-h-96 overflow-y-auto p-2"
      >
        {sections.map((section, sectionIndex) => {
          const labelId = `${id}-group-${section.group}`;
          return (
            <div key={section.group} role="group" aria-labelledby={labelId}>
              <div id={labelId} role="presentation" className={PALETTE_GROUP_LABEL}>
                {GROUP_LABELS[section.group]}
              </div>
              {section.items.map(({ item, indices }, itemIndex) => {
                const index = (sectionStart[sectionIndex] ?? 0) + itemIndex;
                const isActive = index === activeIndex;
                return (
                  <div
                    key={item.id}
                    id={optionId(index)}
                    role="option"
                    aria-selected={isActive}
                    data-index={index}
                    data-active={isActive ? "" : undefined}
                    className={PALETTE_OPTION}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      <bdi>
                        <Highlighted text={item.title} indices={indices} />
                      </bdi>
                    </span>
                    {item.shortcut && (
                      <Kbd shortcut={item.shortcut} variant="subtle" className="text-footnote" />
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      {flat.length === 0 && (
        <div role="status" className="flex flex-col items-center gap-1 px-4 pt-2 pb-8">
          <span className="text-headline text-label">{STRINGS.palette.empty}</span>
          <span className="text-body text-label-2">{STRINGS.palette.emptyHint}</span>
        </div>
      )}
    </>
  );
}

export function CommandPalette({
  open,
  onOpenChange,
  getItems,
  watchItems,
  recentsStorage,
}: CommandPaletteProps) {
  const [storage] = useState(() =>
    recentsStorage === undefined ? defaultRecentsStorage() : recentsStorage,
  );
  const opener = useOpenerMemory();
  // An item was run: `run` already put focus back on the opener and the item may have opened a
  // modal that now owns focus, so the fading palette must not move it again (it would land on an
  // inert element behind the modal and fall to <body>).
  const ranRef = useRef(false);
  useEffect(() => {
    if (open) ranRef.current = false;
  }, [open]);
  return (
    <BaseDialog.Root
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
      }}
    >
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={MODAL_BACKDROP} />
        <BaseDialog.Viewport className={PALETTE_VIEWPORT}>
          <BaseDialog.Popup
            className={PALETTE_POPUP}
            data-command-palette=""
            finalFocus={() => (ranRef.current ? false : opener.finalFocus())}
          >
            {opener.memory}
            <PaletteBody
              findOpener={opener.find}
              onRan={() => {
                ranRef.current = true;
              }}
              getItems={getItems}
              watchItems={watchItems}
              storage={storage}
              onClose={() => {
                onOpenChange(false);
              }}
            />
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
