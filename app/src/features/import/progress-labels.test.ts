import { describe, expect, it } from "vitest";
import { progressLabel } from "./strings";

/**
 * IMPORT-PROGRESS-LABELS: the labels core reports during imports and exports, copied from
 * crates/core/src/import_export/mod.rs `progress_label::{IMPORTING_NOTES, IMPORTING_MEDIA,
 * EXPORTING_NOTES, EXPORTING_MEDIA}` and crates/core/src/notetype/mod.rs `IMPORTING_CARDS`,
 * and the backup label of app/src-tauri/src/commands/import.rs (`BACKUP_LABEL`).
 * Keep in step with those consts.
 */
const CORE_LABELS = [
  "progress.backup",
  "progress.importingNotes",
  "progress.importingMedia",
  "progress.exportingNotes",
  "progress.exportingMedia",
  "progress.importingCards",
];

describe("progressLabel", () => {
  it.each(CORE_LABELS)("resolves the core label %s to its own text", (label) => {
    expect(progressLabel(label, "fallback")).not.toBe("fallback");
  });

  it("falls back for a label it does not know", () => {
    expect(progressLabel("importing.notes.unknown", "fallback")).toBe("fallback");
  });
});
