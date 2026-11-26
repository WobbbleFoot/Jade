/**
 * Mock overrides for the `home` feature. Owner: ui-study.
 * Typical commands: studyDeckTree, decks*, statsGraphs (heatmap). Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 *
 * P11.01: deck ops really change the store and Undo really reverts them (the base only records
 * the op), so the Today screen's rename / move / delete → Undo flows behave like the real core.
 */
import type { Card, Deck } from "../../bindings";
import { changes, fail, type MockStore, op } from "../base";
import type { Scenario } from "./types";

interface Snapshot {
  decks: Deck[];
  cards: Card[];
}

function requireDeck(store: MockStore, id: number): Deck {
  return store.decks.find((d) => d.id === id) ?? fail("NotFound", `deck ${String(id)} not found`);
}

function isSelfOrChild(name: string, of: string): boolean {
  return name === of || name.startsWith(`${of}::`);
}

export const homeScenario: Scenario = (store) => {
  /** Undo-stack depth (after the op was pushed) → the state before it. */
  const snapshots = new Map<number, Snapshot>();
  const remember = () => {
    const snap: Snapshot = {
      decks: structuredClone(store.decks),
      cards: structuredClone(store.cards),
    };
    return () => {
      snapshots.set(store.undo.length, snap);
    };
  };

  return {
    decksAdd: ({ name }) => {
      const trimmed = name.trim() || fail("InvalidInput", "deck name is empty");
      if (store.decks.some((d) => d.name === trimmed)) fail("Conflict", "deck already exists");
      const save = remember();
      const id = ++store.nextId;
      const template = requireDeck(store, 1);
      // Missing parents are created too, like the core.
      const parts = trimmed.split("::");
      for (let i = 1; i < parts.length; i++) {
        const parent = parts.slice(0, i).join("::");
        if (!store.decks.some((d) => d.name === parent))
          store.decks.push({ ...structuredClone(template), id: ++store.nextId, name: parent });
      }
      store.decks.push({ ...structuredClone(template), id, name: trimmed });
      const out = op(store, "addDeck", id, "decks", "studyQueues");
      save();
      return out;
    },
    decksRename: ({ id, newName }) => {
      const deck = requireDeck(store, id);
      const trimmed = newName.trim() || fail("InvalidInput", "deck name is empty");
      if (store.decks.some((d) => d.name === trimmed && d.id !== id))
        fail("Conflict", "deck already exists");
      const save = remember();
      const old = deck.name;
      for (const d of store.decks) {
        if (isSelfOrChild(d.name, old)) d.name = trimmed + d.name.slice(old.length);
      }
      const out = op(store, "renameDeck", null, "decks");
      save();
      return out;
    },
    decksReparent: ({ ids, newParent }) => {
      const parent = newParent === null ? null : requireDeck(store, newParent);
      const save = remember();
      let moved = 0;
      for (const id of ids) {
        const deck = requireDeck(store, id);
        if (parent && isSelfOrChild(parent.name, deck.name)) continue;
        const old = deck.name;
        const leaf = old.split("::").at(-1) ?? old;
        const next = parent ? `${parent.name}::${leaf}` : leaf;
        if (next === old || store.decks.some((d) => d.name === next)) continue;
        for (const d of store.decks) {
          if (isSelfOrChild(d.name, old)) d.name = next + d.name.slice(old.length);
        }
        moved++;
      }
      const out = op(store, "reparentDecks", moved, "decks");
      save();
      return out;
    },
    decksRemove: ({ ids }) => {
      if (ids.includes(1)) fail("InvalidInput", "the default deck can't be removed");
      const save = remember();
      const names = ids.map((id) => requireDeck(store, id).name);
      const removed = store.decks
        .filter((d) => names.some((n) => isSelfOrChild(d.name, n)))
        .map((d) => d.id);
      store.decks = store.decks.filter((d) => !removed.includes(d.id));
      const before = store.cards.length;
      store.cards = store.cards.filter((c) => !removed.includes(c.deckId));
      const out = op(
        store,
        "removeDecks",
        before - store.cards.length,
        "decks",
        "cards",
        "studyQueues",
        "browserTable",
      );
      save();
      return out;
    },
    // `curDeck` mirrors the store's current deck (the base keeps config and current deck apart).
    configGetJson: ({ key }) =>
      key === "curDeck" ? store.currentDeckId : (store.config.get(key) ?? null),
    collectionUndo: () => {
      const depth = store.undo.length;
      const last = store.undo.pop() ?? fail("InvalidInput", "nothing to undo");
      const snap = snapshots.get(depth);
      if (snap) {
        snapshots.delete(depth);
        store.decks = snap.decks;
        store.cards = snap.cards;
      }
      store.redo.push(last);
      return {
        output: null,
        changes: changes("cards", "notes", "decks", "studyQueues", "browserTable"),
        op: last,
      };
    },
  };
};
