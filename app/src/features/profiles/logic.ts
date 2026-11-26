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
