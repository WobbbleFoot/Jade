/**
 * Pure helpers for the import and export sheets (P11.16): file-type detection, default options,
 * CSV column mapping edits, import-log summaries and export file names. No IPC, no React.
 */
import type {
  AppError,
  CsvDupeResolution,
  CsvMetadata,
  CsvRoleColumns,
  ExportScope,
  ImportAnkiPackageOptions,
  ImportLog,
  NoteId,
} from "../../ipc/bindings";

export type ImportKind = "apkg" | "colpkg" | "csv";
export type ExportFormat = "apkg" | "colpkg" | "csv";

/** File extensions the import picker offers, per kind. */
export const IMPORT_EXTENSIONS: Readonly<Record<ImportKind, readonly string[]>> = {
  apkg: ["apkg"],
  colpkg: ["colpkg"],
  csv: ["csv", "tsv", "txt"],
};

const KINDS: readonly ImportKind[] = ["apkg", "colpkg", "csv"];

/** Detects the import kind from a path's extension (case-insensitive); `null` if unsupported. */
export function detectKind(path: string): ImportKind | null {
  const ext = /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase();
  if (!ext) return null;
  return KINDS.find((kind) => IMPORT_EXTENSIONS[kind].includes(ext)) ?? null;
}

/** The last path component, for display. */
export function baseName(path: string): string {
  return path.split(/[/\\]/).pop() ?? path;
}

/**
 * Defaults of the .apkg import options (ANALYSIS §20, matching the reference import dialog): keep note types
 * separate, update notes and note types only when the incoming copy is newer, bring scheduling
 * and presets along.
 */
export const DEFAULT_APKG_OPTIONS: ImportAnkiPackageOptions = {
  mergeNotetypes: false,
  updateNotes: "ifNewer",
  updateNotetypes: "ifNewer",
  withScheduling: true,
  withDeckConfigs: true,
};

/** Special columns a CSV column can be mapped to besides a field. */
export type CsvRole = keyof CsvRoleColumns;
export const CSV_ROLES: readonly CsvRole[] = [
  "tagsColumn",
  "deckColumn",
  "notetypeColumn",
  "guidColumn",
];

/**
 * Maps field `field` to `column` (or nothing). A column feeds at most one target, so any other
 * field or special role using that column is cleared.
 */
export function mapField(meta: CsvMetadata, field: number, column: number | null): CsvMetadata {
  const next = releaseColumn(meta, column);
  const fieldColumns = next.fieldColumns.map((c, i) => (i === field ? column : c));
  return { ...next, fieldColumns };
}

/** Maps a special role (tags, deck, …) to `column` (or nothing), clearing other users of it. */
export function mapRole(meta: CsvMetadata, role: CsvRole, column: number | null): CsvMetadata {
  return { ...releaseColumn(meta, column), [role]: column };
}

function releaseColumn(meta: CsvMetadata, column: number | null): CsvMetadata {
  if (column === null) return meta;
  const next: CsvMetadata = {
    ...meta,
    fieldColumns: meta.fieldColumns.map((c) => (c === column ? null : c)),
  };
  for (const role of CSV_ROLES) if (next[role] === column) next[role] = null;
  return next;
}

/**
 * Core's number for the column at `index` of `columnLabels` or of a preview row: `CsvMetadata`
 * counts columns from 1, like the file's own `#tags column:3`. The only place the UI converts.
 */
export function columnNumber(index: number): number {
  return index + 1;
}

/** No special columns at all. */
export const NO_COLUMNS: CsvRoleColumns = {
  tagsColumn: null,
  deckColumn: null,
  notetypeColumn: null,
  guidColumn: null,
};

/** Nothing names a deck: neither a column, nor a picked deck, nor a new one from the file. */
export function hasNoDeck(meta: CsvMetadata): boolean {
  return meta.deckColumn === null && meta.deckId === null && meta.deckName === null;
}

/** Choices that don't depend on how the file is split into columns. */
const FILE_CHOICES = ["isHtml", "deckId", "dupeResolution", "globalTags"] as const;

/** What the user had chosen when the metadata was asked for again. */
export interface CsvChoices {
  /** The metadata core gave. */
  offered: CsvMetadata;
  /** The same with the user's edits. */
  chosen: CsvMetadata;
}

/** `fresh` metadata with the user's own file choices kept; core's answer stands for the rest. */
export function keepChoices(fresh: CsvMetadata, { offered, chosen }: CsvChoices): CsvMetadata {
  let next = fresh;
  for (const key of FILE_CHOICES) {
    if (chosen[key] !== offered[key]) next = { ...next, [key]: chosen[key] };
  }
  return next;
}

/**
 * The special columns to keep when only the note type changes. Core gets them with the request, so
 * it maps the new type's fields around them.
 */
export function keptColumns({ offered, chosen }: CsvChoices): CsvRoleColumns {
  const kept = (role: CsvRole) =>
    // Cleared only because a field took its column: that field mapping isn't kept, so the role is.
    chosen[role] === null && chosen.fieldColumns.includes(offered[role])
      ? offered[role]
      : chosen[role];
  return {
    tagsColumn: kept("tagsColumn"),
    deckColumn: kept("deckColumn"),
    notetypeColumn: kept("notetypeColumn"),
    guidColumn: kept("guidColumn"),
  };
}

/**
 * The CSV import needs the first field mapped to some column. This gate matches the reference's
 * field mapper (ts/routes/import-csv/FieldMapper.svelte:24-28 in the reference tree under
 * tools/parity/: the first field must be assigned some column, so it offers no "nothing" choice).
 * Once mapped, core skips only a row whose first cell is literally empty (CSV-FIRST-FIELD-ADD).
 * With a note type column there is no mapping: core fills each row's fields in column order.
 */
export function csvReady(meta: CsvMetadata): boolean {
  if (meta.notetypeColumn !== null) return true;
  return meta.fieldColumns.length > 0 && meta.fieldColumns[0] !== null;
}

export interface ImportSummary {
  added: number;
  updated: number;
  /** Already present and left alone (identical, older in the file, or the same first field). */
  duplicates: number;
  /**
   * Not imported: the existing note has another note type, missing note type, missing deck or
   * empty first field.
   */
  skipped: number;
}

/**
 * A text import's log with its first-field matches where they belong. Core lists them apart, and
 * what happened to them follows from the setting for existing notes, as in the reference
 * (`getFirstFieldQueue`, ts/routes/import-page/lib.ts:13-36): updated, added or left alone.
 */
export function textLog(log: ImportLog, how: CsvDupeResolution): ImportLog {
  const matched = log.firstFieldMatch;
  if (how === "preserve") return log;
  return how === "update"
    ? { ...log, updated: [...log.updated, ...matched], firstFieldMatch: [] }
    : { ...log, new: [...log.new, ...matched], firstFieldMatch: [] };
}

/** Collapses the detailed import log into the four result groups the sheet shows. */
export function summarize(log: ImportLog): ImportSummary {
  return {
    added: log.new.length,
    updated: log.updated.length,
    duplicates: log.duplicate.length + log.firstFieldMatch.length,
    skipped:
      log.conflicting.length +
      log.missingNotetype.length +
      log.missingDeck.length +
      log.emptyFirstField.length,
  };
}

/**
 * Summary fields interop-parity is adding to `ImportLog` (owner answers A-P08.02, A-P08.04).
 * Optional until they reach the bindings; the UI shows them whenever core sends them.
 */
export interface ImportLogExtras {
  /** Values normalised while reading the file (A-P08.02). */
  fixedValues?: number;
  /** Objects whose opaque `other` data exceeded 64 KiB and was dropped (A-P08.04). */
  droppedOther?: number;
}

/** Reads the A-P08.02/A-P08.04 counters from a log, 0 when absent. */
export function logExtras(log: ImportLog): Required<ImportLogExtras> {
  return { fixedValues: log.fixedValues, droppedOther: log.droppedOther };
}

/** How core's `details.object` starts for each kind. "note type" comes before "note". */
const ID_OBJECTS = [
  ["note type ", "notetype"],
  ["note ", "note"],
  ["review log entry ", "revlog"],
  ["preset ", "deckConfig"],
  ["card ", "card"],
  ["deck ", "deck"],
] as const;

/**
 * A-Q6: core rejects ids outside ±(2^53−1) and names the object in `details.object`
 * (`details.reason === "idOutOfRange"`), such as `note 123` or `note type "123" in the CSV`.
 * Returns its kind, `""` for one without a name of its own, or `null` for other errors.
 */
export function idOutOfRange(error: AppError): string | null {
  const d = error.details;
  if (d === null || d === undefined || typeof d !== "object" || Array.isArray(d)) return null;
  if (d["reason"] !== "idOutOfRange") return null;
  const object = typeof d["object"] === "string" ? d["object"] : "";
  return ID_OBJECTS.find(([start]) => object.startsWith(start))?.[1] ?? "";
}

/**
 * The backup before the import failed (the command layer's `backupFailed`), or before a restore no
 * copy of the collection could be made (`noCopy`): not the file's fault.
 */
export function isBackupFailure(error: AppError): boolean {
  const d = error.details;
  if (d === null || d === undefined || typeof d !== "object" || Array.isArray(d)) return false;
  return d["reason"] === "backupFailed" || d["reason"] === "noCopy";
}

/** A merge that met a cloze type on one side only (the core's `notetypeKindMergeConflict`). */
export function isKindMergeConflict(error: AppError): boolean {
  const d = error.details;
  if (d === null || d === undefined || typeof d !== "object" || Array.isArray(d)) return false;
  return d["reason"] === "notetypeKindMergeConflict";
}

/** A text file in another encoding (the core's `notUtf8`): readable once saved as UTF-8. */
export function isNotUtf8(error: AppError): boolean {
  const d = error.details;
  if (d === null || d === undefined || typeof d !== "object" || Array.isArray(d)) return false;
  return d["reason"] === "notUtf8";
}

/** A package whose collection is over the size limit. The reader's other caps are under 4 GiB. */
export function isTooLarge(error: AppError): boolean {
  const d = error.details;
  if (d === null || d === undefined || typeof d !== "object" || Array.isArray(d)) return false;
  return d["reason"] === "tooLarge" && Number(d["limit"]) >= 4 * 1024 ** 3;
}

/** Notes worth opening in the Browser after an import (added and updated). */
export function importedNoteIds(log: ImportLog): NoteId[] {
  return [...log.new, ...log.updated].map((n) => n.id);
}

/** The Browse search that shows exactly the notes this import added or updated; null for none. */
export function importedSearch(log: ImportLog): string | null {
  const ids = importedNoteIds(log);
  return ids.length === 0 ? null : `nid:${ids.join(",")}`;
}

/** Fraction 0–1 for a progress event, `null` (indeterminate) when the total is unknown. */
export function fraction(current: number, total: number | null): number | null {
  if (total === null || total <= 0) return null;
  return Math.min(1, Math.max(0, current / total));
}

/** Formats that can carry this scope: a collection package always contains everything. */
export function formatsFor(scope: ExportScope): ExportFormat[] {
  return scope === "wholeCollection" ? ["apkg", "colpkg", "csv"] : ["apkg", "csv"];
}

/** Replaces characters that are not allowed in file names on any desktop OS. */
export function sanitizeFileName(name: string): string {
  const clean = name
    .replace(/::/g, " - ")
    // eslint-disable-next-line no-control-regex -- control characters are exactly what we strip
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  // A loop, not `/[. ]+$/`: that is quadratic in a run of dots inside an imported deck's name.
  let end = clean.length;
  while (end > 0 && ". ".includes(clean.charAt(end - 1))) end -= 1;
  return end > 0 ? clean.slice(0, Math.min(end, 120)) : "Export";
}

/** Notes in plain text use `.txt`, like the reference exporter. */
export const EXPORT_EXTENSION: Readonly<Record<ExportFormat, string>> = {
  apkg: "apkg",
  colpkg: "colpkg",
  csv: "txt",
};

/** Suggested file name for the save dialog, e.g. `Spanish - Verbs.apkg`. */
export function exportFileName(base: string, format: ExportFormat): string {
  return `${sanitizeFileName(base)}.${EXPORT_EXTENSION[format]}`;
}

/** `path` ending in the format's extension: kept when it does (any case), appended when not. */
export function withExportExtension(path: string, format: ExportFormat): string {
  const extension = `.${EXPORT_EXTENSION[format]}`;
  return path.toLowerCase().endsWith(extension) ? path : `${path}${extension}`;
}
