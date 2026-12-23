/**
 * SearchField (DESIGN_SYSTEM §3, §5.5): magnifier, token chips, an autocomplete slot and recent
 * searches. Base UI Autocomplete (ARIA combobox): ↑/↓ highlight a suggestion, Enter picks it,
 * Escape closes the list and, once closed, clears the field (macOS).
 *
 *   <SearchField aria-label={t("browse.search")} clearLabel={t("common.clear")}
 *     value={text} onValueChange={setText} onSearch={runSearch}
 *     tokens={[{ id: "deck", label: "deck:Spanish", removeLabel: t("browse.removeFilter") }]}
 *     onTokenRemove={removeFilter}
 *     suggestions={suggest(text)} suggestionsLabel={t("browse.suggestions")}
 *     recents={recent} recentsLabel={t("browse.recent")} />
 *
 * `onSearch` is the debounced, committed query: it never fires while an IME composition is in
 * progress (Japanese/Chinese/Korean input), fires once the composition ends, and fires at once on
 * Enter, on picking a suggestion or recent, and on clear. `onValueChange` reports every keystroke.
 * Suggestions are computed by the caller (the core search engine); this field doesn't filter.
 * Backspace at the start of the text removes the last token.
 */
import { Autocomplete } from "@base-ui/react/autocomplete";
import { Search, X } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { cx } from "./cx";
import { mergeRefs } from "./refs";
import { MENU_ITEM, MENU_OFFSET } from "./Menu";
import { COMBOBOX_POPUP, COMBOBOX_SCROLL, OPTION_DETAIL } from "./Combobox";
import {
  ClearButton,
  INPUT_ADORNMENT,
  INPUT_CONTROL,
  INPUT_FRAME,
  INPUT_SIZES,
  type TextFieldSize,
} from "./TextField";
import { useControllableState } from "./useControllableState";

export interface SearchToken {
  id: string;
  /** Chip text (e.g. "deck:Spanish"). */
  label: ReactNode;
  /** Accessible name of the chip's remove button; without it the chip has no button. */
  removeLabel?: string | undefined;
}

export interface SearchSuggestion {
  id: string;
  /** The text put in the field when picked. */
  value: string;
  /** Display (defaults to `value`). */
  label?: ReactNode | undefined;
  /** Secondary text on the same row. */
  detail?: string | undefined;
  icon?: ReactNode | undefined;
}

export interface SearchFieldProps {
  value?: string | undefined;
  defaultValue?: string | undefined;
  /** Every keystroke, including mid-composition text. */
  onValueChange?: ((text: string) => void) | undefined;
  /** The committed query (debounced; never mid-IME-composition; immediate on Enter/pick/clear). */
  onSearch?: ((query: string) => void) | undefined;
  /** Debounce of `onSearch` while typing. Default 150 ms; 0 = every committed change. */
  searchDelayMs?: number | undefined;
  placeholder?: string | undefined;
  /** Accessible name of the clear button (also cleared by Escape). */
  clearLabel: string;
  tokens?: readonly SearchToken[] | undefined;
  onTokenRemove?: ((id: string) => void) | undefined;
  /** Autocomplete slot: suggestions for the current text. */
  suggestions?: readonly SearchSuggestion[] | undefined;
  onSuggestionSelect?: ((suggestion: SearchSuggestion) => void) | undefined;
  /** Header (and accessible name) of the suggestion list. */
  suggestionsLabel?: string | undefined;
  /** Recent searches, newest first; offered while the field is empty. */
  recents?: readonly string[] | undefined;
  recentsLabel?: string | undefined;
  size?: TextFieldSize | undefined;
  disabled?: boolean | undefined;
  inputRef?: Ref<HTMLInputElement> | undefined;
  "aria-label"?: string | undefined;
  "aria-labelledby"?: string | undefined;
  className?: string | undefined;
}

export const DEFAULT_SEARCH_DELAY_MS = 150;

// py-1: chip rows that wrap stay clear of the outline; one line is still --control-field tall.
export const SEARCH_FRAME = "ps-2 py-1 [&_input]:min-w-16";
export const SEARCH_LIST_LABEL = "px-2 pt-1 pb-0.5 text-fine text-label-2 select-none";
export const SEARCH_TOKEN =
  "inline-flex max-w-48 shrink-0 items-center gap-0.5 rounded-xs bg-accent ps-1.5 pe-0.5 text-ui text-accent-fg";
export const SEARCH_TOKEN_REMOVE =
  "relative flex size-4 cursor-default items-center justify-center rounded-xs before:absolute before:-inset-1.5 before:content-[''] hover:bg-fill-1 [&_svg]:size-3";

interface ListItem {
  id: string;
  value: string;
  label: ReactNode;
  detail?: string | undefined;
  icon?: ReactNode | undefined;
  suggestion?: SearchSuggestion | undefined;
}

/** A key the IME is processing (WebKit reports key "Process" without isComposing). */
function isImeEvent(event: KeyboardEvent): boolean {
  return event.nativeEvent.isComposing || event.key === "Process";
}

export function SearchField({
  value,
  defaultValue,
  onValueChange,
  onSearch,
  searchDelayMs = DEFAULT_SEARCH_DELAY_MS,
  placeholder,
  clearLabel,
  tokens = [],
  onTokenRemove,
  suggestions = [],
  onSuggestionSelect,
  suggestionsLabel,
  recents = [],
  recentsLabel,
  size = "md",
  disabled,
  inputRef,
  className,
  ...aria
}: SearchFieldProps) {
  const [text, setTextState] = useControllableState(value, defaultValue ?? "", onValueChange);
  const [wantOpen, setWantOpen] = useState(false);
  const tokensId = useId();
  const localInput = useRef<HTMLInputElement | null>(null);
  const composing = useRef(false);
  const highlighted = useRef<ListItem | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The last query handed to onSearch: live searches only fire when it changes. */
  const lastSearch = useRef<string | null>(null);
  /** The text this field last put in itself; any other text came from the owner. */
  const ownText = useRef(text);
  const setText = (next: string) => {
    ownText.current = next;
    setTextState(next);
  };
  useEffect(() => {
    if (text === ownText.current) return;
    // The owner changed the text, and with it the search in force: ours no longer counts, neither
    // the last one nor one still waiting for its delay (it would undo the owner's).
    ownText.current = text;
    lastSearch.current = null;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, [text]);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const cancelPending = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  const searchNow = (query: string) => {
    cancelPending();
    lastSearch.current = query;
    onSearch?.(query);
  };
  const searchSoon = (query: string) => {
    if (!onSearch) return;
    cancelPending();
    if (query === lastSearch.current) return;
    if (searchDelayMs <= 0) {
      searchNow(query);
      return;
    }
    timer.current = setTimeout(() => {
      timer.current = null;
      searchNow(query);
    }, searchDelayMs);
  };

  const items: ListItem[] =
    text === ""
      ? recents.map((recent) => ({ id: `recent:${recent}`, value: recent, label: recent }))
      : suggestions.map((s) => ({
          id: s.id,
          value: s.value,
          label: s.label ?? s.value,
          detail: s.detail,
          icon: s.icon,
          suggestion: s,
        }));
  const listLabel = text === "" ? recentsLabel : suggestionsLabel;
  const open = wantOpen && items.length > 0 && !disabled;

  const clear = () => {
    setText("");
    searchNow("");
    localInput.current?.focus();
  };

  return (
    <Autocomplete.Root<ListItem>
      items={items}
      value={text}
      mode="none"
      filter={null}
      open={open}
      onOpenChange={(next) => {
        setWantOpen(next);
      }}
      openOnInputClick
      itemToStringValue={(item) => item.value}
      onItemHighlighted={(item) => {
        highlighted.current = item;
      }}
      onValueChange={(next, details) => {
        setText(next);
        if (details.reason === "item-press") {
          const picked = items.find((item) => item.value === next);
          searchNow(next);
          if (picked?.suggestion) onSuggestionSelect?.(picked.suggestion);
        } else if (details.reason === "input-clear" || details.reason === "clear-press") {
          searchNow(next);
        } else if (!composing.current) {
          searchSoon(next);
        }
      }}
      disabled={disabled}
    >
      <Autocomplete.InputGroup
        className={cx(INPUT_FRAME, INPUT_SIZES[size], SEARCH_FRAME, "flex-wrap", className)}
      >
        <span className={INPUT_ADORNMENT}>
          <Search aria-hidden="true" />
        </span>
        {tokens.length > 0 && (
          <span id={tokensId} className="contents">
            {tokens.map((token) => (
              <span key={token.id} className={SEARCH_TOKEN} data-token={token.id}>
                <span className="truncate">{token.label}</span>
                {token.removeLabel !== undefined && onTokenRemove && (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={token.removeLabel}
                    className={SEARCH_TOKEN_REMOVE}
                    disabled={disabled}
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    onClick={() => {
                      onTokenRemove(token.id);
                    }}
                  >
                    <X aria-hidden="true" />
                  </button>
                )}
              </span>
            ))}
          </span>
        )}
        <Autocomplete.Input
          {...aria}
          ref={mergeRefs(localInput, inputRef)}
          type="search"
          placeholder={tokens.length > 0 ? undefined : placeholder}
          aria-describedby={tokens.length > 0 ? tokensId : undefined}
          enterKeyHint="search"
          spellCheck={false}
          autoComplete="off"
          className={cx(INPUT_CONTROL, "[&::-webkit-search-cancel-button]:hidden")}
          onCompositionStart={() => {
            composing.current = true;
            cancelPending();
          }}
          onCompositionEnd={(event) => {
            composing.current = false;
            searchSoon(event.currentTarget.value);
          }}
          onKeyDown={(event) => {
            if (isImeEvent(event)) return;
            const input = event.currentTarget;
            if (event.key === "Enter" && !(open && highlighted.current)) {
              searchNow(input.value);
            } else if (event.key === "Escape" && !open && input.value !== "") {
              event.preventDefault();
              clear();
            } else if (
              event.key === "Backspace" &&
              input.selectionStart === 0 &&
              input.selectionEnd === 0 &&
              onTokenRemove
            ) {
              const last = tokens.at(-1);
              if (last) {
                event.preventDefault();
                onTokenRemove(last.id);
              }
            }
          }}
        />
        {text !== "" && !disabled && <ClearButton label={clearLabel} onClear={clear} />}
      </Autocomplete.InputGroup>
      <Autocomplete.Portal>
        {/* eslint-disable-next-line jade/no-bare-outline-none -- non-tabbable popup wrapper: focus lives on the options inside */}
        <Autocomplete.Positioner sideOffset={MENU_OFFSET} className="z-50 outline-none">
          <Autocomplete.Popup className={COMBOBOX_POPUP}>
            {listLabel !== undefined && (
              <div aria-hidden="true" className={SEARCH_LIST_LABEL}>
                {listLabel}
              </div>
            )}
            <Autocomplete.List
              aria-label={listLabel}
              // eslint-disable-next-line jade/no-bare-outline-none -- non-tabbable popup wrapper: focus lives on the options inside
              className={cx(COMBOBOX_SCROLL, "outline-none")}
            >
              {(item: ListItem) => (
                <Autocomplete.Item
                  key={item.id}
                  value={item}
                  className={cx(MENU_ITEM, "h-(--row-chrome) px-2")}
                >
                  {item.icon}
                  <span className="min-w-0 flex-1 truncate">
                    <bdi>{item.label}</bdi>
                  </span>
                  {item.detail !== undefined && (
                    <span className={OPTION_DETAIL}>{item.detail}</span>
                  )}
                </Autocomplete.Item>
              )}
            </Autocomplete.List>
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  );
}
