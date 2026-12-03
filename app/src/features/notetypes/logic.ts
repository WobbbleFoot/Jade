/**
 * Pure helpers for the note types manager (P11.13, DESIGN_SYSTEM §5.7). Core owns validation and
 * rendering; these only shape the draft the user edits and flag obvious mistakes early.
 */
import type { CardTemplate, Note, NoteField, Notetype } from "../../ipc/bindings";

/** Moves `from` to `to` in a copy of `items`. Out-of-range indexes return a plain copy. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  if (from < 0 || from >= next.length || to < 0 || to >= next.length || from === to) return next;
  const [item] = next.splice(from, 1);
  if (item !== undefined) next.splice(to, 0, item);
  return next;
}

/**
 * True when saving `edited` over `original` changes the schema (fields or templates added,
 * removed or reordered), which forces a full sync (ANALYSIS §23). Renames and options don't.
 * New items have `ord: null`; existing ones keep their saved ordinal.
 */
export function isSchemaChange(original: Notetype, edited: Notetype): boolean {
  const ords = (xs: readonly { ord: number | null }[]) => xs.map((x) => x.ord);
  const same = (a: readonly (number | null)[], b: readonly (number | null)[]) =>
    a.length === b.length && a.every((v, i) => v === b[i]);
  return (
    !same(ords(original.fields), ords(edited.fields)) ||
    !same(ords(original.templates), ords(edited.templates))
  );
}

/** True when the draft differs from the saved note type. */
export function isDirty(original: Notetype, edited: Notetype): boolean {
  return JSON.stringify(original) !== JSON.stringify(edited);
}

/** Names the user may not use for a field (they're template keywords). */
const RESERVED = new Set([
  "FrontSide",
  "Tags",
  "Deck",
  "Subdeck",
  "Card",
  "CardFlag",
  "Type",
  "CardID",
]);
/** Characters a field name can't contain (they break `{{…}}` parsing). */
const FORBIDDEN = /[:{}"]/;

export type NameProblem = "empty" | "duplicate" | "reserved" | "characters" | null;

/** Validates a field or template name against the others (case-insensitive duplicates). */
export function nameProblem(
  name: string,
  others: readonly string[],
  kind: "field" | "template",
): NameProblem {
  const trimmed = name.trim();
  if (!trimmed) return "empty";
  if (
    kind === "field" &&
    (FORBIDDEN.test(trimmed) ||
      trimmed.startsWith("#") ||
      trimmed.startsWith("/") ||
      trimmed.startsWith("^"))
  )
    return "characters";
  if (kind === "field" && RESERVED.has(trimmed)) return "reserved";
  const lower = trimmed.toLowerCase();
  if (others.some((o) => o.trim().toLowerCase() === lower)) return "duplicate";
  return null;
}

/** First of `base`, `base 2`, `base 3`… not in `taken`. */
export function uniqueName(base: string, taken: readonly string[]): string {
  const set = new Set(taken.map((t) => t.toLowerCase()));
  if (!set.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base} ${i}`;
    if (!set.has(candidate.toLowerCase())) return candidate;
  }
}

export function newField(name: string, template?: NoteField): NoteField {
  const base = template?.config ?? {
    sticky: false,
    rtl: false,
    fontName: "Arial",
    fontSize: 20,
    description: "",
    plainText: false,
    collapsed: false,
    excludeFromSearch: false,
    preventDeletion: false,
    tag: null,
  };
  return { ord: null, name, config: { ...base, sticky: false, description: "", tag: null } };
}

export function newTemplate(name: string, firstField: string): CardTemplate {
  return {
    ord: null,
    name,
    mtime: 0,
    usn: 0,
    config: {
      qFormat: `{{${firstField}}}`,
      aFormat: `{{FrontSide}}\n\n<hr id=answer>\n\n`,
      qFormatBrowser: "",
      aFormatBrowser: "",
      targetDeckId: null,
      browserFontName: "",
      browserFontSize: 0,
    },
  };
}

/**
 * The field a new card type's front shows: the first whose plain `{{Field}}` isn't already a
 * front, so the new front doesn't duplicate one (the core refuses that on save). Falls back to the
 * first field.
 */
export function freshFrontField(
  fieldNames: readonly string[],
  existingFronts: readonly string[],
): string {
  return fieldNames.find((f) => !existingFronts.includes(`{{${f}}}`)) ?? fieldNames[0] ?? "";
}

/** Removes field `idx`, keeping the sort field pointing at the same field (or the first one). */
export function removeField(nt: Notetype, idx: number): Notetype {
  const sort = nt.config.sortFieldIdx;
  const sortFieldIdx = sort === idx ? 0 : sort > idx ? sort - 1 : sort;
  return {
    ...nt,
    fields: nt.fields.filter((_, i) => i !== idx),
    config: { ...nt.config, sortFieldIdx },
  };
}

/** Reorders fields, keeping the sort field attached to the same field. */
export function reorderFields(nt: Notetype, from: number, to: number): Notetype {
  const order = moveItem(
    nt.fields.map((_, i) => i),
    from,
    to,
  );
  return {
    ...nt,
    fields: order.flatMap((i) => nt.fields[i] ?? []),
    config: { ...nt.config, sortFieldIdx: Math.max(0, order.indexOf(nt.config.sortFieldIdx)) },
  };
}

// ---- Template helpers ---------------------------------------------------------------------

/** Built-in replacements usable in any template. */
export const SPECIAL_FIELDS = [
  "FrontSide",
  "Tags",
  "Deck",
  "Subdeck",
  "Card",
  "CardFlag",
  "Type",
  "CardID",
] as const;

/** The core's `mentions_card` (`{{ Card }}`, any spacing): such a front may repeat another. */
const MENTIONS_CARD = /\{\{\s*Card\s*\}\}/u;

/**
 * Field-name completion after an unclosed `{{` (also after a filter prefix or `#`/`^`/`/`).
 * Returns the partial word typed so far and matching names, or null when not inside `{{`.
 */
export function fieldCompletions(
  textBeforeCursor: string,
  names: readonly string[],
): { from: number; prefix: string; options: string[] } | null {
  const open = textBeforeCursor.lastIndexOf("{{");
  if (open < 0 || textBeforeCursor.includes("}}", open)) return null;
  const inner = textBeforeCursor.slice(open + 2);
  const lead = /^[#^/]?(?:[\w-]+:)*/.exec(inner)?.[0] ?? "";
  const prefix = inner.slice(lead.length);
  if (prefix.includes("}") || prefix.includes("{")) return null;
  const lower = prefix.toLowerCase();
  const options = names.filter((n) => n.toLowerCase().startsWith(lower) && n !== prefix);
  return { from: open + 2 + lead.length, prefix, options };
}

export type LintIssue =
  | { kind: "unknownField"; name: string }
  | { kind: "unclosedSection"; name: string }
  | { kind: "unexpectedClose"; name: string }
  | { kind: "unclosedTag" }
  | { kind: "noFrontField" }
  | { kind: "noCloze" }
  | { kind: "duplicateFront"; name: string };

/**
 * Quick template checks shown as an inline banner while typing. The core still validates on save
 * (`TemplateError`); this only catches the common mistakes early. `otherFronts` are the other
 * card types' fronts: a front with the same raw text is refused on save unless it mentions
 * `{{Card}}`.
 */
export function lintTemplate(
  source: string,
  fieldNames: readonly string[],
  opts: {
    side: "front" | "back";
    cloze: boolean;
    /** 0-based index of the card type being checked; absent means the first. */
    template?: number;
    otherFronts?: readonly { name: string; front: string }[];
  },
): LintIssue[] {
  const issues: LintIssue[] = [];
  const known = new Set<string>([...fieldNames, ...SPECIAL_FIELDS]);
  const stack: string[] = [];
  let usesField = false;
  let usesCloze = false;
  const re = /\{\{([^{}]*)\}\}/g;
  for (const m of source.matchAll(re)) {
    const raw = (m[1] ?? "").trim();
    if (!raw || raw.startsWith("!")) continue;
    const sigil = raw[0];
    if (sigil === "#" || sigil === "^") {
      const name = raw.slice(1).trim();
      stack.push(name);
      if (!known.has(name)) issues.push({ kind: "unknownField", name });
      continue;
    }
    if (sigil === "/") {
      const name = raw.slice(1).trim();
      if (stack[stack.length - 1] === name) stack.pop();
      else issues.push({ kind: "unexpectedClose", name });
      continue;
    }
    const parts = raw.split(":");
    const name = (parts[parts.length - 1] ?? "").trim();
    const filters = parts.slice(0, -1).map((f) => f.trim());
    if (filters.includes("cloze")) usesCloze = true;
    if (name && name !== "FrontSide" && fieldNames.includes(name)) usesField = true;
    // Filters like tts may have no field; type:/cloze:/etc. name a field.
    if (name && !known.has(name) && !filters.some((f) => f.startsWith("tts"))) {
      issues.push({ kind: "unknownField", name });
    }
  }
  for (const name of stack) issues.push({ kind: "unclosedSection", name });
  const stripped = source.replace(re, "");
  if (stripped.includes("{{")) issues.push({ kind: "unclosedTag" });
  if (opts.side === "front" && !opts.cloze && !usesField) issues.push({ kind: "noFrontField" });
  // The core needs cloze on the first card type only (notetype/validate.rs).
  if (opts.cloze && (opts.template ?? 0) === 0 && !usesCloze) issues.push({ kind: "noCloze" });
  if (opts.side === "front" && !MENTIONS_CARD.test(source)) {
    const twin = opts.otherFronts?.find((o) => o.front === source);
    if (twin) issues.push({ kind: "duplicateFront", name: twin.name });
  }
  return issues;
}

/** A sample note whose fields show their own names, used when the note type has no notes. */
export function sampleNote(nt: Notetype): Note {
  const cloze = nt.config.kind === "cloze";
  return {
    id: 0,
    guid: "",
    notetypeId: nt.id,
    mtime: 0,
    usn: 0,
    tags: [],
    fields: nt.fields.map((f, i) => (cloze && i === 0 ? `{{c1::${f.name}}}` : `(${f.name})`)),
    sortField: null,
    checksum: null,
  };
}
