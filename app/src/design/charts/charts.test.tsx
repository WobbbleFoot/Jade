/// <reference types="node" />
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { TrueRetentionTable } from "../../ipc/bindings";
import type { SeriesDef } from "./adapters";
import { BarChart, Histogram, LineChart } from "./CartesianChart";
import { DonutChart } from "./DonutChart";
import { HeatmapCalendar } from "./HeatmapCalendar";
import { RetentionTable } from "./RetentionTable";
import type { ChartDatum } from "./scales";

const SERIES: SeriesDef[] = [
  { key: "young", label: "Young", color: "chart-young" },
  { key: "mature", label: "Mature", color: "chart-mature" },
];
const DATA: ChartDatum[] = [
  { key: "-2", label: "Mon", values: [1, 2] },
  { key: "-1", label: "Tue", values: [4, 0] },
  { key: "0", label: "Wed", values: [0, 5] },
];

function focusPlot(name: string) {
  const plot = screen.getByRole("group", { name });
  act(() => {
    plot.focus();
  });
  return plot;
}

describe("BarChart", () => {
  it("is a described figure with a data-table fallback", () => {
    render(<BarChart title="Reviews" data={DATA} series={SERIES} xLabel="Day" />);
    const figure = screen.getByRole("figure", { name: "Reviews" });
    expect(figure).toHaveAccessibleDescription(
      "Reviews: 12 in total across 3 points. Highest: Wed, 5.",
    );
    const table = within(figure).getByRole("table", { name: "Reviews" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((c) => c.textContent),
    ).toEqual(["Day", "Young", "Mature", "Total"]);
    expect(within(table).getByRole("rowheader", { name: "Wed" }).parentElement).toHaveTextContent(
      "Wed055",
    );
    expect(table.parentElement).toHaveClass("sr-only");
    expect(screen.getAllByTestId("chart-bar")).toHaveLength(3);
    // Legend appears for several series.
    expect(within(figure).getByRole("list")).toHaveTextContent("YoungMature");
  });

  it("shows a series hint under its tooltip row (PLAIN-LANG 24)", async () => {
    const user = userEvent.setup();
    const hinted = [
      {
        key: "young",
        color: "chart-young" as const,
        label: "Recently learned",
        hint: "Under 21 days between reviews",
      },
    ];
    render(<BarChart title="Reviews" data={DATA} series={hinted} />);
    await user.tab();
    await user.keyboard("{ArrowRight}");
    expect(screen.getByTestId("chart-tooltip")).toHaveTextContent("Under 21 days between reviews");
  });

  it("walks the data with the keyboard: tooltip, live region and Escape", async () => {
    const user = userEvent.setup();
    render(<BarChart title="Reviews" data={DATA} series={SERIES} />);
    expect(screen.queryByTestId("chart-tooltip")).toBeNull();

    await user.tab();
    const plot = screen.getByRole("group", { name: "Reviews" });
    expect(plot).toHaveFocus();
    expect(plot).toHaveAttribute("aria-roledescription", "chart");
    expect(plot).toHaveAccessibleDescription("Use the arrow keys to read each value.");

    await user.keyboard("{ArrowRight}");
    expect(screen.getByTestId("chart-tooltip")).toHaveTextContent("MonYoung1Mature2Total3");
    expect(screen.getByRole("status")).toHaveTextContent("Mon, Young: 1, Mature: 2, Total: 3");

    await user.keyboard("{End}");
    expect(screen.getByRole("status")).toHaveTextContent("Wed, Young: 0, Mature: 5, Total: 5");
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("status")).toHaveTextContent(/^Wed/);
    await user.keyboard("{Home}");
    expect(screen.getByRole("status")).toHaveTextContent(/^Mon/);

    await user.keyboard("{Escape}");
    expect(screen.queryByTestId("chart-tooltip")).toBeNull();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();

    // Tab leaves the chart (one tab stop) and clears the cursor.
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("status")).toHaveTextContent(/^Wed/);
    await user.tab();
    expect(plot).not.toHaveFocus();
    expect(screen.queryByTestId("chart-tooltip")).toBeNull();
  });

  it("dims the other bars while one is active", async () => {
    const user = userEvent.setup();
    render(<BarChart title="Reviews" data={DATA} series={SERIES} />);
    focusPlot("Reviews");
    await user.keyboard("{ArrowRight}");
    const bars = screen.getAllByTestId("chart-bar");
    expect(bars[0]).not.toHaveClass("opacity-60");
    expect(bars[1]).toHaveClass("opacity-60");
  });

  it("grows bars only when motion is allowed and fades them otherwise", () => {
    const { container } = render(<BarChart title="Reviews" data={DATA} series={SERIES} />);
    const rect = container.querySelector("rect");
    expect(rect?.getAttribute("class")).toContain("motion-safe:chart-grow");
    expect(rect?.getAttribute("class")).toContain("motion-reduce:animate-fade-in");
  });

  it("can show its table, takes a custom summary and is not focusable when empty", () => {
    const { rerender } = render(
      <BarChart title="Added" data={DATA} showTable summary="Custom summary." />,
    );
    expect(screen.getByRole("table").parentElement).not.toHaveClass("sr-only");
    expect(screen.getByRole("figure")).toHaveAccessibleDescription("Custom summary.");
    rerender(<BarChart title="Added" data={[]} />);
    expect(screen.getByRole("group", { name: "Added" })).toHaveAttribute("tabindex", "-1");
    expect(screen.getByRole("figure")).toHaveAccessibleDescription("Added: no data.");
  });
});

describe("y axis tick labels", () => {
  const ticks = (container: HTMLElement) =>
    [...(container.querySelector("svg > g")?.querySelectorAll("text") ?? [])].map(
      (t) => t.textContent,
    );
  const one = (value: number): ChartDatum[] => [{ key: "a", label: "Mon", values: [value] }];

  it("shows whole cards on a small or empty count chart (R4-6)", () => {
    const { container, rerender } = render(<BarChart title="Added" data={[]} />);
    expect(ticks(container)).toEqual(["0", "1"]);
    rerender(<Histogram title="Added" data={one(2)} />);
    expect(ticks(container)).toEqual(["0", "1", "2"]);
    // An average or a time is a fraction: its axis keeps the steps between.
    rerender(<LineChart title="Average" data={one(0.9)} />);
    expect(ticks(container)).toEqual(["0", "0.2", "0.4", "0.6", "0.8", "1"]);
  });

  it("shortens an axis that reaches 10,000; tooltip, table and summary stay full (R4-2)", async () => {
    const user = userEvent.setup();
    const { container, rerender } = render(<BarChart title="Answers" data={one(1_340_000)} />);
    expect(ticks(container)).toEqual(["0", "500K", "1M", "1.5M"]);
    expect(screen.getByRole("figure")).toHaveAccessibleDescription(
      "Answers: 1,340,000 in total across 1 points. Highest: Mon, 1,340,000.",
    );
    expect(screen.getByRole("cell")).toHaveTextContent(/^1,340,000$/);
    focusPlot("Answers");
    await user.keyboard("{ArrowRight}");
    expect(screen.getByTestId("chart-tooltip")).toHaveTextContent("1,340,000");

    rerender(<BarChart title="Answers" data={one(10_000)} />);
    expect(ticks(container)).toEqual(["0", "2K", "4K", "6K", "8K", "10K"]);
    rerender(<BarChart title="Answers" data={one(8_000)} />);
    expect(ticks(container)).toEqual(["0", "2,000", "4,000", "6,000", "8,000"]);
  });

  it("leaves a caller's own value format alone (R4-2)", () => {
    const { container } = render(
      <BarChart title="Time" data={one(20_000)} formatValue={(n) => `${String(n)} min`} />,
    );
    expect(ticks(container).at(-1)).toBe("20000 min");
  });
});

describe("Histogram and LineChart", () => {
  it("histogram has one series, no legend and no total column", () => {
    render(
      <Histogram
        title="Intervals"
        data={DATA.map((d) => ({ ...d, values: [d.values[0] ?? 0] }))}
      />,
    );
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.getAllByRole("columnheader").map((c) => c.textContent)).toEqual([
      "Category",
      "Intervals",
    ]);
  });

  it("line chart draws a path per series and a crosshair point when active", async () => {
    const user = userEvent.setup();
    const { container } = render(<LineChart title="Retention" data={DATA} series={SERIES} area />);
    expect(screen.getAllByTestId("chart-line")).toHaveLength(2);
    expect(container.querySelectorAll("circle")).toHaveLength(0);
    focusPlot("Retention");
    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(container.querySelectorAll("circle")).toHaveLength(2);
    // Not stacked: no total row in the tooltip.
    expect(screen.getByRole("status")).toHaveTextContent("Tue, Young: 4, Mature: 0");
    expect(screen.getByRole("status")).not.toHaveTextContent("Total");
  });
});

describe("HeatmapCalendar", () => {
  const today = new Date(2026, 10, 18); // Wednesday
  const fmt = { formatDate: (d: Date) => `${String(d.getMonth() + 1)}/${String(d.getDate())}` };

  it("draws a cell per day with heat levels and summarises activity", () => {
    render(
      <HeatmapCalendar
        title="Calendar"
        days={[
          { day: 0, count: 10 },
          { day: -1, count: 2 },
        ]}
        today={today}
        weeks={2}
        unit="Reviews"
        messages={fmt}
      />,
    );
    const cells = screen.getAllByTestId("heat-cell");
    expect(cells).toHaveLength(11);
    expect(cells.at(-1)).toHaveAttribute("data-level", "4");
    expect(cells.at(-2)).toHaveAttribute("data-level", "1");
    expect(cells[0]).toHaveAttribute("data-level", "0");
    expect(screen.getByRole("figure")).toHaveAccessibleDescription(
      "Calendar: 12 in total, active on 2 of 11 days. Busiest: 11/18, 10.",
    );
    // Only active days in the table.
    expect(screen.getAllByRole("rowheader").map((r) => r.textContent)).toEqual(["11/17", "11/18"]);
  });

  it("moves by day vertically and by week horizontally", async () => {
    const user = userEvent.setup();
    render(<HeatmapCalendar title="Calendar" days={[]} today={today} weeks={2} messages={fmt} />);
    focusPlot("Calendar");
    await user.keyboard("{Home}");
    expect(screen.getByRole("status")).toHaveTextContent("11/8");
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("status")).toHaveTextContent("11/9");
    await user.keyboard("{ArrowRight}");
    expect(screen.getByRole("status")).toHaveTextContent("11/16");
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("status")).toHaveTextContent("11/15");
  });

  it("a caption title stays a heading but reads as a quiet `ui` label (Today's hero, §5.1)", () => {
    render(
      <HeatmapCalendar
        title="Last 12 weeks"
        titleStyle="caption"
        headingLevel={2}
        days={[]}
        today={today}
        weeks={2}
        messages={fmt}
      />,
    );
    const heading = screen.getByRole("heading", { level: 2, name: "Last 12 weeks" });
    expect(heading).toHaveClass("text-ui", "text-label-2");
    expect(heading).not.toHaveClass("text-tile-title");
  });
});

describe("DonutChart", () => {
  const slices = [
    { key: "new", label: "New", value: 30, color: "chart-new" as const },
    { key: "young", label: "Young", value: 10, color: "chart-young" as const },
    { key: "mature", label: "Mature", value: 0, color: "chart-mature" as const },
  ];

  it("has a legend with values and shares, and skips empty slices", () => {
    render(<DonutChart title="Card counts" slices={slices} />);
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      "New30 · 75%",
      "Young10 · 25%",
      "Mature0 · 0%",
    ]);
    expect(screen.getAllByTestId("donut-slice")).toHaveLength(2);
    expect(screen.getByRole("figure")).toHaveAccessibleDescription(
      "Card counts: 40 in total. New 30 (75%), Young 10 (25%).",
    );
  });

  it("steps through slices with the keyboard", async () => {
    const user = userEvent.setup();
    render(<DonutChart title="Card counts" slices={slices} />);
    focusPlot("Card counts");
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(screen.getByRole("status")).toHaveTextContent("Young, Total: 10 · 25%");
  });

  it("draws an empty ring with no data", () => {
    render(<DonutChart title="Card counts" slices={slices.map((s) => ({ ...s, value: 0 }))} />);
    expect(screen.queryAllByTestId("donut-slice")).toHaveLength(0);
    expect(screen.getByRole("figure")).toHaveAccessibleDescription("Card counts: no data.");
  });
});

describe("RetentionTable", () => {
  it("renders periods × young/mature/total with rates and dashes", () => {
    const zero = { passed: 0, failed: 0 };
    const table: TrueRetentionTable = {
      today: { young: { passed: 9, failed: 1 }, mature: zero },
      yesterday: { young: zero, mature: zero },
      week: { young: zero, mature: zero },
      month: { young: zero, mature: zero },
      year: { young: zero, mature: zero },
      allTime: { young: zero, mature: zero },
    };
    render(
      <RetentionTable
        title="True retention"
        table={table}
        labels={{
          periods: {
            today: "Today",
            yesterday: "Yesterday",
            week: "Week",
            month: "Month",
            year: "Year",
            allTime: "All time",
          },
          young: "Young",
          mature: "Mature",
          total: "Total",
          passed: "Pass",
          failed: "Fail",
          retention: "Rate",
          period: "Period",
        }}
      />,
    );
    const t = screen.getByRole("table", { name: "True retention" });
    expect(within(t).getAllByRole("rowheader")).toHaveLength(6);
    const today = within(t).getByRole("rowheader", { name: "Today" }).parentElement;
    expect(today).toHaveTextContent("Today9190%00—9190%");
    // A narrow tile scrolls the table sideways: the scroll box must take keyboard focus (axe
    // scrollable-region-focusable; found at 14 px text by gallery.a11y).
    expect(t.parentElement).toHaveClass("overflow-x-auto");
    expect(t.parentElement).toHaveAttribute("tabindex", "0");
    // A focusable box needs a role and a name (review AW-PRIM round 1); one region, not two.
    expect(screen.getByRole("region", { name: "True retention" })).toBe(t.parentElement);
    expect(screen.getAllByRole("region")).toHaveLength(1);
  });

  it("gives a hinted period a focusable label described by its hint", () => {
    const zero = { passed: 0, failed: 0 };
    const row = { young: zero, mature: zero };
    const table: TrueRetentionTable = {
      today: row,
      yesterday: row,
      week: row,
      month: row,
      year: row,
      allTime: row,
    };
    const periods = {
      today: "Today",
      yesterday: "Yesterday",
      week: "Week",
      month: "Month",
      year: "Year",
      allTime: "All time",
    };
    render(
      <RetentionTable
        title="True retention"
        table={table}
        periodHints={{ year: "In range." }}
        labels={{
          periods,
          young: "Young",
          mature: "Mature",
          total: "Total",
          passed: "Pass",
          failed: "Fail",
          retention: "Rate",
          period: "Period",
        }}
      />,
    );
    const t = screen.getByRole("table", { name: "True retention" });
    // The row header's name stays the label; the hint is a description, not part of the name.
    const year = within(t).getByRole("rowheader", { name: "Year" });
    const trigger = within(year).getByText("Year");
    expect(trigger).toHaveAttribute("tabindex", "0");
    expect(trigger).toHaveAccessibleDescription("In range.");
    // The focus ring (3 px + 2 px offset) must not be clipped by the scroll box: the box pads
    // 6 px on every side and pulls back by the same amount, so the table does not move.
    expect(t.parentElement).toHaveClass("-m-1.5", "p-1.5");
    expect(
      within(t).getByRole("rowheader", { name: "Month" }).querySelector("[tabindex]"),
    ).toBeNull();
  });
});

// DESIGN_SYSTEM §3 Charts: tick labels `fine`, legends, captions and tooltips `ui`, titles
// `tile-title`; nothing under 12 px. Read from the source, as SVG text has no layout in jsdom.
describe("chart text in the new type", () => {
  const OLD =
    /\b(?:text-(?:large-title|title-[123]|headline|body|callout|subheadline|footnote|numeral-xl)|shadow-raised)\b/g;
  const here = (name: string) => join(dirname(fileURLToPath(import.meta.url)), name);
  it.each([
    "CartesianChart.tsx",
    "ChartFrame.tsx",
    "DonutChart.tsx",
    "HeatmapCalendar.tsx",
    "RetentionTable.tsx",
  ])("%s uses only the new type utilities", (name) => {
    const source = readFileSync(here(name), "utf8");
    expect(source.match(OLD) ?? []).toEqual([]);
  });
});
