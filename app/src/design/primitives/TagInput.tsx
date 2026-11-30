/**
 * TagInput (DESIGN_SYSTEM §5.3 "Tags: token field with autocomplete"): a field of tag chips with
 * an autocomplete list. Unlike SearchField it has no magnifier and no search semantics.
 *
 *   <TagInput aria-label={t("editor.tags")} tags={tags} onTagsChange={setTags}
 *     removeLabel={(tag) => t("editor.removeTag", { tag })}
 *     inputValue={text} onInputValueChange={setText}
 *     suggestions={matchingTags(text)} suggestionsLabel={t("editor.existingTags")} />
 *
 * Space, Enter, comma and blur commit the typed text (tags never contain spaces); pasted text is
 * split the same way. Duplicates are ignored case-insensitively (tags are case-insensitive).
 * Backspace at the start removes the last tag. Nothing commits during an IME composition.
 * Suggestions are computed by the caller (the core); the field doesn't filter.
 */
import { Autocomplete } from "@base-ui/react/autocomplete";
import { X } from "lucide-react";
import { type KeyboardEvent, type Ref, useRef, useState } from "react";
import { COMBOBOX_POPUP, COMBOBOX_SCROLL } from "./Combobox";
import { cx } from "./cx";
import { MENU_ITEM, MENU_OFFSET } from "./Menu";
import { mergeRefs } from "./refs";
import { SEARCH_LIST_LABEL, SEARCH_TOKEN, SEARCH_TOKEN_REMOVE } from "./SearchField";
import { INPUT_CONTROL, INPUT_FRAME, INPUT_SIZES, type TextFieldSize } from "./TextField";
import { useControllableState } from "./useControllableState";

export interface TagInputProps {
  tags: readonly string[];
  /** The new tag list (after an add or a removal). */
  onTagsChange: (tags: readonly string[]) => void;
  /** Accessible name of each chip's remove button. */
  removeLabel: (tag: string) => string;
  /** The text being typed (controlled), e.g. to compute suggestions. */
  inputValue?: string | undefined;
  onInputValueChange?: ((text: string) => void) | undefined;
  /** Autocomplete slot: tags matching the current text. */
  suggestions?: readonly string[] | undefined;
  /** Header (and accessible name) of the suggestion list. */
  suggestionsLabel?: string | undefined;
  placeholder?: string | undefined;
  size?: TextFieldSize | undefined;
  disabled?: boolean | undefined;
  inputRef?: Ref<HTMLInputElement> | undefined;
  "aria-label"?: string | undefined;
  "aria-labelledby"?: string | undefined;
  className?: string | undefined;
}

/** Splits typed or pasted text into tags (whitespace, including ideographic space, and commas). */
export function splitTags(text: string): string[] {
  return text.split(/[\s,\u3000]+/u).filter((t) => t !== "");
}

/** `tags` plus the new ones, skipping case-insensitive duplicates. */
function withTags(tags: readonly string[], added: readonly string[]): string[] {
  const seen = new Set(tags.map((t) => t.toLowerCase()));
  const next = [...tags];
  for (const tag of added) {
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    next.push(tag);
  }
  return next;
}

const SEPARATOR = /[\s,\u3000]/u;

interface Item {
  id: string;
  value: string;
}

export function TagInput({
  tags,
  onTagsChange,
  removeLabel,
  inputValue,
  onInputValueChange,
  suggestions = [],
  suggestionsLabel,
  placeholder,
  size = "md",
  disabled,
  inputRef,
  className,
  ...aria
}: TagInputProps) {
  const [text, setText] = useControllableState(inputValue, "", onInputValueChange);
  const [wantOpen, setWantOpen] = useState(false);
  const composing = useRef(false);
  const highlighted = useRef<Item | undefined>(undefined);

  const items: Item[] = suggestions.map((s) => ({ id: s, value: s }));
  const open = wantOpen && items.length > 0 && !disabled;

  /** Commits `raw` (split into tags) and keeps `rest` in the field. */
  const commit = (raw: string, rest = "") => {
    const added = splitTags(raw);
    setText(rest);
    if (added.length === 0) return;
    const next = withTags(tags, added);
    if (next.length !== tags.length) onTagsChange(next);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (composing.current || event.nativeEvent.isComposing || event.key === "Process") return;
    const input = event.currentTarget;
    if (event.key === "Enter" && !(open && highlighted.current)) {
      event.preventDefault();
      commit(input.value);
    } else if (
      event.key === "Backspace" &&
      input.selectionStart === 0 &&
      input.selectionEnd === 0 &&
      tags.length > 0
    ) {
      event.preventDefault();
      onTagsChange(tags.slice(0, -1));
    }
  };

  return (
    <Autocomplete.Root<Item>
      items={items}
      value={text}
      mode="none"
      filter={null}
      open={open}
      onOpenChange={setWantOpen}
      itemToStringValue={(item) => item.value}
      onItemHighlighted={(item) => {
        highlighted.current = item;
      }}
      onValueChange={(next, details) => {
        if (details.reason === "item-press") {
          commit(next);
        } else if (!composing.current && SEPARATOR.test(next)) {
          // Everything up to the last separator becomes tags; the tail keeps being typed.
          const cut = next.search(/[^\s,\u3000]*$/u);
          commit(next.slice(0, cut), next.slice(cut));
        } else {
          setText(next);
        }
      }}
      disabled={disabled}
    >
      <Autocomplete.InputGroup
        className={cx(
          INPUT_FRAME,
          INPUT_SIZES[size],
          "flex-wrap py-1 [&_input]:min-w-16",
          tags.length > 0 ? "ps-1" : "ps-2",
          className,
        )}
      >
        {tags.length > 0 && (
          <ul aria-label={aria["aria-label"]} className="contents">
            {tags.map((tag) => (
              <li key={tag} className={SEARCH_TOKEN} data-token={tag}>
                <span className="truncate">{tag}</span>
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={removeLabel(tag)}
                  className={SEARCH_TOKEN_REMOVE}
                  disabled={disabled}
                  onMouseDown={(event) => {
                    event.preventDefault();
                  }}
                  onClick={() => {
                    onTagsChange(tags.filter((t) => t !== tag));
                  }}
                >
                  <X aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <Autocomplete.Input
          {...aria}
          ref={mergeRefs(inputRef)}
          type="text"
          placeholder={tags.length > 0 ? undefined : placeholder}
          enterKeyHint="done"
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          className={INPUT_CONTROL}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
          onKeyDown={onKeyDown}
          onBlur={(event) => {
            commit(event.currentTarget.value);
          }}
        />
      </Autocomplete.InputGroup>
      <Autocomplete.Portal>
        {/* eslint-disable-next-line athena/no-bare-outline-none -- non-tabbable popup wrapper: focus lives on the options inside */}
        <Autocomplete.Positioner sideOffset={MENU_OFFSET} className="z-50 outline-none">
          <Autocomplete.Popup className={COMBOBOX_POPUP}>
            {suggestionsLabel !== undefined && (
              <div aria-hidden="true" className={SEARCH_LIST_LABEL}>
                {suggestionsLabel}
              </div>
            )}
            <Autocomplete.List
              aria-label={suggestionsLabel}
              // eslint-disable-next-line athena/no-bare-outline-none -- non-tabbable popup wrapper: focus lives on the options inside
              className={cx(COMBOBOX_SCROLL, "outline-none")}
            >
              {(item: Item) => (
                <Autocomplete.Item
                  key={item.id}
                  value={item}
                  className={cx(MENU_ITEM, "h-(--row-chrome) px-2")}
                >
                  <span className="min-w-0 flex-1 truncate">{item.value}</span>
                </Autocomplete.Item>
              )}
            </Autocomplete.List>
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  );
}
