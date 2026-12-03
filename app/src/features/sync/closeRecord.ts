/**
 * What a sync on close left unfinished, for the next launch (SYNC-ON-CLOSE, master change 4).
 *
 * The toolbar status lives in the shell process (`commands/sync.rs` STATUS) and dies with it, so
 * a close sync that failed, timed out or found a full sync required would otherwise be forgotten.
 * The record is written *before* the close sync starts (as "failed") and replaced by the real
 * result, so a window destroyed mid-sync still leaves the right status. Any later successful
 * sync, or signing out, clears it. Never holds a secret: only the outcome, a reason/error kind
 * and which account it was for.
 */
import type { FullSyncReason } from "../../ipc/bindings";
import type { SyncErrorKind } from "./logic";

export interface CloseRecord {
  outcome: "failed" | "fullRequired";
  reason: FullSyncReason | null;
  error: SyncErrorKind | null;
  /** `accountKey(server, username)` of the account the sync ran for. */
  account: string;
}

export interface CloseRecordStore {
  read: () => CloseRecord | null;
  write: (record: CloseRecord) => void;
  clear: () => void;
}

/** Identifies the account a record belongs to (no secret: server address and username). */
export function accountKey(endpoint: string | null, username: string | null): string {
  return `${endpoint ?? ""}|${username ?? ""}`;
}

const KEY = "jade.sync.closeResult";
const REASONS: readonly string[] = [
  "schemaChanged",
  "firstSync",
  "sanityFailed",
  "serverReset",
] satisfies readonly FullSyncReason[];
const ERRORS: readonly string[] = [
  "auth",
  "network",
  "serverTooOld",
  "conflict",
  "clockSkew",
  "rateLimited",
  "registrationClosed",
  "weakPassword",
  "cancelled",
  "other",
] satisfies readonly SyncErrorKind[];

/** Accepts only a well-formed record (anything else reads as "no record"). */
function parse(raw: string | null): CloseRecord | null {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  const outcome = v["outcome"];
  const reason = v["reason"];
  const error = v["error"];
  const account = v["account"];
  if (outcome !== "failed" && outcome !== "fullRequired") return null;
  if (reason !== null && !(typeof reason === "string" && REASONS.includes(reason))) return null;
  if (error !== null && !(typeof error === "string" && ERRORS.includes(error))) return null;
  if (typeof account !== "string") return null;
  return {
    outcome,
    reason: reason as FullSyncReason | null,
    error: error as SyncErrorKind | null,
    account,
  };
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The record in `storage` (localStorage by default); every access tolerates a blocked store. */
export function storageCloseRecord(storage: Storage | null = defaultStorage()): CloseRecordStore {
  return {
    read: () => {
      try {
        return parse(storage?.getItem(KEY) ?? null);
      } catch {
        return null;
      }
    },
    write: (record) => {
      try {
        storage?.setItem(KEY, JSON.stringify(record));
      } catch {
        // A full or blocked store: the next launch shows the plain status (sync on open re-checks).
      }
    },
    clear: () => {
      try {
        storage?.removeItem(KEY);
      } catch {
        // As above.
      }
    },
  };
}

/** An in-memory record (tests, gallery). */
export function memoryCloseRecord(initial: CloseRecord | null = null): CloseRecordStore {
  let value = initial;
  return {
    read: () => value,
    write: (record) => {
      value = record;
    },
    clear: () => {
      value = null;
    },
  };
}
