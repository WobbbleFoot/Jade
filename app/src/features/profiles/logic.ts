import type { AppError } from "../../ipc/bindings";
import { STRINGS } from "./strings";

const BAD = /[/\\:*?"<>|]/;

/** Returns an error message for an invalid profile name, else null. `others` = the other names. */
export function validateName(raw: string, others: readonly string[]): string | null {
  const name = raw.trim();
  const s = STRINGS.profiles;
  if (name.length === 0) return s.errEmpty;
  if (name.length > 64) return s.errLong;
  if (BAD.test(name) || name === "." || name === "..") return s.errChars;
  if (others.some((o) => o.toLowerCase() === name.toLowerCase())) return s.errTaken;
  return null;
}

/** No copy of the collection could be made before a restore, so nothing was replaced. */
export function isNoCopy(error: AppError): boolean {
  const d = error.details;
  return typeof d === "object" && d !== null && !Array.isArray(d) && d["reason"] === "noCopy";
}
