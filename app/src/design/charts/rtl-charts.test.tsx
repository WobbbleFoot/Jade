/**
 * A-RTL-CHARTS (I18N-LANGS a4): time-axis charts mirror in right-to-left languages. Every
 * right-to-left case has a left-to-right control beside it: the mirror is the identity there.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "../../i18n";
import { Sparkline, sparkPoints } from "../insights/Sparkline";
import { BarChart, Histogram, LineChart } from "./CartesianChart";
import { DonutChart } from "./DonutChart";
import { mirrorX } from "./direction";
import { HeatmapCalendar } from "./HeatmapCalendar";
import { calendarCells } from "./grid";
import { DEFAULT_CHART_MESSAGES as M, resetFormatCache } from "./messages";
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
  vi.restoreAllMocks();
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
    render(<BarChart title="Reviews" data={DATA} timeAxis />);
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
      const { unmount } = render(<BarChart title="Reviews" data={DATA} timeAxis />);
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
    render(<BarChart title="Reviews" data={DATA} timeAxis />);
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
    render(<BarChart title="Reviews" data={numeric} timeAxis />);
    const l = labels();
    // Round 2, finding 3. BEFORE: `expect(l.map((x) => x.text)).toEqual(["10", "11", "12"])`.
    // AFTER: the same digits, read without the FSI/PDI isolation marks a mirrored label now
    // carries (they are zero-width; the test's point, that the digits are unchanged, is kept).
    expect(l.map((x) => x.text.replace(/[\u2066-\u2069]/g, ""))).toEqual(["10", "11", "12"]);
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

  it("the svg's direction follows the same value as the geometry (finding 5)", () => {
    setDir("rtl");
    const mirrored = render(<BarChart title="Reviews" data={DATA} timeAxis />);
    expect(mirrored.container.querySelector("svg")?.style.direction).toBe("rtl");
    mirrored.unmount();
    // A chart that does not mirror reads left to right, even in a right-to-left document.
    const plain = render(<BarChart title="Reviews" data={DATA} />);
    expect(plain.container.querySelector("svg")?.style.direction).toBe("ltr");
    plain.unmount();
    setDir("ltr");
    const ltr = render(<BarChart title="Reviews" data={DATA} timeAxis />);
    expect(ltr.container.querySelector("svg")?.style.direction).toBe("ltr");
  });

  it("value axis sits on the right in RTL, its labels on the outer side", () => {
    setDir("rtl");
    render(<BarChart title="Reviews" data={DATA} timeAxis />);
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
      const { unmount } = render(<BarChart title="Reviews" data={wide} timeAxis />);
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

// Findings 1 and 2: only charts with a time axis mirror. Every other chart is identical in both
// directions: the same svg, the same tooltip, the same keys.
describe("charts without a time axis do not mirror (finding 1)", () => {
  const WIDE = Array.from({ length: 8 }, (_, i) => ({
    key: String(i),
    label: `${String(i * 10)}–${String(i * 10 + 10)}`,
    values: [i + 1, 2],
  }));
  const svgHtml = (container: HTMLElement) => container.querySelector("svg")?.outerHTML ?? "";

  const kinds = {
    histogram: () => <Histogram title="Intervals" data={WIDE} />,
    "bar chart": () => <BarChart title="Intervals" data={WIDE} />,
    "line chart (the FSRS options chart)": () => <LineChart title="Intervals" data={WIDE} area />,
  };
  for (const [name, chart] of Object.entries(kinds)) {
    it(`a ${name} is laid out exactly as in left-to-right`, () => {
      setDir("ltr");
      const ltr = render(chart());
      const expected = svgHtml(ltr.container);
      ltr.unmount();
      setDir("rtl");
      const rtl = render(chart());
      expect(svgHtml(rtl.container)).toBe(expected);
    });

    it(`a ${name} keeps the pointer, tooltip and keys of left-to-right`, async () => {
      const user = userEvent.setup();
      const probe = async (dir: "ltr" | "rtl") => {
        setDir(dir);
        const { unmount } = render(chart());
        const plot = focusPlot("Intervals");
        await user.keyboard("{ArrowRight}{ArrowRight}");
        const tip = screen.getByTestId("chart-tooltip");
        const out = { left: tip.style.left, flip: tip.className, text: status().textContent };
        fireEvent.pointerMove(plot, { clientX: 20, clientY: 40 });
        const pointed = status().textContent;
        unmount();
        return { ...out, pointed };
      };
      const ltr = await probe("ltr");
      expect(await probe("rtl")).toEqual(ltr);
      expect(ltr.text).toContain("10–20");
    });
  }

  it("the same data mirrors only when it is a time axis", () => {
    setDir("rtl");
    const plain = render(<BarChart title="Reviews" data={DATA} />);
    const plainBars = screen.getAllByTestId("chart-bar");
    expect(rectX(plainBars[0] as Element)).toBeLessThan(rectX(plainBars[2] as Element));
    plain.unmount();
    render(<BarChart title="Reviews" data={DATA} timeAxis />);
    const bars = screen.getAllByTestId("chart-bar");
    expect(rectX(bars[0] as Element)).toBeGreaterThan(rectX(bars[2] as Element));
  });

  it("a chart without a time axis keeps ArrowRight going forward in RTL (finding 2)", async () => {
    setDir("rtl");
    const user = userEvent.setup();
    render(<Histogram title="Intervals" data={DATA} />);
    focusPlot("Intervals");
    await user.keyboard("{ArrowRight}");
    expect(status()).toHaveTextContent("Mon");
    await user.keyboard("{ArrowRight}");
    expect(status()).toHaveTextContent("Tue");
    await user.keyboard("{ArrowLeft}");
    expect(status()).toHaveTextContent("Mon");
  });

  it("the donut in RTL: ArrowRight and ArrowDown agree, as in LTR (finding 2)", async () => {
    const slices = [
      { key: "a", label: "New", value: 3, color: "chart-new" as const },
      { key: "b", label: "Young", value: 2, color: "chart-young" as const },
      { key: "c", label: "Mature", value: 1, color: "chart-mature" as const },
    ];
    const user = userEvent.setup();
    const walk = async (dir: "ltr" | "rtl") => {
      setDir(dir);
      const { unmount } = render(<DonutChart title="Cards" slices={slices} />);
      focusPlot("Cards");
      const seen: (string | null)[] = [];
      for (const key of ["{ArrowRight}", "{ArrowDown}", "{ArrowLeft}", "{ArrowUp}"]) {
        await user.keyboard(key);
        seen.push(status().textContent);
      }
      unmount();
      return seen;
    };
    const ltr = await walk("ltr");
    expect(ltr[0]).toContain("New");
    expect(ltr[1]).toContain("Young");
    expect(await walk("rtl")).toEqual(ltr);
  });
});

// Round 2, findings 3 and 4. Label order must hold in any engine (not only through the SVG-1.1-
// undefined `unicode-bidi: plaintext`): in a mirrored plot every label is wrapped in FSI ... PDI.
// Everywhere else the plot reads left to right exactly as before a4, so nothing is added.
describe("chart text isolation (round 2, findings 3 and 4)", () => {
  const FSI = "\u2068";
  const PDI = "\u2069";
  const plotTexts = (c: HTMLElement) => [...c.querySelectorAll("svg text")];
  const LABELS = [{ key: "a", label: "28d+", values: [3] }];

  it("a mirrored plot wraps every label in FSI ... PDI, around the label as given (finding 3)", () => {
    setDir("rtl");
    const { container } = render(<BarChart title="Reviews" data={LABELS} timeAxis />);
    const texts = plotTexts(container);
    expect(texts.length).toBeGreaterThan(1);
    for (const t of texts) {
      expect(t.textContent.startsWith(FSI), t.textContent).toBe(true);
      expect(t.textContent.endsWith(PDI), t.textContent).toBe(true);
    }
    expect(texts.map((t) => t.textContent)).toContain(`${FSI}28d+${PDI}`);
  });

  it("a left-to-right plot has no isolation marks and no unicode-bidi (finding 4)", () => {
    setDir("ltr");
    const { container } = render(<BarChart title="Reviews" data={LABELS} timeAxis />);
    for (const t of plotTexts(container)) {
      expect(t.textContent).not.toMatch(/[\u2066-\u2069]/);
      expect(t.hasAttribute("unicode-bidi")).toBe(false);
    }
  });

  it("a chart without a time axis in an RTL document is plain too (finding 4)", () => {
    setDir("rtl");
    const { container } = render(<Histogram title="Intervals" data={LABELS} />);
    for (const t of plotTexts(container)) {
      expect(t.textContent).not.toMatch(/[\u2066-\u2069]/);
      expect(t.hasAttribute("unicode-bidi")).toBe(false);
    }
  });

  // A donut label that starts with a Hebrew letter in an English UI reads as it did before a4:
  // nothing is added to the text and no bidi property sits on it, so the left-to-right base
  // direction of the svg decides, as it always did.
  it("a donut label starting with a Hebrew letter is untouched in an English UI (finding 4)", () => {
    setDir("ltr");
    const slices = [{ key: "a", label: "New", value: 3, color: "chart-new" as const }];
    const { container } = render(
      <DonutChart title="Cards" slices={slices} centreLabel="עברית 12" />,
    );
    const shown = plotTexts(container).find((t) => t.textContent.includes("עברית"));
    expect(shown?.textContent).toBe("עברית 12");
    expect(shown?.hasAttribute("unicode-bidi")).toBe(false);
    expect(container.querySelector("svg")?.style.direction).toBe("ltr");
  });

  it("every label in the plot isolates its own text direction", () => {
    setDir("rtl");
    const { container } = render(
      <BarChart title="Reviews" data={[{ key: "a", label: "28d+", values: [3] }]} timeAxis />,
    );
    const texts = [...container.querySelectorAll("svg text")];
    expect(texts.length).toBeGreaterThan(1);
    for (const t of texts) expect(t.getAttribute("unicode-bidi")).toBe("plaintext");
  });

  it("the tooltip isolates its title, labels and values with bdi", async () => {
    setDir("rtl");
    const user = userEvent.setup();
    render(<BarChart title="Reviews" data={[{ key: "a", label: "28d+", values: [3] }]} timeAxis />);
    focusPlot("Reviews");
    await user.keyboard("{Home}");
    const tip = screen.getByTestId("chart-tooltip");
    const isolated = [...tip.querySelectorAll("bdi")].map((b) => b.textContent);
    expect(isolated).toEqual(expect.arrayContaining(["28d+", "Reviews", "3"]));
  });

  it("a left-to-right tooltip adds no bdi, even for a label starting with a Hebrew letter", async () => {
    setDir("ltr");
    const user = userEvent.setup();
    render(
      <BarChart title="Reviews" data={[{ key: "a", label: "עברית 12", values: [3] }]} timeAxis />,
    );
    focusPlot("Reviews");
    await user.keyboard("{Home}");
    const tip = screen.getByTestId("chart-tooltip");
    expect(tip.querySelectorAll("bdi")).toHaveLength(0);
    expect(tip).toHaveTextContent("עברית 12");
  });
});

// Finding 6: the paths the first round left untested.
describe("mirrored paths (finding 6)", () => {
  it("the bar chart pointer hit-test maps a bar's mirrored x back to its datum", () => {
    setDir("rtl");
    render(<BarChart title="Reviews" data={DATA} timeAxis />);
    const plot = screen.getByRole("group", { name: "Reviews" });
    const bars = screen.getAllByTestId("chart-bar");
    bars.forEach((bar, i) => {
      const rect = bar.querySelector("rect");
      const x = Number(rect?.getAttribute("x")) + Number(rect?.getAttribute("width")) / 2;
      fireEvent.pointerMove(plot, { clientX: x, clientY: 40 });
      expect(status()).toHaveTextContent(DATA[i]?.label ?? "?");
    });
  });

  it("the bar chart pointer hit-test is untouched without a time axis", () => {
    setDir("rtl");
    render(<BarChart title="Reviews" data={DATA} />);
    const plot = screen.getByRole("group", { name: "Reviews" });
    screen.getAllByTestId("chart-bar").forEach((bar, i) => {
      const rect = bar.querySelector("rect");
      const x = Number(rect?.getAttribute("x")) + Number(rect?.getAttribute("width")) / 2;
      fireEvent.pointerMove(plot, { clientX: x, clientY: 40 });
      expect(status()).toHaveTextContent(DATA[i]?.label ?? "?");
    });
  });

  it("the stacked highlight sits on the active bar, mirrored", async () => {
    const user = userEvent.setup();
    for (const dir of ["rtl", "ltr"] as const) {
      setDir(dir);
      const { container, unmount } = render(<BarChart title="Reviews" data={DATA} timeAxis />);
      focusPlot("Reviews");
      await user.keyboard("{Home}");
      const highlight = container.querySelector("rect.fill-fill-3");
      const bar = screen.getAllByTestId("chart-bar")[0]?.querySelector("rect");
      if (!highlight || !bar) throw new Error("no highlight or bar");
      const centre = (el: Element) =>
        Number(el.getAttribute("x")) + Number(el.getAttribute("width")) / 2;
      expect(centre(highlight)).toBeCloseTo(centre(bar), 5);
      unmount();
    }
  });

  it("the heatmap tooltip anchors to the mirrored x", async () => {
    const user = userEvent.setup();
    const today = new Date(2026, 10, 18);
    const probe = async (dir: "ltr" | "rtl") => {
      setDir(dir);
      const { unmount } = render(
        <HeatmapCalendar title="Calendar" days={[]} today={today} weeks={4} messages={fmtDate} />,
      );
      focusPlot("Calendar");
      await user.keyboard("{Home}");
      const left = Number.parseFloat(screen.getByTestId("chart-tooltip").style.left);
      unmount();
      return left;
    };
    const ltr = await probe("ltr");
    expect(await probe("rtl")).toBeCloseTo(WIDTH - ltr, 5);
  });

  const endDot = (container: HTMLElement) =>
    Number(container.querySelector("circle")?.getAttribute("cx"));

  it("the sparkline component puts the newest point leftmost in RTL when it is a time axis", () => {
    setDir("rtl");
    const mirrored = render(<Sparkline label="x" values={[1, 2, 3, 4]} timeAxis />);
    expect(endDot(mirrored.container)).toBeLessThan(60);
    mirrored.unmount();
    const plain = render(<Sparkline label="x" values={[1, 2, 3, 4]} />);
    expect(endDot(plain.container)).toBeGreaterThan(60);
  });

  it("the sparkline component keeps the newest point rightmost in LTR (control)", () => {
    setDir("ltr");
    const { container } = render(<Sparkline label="x" values={[1, 2, 3, 4]} timeAxis />);
    expect(endDot(container)).toBeGreaterThan(60);
  });

  it("a chart follows a direction change after it mounted", async () => {
    setDir("ltr");
    render(<BarChart title="Reviews" data={DATA} timeAxis />);
    const bars = () => screen.getAllByTestId("chart-bar");
    expect(rectX(bars()[0] as Element)).toBeLessThan(rectX(bars()[2] as Element));
    act(() => {
      setDir("rtl");
    });
    await waitFor(() => {
      expect(rectX(bars()[0] as Element)).toBeGreaterThan(rectX(bars()[2] as Element));
    });
  });
});

// Round 1 finding 3 and round 2 findings 1, 2 and 6: left-to-right users see no change. While the
// app language is the English source (no translation catalogue ships yet), numbers and dates use
// the system's formats exactly as before a4; only the digits are forced to Western (A-I18N-DIGITS).
describe("chart formatting keeps the system's formats (review rounds 1 and 2)", () => {
  const SAMPLE = new Date(2026, 10, 18);
  const DATE_OPTS: Intl.DateTimeFormatOptions = {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
  };
  /** What `new Intl.DateTimeFormat()` resolves to: ICU's default, which follows the region. */
  function system(tag: string) {
    vi.restoreAllMocks(); // a second call must wrap the real method, not the first spy
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called with `this` below
    const real = Intl.DateTimeFormat.prototype.resolvedOptions;
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (
      this: Intl.DateTimeFormat,
    ) {
      return { ...real.call(this), locale: tag };
    });
    resetFormatCache();
  }
  afterEach(() => {
    vi.restoreAllMocks();
    resetFormatCache();
  });

  it("en-GB system, English app: dates and numbers stay British", () => {
    system("en-GB");
    setLocale("en");
    const british = new Intl.DateTimeFormat("en-GB", DATE_OPTS).format(SAMPLE);
    expect(british).not.toBe(new Intl.DateTimeFormat("en-US", DATE_OPTS).format(SAMPLE));
    expect(M.formatDate(SAMPLE)).toBe(british);
  });

  it("de-CH system, German app: the Swiss separators stay", () => {
    system("de-CH");
    setLocale("de");
    expect(M.formatNumber(1234567.5)).toBe(new Intl.NumberFormat("de-CH").format(1234567.5));
    expect(M.formatNumber(1234567.5)).not.toBe(new Intl.NumberFormat("de").format(1234567.5));
  });

  // Round 2, finding 1. BEFORE (round 1), the test "a system language that is not the app's gives
  // way to the app language": system de-CH, app en, expected "1,234.5" (US formats). It locked in
  // the change the finding names: no catalogue ships, so the app language is always en, and every
  // German or French machine lost its own dates and separators.
  // AFTER: while the English source is active the system's formats stay (the pre-a4 behaviour);
  // the app language wins only once a real translation is active (the French case below).
  it("English source active: a de-DE system keeps its dates and separators (finding 1)", () => {
    system("de-DE");
    setLocale("en");
    expect(M.formatNumber(1234.5)).toBe("1.234,5");
    expect(M.formatDate(SAMPLE)).toBe(new Intl.DateTimeFormat("de-DE", DATE_OPTS).format(SAMPLE));
  });

  it("English source active: a fr-FR system keeps its formats, with Western digits (finding 1)", () => {
    system("fr-FR");
    setLocale("en");
    expect(M.formatDate(SAMPLE)).toBe(new Intl.DateTimeFormat("fr-FR", DATE_OPTS).format(SAMPLE));
    expect(M.formatNumber(1234.5)).toBe(new Intl.NumberFormat("fr-FR").format(1234.5));
  });

  it("an Arabic-digit system keeps its month names but shows Western digits (finding 1)", () => {
    system("ar-EG");
    setLocale("en");
    expect(M.formatNumber(1234.5)).not.toMatch(/[٠-٩]/);
    expect(M.formatDate(SAMPLE)).toBe(
      new Intl.DateTimeFormat("ar-EG-u-nu-latn", DATE_OPTS).format(SAMPLE),
    );
  });

  it("a translated app language wins over a system in another language (finding 1)", () => {
    system("de-CH");
    setLocale("fr");
    expect(M.formatNumber(1234.5)).toBe(new Intl.NumberFormat("fr").format(1234.5));
  });

  // Round 2, finding 2: the source is what `Intl(undefined)` resolved to (ICU's default, which
  // follows the region), not `navigator.language` (the UI-language preference).
  it("language en-US with region GB keeps en-GB dates (finding 2)", () => {
    system("en-GB");
    vi.spyOn(window.navigator, "language", "get").mockReturnValue("en-US");
    setLocale("en");
    expect(M.formatDate(SAMPLE)).toBe(new Intl.DateTimeFormat("en-GB", DATE_OPTS).format(SAMPLE));
  });

  it("a script mismatch is not a match (zh-TW system, Simplified Chinese app)", () => {
    system("zh-TW");
    setLocale("zh-Hans");
    expect(M.formatDate(SAMPLE)).toBe(new Intl.DateTimeFormat("zh-Hans", DATE_OPTS).format(SAMPLE));
  });

  it("pseudo-locales format as English, whatever ICU or the system knows (finding 6)", () => {
    // en-GB is the case that tells the two rules apart: it is the same language as the pseudo
    // locale's English, so only an early return (not the language match) keeps it out.
    for (const tag of ["de-DE", "en-GB"]) {
      system(tag);
      for (const code of ["ar-XB", "en-XA"]) {
        setLocale(code, {}, true);
        expect(M.formatDate(SAMPLE), `${code} on ${tag}`).toBe(
          new Intl.DateTimeFormat("en-US", DATE_OPTS).format(SAMPLE),
        );
        expect(M.formatNumber(1234.5)).toBe("1,234.5");
      }
    }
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
