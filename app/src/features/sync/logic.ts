/** Pure helpers for the sync UI (P13.07): error classification and URL checks. */
import type { AppError } from "../../ipc/bindings";

export type SyncErrorKind =
  | "auth"
  | "network"
  | "serverTooOld"
  | "conflict"
  | "clockSkew"
  | "rateLimited"
  | "registrationClosed"
  | "weakPassword"
  | "cancelled"
  | "other";

/** The typed reason core sets on every sync error (`AppError.details.reason`), if any. */
export function errorReason(error: AppError): string | null {
  const d = error.details;
  if (d !== null && d !== undefined && typeof d === "object" && !Array.isArray(d)) {
    const r = d["reason"];
    return typeof r === "string" ? r : null;
  }
  return null;
}

const BY_REASON: Readonly<Record<string, SyncErrorKind>> = {
  serverTooOld: "serverTooOld",
  authFailed: "auth",
  network: "network",
  busy: "conflict",
  conflictFullSyncRequired: "conflict",
  clockSkew: "clockSkew",
  rateLimited: "rateLimited",
  registrationClosed: "registrationClosed",
  weakPassword: "weakPassword",
  cancelled: "cancelled",
  invalidServerUrl: "network",
};

/** Maps a core error onto what the user can do about it. Never reads the message text. */
export function classifyError(error: AppError): SyncErrorKind {
  const reason = errorReason(error);
  const typed = reason === null ? undefined : BY_REASON[reason];
  if (typed) return typed;
  switch (error.kind) {
    case "SyncAuth":
      return "auth";
    case "Interrupted":
      return "cancelled";
    case "SyncConflict":
      return "conflict";
    case "Io":
      return "network";
    default:
      return "other";
  }
}

export type UrlCheck = "ok" | "insecure" | "invalid";

/** Validates the server address; plain http is allowed (self-hosting on a LAN) but flagged. */
export function checkServerUrl(raw: string): UrlCheck {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return "invalid";
  }
  if (url.hostname === "") return "invalid";
  if (url.protocol === "https:") return "ok";
  if (url.protocol !== "http:") return "invalid";
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return local ? "ok" : "insecure";
}

/** Value for the progress bar, or null (indeterminate) when the total is unknown. */
export function progressValue(current: number, total: number | null): number | null {
  return total === null || total <= 0 ? null : Math.min(current, total);
}
