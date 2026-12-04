import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BarChart, LineChart } from "./CartesianChart";
import { MARGINS, type ChartDatum } from "./scales";

const DATA: ChartDatum[] = [
  { key: "a", label: "Mon", values: [1] },
  { key: "b", label: "Tue", values: [4] },
  { key: "c", label: "Wed", values: [2] },
];
// jsdom: the plot width falls back to DEFAULT_CHART_WIDTH (480) and its box sits at 0,0.
const plotWidth = 480 - MARGINS.left - MARGINS.right;
const xOf = (i: number) => MARGINS.left + (plotWidth * (i + 0.5)) / DATA.length;

describe("onActivate (CCR-10)", () => {
  it("fires with the bar index on click", () => {
    const onActivate = vi.fn();
    render(<BarChart title="Reviews" data={DATA} onActivate={onActivate} />);
    fireEvent.click(screen.getByRole("group", { name: "Reviews" }), {
      clientX: xOf(1),
      clientY: 50,
    });
    expect(onActivate).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("fires with the point index on click in a line chart", () => {
    const onActivate = vi.fn();
    render(<LineChart title="Hours" data={DATA} onActivate={onActivate} />);
    fireEvent.click(screen.getByRole("group", { name: "Hours" }), {
      clientX: xOf(2),
      clientY: 50,
    });
    expect(onActivate).toHaveBeenCalledExactlyOnceWith(2);
  });

  it("fires on Enter and Space at the keyboard cursor, not without one", async () => {
    const user = userEvent.setup();
    const onActivate = vi.fn();
    render(<BarChart title="Reviews" data={DATA} onActivate={onActivate} />);
    await user.tab();
    await user.keyboard("{Enter}");
    expect(onActivate).not.toHaveBeenCalled();
    await user.keyboard("{ArrowRight}{ArrowRight}{Enter}");
    expect(onActivate).toHaveBeenLastCalledWith(1);
    await user.keyboard("{ArrowRight}[Space]");
    expect(onActivate).toHaveBeenLastCalledWith(2);
    expect(onActivate).toHaveBeenCalledTimes(2);
  });

  it("does nothing without the prop", async () => {
    // React 19 routes a throw inside an event handler to reportError, not to fireEvent,
    // so a crash shows up only as a window "error" event (TEST-AUDIT-1).
    const onError = vi.fn((e: Event) => {
      e.preventDefault();
    });
    window.addEventListener("error", onError);
    try {
      const user = userEvent.setup();
      render(<BarChart title="Reviews" data={DATA} />);
      const group = screen.getByRole("group", { name: "Reviews" });
      fireEvent.click(group, { clientX: xOf(0), clientY: 50 });
      await user.tab();
      await user.keyboard("{ArrowRight}");
      // fireEvent returns false when the default was prevented: with no prop, Space and
      // Enter at the cursor stay inert and keep their default.
      expect(fireEvent.keyDown(group, { key: " " })).toBe(true);
      expect(fireEvent.keyDown(group, { key: "Enter" })).toBe(true);
      expect(onError).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("error", onError);
    }
  });
});

describe("axis spacing (P11.14)", () => {
  it("leaves at least 10 px between the baseline and the top of the x labels", () => {
    const { container } = render(<BarChart title="Reviews" data={DATA} height={200} />);
    const label = [...container.querySelectorAll("text")].find((t) => t.textContent === "Mon");
    const baseline = 200 - MARGINS.bottom;
    expect(Number(label?.getAttribute("y")) - baseline).toBeGreaterThanOrEqual(10);
    expect(MARGINS.bottom).toBeGreaterThanOrEqual(25);
  });
});
