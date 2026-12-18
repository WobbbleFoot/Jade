import messages from "../i18n/locales/en/ops.json";
import type { Op } from "../ipc/bindings";
import { opLabel, undoMenuText } from "./undo-label";

/** Every op that can sit on the undo stack; tsc keeps the list complete (`satisfies`). */
const STACK_OPS = {
  addDeck: 1,
  renameDeck: 1,
  reparentDecks: 1,
  removeDecks: 1,
  updateDeck: 1,
  setCurrentDeck: 1,
  addDeckConfig: 1,
  updateDeckConfig: 1,
  removeDeckConfig: 1,
  updateConfig: 1,
  renameTag: 1,
  reparentTags: 1,
  removeTags: 1,
  clearUnusedTags: 1,
  setTagCollapsed: 1,
  checkDatabase: 1,
  checkMedia: 1,
  emptyCards: 1,
  addNote: 1,
  updateNote: 1,
  removeNotes: 1,
  addNotetype: 1,
  updateNotetype: 1,
  removeNotetype: 1,
  changeNotetype: 1,
  imageOcclusion: 1,
  answerCard: 1,
  bury: 1,
  unbury: 1,
  suspend: 1,
  unsuspend: 1,
  setDueDate: 1,
  forget: 1,
  repositionNew: 1,
  setFlag: 1,
  buildFilteredDeck: 1,
  emptyFilteredDeck: 1,
  updateMemoryStates: 1,
  rescheduleCards: 1,
  setDeck: 1,
  addTags: 1,
  removeTagsFromNotes: 1,
  clearTags: 1,
  replaceTags: 1,
  toggleMark: 1,
  findAndReplace: 1,
  import: 1,
} satisfies Record<Exclude<Op, { custom: string } | "skipUndo">, 1>;

describe("Edit › Undo / Redo labels (UNDO-MENU-LABEL)", () => {
  it("names the change: Undo Answer Card, Redo Bury", () => {
    expect(undoMenuText({ undo: "answerCard", redo: "bury" })).toEqual({
      undo: "Undo Answer Card",
      redo: "Redo Bury",
    });
  });

  it("is the plain title with nothing to undo or redo, or no status at all", () => {
    expect(undoMenuText({ undo: null, redo: null })).toEqual({ undo: "Undo", redo: "Redo" });
    expect(undoMenuText(null)).toEqual({ undo: "Undo", redo: "Redo" });
  });

  it("is the plain title for a plugin's custom op (its key is not ours to show)", () => {
    expect(undoMenuText({ undo: { custom: "plugin.x.doThing" }, redo: null })).toEqual({
      undo: "Undo",
      redo: "Redo",
    });
    expect(opLabel("skipUndo")).toBeNull();
  });

  it("uses the tag dialogs' words, as Study's toast does", () => {
    expect(undoMenuText({ undo: "addTags", redo: "removeTagsFromNotes" })).toEqual({
      undo: "Undo Add Tags",
      redo: "Redo Remove Tags",
    });
  });

  it("has a label for every op that can be undone, and no stray ones", () => {
    const keys = Object.keys(STACK_OPS).map((op) => `ops.${op}`);
    expect(Object.keys(messages).sort()).toEqual(keys.sort());
    for (const op of Object.keys(STACK_OPS) as (keyof typeof STACK_OPS)[]) {
      const label = opLabel(op);
      expect(label, op).toBeTruthy();
      expect(label, op).not.toMatch(/^ops\./);
    }
  });
});
