/** `tags` plus the new ones in `text`, the tag field's text (tags can't contain spaces). */
export function withTypedTags(tags: readonly string[], text: string): string[] {
  const typed = text.split(/\s+/).filter((t) => t !== "" && !tags.includes(t));
  return [...tags, ...new Set(typed)];
}
