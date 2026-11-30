/**
 * A-RTL-CHARTS (I18N-LANGS a4): time-axis charts mirror in right-to-left languages. Every
 * right-to-left case has a left-to-right control beside it: the mirror is the identity there.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "../../i18n";
import { sparkPoints } from "../insights/Sparkline";
import { BarChart } from "./CartesianChart";
import { mirrorX } from "./direction";
import { HeatmapCalendar } from "./HeatmapCalendar";
import { calendarCells } from "./grid";
import { DEFAULT_CHART_MESSAGES as M } from "./messages";
import type { ChartDatum } from "./scales";

const DATA: ChartDatum[] = [
  { key: "-2", label: "Mon", values: [1] },
  { key: "-1", label: "Tue", values: [4] },
  { key: "0", label: "Wed", values: [2] },
];
const WIDTH = 480; // DEFAULT_CHART_WIDTH: jsdom has no ResizeObserver.
const fmtDate = { formatDate: (d: Date) => `${String(d.getMonth() + 1)}/${String(d.getDate())}` };

function setDir(dir: "ltr" | "rtl") {
  document.documentElement.dir = dir;
}

afterEach(() => {
  document.documentElement.removeAttribute("dir");
  setLocale("en");
});

function focusPlot(name: string) {
  const plot = screen.getByRole("group", { name });
  act(() => {
    plot.focus();
  });
  return plot;
}

const status = () => screen.getByRole("status");
const rectX = (el: Element) => Number(el.querySelector("rect")?.getAttribute("x"));

describe("mirrorX", () => {
  it("flips x and is an involution", () => {
    expect(mirrorX(10, 100, true)).toBe(90);
    expect(mirrorX(mirrorX(37, 480, true), 480, true)).toBe(37);
  });
  it("is the identity in left-to-right (control)", () => {
    expect(mirrorX(10, 100, false)).toBe(10);
  });
});

describe("keyboard follows the eye", () => {
  it("ArrowLeft reaches the later datum in RTL; ArrowRight the earlier", async () => {
    setDir("rtl");
    const user = userEvent.setup();
    render(<BarChart title="Reviews" data={DATA} />);
    focusPlot("Reviews");
    await user.keyboard("{ArrowLeft}");
    expect(status()).toHaveTextContent("Mon");
    await user.keyboard("{ArrowLeft}");
    expect(status()).toHaveTextContent("Tue");
    await user.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(status()).toHaveTextContent("Wed");
    await user.keyboard("{ArrowRight}");
    expect(status()).toHaveTextContent("Tue");
  });

  it("left-to-right is unchanged (control)", async () => {
    setDir("ltr");
    const user = userEvent.setup();
    render(<BarChart title="Reviews" data={DATA} />);
    focusPlot("Reviews");
    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(status()).toHaveTextContent("Tue");
    await user.keyboard("{ArrowLeft}");
    expect(status()).toHaveTextContent("Mon");
  });

  it("Home and End keep first and last in time, in both directions", async () => {
    for (const dir of ["rtl", "ltr"] as const) {
      setDir(dir);
      const user = userEvent.setup();
      const { unmount } = render(<BarChart title="Reviews" data={DATA} />);
      focusPlot("Reviews");
      await user.keyboard("{Home}");
      expect(status()).toHaveTextContent("Mon");
      await user.keyboard("{End}");
      expect(status()).toHaveTextContent("Wed");
      unmount();
    }
  });

  it("heatmap: ArrowLeft moves forward one week in RTL, Up and Down stay by day", async () => {
    setDir("rtl");
    const user = userEvent.setup();
    const today = new Date(2026, 10, 18);
    render(
      <HeatmapCalendar title="Calendar" days={[]} today={today} weeks={2} messages={fmtDate} />,
    );
    focusPlot("Calendar");
    await user.keyboard("{Home}");
    expect(status()).toHaveTextContent("11/8");
    await user.keyboard("{ArrowLeft}");
    expect(status()).toHaveTextContent("11/15");
    await user.keyboard("{ArrowDown}");
    expect(status()).toHaveTextContent("11/16");
    await user.keyboard("{ArrowRight}");
    expect(status()).toHaveTextContent("11/9");
  });

  it("the live region text is identical in LTR and RTL", async () => {
    const texts: string[] = [];
    for (const dir of ["ltr", "rtl"] as const) {
      setDir(dir);
      const user = userEvent.setup();
      const { unmount } = render(<BarChart title="Reviews" data={DATA} />);
      focusPlot("Reviews");
      await user.keyboard("{Home}{End}");
      texts.push(status().textContent);
      unmount();
    }
    expect(texts[0]).toBe(texts[1]);
    expect(texts[0]).toBe("Wed, Reviews: 2");
  });
});

describe("bar chart geometry", () => {
  const bars = () => screen.getAllByTestId("chart-bar");
  const labels = () =>
    [...document.querySelectorAll('text[text-anchor="middle"]')].map((t) => ({
      x: Number(t.getAttribute("x")),
      text: t.textContent,
    }));
  const tick = () => {
    const el = document.querySelector("svg g.tabular-nums text");
    if (!el) throw new Error("no y tick");
    return el;
  };

  it("x of the first datum is greater than the last in RTL", () => {
    setDir("rtl");
    render(<BarChart title="Reviews" data={DATA} />);
    expect(rectX(bars()[0] as Element)).toBeGreaterThan(rectX(bars()[2] as Element));
  });

  it("x of the first datum is less than the last in LTR (control)", () => {
    setDir("ltr");
    render(<BarChart title="Reviews" data={DATA} />);
    expect(rectX(bars()[0] as Element)).toBeLessThan(rectX(bars()[2] as Element));
  });

  it("x tick labels run right to left, digits unchanged", () => {
    setDir("rtl");
    const numeric = DATA.map((d, i) => ({ ...d, label: String(10 + i) }));
    render(<BarChart title="Reviews" data={numeric} />);
    const l = labels();
    expect(l.map((x) => x.text)).toEqual(["10", "11", "12"]);
    expect(l[0]?.x).toBeGreaterThan(l[1]?.x ?? 0);
    expect(l[1]?.x).toBeGreaterThan(l[2]?.x ?? 0);
  });

  it("x tick labels run left to right in LTR (control)", () => {
    setDir("ltr");
    render(<BarChart title="Reviews" data={DATA} />);
    const l = labels();
    expect(l.map((x) => x.text)).toEqual(["Mon", "Tue", "Wed"]);
    expect(l[0]?.x).toBeLessThan(l[1]?.x ?? 0);
  });

  it("the plot takes the document's direction instead of forcing one", () => {
    setDir("rtl");
    const { container } = render(<BarChart title="Reviews" data={DATA} />);
    expect(container.querySelector("svg")?.style.direction).toBe("");
  });

  it("value axis sits on the right in RTL, its labels on the outer side", () => {
    setDir("rtl");
    render(<BarChart title="Reviews" data={DATA} />);
    // LTR puts the labels at left - pad = 30; mirrored that is 480 - 30. The anchor is logical
    // (`end` follows the svg's direction), so the same attribute reads on the far side.
    expect(Number(tick().getAttribute("x"))).toBe(WIDTH - 30);
    expect(tick().getAttribute("text-anchor")).toBe("end");
  });

  it("value axis sits on the left in LTR (control)", () => {
    setDir("ltr");
    render(<BarChart title="Reviews" data={DATA} />);
    expect(Number(tick().getAttribute("x"))).toBe(30);
    expect(tick().getAttribute("text-anchor")).toBe("end");
  });

  it("tooltip anchors to the mirrored x; the edge flip uses the mirrored side", async () => {
    const user = userEvent.setup();
    // Eight bands, so the first one sits inside the left fifth of the plot.
    const wide = Array.from({ length: 8 }, (_, i) => ({
      key: String(i),
      label: `d${String(i)}`,
      values: [i + 1],
    }));
    const probe = async (dir: "ltr" | "rtl") => {
      setDir(dir);
      const { unmount } = render(<BarChart title="Reviews" data={wide} />);
      focusPlot("Reviews");
      await user.keyboard("{Home}");
      const tip = screen.getByTestId("chart-tooltip");
      const out = { left: Number.parseFloat(tip.style.left), flip: tip.className };
      unmount();
      return out;
    };
    const ltr = await probe("ltr");
    const rtl = await probe("rtl");
    expect(rtl.left).toBeCloseTo(WIDTH - ltr.left, 5);
    expect(ltr.flip).toContain("translate-x-0");
    expect(rtl.flip).toContain("-translate-x-full");
  });
});

describe("heatmap", () => {
  const today = new Date(2026, 10, 18);
  const cells = () => screen.getAllByTestId("heat-cell");
  const attr = (el: Element, name: string) => Number(el.getAttribute(name));

  it("week 0 is the rightmost column in RTL", () => {
    setDir("rtl");
    render(<HeatmapCalendar title="Calendar" days={[]} today={today} weeks={4} />);
    const c = cells();
    expect(attr(c[0] as Element, "x")).toBeGreaterThan(attr(c.at(-1) as Element, "x"));
    // Flush to the right edge of the plot.
    expect(attr(c[0] as Element, "x") + attr(c[0] as Element, "width")).toBe(WIDTH);
  });

  it("week 0 is the leftmost column in LTR (control)", () => {
    setDir("ltr");
    render(<HeatmapCalendar title="Calendar" days={[]} today={today} weeks={4} />);
    const c = cells();
    expect(attr(c[0] as Element, "x")).toBe(0);
    expect(attr(c[0] as Element, "x")).toBeLessThan(attr(c.at(-1) as Element, "x"));
  });

  for (const dir of ["rtl", "ltr"] as const) {
    it(`the pointer hit-test maps back to the same cell (${dir})`, () => {
      setDir(dir);
      render(
        <HeatmapCalendar title="Calendar" days={[]} today={today} weeks={4} messages={fmtDate} />,
      );
      const plot = screen.getByRole("group", { name: "Calendar" });
      const model = calendarCells([], today, 4, 0);
      cells().forEach((el, i) => {
        const s = attr(el, "width");
        fireEvent.pointerMove(plot, {
          clientX: attr(el, "x") + s / 2,
          clientY: attr(el, "y") + s / 2,
        });
        const d = model[i]?.date;
        if (!d) throw new Error("no model cell");
        expect(status()).toHaveTextContent(`${String(d.getMonth() + 1)}/${String(d.getDate())}`);
      });
    });
  }
});

describe("sparkline", () => {
  it("sparkPoints mirrored: last point is leftmost", () => {
    const rtl = sparkPoints([1, 2, 3, 4], 120, 32, "min", true);
    expect(rtl.at(-1)?.[0]).toBeLessThan(rtl[0]?.[0] ?? 0);
    expect(rtl.map((p) => p[1])).toEqual(sparkPoints([1, 2, 3, 4], 120, 32).map((p) => p[1]));
  });
  it("is the identity in left-to-right (control)", () => {
    const ltr = sparkPoints([1, 2, 3, 4], 120, 32);
    expect(ltr).toEqual(sparkPoints([1, 2, 3, 4], 120, 32, "min", false));
    expect(ltr.at(-1)?.[0]).toBeGreaterThan(ltr[0]?.[0] ?? 0);
  });
});

describe("chart messages", () => {
  it("format with the active locale and Western digits", () => {
    setLocale("de");
    expect(M.formatNumber(1234.5)).toBe("1.234,5");
    setLocale("ar");
    const ar = M.formatNumber(1234.5);
    expect(ar).not.toMatch(/[٠-٩۰-۹]/);
    expect(ar).toMatch(/1.*2.*3.*4.*5/);
    expect(M.formatPercent(0.25)).toMatch(/25/);
    expect(M.formatPercent(0.25)).not.toMatch(/[٠-٩]/);
    expect(M.formatDate(new Date(2026, 10, 18))).not.toMatch(/[٠-٩۰-۹]/);
  });
});
