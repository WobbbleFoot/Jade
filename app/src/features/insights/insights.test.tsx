import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import type { InsightsNode, InsightsPeriod, InsightsTree } from "../../ipc/bindings";
import { worstCaseInsightsTree } from "../../ipc/mock/scenarios/stats";
import { COLUMNS } from "./columns";
import { Dashboard } from "./Dashboard";
import { InsightsScreen } from "./InsightsScreen";
import type { InsightsApi } from "./useInsightsTree";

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
  const api: InsightsApi = {
    statsInsightsTree: (period) => {
      periods.push(period);
      return Promise.resolve({ status: "ok", data: make(period) });
    },
  };
  return { api, periods };
}

const rowNames = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((r) => within(r).getByRole("button", { name: /^Open Insights for/ }).textContent);

describe("Insights Dashboard", () => {
  it("shows top-level decks collapsed; the chevron and the row are separate targets", async () => {
    const { api } = fakeApi();
    renderThemed(<InsightsScreen api={api} />);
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
    const { api } = fakeApi();
    renderThemed(<InsightsScreen api={api} />);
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
    const { api, periods } = fakeApi();
    renderThemed(<InsightsScreen api={api} />);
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
    const { api } = fakeApi();
    renderThemed(<InsightsScreen api={api} />);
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
    const { api } = fakeApi();
    renderThemed(<InsightsScreen api={api} />);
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
    const { api } = fakeApi();
    renderThemed(<InsightsScreen api={api} />);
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
    const { api } = fakeApi((p) => ({ ...tree(NODES, p), masteryMethod: method }));
    renderThemed(<InsightsScreen api={api} />);
    await screen.findByRole("treegrid");
    const headers = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).toContain(header);
    expect(headers).not.toContain(
      header === "Remembered now" ? "Well-known cards" : "Remembered now",
    );
  });

  it("formats a row from the figures core returned", async () => {
    const { api } = fakeApi();
    renderThemed(<InsightsScreen api={api} />);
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
    const api: InsightsApi = { statsInsightsTree: () => new Promise(() => undefined) };
    renderThemed(<InsightsScreen api={api} />);
    expect(screen.getByRole("status", { name: "Loading Insights…" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
  });

  it("empty: the plain text", async () => {
    const { api } = fakeApi((p) =>
      tree(
        NODES.map((n) => ({ ...n, cardCount: 0 })),
        p,
      ),
    );
    renderThemed(<InsightsScreen api={api} />);
    expect(
      await screen.findByText("No cards yet. Study some cards and your Insights will appear here."),
    ).toBeInTheDocument();
  });

  it("error: a message and a Try again that works", async () => {
    let fail = true;
    const api: InsightsApi = {
      statsInsightsTree: (period) =>
        Promise.resolve(
          fail
            ? { status: "error", error: { kind: "Db", message: "boom" } }
            : { status: "ok", data: tree(NODES, period) },
        ),
    };
    renderThemed(<InsightsScreen api={api} />);
    const user = userEvent.setup();
    expect(await screen.findByRole("alert")).toHaveTextContent("Insights couldn't be loaded");
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("treegrid")).toBeInTheDocument();
  });

  it("a rejected command is an error too", async () => {
    const api: InsightsApi = { statsInsightsTree: () => Promise.reject(new Error("offline")) };
    renderThemed(<InsightsScreen api={api} />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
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
