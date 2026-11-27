import { clearMocks } from "@tauri-apps/api/mocks";
import { commands } from "../bindings";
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
    const undone = await commands.collectionUndo();
    expect(undone.status === "ok" && undone.data.op).toBe("addDeck");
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
});
