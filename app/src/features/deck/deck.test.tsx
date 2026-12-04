import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { toast, ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import { commands, type CongratsInfo, type MenuAction, type Op } from "../../ipc/bindings";
import type { MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { createCommandBus } from "../../platform";
import type { FilteredApi } from "../filtered/api";
import type { DeckApi } from "./api";
import { DeckOverview } from "./DeckOverview";

let store: MockStore;

/**
 * Records every `data-enter` added to, changed on or removed from an element already on screen.
 * A step rises on insertion only (§2.5); one an element gains later restarts its rise under
 * `html[data-nav="forward"]`, so content already visible snaps out and rises again (NAV-JITTER).
 */
function watchLateEnterMarks() {
  const records: MutationRecord[] = [];
  // The callback drains the queue as it runs, so the records are kept here as they arrive.
  const observer = new MutationObserver((batch) => records.push(...batch));
  observer.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ["data-enter"],
    attributeOldValue: true,
  });
  return () => {
    records.push(...observer.takeRecords());
    observer.disconnect();
    return records.map((r) => {
      const el = r.target as Element;
      const name = el.getAttribute("aria-label") ?? el.textContent.slice(0, 24);
      return `<${el.tagName.toLowerCase()}> ${name}: ${r.oldValue ?? "none"} -> ${el.getAttribute("data-enter") ?? "none"}`;
    });
  };
}
const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const now = () => new Date(2026, 10, 25, 22, 0);

const info = (over: Partial<CongratsInfo> = {}): CongratsInfo => ({
  learnRemaining: 0,
  secsUntilNextLearn: 0,
  reviewRemaining: false,
  newRemaining: false,
  haveSchedBuried: false,
  haveUserBuried: false,
  isFilteredDeck: false,
  nextDayAt: Math.floor(new Date(2026, 10, 26, 4, 0).getTime() / 1000),
  ...over,
});

/** The real mock backend with the due counts zeroed and a chosen congrats answer. */
function doneApi(congrats: CongratsInfo, extra: Partial<DeckApi> = {}): DeckApi {
  return {
    ...commands,
    studyDeckTree: async () => {
      const r = await commands.studyDeckTree();
      if (r.status === "error") return r;
      const zero = (n: typeof r.data): typeof r.data => ({
        ...n,
        newCount: 0,
        learnCount: 0,
        reviewCount: 0,
        // Done means the deck has cards, none due (the mock counts only due cards).
        totalCards: Math.max(n.totalCards, 1),
        children: n.children.map(zero),
      });
      return { status: "ok", data: zero(r.data) };
    },
    studyCongratsInfo: () => ok(congrats),
    ...extra,
  };
}

function setup(deckId: number, props: Partial<Parameters<typeof DeckOverview>[0]> = {}) {
  const bus = createCommandBus();
  const dispatched: MenuAction[] = [];
  bus.subscribe((c) => dispatched.push(c.action));
  const user = userEvent.setup();
  renderThemed(
    <CommandBusContext.Provider value={bus}>
      <DeckOverview deckId={deckId} now={now} {...props} />
      <ToastViewport label="Notifications" closeLabel="Close" />
    </CommandBusContext.Provider>,
  );
  return { dispatched, user };
}

beforeEach(() => {
  store = installMockIpc("?dataset=typical");
});
afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

const dueDeck = () => {
  const d = store.decks.find((x) => x.name === "Japanese") ?? store.decks[0];
  if (!d) throw new Error("no deck");
  return d;
};

describe("Deck overview", () => {
  /**
   * The rise of a forward screen change (§2.5): each mark once. The hero is drawn while loading
   * and carries its mark from the first render.
   */
  const enterMarks = () =>
    [...document.querySelectorAll("[data-enter]")]
      .map((el) => el.getAttribute("data-enter"))
      .sort();

  it("marks its two entrance steps once each when loaded, the hero's from the first render", async () => {
    setup(dueDeck().id);
    expect(enterMarks()).toEqual(["1"]);
    await screen.findByRole("heading", { level: 2, name: "Coming up" });
    // Two steps: the hero, then the whole Coming up tile (nothing rises inside a still tile).
    expect(enterMarks()).toEqual(["1", "2"]);
    expect(document.querySelector('[data-enter="1"]')).toContainElement(
      screen.getByRole("heading", { level: 1 }),
    );
    expect(document.querySelector('[data-enter="2"]')).toBe(
      screen.getByRole("region", { name: "Coming up" }),
    );
  });

  it("reveals bug: never gives an element already on screen an entrance mark when the data lands", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api: DeckApi = {
      ...commands,
      studyDeckTree: async () => {
        await gate;
        return commands.studyDeckTree();
      },
    };
    setup(dueDeck().id, { api });
    const late = watchLateEnterMarks();
    act(() => {
      release();
    });
    await screen.findByRole("heading", { level: 2, name: "Coming up" });
    expect(late()).toEqual([]);
  });

  it("shows the counts from the backend and studies with Study Now, which carries the time", async () => {
    const deck = dueDeck();
    const onStudy = vi.fn();
    // 75 s of work: the pill says "1 min" (DESIGN_SYSTEM §5.2: "Study Now · 1 min").
    const api: DeckApi = {
      ...commands,
      studyDeckTree: async () => {
        const r = await commands.studyDeckTree();
        if (r.status === "error") return r;
        const timed = (n: typeof r.data): typeof r.data => ({
          ...n,
          estimatedSecs: n.deckId === deck.id ? 75 : n.estimatedSecs,
          children: n.children.map(timed),
        });
        return { status: "ok", data: timed(r.data) };
      },
    };
    const { user } = setup(deck.id, { onStudy, api });
    await screen.findByRole("heading", { level: 1, name: /Japanese/ });
    const counts = screen.getByRole("region", { name: "Cards due today" });
    expect(within(counts).getByText("New")).toBeInTheDocument();
    expect(within(counts).getByText("Learning")).toBeInTheDocument();
    expect(within(counts).getByText("To Review")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Study Now · 1 min" }));
    await waitFor(() => {
      expect(onStudy).toHaveBeenCalledWith(deck.id);
    });
  });

  it("asks for Study's code on hover and focus of Study Now (§2.5 hold, then swap)", async () => {
    const deck = dueDeck();
    setup(deck.id);
    await screen.findByRole("heading", { level: 1, name: /Japanese/ });
    expect(screen.getByRole("button", { name: /^Study Now/ })).toHaveAttribute(
      "data-screen-intent",
      "study",
    );
  });

  it("studies with Return", async () => {
    const onStudy = vi.fn();
    const { user } = setup(dueDeck().id, { onStudy });
    await screen.findByRole("heading", { level: 1 });
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(onStudy).toHaveBeenCalledTimes(1);
    });
  });

  it("makes the deck current, then dispatches Options and Browse", async () => {
    const { user, dispatched } = setup(dueDeck().id);
    await screen.findByRole("heading", { level: 1 });
    await user.click(screen.getByRole("button", { name: "Options" }));
    await user.click(screen.getByRole("button", { name: "Browse deck" }));
    await waitFor(() => {
      expect(dispatched).toEqual(["openDeckOptions", "openBrowse"]);
    });
  });

  it("says so, and dispatches nothing, when the deck cannot be made current (Options, Browse)", async () => {
    const api: DeckApi = {
      ...commands,
      decksSetCurrent: () =>
        Promise.resolve({ status: "error", error: { kind: "Db", message: "locked" } }),
    };
    const { user, dispatched } = setup(dueDeck().id, { api });
    await screen.findByRole("heading", { level: 1 });
    await user.click(screen.getByRole("button", { name: "Options" }));
    expect((await screen.findAllByText("Couldn’t open this deck")).length).toBeGreaterThan(0);
    act(() => {
      toast.dismiss();
    });
    await waitFor(() => {
      expect(screen.queryAllByText("Couldn’t open this deck")).toHaveLength(0);
    });
    await user.click(screen.getByRole("button", { name: "Browse deck" }));
    expect((await screen.findAllByText("Couldn’t open this deck")).length).toBeGreaterThan(0);
    expect(dispatched).toEqual([]);
  });

  it("opens the Custom Study dialog from the Custom Study button (P12.02)", async () => {
    const { user, dispatched } = setup(dueDeck().id);
    await screen.findByRole("heading", { level: 1 });
    await user.click(screen.getByRole("button", { name: "Custom Study…" }));
    expect(await screen.findByRole("dialog", { name: "Custom Study" })).toBeInTheDocument();
    expect(dispatched).toEqual([]);
  });

  it("renders the description as text, never as HTML", async () => {
    const deck = dueDeck();
    if (!deck.kind.normal) throw new Error("normal deck expected");
    deck.kind.normal.description = "Hello <img src=x onerror=alert(1)> **bold**";
    deck.kind.normal.markdownDescription = true;
    setup(deck.id);
    const region = await screen.findByRole("region", { name: "Description" });
    expect(region.querySelector("img")).toBeNull();
    expect(within(region).getByText("bold").tagName).toBe("STRONG");
  });

  it("draws the 7-day forecast with a spoken summary and each day's number above its bar", async () => {
    setup(dueDeck().id);
    const chart = await screen.findByRole("img", { name: /Cards due in the next 7 days: / });
    // Seven visible day numbers, Today first (DESIGN_SYSTEM §5.2).
    expect(within(chart).getAllByText(/^\d[\d,]*$/)).toHaveLength(7);
    expect(within(chart).getByText("Today")).toBeInTheDocument();
  });

  it("shows the completion state with the next study day", async () => {
    setup(1, { api: doneApi(info()) });
    const done = await screen.findByRole("region", { name: "Done for today" });
    expect(within(done).getByText(/New cards arrive tomorrow at/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Study Now" })).not.toBeInTheDocument();
    expect(within(done).getByRole("button", { name: "Custom Study…" })).toBeInTheDocument();
  });

  it("shows learning cards with the wait core reports", async () => {
    setup(1, { api: doneApi(info({ learnRemaining: 2, secsUntilNextLearn: 600 })) });
    expect(await screen.findByText("2 cards are still learning.")).toBeInTheDocument();
    expect(screen.getByRole("timer")).toHaveTextContent("Next one in 10 minutes");
  });

  it("explains limits reached and filtered decks", async () => {
    setup(1, {
      api: doneApi(info({ reviewRemaining: true, newRemaining: true, isFilteredDeck: true })),
    });
    await screen.findByRole("region", { name: "Done for today" });
    expect(screen.getByText(/review limit is reached/)).toBeInTheDocument();
    expect(screen.getByText(/new-card limit is reached/)).toBeInTheDocument();
    // A filtered deck has no Options: the note points at Rebuild (AW-REF-b).
    expect(screen.getByText(/This is a filtered deck/)).toHaveTextContent(/Rebuild it/);
    expect(screen.getByText(/This is a filtered deck/)).not.toHaveTextContent(/Options/);
  });

  it("unburies and offers Undo", async () => {
    const unbury = vi.fn(() => ok({ output: 4, changes: {} as never, op: "unbury" as const }));
    const { user } = setup(1, {
      api: doneApi(info({ haveSchedBuried: true }), { schedulerUnburyDeck: unbury }),
    });
    await user.click(await screen.findByRole("button", { name: "Unbury cards" }));
    expect(unbury).toHaveBeenCalledWith(1, "all");
    expect((await screen.findAllByText("Unburied 4 cards")).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("shows an error with retry", async () => {
    const failing: DeckApi = {
      ...commands,
      studyDeckTree: () =>
        Promise.resolve({ status: "error", error: { kind: "Internal", message: "boom" } }),
    };
    setup(1, { api: failing });
    expect(await screen.findByText("boom")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("names where Back goes: Today or Decks, and Decks when there is nothing to go back to", async () => {
    const onBack = vi.fn();
    const first = setup(dueDeck().id, { backTo: "today", onBack });
    await screen.findByRole("heading", { level: 1 });
    await first.user.click(screen.getByRole("button", { name: "Today" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("names Decks, or just Back, after the screen Back returns to", async () => {
    const onBack = vi.fn();
    const first = setup(dueDeck().id, { backTo: "decks", onBack });
    await screen.findByRole("heading", { level: 1 });
    await first.user.click(screen.getByRole("button", { name: "Decks" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("says Back, and goes back, when it came from another screen", async () => {
    const onBack = vi.fn();
    const { user, dispatched } = setup(dueDeck().id, { backTo: "back", onBack });
    await screen.findByRole("heading", { level: 1 });
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(dispatched).toEqual([]);
  });

  it("goes to Decks from Back when it was not opened from Today or Decks", async () => {
    const { user, dispatched } = setup(dueDeck().id);
    await screen.findByRole("heading", { level: 1 });
    await user.click(screen.getByRole("button", { name: "Decks" }));
    expect(dispatched).toEqual(["goDecks"]);
  });

  it("reports a deck that no longer exists", async () => {
    setup(987654);
    expect(await screen.findByText("This deck no longer exists.")).toBeInTheDocument();
  });

  describe("empty deck (DECK-EMPTY-ADD)", () => {
    /** Zero counts everywhere; `totalCards` as core would report it for the deck's subtree. */
    const treeApi = (total: (deckId: number) => number, extra: Partial<DeckApi> = {}): DeckApi => ({
      ...commands,
      studyDeckTree: async () => {
        const r = await commands.studyDeckTree();
        if (r.status === "error") return r;
        const reshape = (n: typeof r.data): typeof r.data => ({
          ...n,
          newCount: 0,
          learnCount: 0,
          reviewCount: 0,
          totalCards: total(n.deckId),
          children: n.children.map(reshape),
        });
        return { status: "ok", data: reshape(r.data) };
      },
      studyCongratsInfo: () => ok(info()),
      ...extra,
    });

    it("says the deck is empty, offers Add cards and Import, and never says done", async () => {
      setup(1, { api: treeApi(() => 0) });
      expect(
        await screen.findByRole("heading", { name: "This deck has no cards yet" }),
      ).toBeVisible();
      expect(screen.getByText("Add cards to it, or import a deck.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Add cards" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Import…" })).toBeInTheDocument();
      expect(screen.queryByText("Done for today")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Study Now" })).not.toBeInTheDocument();
    });

    it("a freshly created deck in the mock backend shows the empty state", async () => {
      const added = await commands.decksAdd("sugoi");
      if (added.status === "error") throw new Error(added.error.message);
      const created = store.decks.find((d) => d.name === "sugoi");
      if (!created) throw new Error("deck not created");
      setup(created.id);
      expect(await screen.findByRole("button", { name: "Add cards" })).toBeInTheDocument();
      expect(screen.queryByText("Done for today")).not.toBeInTheDocument();
    });

    it("still says done for a deck that has cards but nothing due", async () => {
      setup(1, { api: treeApi(() => 12) });
      expect(await screen.findByText("Done for today")).toBeInTheDocument();
      expect(screen.queryByText("This deck has no cards yet")).not.toBeInTheDocument();
    });

    it("is not empty when its only cards are in a subdeck", async () => {
      // Core's totalCards covers the subtree, so the parent reports the subdeck's cards.
      setup(1, { api: treeApi((id) => (id === 1 ? 3 : 0)) });
      expect(await screen.findByText("Done for today")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Add cards" })).not.toBeInTheDocument();
    });

    it("Add cards makes this deck current, then opens the Add window", async () => {
      const setCurrent = vi.fn(commands.decksSetCurrent);
      const { user, dispatched } = setup(1, {
        api: treeApi(() => 0, { decksSetCurrent: setCurrent }),
      });
      await user.click(await screen.findByRole("button", { name: "Add cards" }));
      await waitFor(() => {
        expect(dispatched).toEqual(["openAdd"]);
      });
      expect(setCurrent).toHaveBeenCalledWith(1);
    });

    it("Import… opens the import flow", async () => {
      const { user, dispatched } = setup(1, { api: treeApi(() => 0) });
      await user.click(await screen.findByRole("button", { name: "Import…" }));
      expect(dispatched).toEqual(["import"]);
    });

    it("Add cards is the first tab stop of the state and Return activates it", async () => {
      const { user, dispatched } = setup(1, { api: treeApi(() => 0) });
      await screen.findByRole("button", { name: "Add cards" });
      await user.tab(); // Back to Decks
      await user.tab();
      expect(screen.getByRole("button", { name: "Add cards" })).toHaveFocus();
      await user.keyboard("{Enter}");
      await waitFor(() => {
        expect(dispatched).toEqual(["openAdd"]);
      });
    });
  });
});

describe("filtered deck and custom study (characterisation, AW-REF-b)", () => {
  const op = <T,>(output: T, name: Op) => ok({ output, changes: {} as never, op: name });

  /** The real mock backend, with a spy on the deck tree so each (re)load can be counted. */
  function trackedApi(filteredId: number | null) {
    const studyDeckTree = vi.fn(async () => {
      const r = await commands.studyDeckTree();
      if (r.status === "error") return r;
      const mark = (n: typeof r.data): typeof r.data => ({
        ...n,
        filtered: n.deckId === filteredId ? true : n.filtered,
        children: n.children.map(mark),
      });
      return { status: "ok" as const, data: mark(r.data) };
    });
    const api: DeckApi = { ...commands, studyDeckTree };
    return { api, studyDeckTree };
  }

  /** Waits for the first load, then returns how many tree fetches it took. */
  async function loaded(studyDeckTree: ReturnType<typeof vi.fn>) {
    await screen.findByRole("heading", { level: 1 });
    return studyDeckTree.mock.calls.length;
  }

  it("a filtered deck offers Rebuild, Empty, Edit filtered deck… and Browse deck, not Custom Study or Options", async () => {
    const deck = dueDeck();
    const { api } = trackedApi(deck.id);
    setup(deck.id, { api });
    await screen.findByRole("heading", { level: 1 });
    expect(screen.getByRole("button", { name: "Rebuild" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Empty" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit filtered deck…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Browse deck" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Custom Study…" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Options" })).not.toBeInTheDocument();
  });

  it("Rebuild asks core to rebuild this deck, reports core's count and reloads", async () => {
    const deck = dueDeck();
    const { api, studyDeckTree } = trackedApi(deck.id);
    const rebuild = vi.fn(() => op(7, "buildFilteredDeck"));
    const filteredApi: FilteredApi = { ...commands, schedulerFilteredRebuild: rebuild };
    const { user } = setup(deck.id, { api, filteredApi });
    const before = await loaded(studyDeckTree);
    await user.click(screen.getByRole("button", { name: "Rebuild" }));
    expect(rebuild).toHaveBeenCalledWith(deck.id);
    expect((await screen.findAllByText("Rebuilt: 7 cards")).length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(studyDeckTree.mock.calls.length).toBeGreaterThan(before);
    });
  });

  it("Empty asks core to empty this deck, offers Undo that undoes and reloads", async () => {
    const deck = dueDeck();
    const { api, studyDeckTree } = trackedApi(deck.id);
    const empty = vi.fn(() => op(null, "emptyFilteredDeck"));
    const undo = vi.fn(() => op(null, "emptyFilteredDeck"));
    const filteredApi: FilteredApi = {
      ...commands,
      schedulerFilteredEmpty: empty,
      collectionUndo: undo,
    };
    const { user } = setup(deck.id, { api, filteredApi });
    const before = await loaded(studyDeckTree);
    await user.click(screen.getByRole("button", { name: "Empty" }));
    expect(empty).toHaveBeenCalledWith(deck.id);
    expect(
      (await screen.findAllByText("Filtered deck emptied; cards returned home")).length,
    ).toBeGreaterThan(0);
    await waitFor(() => {
      expect(studyDeckTree.mock.calls.length).toBeGreaterThan(before);
    });
    const afterEmpty = studyDeckTree.mock.calls.length;
    expect(undo).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(studyDeckTree.mock.calls.length).toBeGreaterThan(afterEmpty);
    });
  });

  it("Edit filtered deck… opens the filtered-deck sheet for this deck", async () => {
    const deck = dueDeck();
    const { api } = trackedApi(deck.id);
    const get = vi.fn(commands.schedulerFilteredGet);
    const filteredApi: FilteredApi = { ...commands, schedulerFilteredGet: get };
    const { user } = setup(deck.id, { api, filteredApi });
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit filtered deck…" }));
    expect(await screen.findByRole("dialog", { name: "Edit Filtered Deck" })).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith(deck.id);
  });

  describe("Custom Study", () => {
    const customApi = (): FilteredApi => ({
      ...commands,
      schedulerCustomStudyDefaults: () =>
        ok({ extendNew: 5, extendReview: 0, availableNew: 12, availableReview: 40, tags: [] }),
      schedulerCustomStudy: () => op(null, "buildFilteredDeck"),
    });

    it("when it built a deck, dispatches studyNow (not onStudy) and does not reload", async () => {
      const { api, studyDeckTree } = trackedApi(null);
      const onStudy = vi.fn();
      const { user, dispatched } = setup(dueDeck().id, {
        api,
        filteredApi: customApi(),
        onStudy,
      });
      const before = await loaded(studyDeckTree);
      await user.click(screen.getByRole("button", { name: "Custom Study…" }));
      const dialog = await screen.findByRole("dialog", { name: "Custom Study" });
      await user.click(
        await within(dialog).findByRole("radio", { name: "Review forgotten cards" }),
      );
      await user.click(within(dialog).getByRole("button", { name: "OK" }));
      await waitFor(() => {
        expect(dispatched).toEqual(["studyNow"]);
      });
      // Today the page dispatches on the bus directly; the onStudy prop is bypassed.
      expect(onStudy).not.toHaveBeenCalled();
      expect(studyDeckTree.mock.calls.length).toBe(before);
    });

    it("when it did not build a deck, reloads the page and dispatches nothing", async () => {
      const { api, studyDeckTree } = trackedApi(null);
      const onStudy = vi.fn();
      const { user, dispatched } = setup(dueDeck().id, {
        api,
        filteredApi: customApi(),
        onStudy,
      });
      const before = await loaded(studyDeckTree);
      await user.click(screen.getByRole("button", { name: "Custom Study…" }));
      const dialog = await screen.findByRole("dialog", { name: "Custom Study" });
      expect(await within(dialog).findByText("12 new cards available")).toBeInTheDocument();
      await user.click(within(dialog).getByRole("button", { name: "OK" }));
      await waitFor(() => {
        expect(studyDeckTree.mock.calls.length).toBeGreaterThan(before);
      });
      expect(dispatched).toEqual([]);
      expect(onStudy).not.toHaveBeenCalled();
    });
  });
});

// AW-REF-b part 2: the deck's ••• (owner, 2026-12-03: "A ••• More menu (Recommended)").
describe("More actions (•••)", () => {
  const more = () => screen.getByRole("button", { name: "More actions for Japanese" });

  it("opens Statistics for this deck", async () => {
    const onOpenStats = vi.fn();
    const { user } = setup(dueDeck().id, { onOpenStats });
    await screen.findByRole("heading", { level: 1 });
    await user.click(more());
    await user.click(await screen.findByRole("menuitem", { name: "Statistics" }));
    expect(onOpenStats).toHaveBeenCalledWith(dueDeck().id);
  });

  it("edits the description in a sheet, and shows the new text when it closes", async () => {
    const { user } = setup(dueDeck().id);
    await screen.findByRole("heading", { level: 1 });
    await user.click(more());
    await user.click(await screen.findByRole("menuitem", { name: "Edit Description…" }));
    const sheet = await screen.findByRole("dialog", { name: "Edit Description" });
    const field = await within(sheet).findByRole("textbox");
    await user.clear(field);
    await user.type(field, "Words from the N4 list");
    await user.click(within(sheet).getByRole("button", { name: "Save" }));
    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    const region = await screen.findByRole("region", { name: "Description" });
    expect(region).toHaveTextContent("Words from the N4 list");
  });

  it("exports through the app's export sheet: makes the deck current, then dispatches export", async () => {
    const { user, dispatched } = setup(dueDeck().id);
    await screen.findByRole("heading", { level: 1 });
    await user.click(more());
    await user.click(await screen.findByRole("menuitem", { name: "Export…" }));
    await waitFor(() => {
      expect(dispatched).toEqual(["export"]);
    });
    expect(store.currentDeckId).toBe(dueDeck().id);
  });

  it("renames the deck in place, keeping its parent, and the title follows", async () => {
    const { user } = setup(dueDeck().id);
    await screen.findByRole("heading", { level: 1, name: "Japanese" });
    await user.click(more());
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const sheet = await screen.findByRole("dialog", { name: "Rename Deck" });
    const field = within(sheet).getByRole("textbox", { name: "Name" });
    expect(field).toHaveValue("Japanese");
    await user.clear(field);
    await user.type(field, "Nihongo");
    await user.click(within(sheet).getByRole("button", { name: "Rename" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Nihongo" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Rename Deck" })).not.toBeInTheDocument();
  });

  it("keeps the rename sheet open and says why when the rename fails", async () => {
    const api: DeckApi = {
      ...commands,
      decksRename: () =>
        Promise.resolve({ status: "error", error: { kind: "InvalidInput", message: "bad" } }),
    };
    const { user } = setup(dueDeck().id, { api });
    await screen.findByRole("heading", { level: 1 });
    await user.click(more());
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const sheet = await screen.findByRole("dialog", { name: "Rename Deck" });
    await user.type(within(sheet).getByRole("textbox", { name: "Name" }), "x");
    await user.click(within(sheet).getByRole("button", { name: "Rename" }));
    expect(await within(sheet).findByText(/Couldn’t rename the deck/)).toBeInTheDocument();
  });

  it("offers no description editor on a filtered deck", async () => {
    const deck = dueDeck();
    const api: DeckApi = {
      ...commands,
      studyDeckTree: async () => {
        const r = await commands.studyDeckTree();
        if (r.status === "error") return r;
        const mark = (n: typeof r.data): typeof r.data => ({
          ...n,
          filtered: n.deckId === deck.id ? true : n.filtered,
          children: n.children.map(mark),
        });
        return { status: "ok", data: mark(r.data) };
      },
    };
    const { user } = setup(deck.id, { api });
    await screen.findByRole("heading", { level: 1 });
    await user.click(more());
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Statistics" })).toBeInTheDocument();
    expect(within(menu).queryByRole("menuitem", { name: "Edit Description…" })).toBeNull();
  });

  it("offers the menu on an empty deck too, where renaming a new deck is common", async () => {
    const empty = store.decks.find((d) => d.name === "Default");
    if (!empty) throw new Error("no Default deck");
    setup(empty.id, {
      api: {
        ...commands,
        studyDeckTree: async () => {
          const r = await commands.studyDeckTree();
          if (r.status === "error") return r;
          const none = (n: typeof r.data): typeof r.data => ({
            ...n,
            newCount: 0,
            learnCount: 0,
            reviewCount: 0,
            totalCards: 0,
            children: n.children.map(none),
          });
          return { status: "ok", data: none(r.data) };
        },
      },
    });
    await screen.findByRole("heading", { level: 2, name: "This deck has no cards yet" });
    expect(screen.getByRole("button", { name: "More actions for Default" })).toBeInTheDocument();
  });
});

describe("More actions (•••): the review's fixes", () => {
  const more = () => screen.getByRole("button", { name: "More actions for Japanese" });

  it("opens Rename with the deck's name every time, never the text of a cancelled try", async () => {
    const { user } = setup(dueDeck().id);
    await screen.findByRole("heading", { level: 1, name: "Japanese" });
    await user.click(more());
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    let sheet = await screen.findByRole("dialog", { name: "Rename Deck" });
    await user.type(within(sheet).getByRole("textbox", { name: "Name" }), "::Kanji");
    await user.click(within(sheet).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Rename Deck" })).not.toBeInTheDocument();
    });
    await user.click(more());
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    sheet = await screen.findByRole("dialog", { name: "Rename Deck" });
    expect(within(sheet).getByRole("textbox", { name: "Name" })).toHaveValue("Japanese");
  });

  it("says so, and stops waiting, when the rename call itself fails", async () => {
    const api: DeckApi = { ...commands, decksRename: () => Promise.reject(new Error("ipc down")) };
    const { user } = setup(dueDeck().id, { api });
    await screen.findByRole("heading", { level: 1 });
    await user.click(more());
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const sheet = await screen.findByRole("dialog", { name: "Rename Deck" });
    await user.type(within(sheet).getByRole("textbox", { name: "Name" }), "x");
    await user.click(within(sheet).getByRole("button", { name: "Rename" }));
    expect(await within(sheet).findByText(/Couldn’t rename the deck/)).toBeInTheDocument();
    expect(within(sheet).getByRole("button", { name: "Rename" })).not.toHaveAttribute(
      "aria-busy",
      "true",
    );
  });

  it("asks before closing the description sheet over unsaved text, on Done and on Escape", async () => {
    const { user } = setup(dueDeck().id);
    await screen.findByRole("heading", { level: 1 });
    await user.click(more());
    await user.click(await screen.findByRole("menuitem", { name: "Edit Description…" }));
    const sheet = await screen.findByRole("dialog", { name: "Edit Description" });
    await user.type(await within(sheet).findByRole("textbox"), "draft");
    await user.click(within(sheet).getByRole("button", { name: "Done" }));
    let ask = await screen.findByRole("alertdialog", { name: "Discard your changes?" });
    await user.click(within(ask).getByRole("button", { name: "Keep Editing" }));
    expect(within(sheet).getByRole<HTMLTextAreaElement>("textbox").value).toContain("draft");
    await user.keyboard("{Escape}");
    ask = await screen.findByRole("alertdialog", { name: "Discard your changes?" });
    await user.click(within(ask).getByRole("button", { name: "Discard" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Edit Description" })).not.toBeInTheDocument();
    });
  });

  it("offers the ••• in the done state too", async () => {
    setup(1, { api: doneApi(info()) });
    const done = await screen.findByRole("region", { name: "Done for today" });
    expect(within(done).getByRole("button", { name: /^More actions for / })).toBeInTheDocument();
  });
});
