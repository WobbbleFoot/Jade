import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { toast, ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import { commands, type CongratsInfo, type MenuAction } from "../../ipc/bindings";
import type { MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { createCommandBus } from "../../platform";
import type { DeckApi } from "./api";
import { DeckOverview } from "./DeckOverview";

let store: MockStore;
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
  it("shows the counts from the backend and studies with Study Now", async () => {
    const deck = dueDeck();
    const onStudy = vi.fn();
    const { user } = setup(deck.id, { onStudy });
    await screen.findByRole("heading", { level: 1, name: /Japanese/ });
    const counts = screen.getByRole("region", { name: "Cards due today" });
    expect(within(counts).getByText("New")).toBeInTheDocument();
    expect(within(counts).getByText("Learning")).toBeInTheDocument();
    expect(within(counts).getByText("To Review")).toBeInTheDocument();
    await user.click(within(counts).getByRole("button", { name: "Study Now" }));
    await waitFor(() => {
      expect(onStudy).toHaveBeenCalledWith(deck.id);
    });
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

  it("draws the 7-day forecast with a spoken summary", async () => {
    setup(dueDeck().id);
    expect(
      await screen.findByRole("img", { name: /Cards due in the next 7 days: / }),
    ).toBeInTheDocument();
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
    expect(screen.getByText(/This is a filtered deck/)).toBeInTheDocument();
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

  it("reports a deck that no longer exists", async () => {
    setup(987654);
    expect(await screen.findByText("This deck no longer exists.")).toBeInTheDocument();
  });
});
