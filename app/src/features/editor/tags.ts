/** Core's limit on a name, all its levels together (`crates/core/src/limits.rs`). */
export const MAX_TAG_CHARS = 1_000;

/** Whether `text`, the tag field's, holds a tag core refuses for its length. */
export const hasLongTag = (text: string): boolean =>
  text.length > MAX_TAG_CHARS &&
  text.split(/\s+/).some((t) => Array.from(t).length > MAX_TAG_CHARS);

/** `tags` plus the new ones in `text`, the tag field's text (tags can't contain spaces). */
export function withTypedTags(tags: readonly string[], text: string): string[] {
  const typed = text.split(/\s+/).filter((t) => t !== "" && !tags.includes(t));
  return [...tags, ...new Set(typed)];
}
