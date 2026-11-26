/** Joins class names, skipping falsy parts. Consumers' `className` always comes last. */
export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}
