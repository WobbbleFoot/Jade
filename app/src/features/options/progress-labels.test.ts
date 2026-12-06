// PROGRESS-LABELS-2: every FSRS job label core reports (crates/core/src/scheduler/fsrs/mod.rs
// `progress_label`) resolves to its phrase; anything else shows the fallback, never a raw key.
import { describe, expect, it } from "vitest";
import { FSRS_STRINGS } from "./fsrsStrings";

describe("FSRS_STRINGS.progress", () => {
  it.each([
    ["progress.fsrsRecomputing", "Updating your cards…"],
    ["progress.fsrsOptimizing", "Learning from your reviews…"],
    ["progress.fsrsEvaluating", "Checking how well this fits your history…"],
    ["progress.fsrsGathering", "Reading your review history…"],
    ["progress.fsrsSimulating", "Estimating your workload…"],
    ["progress.fsrsRescheduling", "Rescheduling your cards…"],
  ])("resolves %s", (label, text) => {
    expect(FSRS_STRINGS.progress(label, 0, null)).toBe(text);
  });

  it("falls back for unknown, legacy and missing labels", () => {
    const fallback = FSRS_STRINGS.progress(null, 0, null);
    expect(FSRS_STRINGS.progress("fsrs.train", 0, null)).toBe(fallback);
    expect(FSRS_STRINGS.progress("progress.somethingNew", 0, null)).toBe(fallback);
    expect(fallback).not.toMatch(/fsrs|progress\./);
  });
});
