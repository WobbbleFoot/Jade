import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { renderThemed } from "../../design/testing";
import { type CardStats, commands, type MenuAction } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { createCommandBus } from "../../platform";
import { CardInfo, type CardInfoApi } from "./CardInfo";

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
    setup();
    expect(await screen.findByRole("heading", { level: 1, name: "Card Info" })).toBeInTheDocument();
    expect(term("Retrievability")).toBe("93%");
    expect(term("Desired retention")).toBe("90%");
    expect(term("Difficulty")).toBe("51%");
    expect(term("Card ID")).toBe(String(REVIEW_CARD));
    expect(term("Lapses")).toBe("1");
    // No SM-2 ease under FSRS; the history column is difficulty instead.
    expect(screen.queryByText("Ease", { selector: "dt" })).not.toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Review history" });
    expect(within(table).getByRole("columnheader", { name: "Difficulty" })).toBeInTheDocument();
    // Newest first: 10 rows, the lapse shows "Again".
    expect(within(table).getAllByRole("row")).toHaveLength(11);
    expect(within(table).getAllByText("Again")).toHaveLength(2);
    expect(within(table).getAllByText("10 min").length).toBeGreaterThan(0);
  });

  it("draws the interval chart with a data table fallback", async () => {
    setup();
    const chart = await screen.findByRole("heading", { name: "Interval over time" });
    expect(chart).toBeInTheDocument();
    expect(screen.getAllByRole("table").length).toBeGreaterThanOrEqual(1);
  });

  it("shows position and no chart for a new card", async () => {
    setup({ cardId: NEW_CARD });
    expect(await screen.findByText("Position", { selector: "dt" })).toBeInTheDocument();
    expect(term("Interval")).toBe("New card");
    expect(term("First review")).toBe("Never");
    expect(screen.getByText("No reviews yet")).toBeInTheDocument();
    expect(screen.queryByText("Memory (FSRS)")).not.toBeInTheDocument();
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
    setup({ api });
    await screen.findByRole("heading", { level: 1 });
    expect(term("Ease")).toBe("250%");
    expect(screen.getByRole("columnheader", { name: "Ease" })).toBeInTheDocument();
  });

  it("quick actions dispatch Browse and Edit, or call the given handlers", async () => {
    const { dispatched, user } = setup();
    await user.click(await screen.findByRole("button", { name: "Browse" }));
    await user.click(screen.getByRole("button", { name: "Edit Note" }));
    expect(dispatched).toEqual(["openBrowse", "editNote"]);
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
