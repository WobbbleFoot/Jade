import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import core from "../../../../crates/testkit/fixtures/browse/core_answers.json";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { toast, ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import type { QueryClient } from "@tanstack/react-query";
import {
  commands,
  type CongratsInfo,
  type MenuAction,
  type Op,
  type OpChanges,
} from "../../ipc/bindings";
import { applyChanges, createQueryClient, IpcQueryProvider } from "../../ipc/queries";
import { changes, type MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { createCommandBus, installKeyboardShortcuts } from "../../platform";
import { enterStep, watchLateEnterMarks } from "../../test/enter-marks";
import type { FilteredApi } from "../filtered/api";
import { peekStudyScope, requestStudyScope, resetStudyScope } from "../study/scope";
import type { DeckApi } from "./api";
import { DeckOverview } from "./DeckOverview";

let store: MockStore;

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });

const info = (over: Partial<CongratsInfo> = {}): CongratsInfo => ({
  learnRemaining: 0,
  secsUntilNextLearn: 0,
  reviewRemaining: false,
  newRemaining: false,
  haveSchedBuried: false,
  haveUserBuried: false,
  isFilteredDeck: false,
  nextDayAt: Math.floor(new Date(2026, 10, 26, 4, 0).getTime() / 1000),
  nextDayWhen: "tomorrow",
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

function setup(
  deckId: number,
  props: Partial<Parameters<typeof DeckOverview>[0]> = {},
  client?: QueryClient,
) {
  const bus = createCommandBus();
  const dispatched: MenuAction[] = [];
  bus.subscribe((c) => dispatched.push(c.action));
  /** What the window itself does for Add, under the page's own handler. */
  const plainAdd = vi.fn();
  bus.register("openAdd", plainAdd);
  const user = userEvent.setup();
  const ui = (
    <CommandBusContext.Provider value={bus}>
      <DeckOverview deckId={deckId} {...props} />
      <ToastViewport label="Notifications" closeLabel="Close" />
    </CommandBusContext.Provider>
  );
  const { unmount } = renderThemed(
    client ? <IpcQueryProvider client={client}>{ui}</IpcQueryProvider> : ui,
  );
  return { bus, plainAdd, dispatched, user, unmount };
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

  /** The scroller ends at 500 px; Coming up's wrapper is drawn from `top`, 300 px tall. */
  const stubFold = (top: number) =>
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const wrapsComingUp =
        this.firstElementChild?.getAttribute("aria-labelledby") === "deck-coming-up";
      const [y, height] = this.hasAttribute("data-screen-scroller")
        ? [0, 500]
        : wrapsComingUp
          ? [top, 300]
          : [0, 0];
      return DOMRect.fromRect({ x: 0, y, width: 600, height });
    });

  it("reveals the tile after the hero when it is drawn below the fold, around its entrance step (§2.5 Scroll)", async () => {
    stubFold(560);
    setup(dueDeck().id);
    const comingUp = await screen.findByRole("region", { name: "Coming up" });
    const marked = [...document.querySelectorAll("[data-reveal]")];
    expect(marked).toHaveLength(1);
    // A wrapper, not the tile: the tile is the entrance's second step, and one element can run
    // only one of the two animations (the shorthand of the stronger rule wins).
    expect(marked[0]).toContainElement(comingUp);
    expect(marked[0]).not.toBe(comingUp);
    expect(marked[0]).not.toContainElement(screen.getByRole("heading", { level: 1 }));
    expect(document.querySelectorAll("[data-reveal][data-enter]")).toHaveLength(0);
  });

  it("does not reveal the tile after the hero when it is drawn cut by the fold: never half-faded at rest", async () => {
    stubFold(400);
    setup(dueDeck().id);
    await screen.findByRole("region", { name: "Coming up" });
    expect(document.querySelectorAll("[data-reveal]")).toHaveLength(0);
  });

  it("never gives an element already on screen an entrance mark when the data lands", async () => {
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
    // Drawn while loading, the hero must stay the same node: a remount would replay its rise.
    const hero = enterStep(1);
    expect(hero).not.toBeNull();
    const late = watchLateEnterMarks();
    act(() => {
      release();
    });
    await screen.findByRole("heading", { level: 2, name: "Coming up" });
    expect(late()).toEqual([]);
    expect(enterStep(1), "the same hero node, not a remount").toBe(hero);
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
    await user.click(screen.getByRole("button", { name: "Browse Deck" }));
    await waitFor(() => {
      expect(dispatched).toEqual(["openDeckOptions", "openBrowse"]);
    });
  });

  it("Browse Deck opens Browse on the search core writes for this deck's name (#23)", async () => {
    const onBrowse = vi.fn();
    const searchBuild = vi.fn<DeckApi["searchBuild"]>(() =>
      Promise.resolve({ status: "ok", data: core.oddDeckSearch.search }),
    );
    const { user, dispatched } = setup(dueDeck().id, {
      onBrowse,
      api: { ...commands, searchBuild },
    });
    await screen.findByRole("heading", { level: 1 });
    await user.click(screen.getByRole("button", { name: "Browse Deck" }));
    await waitFor(() => {
      expect(onBrowse).toHaveBeenCalledExactlyOnceWith(core.oddDeckSearch.search);
    });
    expect(searchBuild).toHaveBeenCalledExactlyOnceWith([{ deck: dueDeck().name }], "and");
    expect(dispatched).toEqual([]);
  });

  it("Browse Deck says so when the search can't be written, and opens nothing", async () => {
    const onBrowse = vi.fn();
    const { user } = setup(dueDeck().id, {
      onBrowse,
      api: { ...commands, searchBuild: () => Promise.reject(new Error("gone")) },
    });
    await screen.findByRole("heading", { level: 1 });
    await user.click(screen.getByRole("button", { name: "Browse Deck" }));
    expect((await screen.findAllByText("Couldn’t open this deck")).length).toBeGreaterThan(0);
    expect(onBrowse).not.toHaveBeenCalled();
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
    await user.click(screen.getByRole("button", { name: "Browse Deck" }));
    expect((await screen.findAllByText("Couldn’t open this deck")).length).toBeGreaterThan(0);
    expect(dispatched).toEqual([]);
  });

  describe("Deck Options from anywhere on the page is this deck's, not the one studied last", () => {
    it.each([
      ["a finished deck", 1, () => doneApi(info()), "Done for today"],
      ["a deck with cards due", 1004, () => commands, "Cards due today"],
    ] as const)("%s: the O key and the menu", async (_, id, apiOf, region) => {
      store.currentDeckId = 1001;
      const open = vi.spyOn(commands, "windowsOpen");
      const { bus } = setup(id, { api: apiOf() });
      const offKeys = installKeyboardShortcuts(bus, window, {
        platform: "linux",
        nativeMenu: false,
      });
      await screen.findByRole("region", { name: region });
      fireEvent.keyDown(document.body, { key: "o", code: "KeyO" });
      await waitFor(() => {
        expect(open.mock.calls).toEqual([["deckOptions", id, false]]);
      });
      act(() => {
        bus.dispatch("openDeckOptions", "menu");
      });
      await waitFor(() => {
        expect(open.mock.calls).toEqual([
          ["deckOptions", id, false],
          ["deckOptions", id, false],
        ]);
      });
      expect([store.currentDeckId, store.undo]).toEqual([1001, []]);
      offKeys();
      open.mockRestore();
    });

    // Another deck was studied last, a filtered one too: this page's own sheet opens, no window.
    it.each(["keyboard", "menu", "palette"] as const)(
      "a filtered deck: its own Edit Filtered Deck sheet (%s)",
      async (source) => {
        const made = await commands.schedulerFilteredGet(0);
        if (made.status !== "ok") throw new Error("no filtered defaults");
        const saved = await commands.schedulerFilteredSave({ ...made.data, name: "Cram" });
        if (saved.status !== "ok") throw new Error("filtered deck not saved");
        const id = saved.data.output;
        store.currentDeckId = 1001;
        const open = vi.spyOn(commands, "windowsOpen");
        const { bus } = setup(id);
        const elsewhere = vi.fn();
        // The frame's handler, which only knows the deck studied last.
        const off = bus.register("openDeckOptions", elsewhere, { fallback: true });
        await screen.findByRole("button", { name: /^Edit Filtered Deck/ });
        act(() => {
          bus.dispatch("openDeckOptions", source);
        });
        const sheet = await screen.findByRole("dialog");
        expect(await within(sheet).findByDisplayValue("Cram")).toBeInTheDocument();
        expect(elsewhere).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
        expect(store.currentDeckId).toBe(1001);
        off();
        open.mockRestore();
      },
    );
  });

  it("opening a deck's page writes nothing, and leaves Study's scope alone", async () => {
    const setCurrent = vi.fn(commands.decksSetCurrent);
    requestStudyScope("collection");
    setup(dueDeck().id, { api: { ...commands, decksSetCurrent: setCurrent } });
    await screen.findByRole("region", { name: "Cards due today" });
    expect(setCurrent).not.toHaveBeenCalled();
    expect([store.currentDeckId, store.undo]).toEqual([1, []]);
    expect(peekStudyScope()).toBe("collection");
    resetStudyScope();
  });

  it("a plain Add only suggests this deck, and writes nothing, while its page is on show", async () => {
    const open = vi.spyOn(commands, "windowsOpen");
    // A toast with Undo is up, and there is something to redo: both have to survive a plain Add.
    const toasted = await commands.decksAdd("Chemistry");
    if (toasted.status !== "ok") throw new Error("deck not added");
    await commands.decksAdd("Physics");
    await commands.collectionUndo(null, null);
    const before = [[...store.undo], [...store.redo]];
    expect(store.redo).toHaveLength(1);
    const { bus, plainAdd, unmount } = setup(1004);
    await screen.findByRole("region", { name: "Cards due today" });
    act(() => {
      bus.dispatch("openAdd", "keyboard");
    });
    await waitFor(() => {
      expect(open.mock.calls).toEqual([["add", 1004, true]]);
    });
    expect(store.currentDeckId).toBe(1);
    expect(plainAdd).not.toHaveBeenCalled();
    expect([store.undo, store.redo]).toEqual(before);
    expect((await commands.collectionUndo(null, toasted.data.undoStep)).status).toBe("ok");
    unmount();
    bus.dispatch("openAdd", "keyboard");
    expect(plainAdd).toHaveBeenCalledTimes(1);
    open.mockRestore();
  });

  it.each(["loading", "failed"])(
    "a plain Add suggests this deck while its page is %s",
    async (how) => {
      const open = vi.spyOn(commands, "windowsOpen");
      const studyDeckTree: DeckApi["studyDeckTree"] = () =>
        how === "loading"
          ? new Promise(() => undefined)
          : Promise.resolve({ status: "error", error: { kind: "Db", message: "locked" } });
      const { bus, plainAdd } = setup(1004, { api: { ...commands, studyDeckTree } });
      if (how === "failed") await screen.findByRole("button", { name: "Try Again" });
      act(() => {
        bus.dispatch("openAdd", "keyboard");
      });
      await waitFor(() => {
        expect(open.mock.calls).toEqual([["add", 1004, true]]);
      });
      expect(plainAdd).not.toHaveBeenCalled();
      open.mockRestore();
    },
  );

  it("a plain Add stays the plain one on a filtered deck's page", async () => {
    const api: DeckApi = {
      ...commands,
      studyDeckTree: async () => {
        const r = await commands.studyDeckTree();
        if (r.status === "error") return r;
        const mark = (n: typeof r.data): typeof r.data => ({
          ...n,
          filtered: n.deckId === 1004,
          children: n.children.map(mark),
        });
        return { status: "ok", data: mark(r.data) };
      },
    };
    const { bus, plainAdd } = setup(1004, { api });
    await screen.findByRole("button", { name: "Rebuild" });
    bus.dispatch("openAdd", "keyboard");
    expect(plainAdd).toHaveBeenCalledTimes(1);
    expect(store.currentDeckId).toBe(1);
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

  // DAY-FROM-CORE: Coming up's day names count from core's study day (todayDate), never from a
  // day the screen works out itself. Across a DST change the local "now minus the rollover hour"
  // lands on the wrong date, and every name after Today is off by one.
  describe("day names across a DST change (America/New_York, rollover 4 am)", () => {
    const at = (todayDate: string): DeckApi => ({
      ...commands,
      statsGraphs: async (search, days) => {
        const r = await commands.statsGraphs(search, days);
        return r.status === "ok"
          ? { status: "ok", data: { ...r.data, rolloverHour: 4, todayDate } }
          : r;
      },
    });
    const dayNames = async () => {
      const chart = await screen.findByRole("img", { name: /Cards due in the next 7 days: / });
      return [...chart.children].map((bar) => bar.lastElementChild?.textContent);
    };
    beforeEach(() => {
      vi.stubEnv("TZ", "America/New_York");
      vi.useFakeTimers({ toFake: ["Date"] });
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    });

    it("spring-forward, 04:30 EDT on Sun 10 Mar 2024: bar 1 is Monday", async () => {
      vi.setSystemTime(new Date("2024-03-10T08:30:00Z"));
      setup(dueDeck().id, { api: at("2024-03-10") });
      expect(await dayNames()).toEqual(["Today", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
    });

    it("fall-back, 03:30 EST on Sun 3 Nov 2024 (still Saturday's study day): bar 1 is Sunday", async () => {
      vi.setSystemTime(new Date("2024-11-03T08:30:00Z"));
      setup(dueDeck().id, { api: at("2024-11-02") });
      expect(await dayNames()).toEqual(["Today", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"]);
    });
  });

  it("shows the completion state with the next study day", async () => {
    setup(1, { api: doneApi(info()) });
    const done = await screen.findByRole("region", { name: "Done for today" });
    expect(within(done).getByText(/The next study day starts tomorrow at/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Study Now" })).not.toBeInTheDocument();
    expect(within(done).getByRole("button", { name: "Custom Study…" })).toBeInTheDocument();
  });

  // DAY-FROM-CORE: the word is core's (nextDayWhen); the screen applies no calendar rule. Here
  // the local clock would call 04:00 the next morning "tomorrow", and core's answer wins.
  it("says the next study day starts today when core says so", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 25, 22, 0));
    try {
      setup(1, { api: doneApi(info({ nextDayWhen: "today" })) });
      const done = await screen.findByRole("region", { name: "Done for today" });
      expect(within(done).getByText(/The next study day starts today at/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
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
    const unbury = vi.fn(() =>
      ok({ output: 4, changes: changes("cards"), op: "unbury" as const, undoStep: 1 }),
    );
    const { user } = setup(1, {
      api: doneApi(info({ haveSchedBuried: true }), { schedulerUnburyDeck: unbury }),
    });
    await user.click(await screen.findByRole("button", { name: "Unbury Cards" }));
    expect(unbury).toHaveBeenCalledWith(1, "all");
    expect((await screen.findAllByText("Unburied 4 cards")).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("offers no Undo when there was nothing to unbury (UNDO-RIGHT)", async () => {
    const { user } = setup(1, { api: doneApi(info({ haveSchedBuried: true })) });
    await user.click(await screen.findByRole("button", { name: "Unbury Cards" }));
    expect((await screen.findAllByText("Unburied 0 cards")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("shows an error with retry", async () => {
    const failing: DeckApi = {
      ...commands,
      studyDeckTree: () =>
        Promise.resolve({ status: "error", error: { kind: "Internal", message: "boom" } }),
    };
    setup(1, { api: failing });
    expect(await screen.findByText("boom")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try Again" })).toBeInTheDocument();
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
      expect(screen.getByRole("button", { name: "Add Cards" })).toBeInTheDocument();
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
      expect(await screen.findByRole("button", { name: "Add Cards" })).toBeInTheDocument();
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
      expect(screen.queryByRole("button", { name: "Add Cards" })).not.toBeInTheDocument();
    });

    it.each(["works", "fails", "never answers"])(
      "Add cards opens the Add window for this deck at once and makes it current beside it (%s)",
      async (how) => {
        const open = vi.spyOn(commands, "windowsOpen");
        const setCurrent = vi.fn<DeckApi["decksSetCurrent"]>((id) =>
          how === "works"
            ? commands.decksSetCurrent(id)
            : how === "fails"
              ? Promise.reject(new Error("locked"))
              : new Promise(() => undefined),
        );
        const { user } = setup(1004, {
          api: treeApi(() => 0, { decksSetCurrent: setCurrent }),
        });
        await user.click(await screen.findByRole("button", { name: "Add Cards" }));
        expect(open.mock.calls).toEqual([["add", 1004, false]]);
        expect(setCurrent.mock.calls).toEqual([[1004]]);
        if (how === "works")
          await waitFor(() => {
            expect(store.currentDeckId).toBe(1004);
          });
        open.mockRestore();
      },
    );

    it("Import… opens the import flow", async () => {
      const { user, dispatched } = setup(1, { api: treeApi(() => 0) });
      await user.click(await screen.findByRole("button", { name: "Import…" }));
      expect(dispatched).toEqual(["import"]);
    });

    it("Add cards is the first tab stop of the state and Return activates it", async () => {
      const open = vi.spyOn(commands, "windowsOpen");
      const { user } = setup(1, { api: treeApi(() => 0) });
      await screen.findByRole("button", { name: "Add Cards" });
      await user.tab(); // Back to Decks
      await user.tab();
      expect(screen.getByRole("button", { name: "Add Cards" })).toHaveFocus();
      await user.keyboard("{Enter}");
      await waitFor(() => {
        expect(open.mock.calls).toEqual([["add", 1, false]]);
      });
      open.mockRestore();
    });
  });
});

describe("filtered deck and custom study (characterisation, AW-REF-b)", () => {
  const op = <T,>(output: T, name: Op) =>
    ok({ output, changes: changes("cards"), op: name, undoStep: 1 });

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
    expect(screen.getByRole("button", { name: "Edit Filtered Deck…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Browse Deck" })).toBeInTheDocument();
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
    expect(undo).toHaveBeenCalledExactlyOnceWith(null, 1);
    await waitFor(() => {
      expect(studyDeckTree.mock.calls.length).toBeGreaterThan(afterEmpty);
    });
  });

  it("Empty on a deck with no cards offers no Undo: it would undo the change before (UNDO-RIGHT)", async () => {
    const deck = dueDeck();
    store.cards = store.cards.filter((c) => c.deckId !== deck.id);
    await commands.configSetJson("earlier", 1, true);
    const { api, studyDeckTree } = trackedApi(deck.id);
    const { user } = setup(deck.id, { api });
    await loaded(studyDeckTree);
    await user.click(screen.getByRole("button", { name: "Empty" }));
    expect(
      (await screen.findAllByText("Filtered deck emptied; cards returned home")).length,
    ).toBeGreaterThan(0);
    expect(store.undo).toEqual(["updateConfig"]);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("Edit filtered deck… opens the filtered-deck sheet for this deck", async () => {
    const deck = dueDeck();
    const { api } = trackedApi(deck.id);
    const get = vi.fn(commands.schedulerFilteredGet);
    const filteredApi: FilteredApi = { ...commands, schedulerFilteredGet: get };
    const { user } = setup(deck.id, { api, filteredApi });
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit Filtered Deck…" }));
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

    it("when it built a deck, studies that deck (not the page's) and does not reload", async () => {
      const { api, studyDeckTree } = trackedApi(null);
      const onStudy = vi.fn();
      const session = 7001;
      const { user, dispatched } = setup(dueDeck().id, {
        api,
        filteredApi: {
          ...customApi(),
          schedulerCustomStudy: () => {
            // Core builds the session deck and makes it the current one.
            store.currentDeckId = session;
            return op(null, "buildFilteredDeck");
          },
        },
        onStudy,
      });
      const before = await loaded(studyDeckTree);
      await user.click(screen.getByRole("button", { name: "Custom Study…" }));
      const dialog = await screen.findByRole("dialog", { name: "Custom Study" });
      await user.click(
        await within(dialog).findByRole("radio", { name: "Review forgotten cards" }),
      );
      await user.click(within(dialog).getByRole("button", { name: "Build and Study" }));
      await waitFor(() => {
        expect(onStudy).toHaveBeenCalledTimes(1);
      });
      expect(onStudy).toHaveBeenCalledWith(session);
      // `studyNow` would open Study under the page's own deck name.
      expect(dispatched).toEqual([]);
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
      await user.click(within(dialog).getByRole("button", { name: "Change Limit" }));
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

  // AW-WORK-a3 round 2: the sheet's title is the one heading; the editor adds no "Description" h2.
  it("titles the description sheet once: no repeated heading inside it", async () => {
    const { user } = setup(dueDeck().id);
    await screen.findByRole("heading", { level: 1 });
    await user.click(more());
    await user.click(await screen.findByRole("menuitem", { name: "Edit Description…" }));
    const sheet = await screen.findByRole("dialog", { name: "Edit Description" });
    await within(sheet).findByRole("textbox");
    const headings = within(sheet).getAllByRole("heading");
    expect(headings.map((h) => h.textContent)).toEqual(["Edit Description"]);
    expect(within(sheet).queryByRole("heading", { name: "Description" })).toBeNull();
    // The editor keeps its name without a visible heading, and its mode switch.
    expect(within(sheet).getByRole("region", { name: "Description" })).toBeInTheDocument();
    expect(within(sheet).getByRole("radiogroup", { name: /./ })).toBeInTheDocument();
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

  /** IMPORT-LIMITS: a deck past the limit is named with every level below its parent's row. */
  it("renames a deck shown with several levels, keeping its parent", async () => {
    const deck = dueDeck();
    const decksRename = vi.fn<typeof commands.decksRename>(() =>
      Promise.resolve({ status: "error", error: { kind: "InvalidInput", message: "stop here" } }),
    );
    const api: DeckApi = {
      ...commands,
      decksRename,
      studyDeckTree: async () => {
        const r = await commands.studyDeckTree();
        const own = r.status === "ok" && r.data.children.find((n) => n.deckId === deck.id);
        if (!own) return r;
        const parent = { ...own, deckId: 1, name: "P", children: [{ ...own, name: "B::A" }] };
        return { status: "ok", data: { ...r.data, children: [parent] } };
      },
    };
    const { user } = setup(deck.id, { api });
    await screen.findByRole("heading", { level: 1, name: "B::A" });
    await user.click(screen.getByRole("button", { name: "More actions for B::A" }));
    await user.click(await screen.findByRole("menuitem", { name: "Rename…" }));
    const sheet = await screen.findByRole("dialog", { name: "Rename Deck" });
    const field = within(sheet).getByRole("textbox", { name: "Name" });
    await user.clear(field);
    await user.type(field, "B::Z");
    await user.click(within(sheet).getByRole("button", { name: "Rename" }));
    expect(decksRename).toHaveBeenCalledWith(deck.id, "P::B::Z");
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

describe("warm return visit (SCREEN-DATA-WARM)", () => {
  const NO_CHANGES: OpChanges = {
    cards: false,
    notes: false,
    decks: false,
    tags: false,
    notetypes: false,
    config: false,
    deckConfig: false,
    studyQueues: false,
    browserTable: false,
    noteText: false,
    mtime: false,
  };

  it("shows the last title and counts on the first frame of a return visit, then refreshes", async () => {
    const client = createQueryClient();
    const deck = dueDeck();
    let calls = 0;
    const api: DeckApi = {
      ...commands,
      studyDeckTree: () => {
        calls += 1;
        return calls === 1 ? commands.studyDeckTree() : new Promise(() => undefined);
      },
    };
    const first = setup(deck.id, { api }, client);
    await screen.findByRole("region", { name: "Cards due today" });
    first.unmount();
    setup(deck.id, { api }, client);
    expect(screen.getByRole("heading", { level: 1, name: /Japanese/ })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Cards due today" })).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Loading deck" })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(calls).toBe(2);
    });
  });

  it("shows the remembered page on a revisit's first frame, and its refresh replays no rise", async () => {
    // §2.5: a revisit whose data is kept shows it on its first frame, and data landing never
    // replays a rise on a part already on screen (SCREEN-DATA-WARM on NAV-JITTER).
    const client = createQueryClient();
    const deck = dueDeck();
    let calls = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api: DeckApi = {
      ...commands,
      studyDeckTree: async () => {
        calls += 1;
        if (calls > 1) await gate;
        return commands.studyDeckTree();
      },
    };
    const first = setup(deck.id, { api }, client);
    await screen.findByRole("heading", { level: 2, name: "Coming up" });
    first.unmount();
    setup(deck.id, { api }, client);
    // The first frame: the title, Coming up and both steps, before the refresh has answered.
    expect(screen.getByRole("heading", { level: 1, name: /Japanese/ })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Coming up" })).toBeInTheDocument();
    const steps = [enterStep(1), enterStep(2)];
    expect(steps).not.toContain(null);
    expect(document.querySelectorAll("[data-enter]")).toHaveLength(2);
    const late = watchLateEnterMarks();
    // The refresh brings different data, so the screen really renders again when it lands.
    await commands.decksRename(deck.id, "Nihongo");
    act(() => {
      release();
    });
    expect(await screen.findByRole("heading", { level: 1, name: /Nihongo/ })).toBeInTheDocument();
    expect(late()).toEqual([]);
    steps.forEach((node, i) => {
      expect(enterStep(i + 1), `step ${String(i + 1)} is the same node, not a remount`).toBe(node);
    });
  });

  it("starts the fetches that do not depend on each other together", async () => {
    const base = doneApi(info());
    const log: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api: DeckApi = {
      ...base,
      studyDeckTree: async () => {
        log.push("tree");
        await gate;
        return base.studyDeckTree();
      },
      decksGet: (id) => {
        log.push("decksGet");
        return base.decksGet(id);
      },
      // Stats never answer: the congrats info must not wait for them.
      statsGraphs: () => {
        log.push("statsGraphs");
        return new Promise(() => undefined);
      },
      studyCongratsInfo: (id) => {
        log.push("congrats");
        return base.studyCongratsInfo(id);
      },
      decksSetCurrent: (id) => {
        log.push("setCurrent");
        return base.decksSetCurrent(id);
      },
    };
    setup(1, { api });
    await waitFor(() => {
      expect(log).toEqual(["tree", "decksGet"]);
    });
    release();
    await waitFor(() => {
      expect(log.slice(2).sort()).toEqual(["congrats", "statsGraphs"]);
    });
    // The read only reads.
    expect(log).not.toContain("setCurrent");
  });

  it("drops the remembered page when the deck no longer exists", async () => {
    const client = createQueryClient();
    const deck = dueDeck();
    setup(deck.id, {}, client);
    await screen.findByRole("heading", { level: 1, name: /Japanese/ });
    await commands.decksRemove([deck.id], "delete");
    await act(async () => {
      await applyChanges(client, { ...NO_CHANGES, decks: true });
    });
    expect(await screen.findByText("This deck no longer exists.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1, name: /Japanese/ })).not.toBeInTheDocument();
  });

  it("keeps the page, with no error, when a refresh fails", async () => {
    const client = createQueryClient();
    let fail = false;
    let calls = 0;
    const base = doneApi(info({ haveSchedBuried: true }), {
      schedulerUnburyDeck: () =>
        ok({ output: 4, changes: changes("cards"), op: "unbury" as const, undoStep: 1 }),
    });
    const api: DeckApi = {
      ...base,
      studyDeckTree: () => {
        calls += 1;
        return fail
          ? Promise.resolve({ status: "error", error: { kind: "Internal", message: "boom" } })
          : base.studyDeckTree();
      },
    };
    const { user } = setup(1, { api }, client);
    const unbury = await screen.findByRole("button", { name: "Unbury Cards" });
    fail = true;
    // Unburying reloads the page; that reload fails.
    await user.click(unbury);
    expect((await screen.findAllByText("Unburied 4 cards")).length).toBeGreaterThan(0);
    await waitFor(() => {
      expect(calls).toBe(2);
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.getByRole("region", { name: "Done for today" })).toBeInTheDocument();
    expect(screen.queryByText("boom")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try Again" })).not.toBeInTheDocument();
  });
});

describe("warm return visit, review round 1 (SCREEN-DATA-WARM r1)", () => {
  const NONE: OpChanges = {
    cards: false,
    notes: false,
    decks: false,
    tags: false,
    notetypes: false,
    config: false,
    deckConfig: false,
    studyQueues: false,
    browserTable: false,
    noteText: false,
    mtime: false,
  };
  const MISSING = "This deck no longer exists.";
  const REFRESH_FAILED = "Couldn’t refresh. Showing the last data.";
  /** How many times `show` put up a toast titled `title`. */
  const notices = (show: { mock: { calls: unknown[][] } }, title: string) =>
    show.mock.calls.filter(([o]) => (o as { title?: string } | undefined)?.title === title).length;

  /** The real backend, except that the deck can be hidden from the tree (deleted, then undone). */
  function hideableApi(deckId: number) {
    const state = { gone: false };
    const api: DeckApi = {
      ...commands,
      studyDeckTree: async () => {
        const r = await commands.studyDeckTree();
        if (r.status === "error" || !state.gone) return r;
        const drop = (n: typeof r.data): typeof r.data => ({
          ...n,
          children: n.children.filter((c) => c.deckId !== deckId).map(drop),
        });
        return { status: "ok", data: drop(r.data) };
      },
    };
    return { api, state };
  }

  it("never opens a revisit on the missing view a deleted-then-restored deck left behind", async () => {
    const client = createQueryClient();
    const deck = dueDeck();
    const { api, state } = hideableApi(deck.id);
    const first = setup(deck.id, { api }, client);
    await screen.findByRole("heading", { level: 1, name: /Japanese/ });
    // Deleted while its overview is open: the page says so.
    state.gone = true;
    await act(async () => {
      await applyChanges(client, { ...NONE, decks: true });
    });
    expect(await screen.findByText(MISSING)).toBeInTheDocument();
    first.unmount();
    // Undo brings it back; the next visit's first frame must not claim it is gone.
    state.gone = false;
    setup(deck.id, { api }, client);
    expect(screen.queryByText(MISSING)).not.toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 1, name: /Japanese/ })).toBeInTheDocument();
    expect(screen.queryByText(MISSING)).not.toBeInTheDocument();
  });

  it("never opens a revisit on a missing answer fetched while the page was away", async () => {
    const client = createQueryClient();
    const deck = dueDeck();
    const { api, state } = hideableApi(deck.id);
    const first = setup(deck.id, { api }, client);
    await screen.findByRole("heading", { level: 1, name: /Japanese/ });
    first.unmount();
    state.gone = true;
    await act(async () => {
      await client.refetchQueries({ type: "inactive" });
    });
    state.gone = false;
    setup(deck.id, { api }, client);
    expect(screen.queryByText(MISSING)).not.toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 1, name: /Japanese/ })).toBeInTheDocument();
  });

  /** A finished deck whose tree reads and set-current calls are counted. */
  function countedDoneApi() {
    const base = doneApi(info());
    const calls = { trees: 0 };
    /** When set, the reads name deck 1 this (a change the page shows: a positive barrier). */
    const rename: { to: string | null } = { to: null };
    const setCurrent = vi.fn(base.decksSetCurrent);
    const api: DeckApi = {
      ...base,
      decksSetCurrent: setCurrent,
      studyDeckTree: async () => {
        calls.trees += 1;
        const r = await base.studyDeckTree();
        const to = rename.to;
        if (r.status === "error" || to === null) return r;
        const named = (n: typeof r.data): typeof r.data => ({
          ...n,
          name: n.deckId === 1 ? to : n.name,
          children: n.children.map(named),
        });
        return { status: "ok", data: named(r.data) };
      },
    };
    return { api, calls, setCurrent, rename };
  }

  it("opening a finished deck's page writes nothing, nor does a refresh", async () => {
    const client = createQueryClient();
    const { api, calls, setCurrent, rename } = countedDoneApi();
    setup(1, { api }, client);
    await screen.findByRole("region", { name: "Done for today" });
    const before = calls.trees;
    // Another window's op makes the page stale: it reads again.
    rename.to = "Renamed elsewhere";
    await act(async () => {
      await applyChanges(client, { ...NONE, cards: true, studyQueues: true });
    });
    expect(calls.trees).toBeGreaterThan(before);
    // The page shows the re-read's answer: it rendered, and its effects ran.
    await screen.findByRole("heading", { level: 1, name: "Renamed elsewhere" });
    expect(setCurrent).not.toHaveBeenCalled();
    expect(store.undo).toEqual([]);
  });

  it("refreshes when settings change, since Coming up and the next day depend on them", async () => {
    const client = createQueryClient();
    const deck = dueDeck();
    const graphs = vi.fn(commands.statsGraphs);
    setup(deck.id, { api: { ...commands, statsGraphs: graphs } }, client);
    await screen.findByRole("heading", { level: 2, name: "Coming up" });
    expect(graphs).toHaveBeenCalledTimes(1);
    await act(async () => {
      await applyChanges(client, { ...NONE, config: true });
    });
    await waitFor(() => {
      expect(graphs).toHaveBeenCalledTimes(2);
    });
  });

  it("tells the user once when a refresh fails, and keeps the page", async () => {
    const client = createQueryClient();
    const deck = dueDeck();
    let fail = false;
    const api: DeckApi = {
      ...commands,
      studyDeckTree: () =>
        fail
          ? Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } })
          : commands.studyDeckTree(),
    };
    const show = vi.spyOn(toast, "show");
    setup(deck.id, { api }, client);
    await screen.findByRole("heading", { level: 1, name: /Japanese/ });
    fail = true;
    await act(async () => {
      await applyChanges(client, { ...NONE, cards: true });
    });
    expect((await screen.findAllByText(REFRESH_FAILED)).length).toBeGreaterThan(0);
    expect(notices(show, REFRESH_FAILED)).toBe(1);
    // Once per failed refresh, not on every render. A second failure toasts again: by the time it
    // has, everything the first one set off has run, and the count is exactly one more.
    await act(async () => {
      await applyChanges(client, { ...NONE, cards: true });
    });
    await waitFor(() => {
      expect(notices(show, REFRESH_FAILED)).toBeGreaterThanOrEqual(2);
    });
    expect(notices(show, REFRESH_FAILED)).toBe(2);
    expect(screen.getByRole("heading", { level: 1, name: /Japanese/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try Again" })).not.toBeInTheDocument();
  });

  it("forgets a deck's page 30 minutes after the last visit", async () => {
    const client = createQueryClient();
    const deck = dueDeck();
    const first = setup(deck.id, {}, client);
    await screen.findByRole("heading", { level: 1, name: /Japanese/ });
    const kept = () =>
      client.getQueryCache().findAll({ queryKey: ["study", "deckTree", "deck:overview"] });
    expect(kept()).toHaveLength(1);
    vi.useFakeTimers();
    try {
      first.unmount();
      vi.advanceTimersByTime(29 * 60_000);
      expect(kept()).toHaveLength(1);
      vi.advanceTimersByTime(2 * 60_000);
      expect(kept()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  describe("review round 2 (SCREEN-DATA-WARM r2)", () => {
    it("shows the error view with Try again when a kept missing answer cannot be refreshed", async () => {
      const client = createQueryClient();
      const deck = dueDeck();
      const { api: hideable, state } = hideableApi(deck.id);
      let fail = false;
      const api: DeckApi = {
        ...hideable,
        studyDeckTree: () =>
          fail
            ? Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } })
            : hideable.studyDeckTree(),
      };
      const show = vi.spyOn(toast, "show");
      const first = setup(deck.id, { api }, client);
      await screen.findByRole("heading", { level: 1, name: /Japanese/ });
      first.unmount();
      // Found missing while the page was away (a background refresh after a delete).
      state.gone = true;
      await act(async () => {
        await client.refetchQueries({ type: "inactive" });
      });
      // The revisit's own refresh fails: nothing it can trust, so the error view, not "gone".
      fail = true;
      setup(deck.id, { api }, client);
      expect(await screen.findByRole("button", { name: "Try Again" })).toBeInTheDocument();
      expect(screen.queryByText(MISSING)).not.toBeInTheDocument();
      expect(notices(show, REFRESH_FAILED)).toBe(0);
    });
  });
});
