import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../testing";
import { DeltaBadge, deltaVerdict, formatDelta } from "./DeltaBadge";
import { InsightsTile } from "./InsightsTile";
import { KpiCard } from "./KpiCard";
import { Sparkline, sparkPoints } from "./Sparkline";
import { TileGrid, type TileData } from "./TileGrid";

describe("InsightsTile", () => {
  it("is named '{state}, right {N}, wrong {M}' and carries a check for right", () => {
    renderThemed(<InsightsTile role="img" state="right" right={4} wrong={1} />);
    const tile = screen.getByRole("img", { name: "Right last time, right 4, wrong 1" });
    expect(tile).toHaveAttribute("data-glyph", "check");
    expect(tile.querySelector("svg")).not.toBeNull();
  });

  it("wrong has a cross; unseen has no glyph and the white (unseen) fill", () => {
    renderThemed(
      <>
        <InsightsTile role="img" state="wrong" right={0} wrong={2} />
        <InsightsTile role="img" state="unseen" right={0} wrong={0} />
      </>,
    );
    expect(screen.getByRole("img", { name: /^Wrong last time/ })).toHaveAttribute(
      "data-glyph",
      "cross",
    );
    const unseen = screen.getByRole("img", { name: /^Not answered/ });
    expect(unseen).toHaveAttribute("data-glyph", "none");
    expect(unseen.querySelector("svg")).toBeNull();
    expect(unseen.querySelector("[data-part=fill]")).toHaveClass(
      "bg-insights-unseen-bg",
      "border-insights-unseen-border",
    );
    // Only the unseen tile has a visible border; a transparent border class would fight it.
    expect(unseen.querySelector("[data-part=fill]")).not.toHaveClass("border-transparent");
  });

  it("right and wrong use different glyph shapes (the cue that survives colour blindness)", () => {
    renderThemed(
      <>
        <InsightsTile role="img" state="right" right={1} wrong={0} />
        <InsightsTile role="img" state="wrong" right={0} wrong={1} />
      </>,
    );
    const shape = (name: RegExp) =>
      screen.getByRole("img", { name }).querySelector("svg")?.innerHTML ?? "";
    expect(shape(/^Right/)).not.toBe("");
    expect(shape(/^Right/)).not.toBe(shape(/^Wrong/));
  });

  it("inactive tiles fade the fill, show the hatch, keep colour and glyph, name the state", () => {
    renderThemed(
      <InsightsTile role="img" state="right" right={2} wrong={0} inactive="suspended" />,
    );
    const tile = screen.getByRole("img", { name: "Right last time, right 2, wrong 0, suspended" });
    expect(tile.querySelector("[data-part=hatch]")).toHaveClass("insights-hatch");
    expect(tile.querySelector("[data-part=fill]")).toHaveClass(
      "bg-insights-right-bg",
      "opacity-(--insights-inactive-opacity)",
    );
    expect(tile).toHaveAttribute("data-glyph", "check");
  });

  it("ratio theme blends the two -bg tokens in OKLab and picks the glyph by the ratio", () => {
    renderThemed(<InsightsTile role="img" theme="ratio" state="right" right={1} wrong={3} />);
    const tile = screen.getByRole("img");
    expect(tile).toHaveAttribute("data-glyph", "cross");
    const fill = tile.querySelector<HTMLElement>("[data-part=fill]");
    expect(fill?.getAttribute("style")).toContain("color-mix(in oklab");
  });

  it("an unseen ratio tile is white and glyph-less", () => {
    renderThemed(<InsightsTile role="img" theme="ratio" state="unseen" right={0} wrong={0} />);
    expect(screen.getByRole("img")).toHaveAttribute("data-glyph", "none");
  });
});

describe("DeltaBadge", () => {
  it("neutralBelow keeps a small change neutral; the threshold itself counts (INSIGHTS-DELTA-THRESHOLD)", () => {
    expect(deltaVerdict(0.4, "up", 1, 0.5)).toBe("same");
    expect(deltaVerdict(0.5, "up", 1, 0.5)).toBe("better");
    expect(deltaVerdict(-0.4, "up", 1, 0.5)).toBe("same");
    expect(deltaVerdict(-0.5, "up", 1, 0.5)).toBe("worse");
    // Default unchanged: any change that survives rounding has a direction.
    expect(deltaVerdict(0.4)).toBe("better");
    expect(deltaVerdict(-0.1)).toBe("worse");
    // Active days: whole days, no threshold.
    expect(deltaVerdict(0, "up", 0)).toBe("same");
    expect(deltaVerdict(1, "up", 0)).toBe("better");
  });

  it("a neutral small change keeps the real number, the same tone and spoken 'same'", () => {
    renderThemed(<DeltaBadge delta={0.4} unit="pts" neutralBelow={0.5} />);
    const badge = document.querySelector("[data-verdict]");
    expect(badge).toHaveAttribute("data-verdict", "same");
    expect(badge).toHaveTextContent("+0.4 pts");
    expect(screen.getByText(/unchanged from the previous period/)).toBeInTheDocument();
  });

  it("formats an explicit sign and a real minus", () => {
    expect(formatDelta(2.14)).toBe("+2.1");
    expect(formatDelta(-3.26)).toBe("−3.3");
    expect(formatDelta(0.04)).toBe("0.0");
  });

  it("direction of good depends on the metric", () => {
    expect(deltaVerdict(1.2, "up")).toBe("better");
    expect(deltaVerdict(1.2, "down")).toBe("worse");
    expect(deltaVerdict(-4, "down")).toBe("better");
    expect(deltaVerdict(0.01, "up")).toBe("same");
    expect(deltaVerdict(null)).toBe("none");
    expect(deltaVerdict(Number.NaN)).toBe("none");
  });

  it("shows text and tells screen readers whether it is better or worse", () => {
    renderThemed(<DeltaBadge delta={-3.2} unit="s" better="down" />);
    expect(screen.getByText("−3.2 s")).toBeInTheDocument();
    expect(screen.getByText(/better than the previous period/)).toHaveClass("sr-only");
  });

  it("has no number when there is no previous period", () => {
    renderThemed(<DeltaBadge delta={null} />);
    expect(screen.getByText("no previous period")).toBeInTheDocument();
    expect(screen.queryByText(/[+−]\d/)).toBeNull();
  });
});

describe("Sparkline", () => {
  it("is an image with the caller's accessible name", () => {
    renderThemed(<Sparkline label="Retention, last 7 days: 88 to 92" values={[88, 90, 89, 92]} />);
    const svg = screen.getByRole("img", { name: "Retention, last 7 days: 88 to 92" });
    expect(svg.querySelector("path")).not.toBeNull();
    expect(svg.querySelector("circle")).not.toBeNull();
  });

  it("scales points inside the box: higher values sit higher (smaller y)", () => {
    const points = sparkPoints([1, 5, 3], 100, 30);
    expect(points).toHaveLength(3);
    for (const [x, y] of points) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(100);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(30);
    }
    expect(points[1]?.[1]).toBeLessThan(points[0]?.[1] ?? 0);
    // The zero baseline (charts yScale) keeps small values near the bottom.
    const zero = sparkPoints([0, 10], 100, 30, "zero");
    expect(zero[0]?.[1]).toBeGreaterThan(zero[1]?.[1] ?? 0);
  });

  it("handles empty, single and flat series without NaN", () => {
    expect(sparkPoints([], 100, 30)).toEqual([]);
    expect(sparkPoints([7], 100, 30)).toHaveLength(1);
    for (const [x, y] of sparkPoints([4, 4, 4], 100, 30)) {
      expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
    }
    expect(sparkPoints([Number.NaN, 2], 100, 30).flat().every(Number.isFinite)).toBe(true);
    renderThemed(<Sparkline label="empty" values={[]} />);
    expect(screen.getByRole("img", { name: "empty" }).querySelector("path")).toBeNull();
  });
});

describe("KpiCard", () => {
  it("is a labelled group (not a landmark) with the value, status and delta", () => {
    renderThemed(
      <KpiCard
        label="True retention"
        value="92.4%"
        status="Above target"
        delta={<DeltaBadge delta={1.2} unit="pts" />}
        footer="Target 90%"
        help="Share of reviews where you didn't press Again. Answers inside a short learning step aren't counted."
      />,
    );
    const card = screen.getByRole("group", { name: "True retention" });
    expect(
      within(card).getByRole("heading", { level: 3, name: "True retention" }),
    ).toBeInTheDocument();
    expect(within(card).getByText("92.4%")).toBeInTheDocument();
    expect(within(card).getByText("Above target")).toBeInTheDocument();
    expect(within(card).getByText("+1.2 pts")).toBeInTheDocument();
    expect(
      within(card).getByRole("button", { name: /short learning step aren't counted/ }),
    ).toBeInTheDocument();
  });

  it("loading hides the value and marks the group busy", () => {
    renderThemed(<KpiCard label="Speed" value="12 s" loading />);
    const card = screen.getByRole("group", { name: "Speed" });
    expect(card).toHaveAttribute("aria-busy", "true");
    expect(within(card).queryByText("12 s")).toBeNull();
  });

  it("shows the unit after the value in smaller text", () => {
    renderThemed(<KpiCard label="Consistency" value="5" unit="of 7 days" />);
    expect(screen.getByText("of 7 days")).toHaveClass("text-label-2");
    expect(screen.getByText("5", { exact: false })).toHaveTextContent("5of 7 days");
  });

  it("keeps a value and its unit on one line and sets longer numbers smaller", () => {
    const valuePart = (name: string) =>
      screen.getByRole("group", { name }).querySelector<HTMLElement>('[data-part="value"]');
    renderThemed(
      <>
        <KpiCard label="Short" value="6" unit="min" />
        <KpiCard label="Medium" value="4" unit="of 7 days" />
        <KpiCard label="Long" value="9,876,543" unit="Due today" />
      </>,
    );
    for (const name of ["Short", "Medium", "Long"]) {
      expect(valuePart(name)).toHaveClass("whitespace-nowrap");
    }
    expect(valuePart("Short")).toHaveClass("text-display");
    expect(valuePart("Medium")).toHaveClass("text-section-title");
    expect(valuePart("Long")).toHaveClass("text-tile-title");
  });

  it("is a flat tile: tile colour and radius, no border, no shadow, a hairline only under increased contrast", () => {
    renderThemed(<KpiCard label="Workload" value="3" />);
    const card = screen.getByRole("group", { name: "Workload" });
    expect(card).toHaveAttribute("data-tile");
    expect(card).toHaveClass("rounded-xl", "bg-content");
    const classes = card.className.split(/\s+/);
    expect(classes.filter((c) => /^(border|shadow|ring)/.test(c))).toEqual([]);
    expect(classes).toContain("contrast-more:ring-1");
  });

  it("heading level follows the prop", () => {
    renderThemed(<KpiCard label="Workload" value="3" headingLevel={2} />);
    expect(screen.getByRole("heading", { level: 2, name: "Workload" })).toBeInTheDocument();
  });
});

// ───────────────────────────────────── TileGrid ─────────────────────────────────────

const COLUMNS = 10;
/** Rows in the DOM for an unmeasured (jsdom) viewport: pinned by "pins the DOM size". */
const EXPECTED_WINDOW_ROWS = 22;

function nth<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`no item at ${String(index)}`);
  return item;
}

function tileAt(i: number): TileData {
  const state = i % 3 === 0 ? "right" : i % 3 === 1 ? "wrong" : "unseen";
  return {
    state,
    right: state === "unseen" ? 0 : i % 5,
    wrong: state === "unseen" ? 0 : (i % 4) + 1,
    inactive: i % 7 === 0 ? "buried" : null,
  };
}

function renderGrid(count: number, props: Partial<React.ComponentProps<typeof TileGrid>> = {}) {
  return renderThemed(
    <TileGrid label="Card map" count={count} columns={COLUMNS} getTile={tileAt} {...props} />,
  );
}

const tabStops = (grid: HTMLElement) =>
  within(grid)
    .getAllByRole("gridcell")
    .filter((c) => c.tabIndex === 0);

describe("TileGrid", () => {
  it("is one grid with rows of gridcells, each named from its state and counts", () => {
    renderGrid(25);
    const grid = screen.getByRole("grid", { name: "Card map" });
    expect(grid).toHaveAttribute("aria-rowcount", "3");
    expect(grid).toHaveAttribute("aria-colcount", String(COLUMNS));
    expect(within(grid).getAllByRole("row")).toHaveLength(3);
    const cells = within(grid).getAllByRole("gridcell");
    expect(cells).toHaveLength(25);
    expect(cells[1]).toHaveAccessibleName("Wrong last time, right 1, wrong 2");
    expect(cells[0]).toHaveAccessibleName("Right last time, right 0, wrong 1, buried");
    expect(cells[2]).toHaveAccessibleName("Not answered, right 0, wrong 0");
  });

  it("renders no iframe and no card HTML", () => {
    const { container } = renderGrid(25);
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("has exactly one tab stop (roving tabindex), on the first tile at start", () => {
    renderGrid(25);
    const grid = screen.getByRole("grid");
    expect(tabStops(grid)).toHaveLength(1);
    expect(tabStops(grid)[0]).toHaveAttribute("data-tile-index", "0");
  });

  it("arrow keys move focus and the tab stop; Home/End jump", async () => {
    const user = userEvent.setup();
    renderGrid(25);
    const grid = screen.getByRole("grid");
    act(() => {
      tabStops(grid)[0]?.focus();
    });
    await user.keyboard("{ArrowRight}");
    expect(document.activeElement).toHaveAttribute("data-tile-index", "1");
    await user.keyboard("{ArrowDown}");
    expect(document.activeElement).toHaveAttribute("data-tile-index", "11");
    await user.keyboard("{ArrowLeft}");
    expect(document.activeElement).toHaveAttribute("data-tile-index", "10");
    await user.keyboard("{ArrowUp}");
    expect(document.activeElement).toHaveAttribute("data-tile-index", "0");
    await user.keyboard("{End}");
    expect(document.activeElement).toHaveAttribute("data-tile-index", "24");
    await user.keyboard("{Home}");
    expect(document.activeElement).toHaveAttribute("data-tile-index", "0");
    expect(tabStops(grid)).toHaveLength(1);
    expect(tabStops(grid)[0]).toBe(document.activeElement);
  });

  it("PageDown and PageUp move by a page of rows", async () => {
    const user = userEvent.setup();
    renderGrid(200);
    act(() => {
      tabStops(screen.getByRole("grid"))[0]?.focus();
    });
    await user.keyboard("{PageDown}");
    // jsdom has no layout: the grid assumes 6 rows per page.
    expect(document.activeElement).toHaveAttribute("data-tile-index", "60");
    await user.keyboard("{PageUp}");
    expect(document.activeElement).toHaveAttribute("data-tile-index", "0");
  });

  it("Enter and Space open the focused tile; a click opens that tile", async () => {
    const user = userEvent.setup();
    const opened: number[] = [];
    renderGrid(25, { onOpen: (i) => opened.push(i) });
    const grid = screen.getByRole("grid");
    act(() => {
      tabStops(grid)[0]?.focus();
    });
    await user.keyboard("{ArrowRight}{ArrowRight}{Enter}");
    await user.keyboard(" ");
    await user.click(nth(within(grid).getAllByRole("gridcell"), 5));
    expect(opened).toEqual([2, 2, 5]);
  });

  it("only renders the rows near the viewport (50,000 cards stay cheap)", () => {
    renderGrid(50_000);
    const grid = screen.getByRole("grid");
    expect(grid).toHaveAttribute("aria-rowcount", "5000");
    expect(within(grid).getAllByRole("gridcell").length).toBeLessThan(400);
  });

  it("pins the DOM size for 50,000 cards at the fallback size (AXE-HEAVY)", () => {
    // jsdom has no layout: 10 columns (fixed), 24 px tiles and a 4 px gap, an unmeasured viewport.
    // A page that renders more tiles than this makes every accessibility scan of the card map
    // slower: raise it only on purpose.
    renderGrid(50_000);
    const grid = screen.getByRole("grid");
    const cells = within(grid).getAllByRole("gridcell");
    const rows = grid.querySelectorAll("[role=row]");
    expect(rows).toHaveLength(EXPECTED_WINDOW_ROWS);
    expect(cells).toHaveLength(EXPECTED_WINDOW_ROWS * COLUMNS);
    // Per tile: the tile, its fill span, the glyph svg and its path; no other elements.
    const perTile = (grid.querySelectorAll("*").length - rows.length - 4) / cells.length;
    expect(perTile).toBeLessThanOrEqual(4);
  });

  it("className replaces the default height instead of fighting it", () => {
    renderGrid(25, { className: "h-40" });
    const grid = screen.getByRole("grid");
    expect(grid).toHaveClass("h-40");
    expect(grid).not.toHaveClass("h-96");
  });

  it("an empty grid has no cells and no tab stop", () => {
    renderGrid(0);
    expect(screen.getByRole("grid")).toHaveAttribute("aria-rowcount", "0");
    expect(screen.queryAllByRole("gridcell")).toHaveLength(0);
  });

  it("placeholders for tiles without data are named Loading", () => {
    renderThemed(<TileGrid label="Card map" count={3} columns={3} getTile={() => undefined} />);
    expect(screen.getAllByRole("gridcell", { name: "Loading" })).toHaveLength(3);
  });

  it("supports a controlled active tile", () => {
    renderGrid(25, { activeIndex: 12 });
    expect(tabStops(screen.getByRole("grid"))[0]).toHaveAttribute("data-tile-index", "12");
  });
});
