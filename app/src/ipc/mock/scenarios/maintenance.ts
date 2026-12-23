/**
 * Mock overrides for the `maintenance` feature. Owner: ui-authoring.
 * Gives the maintenance tools (P12.07b) realistic results derived from the shared store: a tag
 * hierarchy that rename/reparent/delete really change, a few empty cards, duplicate groups and a
 * Check Database report with fixed problems. The `empty` dataset yields clean/empty results.
 */
import type { TagTreeNode } from "../../bindings";
import { op } from "../base";
import type { Scenario } from "./types";

const SEP = "::";

/** Builds the tag tree from flat names (parents implied by `a::b` are included). */
export function buildTagTree(names: readonly string[]): TagTreeNode[] {
  const roots: TagTreeNode[] = [];
  const sorted = [...names].sort((a, b) => a.localeCompare(b));
  for (const full of sorted) {
    let level = roots;
    const parts = full.split(SEP);
    parts.forEach((part, i) => {
      const fullName = parts.slice(0, i + 1).join(SEP);
      let node = level.find((n) => n.fullName.toLowerCase() === fullName.toLowerCase());
      if (!node) {
        node = { name: part, fullName, collapsed: false, children: [] };
        level.push(node);
      }
      level = node.children;
    });
  }
  return roots;
}

const renamePrefix = (tag: string, from: string, to: string) => {
  const lower = tag.toLowerCase();
  const f = from.toLowerCase();
  if (lower === f) return to;
  if (lower.startsWith(`${f}${SEP}`)) return `${to}${tag.slice(from.length)}`;
  return tag;
};

export const maintenanceScenario: Scenario = (store) => ({
  tagsTree: () => buildTagTree(store.tags),
  tagsRename: ({ oldName, newName }) => {
    store.tags = store.tags.map((t) => renamePrefix(t, oldName, newName));
    return op(store, "renameTag", 1, "tags", "notes", "browserTable");
  },
  tagsReparent: ({ tags, newParent }) => {
    for (const tag of tags) {
      const leaf = tag.split(SEP).pop() ?? tag;
      const target = newParent === null ? leaf : `${newParent}${SEP}${leaf}`;
      store.tags = store.tags.map((t) => renamePrefix(t, tag, target));
    }
    return op(store, "reparentTags", tags.length, "tags", "notes", "browserTable");
  },
  tagsRemove: ({ tags }) => {
    const gone = (t: string) => tags.some((r) => renamePrefix(t, r, "\u0000") !== t);
    const before = store.tags.length;
    store.tags = store.tags.filter((t) => !gone(t));
    return op(store, "removeTags", before - store.tags.length, "tags", "notes", "browserTable");
  },
  maintenanceCheckDatabase: () =>
    op(
      store,
      "checkDatabase",
      store.cards.length === 0
        ? { problems: [], integrityOk: true, rawCopyPath: null, noCopyCause: null }
        : {
            problems: [
              ["dbcheck.invalidDue", 3],
              ["dbcheck.tagsAdded", 1],
            ] as [string, number][],
            integrityOk: true,
            rawCopyPath: null,
            noCopyCause: null,
          },
      "cards",
      "notes",
    ),
  maintenanceEmptyCardsReport: () =>
    store.notes
      .slice(0, 3)
      .map((n, i) => ({
        noteId: n.id,
        cardIds: store.cards.filter((c) => c.noteId === n.id).map((c) => c.id),
        willDeleteNote: i === 2,
      }))
      .filter((n) => n.cardIds.length > 0),
  notesFindDuplicates: () => {
    const ids = store.notes.map((n) => n.id);
    if (ids.length < 5) return [];
    return [
      { text: "la casa", noteIds: ids.slice(0, 2) },
      { text: "el perro", noteIds: ids.slice(2, 5) },
    ];
  },
});
