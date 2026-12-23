/**
 * Pure helpers for the import and export sheets (P11.16): file-type detection, default options,
 * CSV column mapping edits, import-log summaries and export file names. No IPC, no React.
 */
import type {
  AppError,
  CsvMetadata,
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
export type CsvRole = "tagsColumn" | "deckColumn" | "notetypeColumn" | "guidColumn";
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
 * The CSV import needs the first field mapped to some column. This gate matches the reference's
 * field mapper (ts/routes/import-csv/FieldMapper.svelte:24-28 in the reference tree under
 * tools/parity/: the first field must be assigned some column, so it offers no "nothing" choice).
 * Once mapped, core skips only a row whose first cell is literally empty (CSV-FIRST-FIELD-ADD).
 */
export function csvReady(meta: CsvMetadata): boolean {
  return meta.fieldColumns.length > 0 && meta.fieldColumns[0] !== null;
}

export interface ImportSummary {
  added: number;
  updated: number;
  /** Already present (identical, or same first field). */
  duplicates: number;
  /**
   * Not imported: older than the existing copy, missing note type, missing deck or empty first
   * field.
   */
  skipped: number;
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

/**
 * A-Q6: core rejects ids outside ±(2^53−1) and names the object in `details.object`
 * (`details.reason === "idOutOfRange"`). Returns the object kind, or `null` for other errors.
 */
export function idOutOfRange(error: AppError): string | null {
  const d = error.details;
  if (d === null || d === undefined || typeof d !== "object" || Array.isArray(d)) return null;
  if (d["reason"] !== "idOutOfRange") return null;
  return typeof d["object"] === "string" ? d["object"] : "";
}

function hasReason(error: AppError, reason: string): boolean {
  const d = error.details;
  if (d === null || d === undefined || typeof d !== "object" || Array.isArray(d)) return false;
  return d["reason"] === reason;
}

/** A merge that met a cloze type on one side only (the core's `notetypeKindMergeConflict`). */
export function isKindMergeConflict(error: AppError): boolean {
  return hasReason(error, "notetypeKindMergeConflict");
}

/** A full export stopped by a media file whose name Check Media has to fix first. */
export function isMediaCheckRequired(error: AppError): boolean {
  return hasReason(error, "mediaCheckRequired");
}

/** Notes worth opening in the Browser after an import (added and updated). */
export function importedNoteIds(log: ImportLog): NoteId[] {
  return [...log.new, ...log.updated].map((n) => n.id);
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
    .trim()
    .replace(/[. ]+$/, "");
  return clean.length > 0 ? clean.slice(0, 120) : "Export";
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
