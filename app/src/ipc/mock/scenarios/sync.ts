/**
 * Mock overrides for the `sync` feature. Owner: sync.
 * Typical commands: sync*. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 *
 * `?sync=done|noChanges|fullRequired|failed` signs the mock in and makes every collection sync
 * end that way, which is also what a sync on close reports (SYNC-ON-CLOSE, master change 5), so
 * UI tests and the browser preview reach each outcome without Tauri. Without the parameter the
 * base behaviour stands (signed out).
 */
import type { AppError, MockCommandHandlers } from "../../bindings";
import type { Scenario } from "./types";

export const MOCK_SYNC_OUTCOMES = ["done", "noChanges", "fullRequired", "failed"] as const;
export type MockSyncOutcome = (typeof MOCK_SYNC_OUTCOMES)[number];

function unreachable(): never {
  const error: AppError = {
    kind: "Io",
    message: "mock: the sync server can't be reached",
    details: { reason: "network" },
  };
  // tauri-specta treats non-Error rejections as typed command errors.
  // eslint-disable-next-line @typescript-eslint/only-throw-error
  throw error;
}

/** Handlers for one outcome; null leaves the base handlers alone. */
export function syncScenarioFor(outcome: MockSyncOutcome | null): Partial<MockCommandHandlers> {
  if (outcome === null) return {};
  return {
    syncWhoami: () => ({ serverUrl: "https://sync.example.com", username: "ada" }),
    syncStatus: () => "idle",
    syncCollection: () => {
      switch (outcome) {
        case "done":
          return "success";
        case "noChanges":
          return "noChanges";
        case "fullRequired":
          return { fullSyncRequired: "schemaChanged" };
        case "failed":
          return unreachable();
      }
    },
  };
}

function outcomeFromUrl(): MockSyncOutcome | null {
  if (typeof window === "undefined") return null;
  const raw = new URLSearchParams(window.location.search).get("sync");
  return MOCK_SYNC_OUTCOMES.find((o) => o === raw) ?? null;
}

export const syncScenario: Scenario = () => syncScenarioFor(outcomeFromUrl());
