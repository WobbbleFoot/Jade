import { render, screen } from "@testing-library/react";
import { LineChart } from "./CartesianChart";

/** Every y coordinate in an SVG path (absolute M/L/C commands: x,y pairs). */
function pathYs(d: string): number[] {
  const numbers = (d.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number);
  return numbers.filter((_, i) => i % 2 === 1);
}

describe("LineChart curve (P10.07 follow-up of P10.06)", () => {
  it("is monotone: spiky counts never overshoot below zero or above the peak", () => {
    // Hourly breakdown shape: zeros with isolated spikes. A cardinal/natural curve dips below
    // the baseline and above the peak between points, misstating counts.
    const data = Array.from({ length: 12 }, (_, h) => ({
      key: String(h),
      label: String(h),
      values: [h % 4 === 0 ? 40 : 0],
    }));
    render(<LineChart title="Hourly" data={data} />);
    const line = screen.getByTestId("chart-line");
    const ys = pathYs(line.querySelector("path")?.getAttribute("d") ?? "");
    expect(ys.length).toBeGreaterThan(data.length);
    // Control points of a monotone cubic stay within the y range of the data points.
    const points = ys.filter((_, i) => i === 0 || i % 3 === 0);
    const top = Math.min(...points);
    const bottom = Math.max(...points);
    for (const y of ys) {
      expect(y).toBeGreaterThanOrEqual(top - 1e-6);
      expect(y).toBeLessThanOrEqual(bottom + 1e-6);
    }
  });
});
