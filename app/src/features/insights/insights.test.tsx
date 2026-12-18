import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks } from "@tauri-apps/api/mocks";
import type { ReactElement } from "react";
import { renderThemed } from "../../design/testing";
import { mockCommands } from "../../ipc/bindings";
import { fail } from "../../ipc/mock/base";
import { applyChanges, createQueryClient, IpcQueryProvider } from "../../ipc/queries";
import type { InsightsNode, InsightsPeriod, InsightsTree, OpChanges } from "../../ipc/bindings";
import { worstCaseInsightsTree } from "../../ipc/mock/scenarios/stats";
import { errorSentence } from "../../i18n/errors";
import { COLUMNS } from "./columns";
import { Dashboard } from "./Dashboard";
import { InsightsScreen } from "./InsightsScreen";

const node = (deckId: number, name: string, depth: number, parentId: number | null) =>
  ({
    deckId,
    name,
    fullName: name,
    parentId,
    depth,
    cardCount: 120,
    retention: {
      current: 0.93,
      previous: 0.91,
      deltaPp: 2,
      target: 0.9,
      targetIsMixed: false,
      reviewsCurrent: 100,
      reviewsPrevious: 90,
    },
    mastery: 0.5,
    dueToday: 12,
    overdue: 3,
    forecast7: 40,
    estMinutesToday: null,
    avgSecs: 7.6,
    timeTodayMs: 600_000,
    timeTotalMs: 7_200_000,
    activeDays: 5,
    activeDaysPrevious: 4,
  }) satisfies InsightsNode;

const NODES = [
  node(1, "Languages", 0, null),
  node(2, "Spanish", 1, 1),
  node(3, "Grammar", 1, 1),
  node(4, "Verbs", 2, 3),
  node(5, "Anatomy", 0, null),
];

const tree = (nodes: InsightsNode[], period: InsightsPeriod = "week"): InsightsTree => ({
  period,
  fsrsEnabled: false,
  masteryMethod: "maturity",
  nodes,
});

function fakeApi(make: (period: InsightsPeriod) => InsightsTree = (p) => tree(NODES, p)) {
  const periods: InsightsPeriod[] = [];
  mockCommands({
    statsInsightsTree: ({ period }) => {
      periods.push(period);
      return make(period);
    },
  });
  return { periods };
}

afterEach(() => {
  clearMocks();
});

/** Renders inside the query provider the app frame supplies, with a fresh cache per test. */
function renderScreen(ui: ReactElement = <InsightsScreen />) {
  const client = createQueryClient();
  return {
    client,
    ...renderThemed(<IpcQueryProvider client={client}>{ui}</IpcQueryProvider>),
  };
}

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

const rowNames = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((r) => within(r).getByRole("button", { name: /^Open Insights for/ }).textContent);

describe("Insights Dashboard", () => {
  it("shows top-level decks collapsed; the chevron and the row are separate targets", async () => {
    fakeApi();
    renderScreen();
    await screen.findByRole("treegrid", { name: "Deck Insights" });
    expect(rowNames()).toEqual(["Languages", "Anatomy"]);

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Expand Languages" }));
    expect(rowNames()).toEqual(["Languages", "Spanish", "Grammar", "Anatomy"]);
    // Expanding did not open the deck.
    expect(screen.getByRole("treegrid")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Collapse Languages" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Collapse Languages" }));
    expect(rowNames()).toEqual(["Languages", "Anatomy"]);
  });

  it("opens the deck sub-view from the row and Back restores expansion and scroll", async () => {
    fakeApi();
    renderScreen();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Expand Languages" }));
    const grid = screen.getByRole("treegrid");
    grid.scrollTop = 120;
    fireEvent.scroll(grid);

    await user.click(screen.getByRole("button", { name: "Open Insights for Spanish" }));
    expect(screen.getByRole("heading", { level: 1, name: "Spanish" })).toBeInTheDocument();
    expect(screen.queryByRole("treegrid")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Back" }));
    const back = await screen.findByRole("treegrid");
    expect(rowNames()).toEqual(["Languages", "Spanish", "Grammar", "Anatomy"]);
    expect(back.scrollTop).toBe(120);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Open Insights for Spanish" })).toHaveFocus();
    });
  });

  it("keeps the period (default week) across the deck view and does not persist it", async () => {
    const { periods } = fakeApi();
    renderScreen();
    const user = userEvent.setup();
    await screen.findByRole("treegrid");
    expect(screen.getByRole("radio", { name: "This week" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "This month" }));
    await waitFor(() => {
      expect(periods).toEqual(["week", "month"]);
    });
    await user.click(await screen.findByRole("button", { name: "Open Insights for Anatomy" }));
    expect(screen.getByRole("radio", { name: "This month" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByRole("treegrid");
    expect(screen.getByRole("radio", { name: "This month" })).toBeChecked();
    expect(localStorage.length).toBe(0);
  });

  it("is keyboard operable: arrows move, Right/Left expand and collapse, Enter opens", async () => {
    fakeApi();
    renderScreen();
    const user = userEvent.setup();
    const first = await screen.findByRole("button", { name: "Open Insights for Languages" });
    first.focus();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("button", { name: "Collapse Languages" })).toBeInTheDocument();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: "Open Insights for Spanish" })).toHaveFocus();
    await user.keyboard("{ArrowUp}{ArrowLeft}");
    expect(screen.getByRole("button", { name: "Expand Languages" })).toBeInTheDocument();
    await user.keyboard("{End}");
    expect(screen.getByRole("button", { name: "Open Insights for Anatomy" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("heading", { level: 1, name: "Anatomy" })).toBeInTheDocument();
  });

  it("keeps exactly one tab stop per kind in the grid (roving tabindex)", async () => {
    fakeApi();
    renderScreen();
    await screen.findByRole("treegrid");
    const stops = screen
      .getAllByRole("button")
      .filter((b) => b.getAttribute("tabindex") === "0" && b.closest("[role=row]"));
    // The active row's open button and its chevron.
    expect(stops.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Expand Languages",
      "Open Insights for Languages",
    ]);
  });

  it("lists columns in plan order and drops them in plan order", async () => {
    fakeApi();
    renderScreen();
    await screen.findByRole("treegrid");
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers.slice(0, 4)).toEqual([
      "Deck",
      "How often you remember",
      "Well-known cards",
      "Due today",
    ]);
    expect(COLUMNS.map((c) => c.id)).toEqual([
      "retention",
      "mastery",
      "due",
      "avg",
      "timeToday",
      "timeTotal",
      "activeDays",
    ]);
    const drops = COLUMNS.filter((c) => c.dropsBelowRem !== null)
      .sort((a, b) => (b.dropsBelowRem ?? 0) - (a.dropsBelowRem ?? 0))
      .map((c) => c.id);
    expect(drops).toEqual(["timeTotal", "activeDays", "avg", "mastery"]);
    // The first data columns never carry a hide class.
    for (const id of ["retention", "due", "timeToday"]) {
      expect(COLUMNS.find((c) => c.id === id)?.className).not.toContain("hidden");
    }
    expect(
      screen.getByRole("button", { name: "About how often you remember" }),
    ).toBeInTheDocument();
  });

  it.each([
    ["fsrs", "Remembered now"],
    ["maturity", "Well-known cards"],
  ] as const)("labels the mastery column for %s", async (method, header) => {
    fakeApi((p) => ({ ...tree(NODES, p), masteryMethod: method }));
    renderScreen();
    await screen.findByRole("treegrid");
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).toContain(header);
    expect(headers).not.toContain(
      header === "Remembered now" ? "Well-known cards" : "Remembered now",
    );
  });

  it("formats a row from the figures core returned", async () => {
    fakeApi();
    renderScreen();
    const row = (await screen.findAllByRole("row"))[1];
    if (!row) throw new Error("no data row");
    const r = within(row);
    expect(r.getByText("93%")).toBeInTheDocument();
    expect(r.getByText("Above target")).toBeInTheDocument();
    expect(r.getByText("3 overdue")).toBeInTheDocument();
    expect(r.getByText("Next 7 days: 40")).toBeInTheDocument();
    expect(r.getByText("7.6 s")).toBeInTheDocument();
    expect(r.getByText("10 min")).toBeInTheDocument();
    expect(r.getByText("2 h 0 min")).toBeInTheDocument();
    expect(r.getByText("5 of 7 days")).toBeInTheDocument();
  });
});

describe("Insights Dashboard states", () => {
  it("loading: skeleton rows in a busy status", () => {
    mockCommands({ statsInsightsTree: () => new Promise(() => undefined) });
    renderScreen();
    expect(screen.getByRole("status", { name: "Loading Insights…" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
  });

  it("empty: the plain text", async () => {
    fakeApi((p) =>
      tree(
        NODES.map((n) => ({ ...n, cardCount: 0 })),
        p,
      ),
    );
    renderScreen();
    expect(
      await screen.findByText("No cards yet. Study some cards and your Insights will appear here."),
    ).toBeInTheDocument();
  });

  it("error: the plain sentence, raw message under Details, and a Try again that works", async () => {
    let failing = true;
    mockCommands({
      statsInsightsTree: ({ period }) => {
        if (failing) fail("Db", "boom: SQLITE_BUSY");
        return tree(NODES, period);
      },
    });
    renderScreen();
    const user = userEvent.setup();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(errorSentence("Db"));
    expect(alert).toHaveTextContent("boom: SQLITE_BUSY");
    expect(within(alert).getByText("Details")).toBeInTheDocument();
    failing = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("treegrid")).toBeInTheDocument();
  });

  it("a rejected command is an error too", async () => {
    mockCommands({
      statsInsightsTree: () => {
        throw new Error("offline");
      },
    });
    renderScreen();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("a card change refetches the tree (the stats prefix is invalidated)", async () => {
    const { periods } = fakeApi();
    const { client } = renderScreen();
    await screen.findByRole("treegrid");
    expect(periods).toEqual(["week"]);
    await act(async () => {
      await applyChanges(client, { ...NO_CHANGES, cards: true });
    });
    await waitFor(() => {
      expect(periods).toEqual(["week", "week"]);
    });
  });

  it("worst case: 500 decks to depth 8 render a window of rows, not all of them", () => {
    const worst = worstCaseInsightsTree();
    expect(worst.nodes).toHaveLength(500);
    expect(Math.max(...worst.nodes.map((n) => n.depth))).toBe(8);
    renderThemed(
      <Dashboard
        load={{ state: "ok", tree: worst }}
        period="week"
        onRetry={() => undefined}
        expanded={new Set(worst.nodes.map((n) => n.deckId))}
        onExpandedChange={() => undefined}
        onOpenDeck={() => undefined}
        scroll={{ get: () => 0, set: () => undefined }}
        restoreFocusDeckId={null}
      />,
    );
    expect(screen.getByRole("treegrid")).toHaveAttribute("aria-rowcount", "501");
    const rendered = screen.getAllByRole("row").length - 1;
    expect(rendered).toBeGreaterThan(0);
    expect(rendered).toBeLessThan(60);
    // Long, non-Latin and one-letter names survive: the full name is on the button for tooltips.
    const first = screen.getAllByRole("button", { name: /^Open Insights for/ })[0];
    expect(first).toHaveAttribute("title");
  });
});

/** Type tokens retired by the new look (DESIGN_SYSTEM §2.2 "Old tokens") and the resting shadow. */
const OLD_LOOK =
  /(^|\s)(text-(footnote|subheadline|callout|headline|body|title-[123]|large-title|numeral-xl)|shadow-raised)(\s|$)/;
const oldLookIn = (root: Element) =>
  [root, ...root.querySelectorAll("*")]
    .map((el) => el.getAttribute("class") ?? "")
    .filter((c) => OLD_LOOK.test(c));

describe("Insights in the new look (AW-READ-a2, DESIGN_SYSTEM §2.2, §2.3, §2.5, §3, §5.8a)", () => {
  const rootOf = () => {
    const header = screen.getByRole("heading", { level: 1, name: "Insights" }).closest("header");
    if (!header?.parentElement) throw new Error("no screen root");
    return header.parentElement;
  };

  it("opens with a screen title, no toolbar band and no fill of its own", async () => {
    fakeApi();
    renderScreen();
    await screen.findByRole("treegrid");
    const title = screen.getByRole("heading", { level: 1, name: "Insights" });
    expect(title).toHaveClass("text-screen-title", "text-label");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    const header = title.closest("header");
    expect(header).not.toHaveClass("border-b");
    expect(rootOf()).not.toHaveClass("bg-content");
    // A data table keeps its columns (§5.8a): the full width, no page cap on the title or the
    // tile's column, both inset alike so they line up.
    const tileColumn = screen.getByRole("treegrid").closest("[data-tile]")?.parentElement;
    for (const el of [header, tileColumn]) {
      expect(el).toHaveClass("px-8");
      expect(el).not.toHaveClass("max-w-page");
      expect(el).not.toHaveClass("mx-auto");
    }
  });

  it("puts the tree in one tile, with reading rows and ui column headers", async () => {
    fakeApi();
    renderScreen();
    const grid = await screen.findByRole("treegrid");
    expect(grid).toHaveAttribute("data-screen-scroller");
    const tile = grid.closest("[data-tile]");
    expect(tile).not.toBeNull();
    expect(tile?.parentElement?.closest("[data-tile]")).toBeNull();
    expect(tile?.querySelectorAll("[data-tile]")).toHaveLength(0);
    const [header, row] = screen.getAllByRole("row");
    if (!row) throw new Error("no deck row");
    expect(header).toHaveClass("text-ui", "font-semibold", "text-label-2");
    expect(within(row).getByRole("button", { name: /^Open Insights for/ })).toHaveClass(
      "text-reading",
    );
  });

  it.each(["loading", "ok", "empty", "error"] as const)(
    "uses no old type token or resting shadow (%s)",
    async (state) => {
      if (state === "loading")
        mockCommands({ statsInsightsTree: () => new Promise(() => undefined) });
      else if (state === "ok") fakeApi();
      else if (state === "empty")
        fakeApi((p) =>
          tree(
            NODES.map((n) => ({ ...n, cardCount: 0 })),
            p,
          ),
        );
      else
        mockCommands({
          statsInsightsTree: () => {
            fail("Db", "boom");
          },
        });
      renderScreen();
      if (state === "ok") await screen.findByRole("treegrid");
      if (state === "empty") await screen.findByText(/^No cards yet/);
      if (state === "error") await screen.findByRole("alert");
      expect(oldLookIn(rootOf())).toEqual([]);
    },
  );

  it("marks the entrance from the first render, once, and the tile survives data landing", async () => {
    let resolve: (t: InsightsTree) => void = () => undefined;
    mockCommands({
      statsInsightsTree: () =>
        new Promise<InsightsTree>((r) => {
          resolve = r;
        }),
    });
    renderScreen();
    const root = rootOf();
    const marks = () =>
      [...root.querySelectorAll("[data-enter]")].map((el) => el.getAttribute("data-enter"));
    expect(marks()).toEqual(["1", "2", "3"]);
    const tile = root.querySelector('[data-enter="3"]');
    expect(tile).toHaveAttribute("data-tile");
    await act(async () => {
      resolve(tree(NODES));
      await Promise.resolve();
    });
    await screen.findByRole("treegrid");
    expect(root.querySelector('[data-enter="3"]')).toBe(tile);
    expect(marks()).toEqual(["1", "2", "3"]);

    // Back from a deck re-inserts the title and tile: they must not rise again.
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Open Insights for Anatomy" }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByRole("treegrid");
    expect(marks()).toEqual([]);
  });
});

describe("Insights Dashboard: retention info tooltip (INSIGHTS-RETENTION-TOOLTIP)", () => {
  it("states the counted answers on hover, not the old wording", async () => {
    fakeApi();
    renderScreen();
    await screen.findByRole("treegrid", { name: "Deck Insights" });
    const user = userEvent.setup();
    await user.hover(screen.getByRole("button", { name: "About how often you remember" }));
    const tip = await screen.findByText(
      /Answers inside a short learning step/,
      {},
      { timeout: 1500 },
    );
    expect(tip).toHaveTextContent(
      "Share of reviews where you didn't press Again. Answers inside a short learning step aren't counted. Also called true retention.",
    );
    expect(tip).not.toHaveTextContent("Learning steps are excluded");
  });
});

describe("Insights Dashboard: retention delta threshold (INSIGHTS-DELTA-THRESHOLD)", () => {
  const verdictFor = async (deltaPp: number) => {
    fakeApi((p) =>
      tree(
        NODES.map((n) => ({ ...n, retention: { ...n.retention, deltaPp } })),
        p,
      ),
    );
    renderScreen();
    const grid = await screen.findByRole("treegrid", { name: "Deck Insights" });
    return grid.querySelector("[data-verdict]")?.getAttribute("data-verdict");
  };

  it("0.4 points is neutral, 0.5 is better, -0.4 neutral, -0.5 worse", async () => {
    expect(await verdictFor(0.4)).toBe("same");
    cleanup();
    expect(await verdictFor(0.5)).toBe("better");
    cleanup();
    expect(await verdictFor(-0.4)).toBe("same");
    cleanup();
    expect(await verdictFor(-0.5)).toBe("worse");
  });
});

describe("Insights Dashboard: low-sample retention (INSIGHTS-LOW-SAMPLE-DIM)", () => {
  it("dims retention from 19 reviews and not from 20", async () => {
    fakeApi((p) =>
      tree(
        [
          {
            ...node(1, "Few", 0, null),
            retention: { ...node(1, "", 0, null).retention, reviewsCurrent: 19 },
          },
          {
            ...node(2, "Enough", 0, null),
            retention: { ...node(2, "", 0, null).retention, reviewsCurrent: 20 },
          },
        ],
        p,
      ),
    );
    renderScreen();
    const grid = await screen.findByRole("treegrid", { name: "Deck Insights" });
    const dimmed = grid.querySelectorAll("[data-low-sample]");
    expect(dimmed).toHaveLength(1);
    expect(dimmed[0]).toHaveAccessibleDescription("Based on 19 reviews.");
  });
});

describe("Insights Dashboard: the period changes the shown delta (P18.09)", () => {
  it("week to month shows the month's retention change, not the week's", async () => {
    const DELTA: Record<InsightsPeriod, number> = { week: 2, month: -3.5 };
    fakeApi((p) =>
      tree(
        NODES.map((n) => ({ ...n, retention: { ...n.retention, deltaPp: DELTA[p] } })),
        p,
      ),
    );
    renderScreen();
    const user = userEvent.setup();
    const grid = await screen.findByRole("treegrid", { name: "Deck Insights" });
    expect(grid).toHaveTextContent("+2.0");
    expect(grid).not.toHaveTextContent("3.5");
    await user.click(screen.getByRole("radio", { name: "This month" }));
    await waitFor(() => {
      expect(screen.getByRole("treegrid", { name: "Deck Insights" })).toHaveTextContent("−3.5");
    });
    const after = screen.getByRole("treegrid", { name: "Deck Insights" });
    expect(after).not.toHaveTextContent("+2.0");
    expect(after.querySelector("[data-verdict]")).toHaveAttribute("data-verdict", "worse");
  });
});
