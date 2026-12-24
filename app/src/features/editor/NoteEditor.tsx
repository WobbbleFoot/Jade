/**
 * A note's fields and tags (P11.06b, DESIGN_SYSTEM §5.4): stacked `FieldEditor`s with sticky
 * pins and collapse, the format bar on the active field, and a tag token field with
 * hierarchical suggestions. Used by the Add window (P11.07) and in-context editing (P11.08).
 */
import { useState } from "react";
import { SearchField } from "../../design/primitives/SearchField";
import { useControllableState } from "../../design/primitives/useControllableState";
import type { MediaApi } from "./engine";
import type { RecorderEnv } from "./recording/recorder";
import { FieldEditor } from "./FieldEditor";
import { STRINGS } from "./strings";
import { hasLongTag, withTypedTags } from "./tags";

export interface FieldSpec {
  name: string;
  description?: string | undefined;
  plainText?: boolean | undefined;
  rtl?: boolean | undefined;
  font?: string | undefined;
  /** Collapsed by default (note type field option). */
  collapsed?: boolean | undefined;
}

export interface NoteEditorProps {
  fields: readonly FieldSpec[];
  values: readonly string[];
  onValuesChange: (values: string[]) => void;
  tags: readonly string[];
  onTagsChange: (tags: string[]) => void;
  /**
   * The tag being typed. It joins `tags` on Space, Enter or blur; a host that saves on a shortcut
   * holds it here and saves `withTypedTags`, so the last tag is never left out.
   */
  tagText?: string | undefined;
  onTagTextChange?: ((text: string) => void) | undefined;
  /** Every tag in the collection (`a::b` names), for suggestions. */
  allTags?: readonly string[] | undefined;
  /** Sticky flags per field; omit to hide the pins (edit mode). */
  sticky?: readonly boolean[] | undefined;
  onStickyChange?: ((index: number, sticky: boolean) => void) | undefined;
  mediaUrl?: ((filename: string) => string) | undefined;
  mediaApi?: MediaApi | undefined;
  recorderEnv?: RecorderEnv | undefined;
  /**
   * Change it when the fields themselves changed: every field starts afresh from `fields` and
   * `values` (an engine can't change kind in place), while the tag being typed stays.
   */
  fieldsKey?: number | undefined;
  /** Field to focus on mount (e.g. the first non-sticky field after Add). */
  focusField?: number | undefined;
  /** Whether a field's dialog (link, formula, recorder) is open. Pass a stable function. */
  onDialogChange?: ((open: boolean) => void) | undefined;
}

/** `to` is inside the popup (the suggestion list itself included) that `input` controls. */
function ownPopup(input: EventTarget, to: Node): boolean {
  if (!(input instanceof Element)) return false;
  const id = input.getAttribute("aria-controls");
  const popup = id ? document.getElementById(id) : null;
  return popup?.contains(to) === true;
}

/** Tags matching what's typed, parents first, so `lang::` suggests its children. */
export function tagSuggestions(
  all: readonly string[],
  typed: string,
  taken: readonly string[],
  limit = 8,
) {
  const q = typed.trim().toLowerCase();
  if (q === "") return [];
  const has = new Set(taken);
  return all
    .filter((t) => !has.has(t) && t.toLowerCase().includes(q))
    .sort((a, b) => {
      const pa = a.toLowerCase().startsWith(q) ? 0 : 1;
      const pb = b.toLowerCase().startsWith(q) ? 0 : 1;
      return pa - pb || a.split("::").length - b.split("::").length || a.localeCompare(b);
    })
    .slice(0, limit);
}

export function NoteEditor({
  fields,
  values,
  onValuesChange,
  tags,
  onTagsChange,
  tagText: tagTextProp,
  onTagTextChange,
  allTags = [],
  sticky,
  onStickyChange,
  mediaUrl,
  mediaApi,
  recorderEnv,
  fieldsKey,
  focusField,
  onDialogChange,
}: NoteEditorProps) {
  const [collapsed, setCollapsed] = useState(() => fields.map((f) => f.collapsed === true));
  const [active, setActive] = useState<number | null>(null);
  const [tagText, setTagText] = useControllableState(tagTextProp, "", onTagTextChange);
  const [shownKey, setShownKey] = useState(fieldsKey);
  if (shownKey !== fieldsKey) {
    setShownKey(fieldsKey);
    // Text the user typed is never hidden from them.
    setCollapsed(fields.map((f, i) => f.collapsed === true && (values[i] ?? "") === ""));
    setActive(null);
  }

  const setValue = (i: number, html: string) => {
    // A note can be stored with fewer fields than its note type has, or with more.
    const length = Math.max(fields.length, values.length);
    onValuesChange(Array.from({ length }, (_, j) => (j === i ? html : (values[j] ?? ""))));
  };

  const longTag = hasLongTag(tagText);
  const addTags = (text: string) => {
    if (hasLongTag(text)) {
      setTagText(text); // It stays in the field, with the reason below it.
      return;
    }
    const next = withTypedTags(tags, text);
    if (next.length !== tags.length) onTagsChange(next);
    setTagText("");
  };

  const suggestions = tagSuggestions(allTags, tagText, tags).map((t) => ({
    id: t,
    value: t,
    label: t,
  }));

  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-4">
      <div key={fieldsKey} role="group" aria-label={STRINGS.fields} className="flex flex-col gap-3">
        {fields.map((f, i) => (
          // Tagged with its index: a host can find this field's engine (Browser inspector).
          <div key={f.name} data-field-index={i} className="contents">
            <FieldEditor
              key={f.name}
              name={f.name}
              html={values[i] ?? ""}
              onChange={(html) => {
                setValue(i, html);
              }}
              description={f.description}
              plainText={f.plainText}
              rtl={f.rtl}
              font={f.font}
              sticky={sticky?.[i] ?? false}
              onStickyChange={
                sticky && onStickyChange
                  ? (v) => {
                      onStickyChange(i, v);
                    }
                  : undefined
              }
              collapsed={collapsed[i] ?? false}
              onCollapsedChange={(v) => {
                setCollapsed((c) => c.map((x, j) => (j === i ? v : x)));
              }}
              otherFields={() => values.filter((_, j) => j !== i)}
              mediaUrl={mediaUrl}
              mediaApi={mediaApi}
              recorderEnv={recorderEnv}
              focusOnMount={focusField === i}
              onDialogChange={onDialogChange}
              active={active === i}
              onActivate={() => {
                setActive(i);
              }}
            />
          </div>
        ))}
      </div>
      {/* Enter commits the typed tag (unless a suggestion is highlighted, which the field handles). */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        className="flex flex-col gap-1"
        onBlur={(e) => {
          // Leaving the tag field commits what was typed (focus moving inside it, or to its
          // suggestion list, does not).
          const to = e.relatedTarget;
          if (to instanceof Node && (e.currentTarget.contains(to) || ownPopup(e.target, to)))
            return;
          if (tagText.trim() !== "") addTags(tagText);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && tagText.trim() !== "" && suggestions.length === 0) {
            e.preventDefault();
            addTags(tagText);
          }
        }}
      >
        <span id="note-editor-tags" className="text-ui text-label-2">
          {STRINGS.tags.label}
        </span>
        <SearchField
          aria-labelledby="note-editor-tags"
          placeholder={STRINGS.tags.placeholder}
          clearLabel={STRINGS.tags.clear}
          value={tagText}
          onValueChange={(v) => {
            // Space or Enter commits a tag (tags can't contain spaces).
            if (/\s$/.test(v)) addTags(v);
            else setTagText(v);
          }}
          tokens={tags.map((t) => ({ id: t, label: t, removeLabel: STRINGS.tags.remove(t) }))}
          onTokenRemove={(t) => {
            onTagsChange(tags.filter((x) => x !== t));
          }}
          suggestions={suggestions}
          suggestionsLabel={STRINGS.tags.suggestions}
          onSuggestionSelect={(sug) => {
            addTags(sug.value);
          }}
        />
        {longTag && (
          <p role="alert" className="text-ui text-danger-text">
            {STRINGS.tags.tooLong}
          </p>
        )}
      </div>
    </div>
  );
}
