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
import { CARD_INFO_SECTIONS } from "./gallery";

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
    await screen.findByRole("button", { name: "Try Again" });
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
    expect(screen.queryByRole("button", { name: "Try Again" })).not.toBeInTheDocument();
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
    const retry = await screen.findByRole("button", { name: "Try Again" });
    fail = false;
    await user.click(retry);
    expect(await screen.findByRole("heading", { level: 1, name: "Card Info" })).toBeInTheDocument();
  });
});

// AW-READ-b1, DESIGN_SYSTEM §2.2, §2.3, §3 Tile, §5.11 "Look of these surfaces": Card Info is
// plain-language facts as `reading` rows with `ui` labels, in flat tiles 12 px apart, in the
// new type only, with one screen title in either host.
describe("Card Info in the new look", () => {
  const OLD =
    /\b(?:text-(?:large-title|title-[123]|headline|body|callout|subheadline|footnote|numeral-xl)|shadow-raised)\b/;

  function renderSheet() {
    renderThemed(
      <CommandBusContext.Provider value={createCommandBus()}>
        <CardInfoSheet open onOpenChange={vi.fn()} cardId={REVIEW_CARD} />
      </CommandBusContext.Provider>,
    );
  }

  /** Every element under `root` (itself included) whose class names an old token. */
  const oldTokens = (root: Element) =>
    [root, ...root.querySelectorAll("*")]
      .map((el) => el.getAttribute("class") ?? "")
      .filter((c) => OLD.test(c));

  it("puts each section in a flat tile, never a tile in a tile, 12 px apart", async () => {
    setup();
    await screen.findByRole("table", { name: "Review history" });
    const sections = document.querySelectorAll("section");
    expect(sections.length).toBe(4);
    for (const s of sections) {
      expect(s).toHaveAttribute("data-tile");
      expect(s.className).not.toMatch(/\bshadow-/);
    }
    expect(document.querySelectorAll("[data-tile] [data-tile]")).toHaveLength(0);
    expect(sections[0]?.parentElement).toHaveClass("gap-3");
  });

  it("sets fact values in `reading` and their labels in `ui`, as hairline rows", async () => {
    const { user } = setup();
    await screen.findByRole("table", { name: "Review history" });
    await user.click(screen.getByRole("button", { name: "Technical details" }));
    const terms = document.querySelectorAll("dt");
    expect(terms.length).toBeGreaterThan(12);
    for (const dt of terms) {
      expect(dt).toHaveClass("text-ui", "text-label-2");
      expect(dt.nextElementSibling).toHaveClass("text-reading");
    }
    for (const dl of document.querySelectorAll("dl")) {
      expect(dl).toHaveClass("divide-y", "divide-separator");
    }
  });

  it("sets the review table header in `ui` semibold label-2 and its rows in tabular `ui`", async () => {
    setup();
    const table = await screen.findByRole("table", { name: "Review history" });
    expect(table.querySelector("thead")).toHaveClass("text-ui", "font-semibold", "text-label-2");
    expect(table.querySelector("tbody")).toHaveClass("text-ui", "tabular-nums");
  });

  it("uses no old type token or resting shadow in the window host", async () => {
    const { user } = setup();
    await screen.findByRole("table", { name: "Review history" });
    await user.click(screen.getByRole("button", { name: "Technical details" }));
    expect(oldTokens(document.body)).toEqual([]);
  });

  it("uses no old type token or resting shadow in the sheet host", async () => {
    const user = userEvent.setup();
    renderSheet();
    const dialog = await screen.findByRole("dialog", { name: "Card Info" });
    await within(dialog).findByRole("table", { name: "Review history" });
    await user.click(within(dialog).getByRole("button", { name: "Technical details" }));
    expect(oldTokens(dialog)).toEqual([]);
  });

  it("the window host has one visible screen title, a window title in `section-title`", async () => {
    setup();
    await screen.findByRole("table", { name: "Review history" });
    const titles = screen.getAllByRole("heading", { name: "Card Info" });
    expect(titles).toHaveLength(1);
    expect(titles[0]).toHaveClass("text-section-title");
    expect(titles[0]).not.toHaveClass("sr-only");
  });

  it("the sheet host has one screen title: the sheet's own", async () => {
    renderSheet();
    const dialog = await screen.findByRole("dialog", { name: "Card Info" });
    await within(dialog).findByRole("table", { name: "Review history" });
    expect(within(dialog).getAllByRole("heading", { name: "Card Info" })).toHaveLength(1);
  });

  it("the loading skeleton has the tiles' radius", async () => {
    setup({ api: { statsCard: () => new Promise(() => undefined) } });
    const status = await screen.findByRole("status", { name: /loading/i });
    const bones = status.querySelectorAll(".animate-pulse");
    expect(bones.length).toBeGreaterThan(0);
    for (const b of bones) expect(b).toHaveClass("rounded-xl");
  });

  it("the gallery pictures the sheet host: an open sheet over a loaded card", async () => {
    const section = CARD_INFO_SECTIONS.find((s) => s.id === "card-info-sheet");
    expect(section?.isolated).toBe(true);
    renderThemed(<>{section?.render()}</>);
    const dialog = await screen.findByRole("dialog", { name: "Card Info" });
    await within(dialog).findByRole("table", { name: "Review history" });
    expect(within(dialog).getAllByRole("heading", { name: "Card Info" })).toHaveLength(1);
    expect(dialog.querySelectorAll("[data-tile]").length).toBeGreaterThanOrEqual(4);
  });
});

// PASS-A R2-5, R2-8, R2-14.
describe("Card Info, last pass before v1", () => {
  const pending: CardInfoApi = { statsCard: () => new Promise(() => undefined) };

  it("the window host shows its title, once, while the card loads", async () => {
    setup({ api: pending });
    const status = await screen.findByRole("status", { name: /loading/i });
    const title = screen.getByRole("heading", { level: 1, name: "Card Info" });
    // Above the placeholder tiles, as above the real ones.
    expect(title.compareDocumentPosition(status)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getAllByRole("heading")).toHaveLength(1);
  });

  it("the sheet host holds the header's place without a second title", async () => {
    setup({ api: pending, host: "sheet", onEdit: vi.fn() });
    const status = await screen.findByRole("status", { name: /loading/i });
    expect(status.previousElementSibling?.tagName).toBe("HEADER");
    expect(status.previousElementSibling?.querySelector(".animate-pulse")).not.toBeNull();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("Try Again is the error state's one filled button", async () => {
    setup({
      api: {
        statsCard: () => Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } }),
      },
    });
    expect(await screen.findByRole("button", { name: "Try Again" })).toHaveAttribute(
      "data-variant",
      "primary",
    );
  });

  it("shows the deck's path as Study does, never the raw name", async () => {
    setup();
    await screen.findByRole("table", { name: "Review history" });
    expect(term("Deck")).toBe("Japanese › Vocab N5");
    expect(screen.getByText(/ · Japanese › Vocab N5$/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("::");
  });
});
