/**
 * Today (DESIGN_SYSTEM §5.1, AW-REF-a): the hero tile, one tile per top-level deck with cards
 * due (at most eight), the line about the rest and its link to Decks. The deck tree and its
 * management moved to the Decks page (`decks.test.tsx`).
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { toast, ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import { commands, type DeckTreeNodeWithCounts, type MenuAction } from "../../ipc/bindings";
import type { MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { createCommandBus } from "../../platform";
import { peekStudyScope } from "../study/scope";
import type { HomeApi } from "./api";
import { TodayScreen } from "./TodayScreen";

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
const morning = () => new Date(2026, 10, 25, 9, 0);

function setup(props: Parameters<typeof TodayScreen>[0] = {}) {
  const bus = createCommandBus();
  const dispatched: MenuAction[] = [];
  bus.subscribe((c) => dispatched.push(c.action));
  const user = userEvent.setup();
  renderThemed(
    <CommandBusContext.Provider value={bus}>
      <TodayScreen now={morning} {...props} />
      <ToastViewport label="Notifications" closeLabel="Close" />
    </CommandBusContext.Provider>,
  );
  return { bus, dispatched, user };
}

/** The deck tiles, once loaded. */
const tiles = () => screen.findByRole("list", { name: "Decks with cards due" });
const tile = (name: string) => screen.getByRole("article", { name });

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const deck = (deckId: number, name: string, counts: [number, number, number]) =>
  ({
    deckId,
    name,
    level: 1,
    collapsed: false,
    filtered: false,
    newCount: counts[0],
    learnCount: counts[1],
    reviewCount: counts[2],
    estimatedSecs: null,
    totalCards: 0,
    children: [],
  }) satisfies DeckTreeNodeWithCounts;
const rootOf = (children: DeckTreeNodeWithCounts[]) => ({
  ...deck(0, "", [1, 0, 0]),
  children,
});
/** The mock's stats with today's answer count set. */
const answeredToday =
  (answerCount: number): HomeApi["statsGraphs"] =>
  async (search, days) => {
    const r = await commands.statsGraphs(search, days);
    return r.status === "ok"
      ? { status: "ok", data: { ...r.data, today: { ...r.data.today, answerCount } } }
      : r;
  };
/** The hero ring's centre (number and word). */
const ringCentre = () => {
  const centre = screen
    .getByRole("progressbar", { name: "Today’s progress" })
    .parentElement?.querySelector("[data-ring-centre]");
  if (!centre) throw new Error("no ring centre");
  return centre;
};

beforeEach(() => {
  store = installMockIpc("?dataset=typical");
});
afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

describe("Today screen", () => {
  /**
   * The rise of a forward screen change (§2.5): marks 1, 2 and 3, once each. A part drawn while
   * loading (the hero) carries its mark from the first render, so it never gains one later.
   */
  const enterMarks = () =>
    [...document.querySelectorAll("[data-enter]")]
      .map((el) => el.getAttribute("data-enter"))
      .sort();

  it("marks its three entrance steps once each when loaded, the hero's from the first render", async () => {
    setup();
    expect(enterMarks()).toEqual(["1"]);
    await tiles();
    expect(enterMarks()).toEqual(["1", "2", "3"]);
    expect(document.querySelector('[data-enter="1"]')).toContainElement(
      screen.getByRole("heading", { level: 1 }),
    );
    expect(document.querySelector('[data-enter="3"]')).toBe(
      screen.getByRole("list", { name: "Decks with cards due" }),
    );
  });

  it("reveals bug: never gives an element already on screen an entrance mark when the data lands", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api: HomeApi = {
      ...commands,
      studyDeckTree: async () => {
        await gate;
        return commands.studyDeckTree();
      },
    };
    setup({ api });
    const late = watchLateEnterMarks();
    act(() => {
      release();
    });
    await tiles();
    expect(late()).toEqual([]);
  });

  it("greets in the hero tile with the ring, one sentence and Study All", async () => {
    setup();
    expect(screen.getByRole("heading", { level: 1, name: "Good morning" })).toBeInTheDocument();
    await tiles();
    const hero = screen.getByRole("region", { name: "Today’s summary" });
    expect(within(hero).getByText(/cards? (is|are) waiting\./)).toBeInTheDocument();
    // A-P11.01: the main button studies the whole collection.
    expect(within(hero).getByRole("button", { name: "Study All" })).toBeInTheDocument();
    // §2.5: hover or focus preloads Study's code before the click.
    expect(within(hero).getByRole("button", { name: "Study All" })).toHaveAttribute(
      "data-screen-intent",
      "study",
    );
    expect(within(hero).getByRole("progressbar", { name: "Today’s progress" })).toBeVisible();
  });

  it('shows today\'s answers in the ring as "N studied", never as a total (owner, 2026-12-02)', async () => {
    setup({ api: { ...commands, statsGraphs: answeredToday(25) } });
    await tiles();
    const ring = screen.getByRole("progressbar", { name: "Today’s progress" });
    expect(ring).toHaveAttribute("aria-valuenow", "25");
    expect(ring).toHaveAttribute("aria-valuetext", "25 answers today");
    expect(ringCentre()).toHaveTextContent(/^25\s*studied$/);
  });

  it("shows a tile for each top-level deck with cards due, with spoken counts and Study", async () => {
    setup();
    const list = await tiles();
    const names = within(list)
      .getAllByRole("article")
      .map((a) => a.getAttribute("aria-label"));
    expect(names).toEqual(["Biology", "Japanese", "Spanish"]);
    const japanese = tile("Japanese");
    expect(within(japanese).getByText(/new, \d+ learning, \d+ to review/)).toBeInTheDocument();
    expect(within(japanese).getByRole("button", { name: "Study Japanese" })).toBeVisible();
    // Subdecks are named on one line.
    expect(within(tile("Biology")).getByText("Cells")).toBeInTheDocument();
    // Nothing is due in Default: no tile, but the line under the tiles counts it.
    expect(screen.queryByRole("article", { name: "Default" })).not.toBeInTheDocument();
    expect(screen.getByText("1 deck has nothing due today.")).toBeInTheDocument();
  });

  it("opens a deck from its name", async () => {
    const onOpenDeck = vi.fn();
    const { user } = setup({ onOpenDeck });
    await tiles();
    await user.click(within(tile("Biology")).getByRole("button", { name: /^Biology/ }));
    expect(onOpenDeck).toHaveBeenLastCalledWith(1005);
  });

  it("studies a deck from its tile: makes it current, then dispatches studyNow", async () => {
    const { user, dispatched } = setup();
    await tiles();
    await user.click(screen.getByRole("button", { name: "Study Spanish" }));
    await waitFor(() => {
      expect(dispatched).toContain("studyNow");
    });
    expect(store.currentDeckId).toBe(1004);
  });

  it("Study All studies the whole collection through the collection scope (A-P11.01)", async () => {
    store.currentDeckId = 1002;
    const onStudy = vi.fn();
    const { user } = setup({ onStudy });
    await tiles();
    await user.click(screen.getByRole("button", { name: "Study All" }));
    expect(onStudy).toHaveBeenCalledWith(null);
    expect(peekStudyScope()).toBe("collection");
    // The current deck is not touched, and a deck's Study goes back to the current-deck scope.
    expect(store.currentDeckId).toBe(1002);
    await user.click(screen.getByRole("button", { name: "Study Spanish" }));
    await waitFor(() => {
      expect(onStudy).toHaveBeenCalledWith(1004);
    });
    expect(peekStudyScope()).toBe("currentDeck");
  });

  it("shows at most eight tiles and says how many more have cards due", async () => {
    const many = Array.from({ length: 11 }, (_, i) => deck(10 + i, `Deck ${String(i)}`, [1, 0, 0]));
    const api: HomeApi = {
      ...commands,
      studyDeckTree: () => ok(rootOf([...many, deck(99, "Quiet", [0, 0, 0])])),
    };
    setup({ api });
    const list = await tiles();
    expect(within(list).getAllByRole("article")).toHaveLength(8);
    expect(screen.getByText("3 more decks have cards due.")).toBeInTheDocument();
    expect(screen.getByText("1 deck has nothing due today.")).toBeInTheDocument();
    // The lead counts core's total on the root (1 here, singular), not the tiles.
    expect(screen.getByRole("region", { name: "Today’s summary" })).toHaveTextContent(
      /(^|\D)1 card is waiting\./,
    );
  });

  it("groups large counts by the locale in the lead and on the tiles", async () => {
    const big = { ...deck(5, "Spanish", [0, 0, 18_204]), children: [] };
    const api: HomeApi = {
      ...commands,
      studyDeckTree: () => ok({ ...rootOf([big]), newCount: 0, reviewCount: 18_204 }),
    };
    setup({ api });
    await tiles();
    expect(screen.getByRole("region", { name: "Today’s summary" })).toHaveTextContent(
      "18,204 cards are waiting.",
    );
    expect(within(tile("Spanish")).getByText("18,204")).toBeInTheDocument();
  });

  it("links to the Decks page for the whole tree", async () => {
    const { user, dispatched } = setup();
    await tiles();
    // No count in the link (A-HOME-DECKS-LINK): the Decks page leads with it (decks.test).
    await user.click(screen.getByRole("button", { name: "All decks" }));
    expect(dispatched).toEqual(["goDecks"]);
  });

  it("shows the streak as a fact, and nothing at all without one", async () => {
    setup({ api: { ...commands, statsStudyStreak: () => ok({ days: 12 }) } });
    await tiles();
    const hero = screen.getByRole("region", { name: "Today’s summary" });
    expect(within(hero).getByText("day streak").closest("p")).toHaveTextContent(
      /^12\s*day streak$/,
    );
  });

  it("hides the streak line when core reports 0 days", async () => {
    setup({ api: { ...commands, statsStudyStreak: () => ok({ days: 0 }) } });
    await tiles();
    expect(screen.queryByText("day streak")).not.toBeInTheDocument();
  });

  it("says everything is studied, with no Study All, when nothing is due", async () => {
    const api: HomeApi = {
      ...commands,
      studyDeckTree: () => ok({ ...rootOf([deck(5, "Spanish", [0, 0, 0])]), newCount: 0 }),
      statsGraphs: answeredToday(6),
    };
    setup({ api });
    expect(await screen.findByText("Everything due is studied.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Study All" })).not.toBeInTheDocument();
  });

  it("says nothing is due, with an empty ring and no Study All, when nothing was due or studied", async () => {
    const api: HomeApi = {
      ...commands,
      studyDeckTree: () => ok({ ...rootOf([deck(5, "Spanish", [0, 0, 0])]), newCount: 0 }),
      statsGraphs: answeredToday(0),
    };
    setup({ api });
    expect(await screen.findByText("Nothing is due today.")).toBeInTheDocument();
    expect(screen.queryByText("Everything due is studied.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Study All" })).not.toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Today’s progress" })).toHaveAttribute(
      "aria-valuenow",
      "0",
    );
    // Never "0 of 1" (the AW-REF-a review).
    expect(ringCentre()).toHaveTextContent(/^0\s*studied$/);
  });

  it("keeps the done sentence and leaves the ring out when today's stats fail to load", async () => {
    const api: HomeApi = {
      ...commands,
      studyDeckTree: () => ok({ ...rootOf([deck(5, "Spanish", [0, 0, 0])]), newCount: 0 }),
      statsGraphs: () => Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } }),
    };
    setup({ api });
    expect(await screen.findByText("Everything due is studied.")).toBeInTheDocument();
    expect(screen.queryByText("Nothing is due today.")).not.toBeInTheDocument();
    expect(screen.queryByRole("progressbar", { name: "Today’s progress" })).not.toBeInTheDocument();
  });

  it("shows the day, not the welcome, when Default holds cards with nothing due", async () => {
    const holding = { ...deck(1, "Default", [0, 0, 0]), totalCards: 12 };
    const api: HomeApi = {
      ...commands,
      studyDeckTree: () => ok({ ...rootOf([holding]), newCount: 0 }),
      statsGraphs: answeredToday(0),
    };
    setup({ api });
    expect(await screen.findByText("Nothing is due today.")).toBeInTheDocument();
    expect(
      screen.queryByText("Start by importing a deck or creating your first one"),
    ).not.toBeInTheDocument();
  });

  it("creates a deck from ⌘⇧N (newDeck) and nests with ::", async () => {
    const { user, bus } = setup();
    await tiles();
    act(() => {
      bus.dispatch("newDeck", "keyboard");
    });
    const field = await screen.findByRole("textbox", { name: "Name" });
    await user.type(field, "Spanish::Verbs{Enter}");
    await screen.findAllByText("Created “Spanish::Verbs”");
    expect(store.decks.some((d) => d.name === "Spanish::Verbs")).toBe(true);
  });

  it("New Deck beside the Decks heading opens the dialog", async () => {
    const { user } = setup();
    await tiles();
    await user.click(screen.getByRole("button", { name: "New Deck" }));
    expect(await screen.findByRole("textbox", { name: "Name" })).toBeInTheDocument();
  });

  it("shows the welcome state for an empty collection", async () => {
    clearMocks();
    installMockIpc("?dataset=empty");
    const { user, dispatched } = setup();
    expect(
      await screen.findByText("Start by importing a deck or creating your first one"),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Import…" }));
    await user.click(screen.getByRole("button", { name: "Try a Sample Deck" }));
    expect(dispatched).toEqual(["import", "showOnboarding"]);
  });

  it("shows an error with retry", async () => {
    let fail = true;
    const api: HomeApi = {
      ...commands,
      studyDeckTree: () =>
        fail
          ? Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } })
          : commands.studyDeckTree(),
    };
    const { user } = setup({ api });
    expect(await screen.findByText("Couldn’t load your decks")).toBeInTheDocument();
    const title = screen.getByRole("heading", { level: 1 });
    // A second failure: the title stays where it is, and the button says it is working.
    let answer: (v: Awaited<ReturnType<HomeApi["studyDeckTree"]>>) => void = () => undefined;
    api.studyDeckTree = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("button", { name: "Try again" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("heading", { level: 1 })).toBe(title);
    expect(screen.getByText("Couldn’t load your decks")).toBeInTheDocument();
    await act(async () => {
      answer({ status: "error", error: { kind: "Db", message: "x" } });
      await Promise.resolve();
    });
    expect(screen.getByRole("heading", { level: 1 })).toBe(title);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Try again" })).not.toHaveAttribute("aria-busy");
    });
    // Then it loads.
    api.studyDeckTree = () => commands.studyDeckTree();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await tiles();
  });
});
