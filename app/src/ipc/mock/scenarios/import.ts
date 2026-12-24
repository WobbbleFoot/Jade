/**
 * Mock overrides for the `import` feature (P11.16). Owner: ui-authoring.
 * Imports report progress through `events.progress` and return a populated log, so the sheet's
 * progress, results and "Browse Imported" paths have data. A path containing `cancel` resolves as
 * an interrupted job; one containing `broken` fails like a damaged file.
 */
import { emit } from "@tauri-apps/api/event";
import type { ImportLog, LogNote, ProgressEvent } from "../../bindings";
import { fail, type MockStore, op } from "../base";
import { tellSwitched } from "../switched";
import type { Scenario } from "./types";

async function report(jobId: number, label: string, total: number) {
  for (const current of [0, Math.round(total / 2), total]) {
    const payload: ProgressEvent = { jobId, progress: { label, current, total } };
    await emit("progress", payload);
  }
}

function check(path: string) {
  if (path.includes("cancel")) fail("Interrupted", "cancelled by user");
  if (path.includes("broken")) fail("ImportFailed", "not a zip file");
  if (path.includes("bigid")) {
    // A-Q6: ids beyond ±(2^53−1) are rejected and the object named.
    const error = {
      kind: "ImportFailed",
      message:
        "note 9007199254740997 has a id (9007199254740997) outside the supported range ±9007199254740991",
      // As in crates/testkit/fixtures/id_out_of_range.json (id-contract.test.tsx compares them).
      details: {
        reason: "idOutOfRange",
        object: "note 9007199254740997",
        field: "id",
        value: "9007199254740997",
      },
    };
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- typed command error
    throw error;
  }
}

/** A log built from the store's notes: most added, a few updated, duplicate and skipped. */
export function sampleLog(store: MockStore): ImportLog {
  const notes: LogNote[] = store.notes.map((n) => ({
    id: n.id,
    preview: (n.fields[0] ?? "").replace(/<[^>]*>/g, "").slice(0, 80),
  }));
  return {
    new: notes.slice(0, Math.max(0, notes.length - 4)),
    updated: notes.slice(-4, -2),
    duplicate: notes.slice(-2, -1),
    conflicting: notes.slice(-1),
    firstFieldMatch: [],
    missingNotetype: [],
    missingDeck: [],
    emptyFirstField: [],
    foundNotes: notes.length,
    // One of `exportListBackups` (base.ts).
    backupPath: "/backups/backup-2026-11-18.colpkg",
    // A-P08.02 / A-P08.04 summary fields, not yet in the bindings.
    ...{ fixedValues: 3, droppedOther: 1 },
  };
}

export const importScenario: Scenario = (store) => ({
  importInspectPackage: ({ path }) => (path.includes("legacy") ? "legacy2" : "latest"),
  importApkg: async ({ path, jobId }) => {
    check(path);
    await report(jobId, "progress.importingNotes", store.notes.length);
    return op(store, "import", sampleLog(store), "notes", "cards", "decks", "notetypes");
  },
  importCsv: async ({ path, jobId }) => {
    check(path);
    await report(jobId, "progress.importingNotes", 2);
    return op(store, "import", sampleLog(store), "notes", "cards", "studyQueues");
  },
  importColpkg: async ({ path, profile, jobId }) => {
    check(path);
    await report(jobId, "progress.importingCards", 100);
    await tellSwitched(profile);
    return { mediaFiles: 0, rawCopyPath: null, fixedValues: 0, droppedOther: 0 };
  },
  exportApkg: async ({ outPath, jobId }) => {
    check(outPath);
    await report(jobId, "progress.exportingNotes", store.notes.length);
    return store.notes.length;
  },
  exportColpkg: async ({ outPath, jobId }) => {
    check(outPath);
    await report(jobId, "progress.writingFile", 1);
    return [];
  },
});
