// PROGRESS-LABELS-2: every label core reports during a sync resolves to a phrase, never a raw key.
import { describe, expect, it } from "vitest";
import { phaseLabel, STRINGS } from "./strings";

describe("phaseLabel", () => {
  it.each([
    // crates/core/src/media_sync/mod.rs MEDIA_SCAN_LABEL
    ["media-scan", "Checking for media changes"],
    // crates/core/src/media_sync/sync.rs MEDIA_DOWNLOAD_LABEL / MEDIA_UPLOAD_LABEL
    ["media-sync-download", "Downloading media"],
    ["media-sync-upload", "Uploading media"],
    ["sync-meta", "Checking the server"],
  ])("resolves %s", (label, text) => {
    expect(phaseLabel(label)).toBe(text);
  });

  it("falls back to the translated syncing status for an unknown label", () => {
    expect(phaseLabel("some-future-phase")).toBe(STRINGS.status.syncing);
    expect(phaseLabel("")).toBe(STRINGS.status.syncing);
  });
});
