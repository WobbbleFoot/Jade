import type { DeckId, NoteId } from "../../ipc/bindings";

/**
 * What Export offers as the narrow scope next to "All decks". On its own, so the frame can name it
 * without reaching the sheet and its messages (i18n/startup.test.ts).
 */
export type ExportTarget =
  | { kind: "collection" }
  | { kind: "deck"; deckId: DeckId; name: string }
  | { kind: "notes"; noteIds: NoteId[] };
