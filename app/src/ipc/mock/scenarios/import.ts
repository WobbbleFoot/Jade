/**
 * Mock overrides for the `import` feature (P11.16). Owner: ui-authoring.
 * Imports report progress through `events.progress` and return a populated log, so the sheet's
 * progress, results and "Browse Imported" paths have data. A path containing `cancel` resolves as
 * an interrupted job; one containing `broken` fails like a damaged file.
 */
import { emit } from "@tauri-apps/api/event";
import type { ImportLog, LogNote, ProgressEvent } from "../../bindings";
import { fail, type MockStore, op } from "../base";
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
    emptyFirstField: [],
    foundNotes: notes.length,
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
  importColpkg: async ({ path, jobId }) => {
    check(path);
    await report(jobId, "progress.importingCards", 100);
    return store.cards.length;
  },
  exportApkg: async ({ outPath, jobId }) => {
    check(outPath);
    await report(jobId, "progress.exportingNotes", store.notes.length);
    return store.notes.length;
  },
  exportColpkg: async ({ outPath, jobId }) => {
    check(outPath);
    await report(jobId, "progress.writingFile", 1);
    return null;
  },
});
