import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import type { InsightsNode } from "../../ipc/bindings";
import { isLowSample, LOW_SAMPLE_REVIEWS } from "./model";
import { RetentionValue } from "./RetentionValue";

type Retention = InsightsNode["retention"];

const retention = (current: number | null, reviewsCurrent: number): Retention => ({
  current,
  previous: 0.9,
  deltaPp: 1,
  target: 0.9,
  targetIsMixed: false,
  reviewsCurrent,
  reviewsPrevious: 50,
});

describe("isLowSample (plan M1: fewer than 20 reviews)", () => {
  it("is true at 19, false at 20, and false when there is no figure", () => {
    expect(LOW_SAMPLE_REVIEWS).toBe(20);
    expect(isLowSample(retention(0.9, 19))).toBe(true);
    expect(isLowSample(retention(0.9, 20))).toBe(false);
    expect(isLowSample(retention(0.9, 0))).toBe(true);
    expect(isLowSample(retention(null, 0))).toBe(false);
  });
});

describe("RetentionValue (INSIGHTS-LOW-SAMPLE-DIM)", () => {
  it("19 reviews: dimmed, focusable, described by 'Based on 19 reviews.'", () => {
    renderThemed(<RetentionValue retention={retention(0.9, 19)} />);
    const value = screen.getByText("90%");
    expect(value).toHaveAttribute("data-low-sample", "true");
    expect(value).toHaveClass("text-label-2");
    expect(value).toHaveAttribute("tabindex", "0");
    expect(value).toHaveAccessibleDescription("Based on 19 reviews.");
  });

  it("1 review reads 'Based on 1 review.'", () => {
    renderThemed(<RetentionValue retention={retention(1, 1)} />);
    expect(screen.getByText("100%")).toHaveAccessibleDescription("Based on 1 review.");
  });

  it("20 reviews: plain value, no dim, no tooltip target", () => {
    renderThemed(<RetentionValue retention={retention(0.9, 20)} />);
    const value = screen.getByText("90%");
    expect(value).not.toHaveAttribute("data-low-sample");
    expect(value).not.toHaveClass("text-label-2");
    expect(value).not.toHaveAttribute("tabindex");
  });

  it("no figure: 'No data', never dimmed", () => {
    renderThemed(<RetentionValue retention={retention(null, 0)} />);
    const value = screen.getByText("No data");
    expect(value).not.toHaveAttribute("data-low-sample");
    expect(value).not.toHaveClass("text-label-2");
  });

  it("the tooltip shows the count on hover", async () => {
    renderThemed(<RetentionValue retention={retention(0.9, 19)} />);
    await userEvent.setup().hover(screen.getByText("90%"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));
    // The description (screen reader text) and the tooltip popup both say it.
    expect(await screen.findAllByText("Based on 19 reviews.")).toHaveLength(2);
  });
});
