import { clearMocks } from "@tauri-apps/api/mocks";
import { type Card, commands, type QueuedCards } from "../bindings";
import { baseHandlers, createStore } from "./base";
import { buildMockHandlers, installMockIpc } from "./install";

afterEach(() => {
  clearMocks();
});

describe("mock backend", () => {
  it("implements every generated command", () => {
    const { handlers } = buildMockHandlers();
    const missing = Object.keys(commands).filter((name) => !(name in handlers));
    expect(missing).toEqual([]);
  });

  it("serves realistic data through the real bindings", async () => {
    installMockIpc("?dataset=typical");
    const tree = await commands.studyDeckTree();
    expect(tree.status).toBe("ok");
    if (tree.status !== "ok") return;
    expect(tree.data.children.map((d) => d.name)).toEqual([
      "Biology",
      "Default",
      "Japanese",
      "Spanish",
    ]);
    expect(tree.data.reviewCount + tree.data.newCount).toBeGreaterThan(0);
  });

  it("fills the type-in placeholder like core's render_typed_answer", async () => {
    installMockIpc();
    const box = (html: string) =>
      `<hr id=answer>\n<div style="font-family: 'Arial'; font-size: 20px"><code id=typeans>${html}</code></div>`;
    const answer =
      'F<hr id=answer><code id="typeans" data-expected="a &lt; b" data-nc data-font="Arial" data-size="20"></code>';
    expect(await commands.renderTypedAnswer(answer, "a < b")).toEqual({
      status: "ok",
      data: {
        html: `F${box("<span class=typeGood>a &lt; b</span>")}`,
        tokens: [{ good: "a < b" }],
      },
    });
    expect(await commands.renderTypedAnswer(answer, "<i>")).toEqual({
      status: "ok",
      data: {
        html: `F${box("<span class=typeBad>&lt;i&gt;</span><br><span id=typearrow>&darr;</span><br><span class=typeMissed>a &lt; b</span>")}`,
        tokens: [{ bad: "<i>" }, { missed: "a < b" }],
      },
    });
    expect(await commands.renderTypedAnswer("F<hr id=answer>B", "x")).toEqual({
      status: "ok",
      data: { html: "F<hr id=answer>B", tokens: [] },
    });
  });

  it("supports the empty dataset", async () => {
    installMockIpc("?dataset=empty");
    const tree = await commands.studyDeckTree();
    expect(tree.status === "ok" && tree.data.children.map((d) => d.name)).toEqual(["Default"]);
  });

  it("returns typed AppErrors as error results", async () => {
    installMockIpc();
    const result = await commands.decksAdd("   ");
    expect(result).toEqual({
      status: "error",
      error: { kind: "InvalidInput", message: "deck name is empty" },
    });
  });

  it("reports changes and supports undo/redo", async () => {
    installMockIpc();
    const added = await commands.decksAdd("French");
    expect(added.status === "ok" && added.data.changes.decks).toBe(true);
    expect(added.status === "ok" && added.data.op).toBe("addDeck");
    const status = await commands.collectionUndoStatus();
    expect(status.status === "ok" && status.data.undo).toBe("addDeck");
    const undone = await commands.collectionUndo(null, null);
    expect(undone.status === "ok" && undone.data.op).toBe("addDeck");
  });

  it("undo and redo put notes, cards and config back, as core does (UNDO-RIGHT)", async () => {
    const store = installMockIpc();
    const { notes, cards } = structuredClone({ notes: store.notes, cards: store.cards });
    const first = notes[0];
    if (!first) throw new Error("no notes in the mock");
    await commands.configSetJson("k", 1, true);
    await commands.notesAdd({ ...first, id: 0, fields: ["a", "b"] }, 1, ["Front", "Back"]);
    expect(store.notes).toHaveLength(notes.length + 1);
    const undone = await commands.collectionUndo(null, null);
    expect(undone.status === "ok" && undone.data.op).toBe("addNote");
    expect(store.notes).toEqual(notes);
    expect(store.cards).toEqual(cards);
    expect(store.config.get("k")).toBe(1);
    await commands.collectionUndo(null, null);
    expect(store.config.has("k")).toBe(false);
    await commands.collectionRedo(null);
    await commands.collectionRedo(null);
    expect(store.config.get("k")).toBe(1);
    expect(store.notes.at(-1)?.fields).toEqual(["a", "b"]);
  });

  it("an op that changes nothing adds no undo entry, as core does (UNDO-RIGHT)", async () => {
    const store = installMockIpc();
    await commands.configSetJson("k", 1, true);
    const [note] = store.notes;
    if (!note) throw new Error("no notes in the mock");
    const names = store.notetypes.find((n) => n.id === note.notetypeId)?.fields ?? [];
    const find = { search: "no such text", replacement: "", regex: false, matchCase: false };
    const results = [
      await commands.configSetJson("k", 1, true),
      await commands.notesUpdate(
        note,
        names.map((f) => f.name),
        null,
      ),
      await commands.browserFindAndReplace({ ...find, noteIds: [note.id], fieldName: null }),
      await commands.schedulerFilteredEmpty(999),
      await commands.decksReparent([1], null),
    ];
    for (const r of results)
      expect(r.status === "ok" && Object.values(r.data.changes).some(Boolean)).toBe(false);
    expect(store.undo).toEqual(["updateConfig"]);
  });

  it("undoes only the entry asked for, and a redone entry has a new number (UNDO-STEP)", async () => {
    const store = installMockIpc();
    const step = async (r: ReturnType<typeof commands.decksAdd>) => {
      const out = await r;
      return out.status === "ok" ? out.data.undoStep : null;
    };
    const a = await step(commands.decksAdd("A"));
    const b = await step(commands.decksAdd("B"));
    if (a === null || b === null) throw new Error("no undo entry");
    expect(b).toBeGreaterThan(a);
    const refused = {
      status: "error",
      error: {
        kind: "Conflict",
        message: expect.any(String) as string,
        details: { reason: "notLatest" },
      },
    };
    expect(await commands.collectionUndo(null, a)).toEqual(refused);
    expect(store.undo).toHaveLength(2);
    expect((await commands.collectionUndo(null, b)).status).toBe("ok");
    const redone = await commands.collectionRedo(null);
    expect(redone.status === "ok" && redone.data.undoStep).toBeGreaterThan(b);
    expect(await commands.collectionUndo(null, b)).toEqual(refused);
    expect(await commands.collectionUndo("addDeck", b)).toMatchObject({
      error: { details: { reason: "refusedOp" } },
    });
    expect((await commands.collectionUndo(null, null)).status).toBe("ok");
    expect((await commands.collectionUndo(null, null)).status).toBe("ok");
    expect(await commands.collectionUndo(null, a)).toEqual(refused);
  });

  it("a write that is not undoable keeps both stacks and survives an undo (UNDO-STEP)", async () => {
    const store = installMockIpc();
    await commands.decksAdd("A");
    await commands.decksAdd("B");
    await commands.collectionUndo(null, null);
    const quiet = await commands.configSetJson("pins", 1, false);
    expect(quiet).toMatchObject({ data: { undoStep: null, changes: { config: true } } });
    expect([store.undo, store.redo]).toEqual([["addDeck"], ["addDeck"]]);
    await commands.collectionUndo(null, null);
    await commands.collectionRedo(null);
    await commands.collectionRedo(null);
    expect(store.config.get("pins")).toBe(1);
  });

  it("Custom Study makes the deck it builds current, as core does, and refuses a filtered one", async () => {
    const store = installMockIpc();
    await commands.schedulerCustomStudy(1002, { newLimitDelta: 5 });
    expect(store.currentDeckId).toBe(1);
    await commands.schedulerCustomStudy(1002, { reviewAheadDays: 1 });
    const session = store.decks.find((d) => d.name === "Custom Study Session");
    expect(store.currentDeckId).toBe(session?.id);
    const queued = await commands.studyQueuedCards("currentDeck", 10, false);
    if (queued.status !== "ok") throw new Error("no queue");
    expect(queued.data.cards[0]?.card.originalDeckId).toBe(1002);
    expect(await commands.schedulerCustomStudyDefaults(store.currentDeckId)).toMatchObject({
      status: "error",
      error: { details: { reason: "normalDeckRequired" } },
    });
  });

  it("study queue cards carry states and button intervals", async () => {
    installMockIpc();
    await commands.decksSetCurrent(1002);
    const queued = await commands.studyQueuedCards("currentDeck", 10, false);
    expect(queued.status).toBe("ok");
    if (queued.status !== "ok") return;
    const first = queued.data.cards[0];
    expect(first?.buttonIntervalsSecs).toHaveLength(4);
    expect(first?.states.current).toBeDefined();
  });

  // Anki `pop_entry` (queue/mod.rs:164-177; A-ANSWER-NOT-QUEUED): the base answers only the card
  // it marks answerable, the head; a lower or unqueued card is refused and nothing changes.
  it("base answers only the head of the queue", () => {
    const store = createStore("typical");
    const handlers = baseHandlers(store);
    store.currentDeckId = 1002;
    const queued = handlers.studyQueuedCards({
      scope: "currentDeck",
      fetchLimit: 100,
      intradayLearningOnly: false,
    }) as QueuedCards;
    const [head, lower] = queued.cards;
    const stranger = store.cards.find((c) => !queued.cards.some((q) => q.card.id === c.id));
    if (!head || !lower || !stranger) throw new Error("typical deck 1002 has due cards");
    expect([head.answerable, lower.answerable]).toEqual([true, false]);
    const answer = (card: Card) => {
      try {
        // The base handler is synchronous: a refusal throws here.
        void handlers.schedulerAnswerCard({
          answer: {
            cardId: card.id,
            currentState: head.states.current,
            newState: head.states.good,
            rating: "good",
            answeredAt: 0,
            millisecondsTaken: 1000,
            customData: null,
          },
        });
      } catch (error) {
        return error;
      }
      return "answered";
    };
    const snapshot = structuredClone(store.cards);
    const refused = { kind: "InvalidInput", message: "not at top of queue" };
    expect(answer(lower.card)).toEqual(refused);
    expect(answer(stranger)).toEqual(refused);
    expect(store.cards).toEqual(snapshot);
    expect(answer(head.card)).toBe("answered");
  });
});
