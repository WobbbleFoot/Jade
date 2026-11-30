import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { renderThemed } from "../../design/testing";
import { type CardStats, commands, type MenuAction } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { createCommandBus } from "../../platform";
import { CardInfo, type CardInfoApi } from "./CardInfo";
import { CardInfoSheet } from "./CardInfoSheet";

/** Fixture cards: note i → card 1_790_000_000_000 + i*1000 + 1; every third one is new. */
const REVIEW_CARD = 1_790_000_001_001;
const NEW_CARD = 1_790_000_000_001;

function setup(props: Partial<Parameters<typeof CardInfo>[0]> = {}) {
  const bus = createCommandBus();
  const dispatched: MenuAction[] = [];
  bus.subscribe((c) => dispatched.push(c.action));
  renderThemed(
    <CommandBusContext.Provider value={bus}>
      <CardInfo cardId={REVIEW_CARD} locale="en" {...props} />
    </CommandBusContext.Provider>,
  );
  return { dispatched, user: userEvent.setup() };
}

const term = (name: string) => {
  const dt = screen.getByText(name, { selector: "dt" });
  return dt.nextElementSibling?.textContent;
};

beforeEach(() => {
  const store = installMockIpc("?dataset=typical");
  // A full history (10 answers with one lapse) for the review card.
  const card = store.cards.find((c) => c.id === REVIEW_CARD);
  if (card) card.reps = 10;
});
afterEach(() => {
  clearMocks();
});

describe("Card Info", () => {
  it("shows the backend's figures, FSRS memory state and the review history", async () => {
    const { user } = setup();
    expect(await screen.findByRole("heading", { level: 1, name: "Card Info" })).toBeInTheDocument();
    // Plain wording first (DESIGN_SYSTEM §1 rule 10).
    expect(term("Chance you remember it now")).toBe("93%");
    expect(term("How much you want to remember")).toBe("90%");
    expect(term("Difficulty")).toBe("Medium");
    expect(term("Times forgotten")).toBe("1");
    // The technical names and raw values wait behind "Technical details".
    expect(screen.queryByText("Retrievability (FSRS)")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Technical details" }));
    expect(term("Retrievability (FSRS)")).toBe("93%");
    expect(term("Difficulty (FSRS)")).toBe("51%");
    expect(term("Card ID")).toBe(String(REVIEW_CARD));
    // No SM-2 ease under FSRS; the history column is difficulty instead.
    expect(screen.queryByText("Ease (SM-2)", { selector: "dt" })).not.toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Review history" });
    expect(within(table).getByRole("columnheader", { name: "Difficulty" })).toBeInTheDocument();
    // Newest first: 10 rows, the lapse shows "Again".
    expect(within(table).getAllByRole("row")).toHaveLength(11);
    expect(within(table).getAllByText("Again")).toHaveLength(2);
    expect(within(table).getAllByText("10 min").length).toBeGreaterThan(0);
  });

  it("draws the interval chart with a data table fallback", async () => {
    setup();
    const chart = await screen.findByRole("heading", { name: "Time between reviews" });
    expect(chart).toBeInTheDocument();
    expect(screen.getAllByRole("table").length).toBeGreaterThanOrEqual(1);
  });

  it("shows position and no chart for a new card", async () => {
    setup({ cardId: NEW_CARD });
    expect(
      await screen.findByText("Place in the new cards", { selector: "dt" }),
    ).toBeInTheDocument();
    expect(term("Time between reviews")).toBe("New card");
    expect(term("First review")).toBe("Never");
    expect(screen.getByText("No reviews yet")).toBeInTheDocument();
    expect(screen.queryByText("How well you know it")).not.toBeInTheDocument();
  });

  it("shows SM-2 ease when the card has no memory state", async () => {
    const api: CardInfoApi = {
      statsCard: async (id) => {
        const r = await commands.statsCard(id);
        if (r.status !== "ok") return r;
        const data: CardStats = { ...r.data, memoryState: null, retrievability: null, ease: 2500 };
        return { status: "ok", data };
      },
    };
    const { user } = setup({ api });
    await screen.findByRole("heading", { level: 1 });
    expect(term("Difficulty")).toBe("Medium");
    await user.click(screen.getByRole("button", { name: "Technical details" }));
    expect(term("Ease (SM-2)")).toBe("250%");
    expect(screen.getByRole("columnheader", { name: "Ease" })).toBeInTheDocument();
  });

  // EDITNOTE-OUTSIDE-STUDY (owner-approved change of the former "dispatch Browse and Edit" test),
  // CARDINFO-BROWSE (A-CARDINFO-BROWSE-TEST): Edit calls the host's `onEdit`, Browse the host's
  // `onBrowse`. Neither dispatches on the bus: the bus has no payload for a search.
  it("Browse calls onBrowse with the card id; Edit calls onEdit with the note id", async () => {
    const onBrowse = vi.fn();
    const onEdit = vi.fn();
    const { dispatched, user } = setup({ onBrowse, onEdit });
    await user.click(await screen.findByRole("button", { name: "Browse" }));
    await user.click(screen.getByRole("button", { name: "Edit Note" }));
    expect(onBrowse).toHaveBeenCalledWith(REVIEW_CARD);
    expect(onEdit).toHaveBeenCalledWith(REVIEW_CARD - 1);
    expect(dispatched).toEqual([]);
  });

  it("with no onEdit there is no Edit button and no editNote dispatch", async () => {
    const { dispatched, user } = setup({ onBrowse: vi.fn() });
    await user.click(await screen.findByRole("button", { name: "Browse" }));
    expect(screen.queryByRole("button", { name: "Edit Note" })).not.toBeInTheDocument();
    expect(dispatched).not.toContain("editNote");
  });

  // CARDINFO-BROWSE: Browse shows only where the host can open a search.
  it("with no onBrowse there is no Browse button and nothing is dispatched", async () => {
    const { dispatched } = setup({ onEdit: vi.fn() });
    expect(await screen.findByRole("button", { name: "Edit Note" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Browse" })).not.toBeInTheDocument();
    expect(dispatched).toEqual([]);
  });

  it("with neither handler there is no Actions group", async () => {
    setup();
    await screen.findByRole("heading", { level: 1, name: "Card Info" });
    expect(screen.queryByRole("group", { name: "Card actions" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Browse" })).not.toBeInTheDocument();
  });

  it("the no-card state has no Browse", () => {
    setup({ cardId: null, onBrowse: vi.fn(), onEdit: vi.fn() });
    expect(screen.getByText("No card selected")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Browse" })).not.toBeInTheDocument();
  });

  it("the loading and error states have no Browse", async () => {
    const onBrowse = vi.fn();
    const failing: CardInfoApi = {
      statsCard: () => Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } }),
    };
    setup({ api: failing, onBrowse });
    expect(screen.queryByRole("button", { name: "Browse" })).not.toBeInTheDocument();
    await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByRole("button", { name: "Browse" })).not.toBeInTheDocument();
  });

  it("passes the card and note ids to handlers", async () => {
    const onBrowse = vi.fn();
    const onEdit = vi.fn();
    const { user } = setup({ onBrowse, onEdit });
    await user.click(await screen.findByRole("button", { name: "Browse" }));
    await user.click(screen.getByRole("button", { name: "Edit Note" }));
    expect(onBrowse).toHaveBeenCalledWith(REVIEW_CARD);
    expect(onEdit).toHaveBeenCalledWith(REVIEW_CARD - 1);
  });

  it("CardInfoSheet is a titled dialog around Card Info and closes through onOpenChange", async () => {
    const onOpenChange = vi.fn();
    const bus = createCommandBus();
    const user = userEvent.setup();
    renderThemed(
      <CommandBusContext.Provider value={bus}>
        <CardInfoSheet open onOpenChange={onOpenChange} cardId={REVIEW_CARD} />
      </CommandBusContext.Provider>,
    );
    const dialog = await screen.findByRole("dialog", { name: "Card Info" });
    expect(
      await within(dialog).findByRole("table", { name: "Review history" }),
    ).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows the no-card state", () => {
    setup({ cardId: null });
    expect(screen.getByText("No card selected")).toBeInTheDocument();
  });

  it("explains a deleted card, and retries other errors", async () => {
    setup({ cardId: 42 });
    expect(await screen.findByText(/no longer exists/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("retries after a failure", async () => {
    let fail = true;
    const api: CardInfoApi = {
      statsCard: (id) =>
        fail
          ? Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } })
          : commands.statsCard(id),
    };
    const { user } = setup({ api });
    const retry = await screen.findByRole("button", { name: "Try again" });
    fail = false;
    await user.click(retry);
    expect(await screen.findByRole("heading", { level: 1, name: "Card Info" })).toBeInTheDocument();
  });
});
