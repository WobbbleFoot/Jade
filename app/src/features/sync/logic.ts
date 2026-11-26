/** Pure helpers for the sync UI (P13.07): error classification and URL checks. */
import type { AppError } from "../../ipc/bindings";

export type SyncErrorKind =
  "auth" | "network" | "serverTooOld" | "conflict" | "cancelled" | "other";

/** Maps a core error onto what the user can do about it. */
export function classifyError(error: AppError): SyncErrorKind {
  switch (error.kind) {
    case "SyncAuth":
      return "auth";
    case "Interrupted":
      return "cancelled";
    case "SyncConflict":
      return "conflict";
    case "Io":
      return "network";
    case "InvalidInput":
      // The server answers 426 / "unsupported protocol version" when it is older than the app.
      return /version|upgrade|426/i.test(error.message) ? "serverTooOld" : "other";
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
