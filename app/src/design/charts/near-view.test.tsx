/** SMOOTH: on a screen a chart is drawn when it is in view or near it, once. */
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeResizeObserver } from "../primitives/test-resize-observer";
import { BarChart } from "./CartesianChart";

class FakeIntersectionObserver {
  static all: FakeIntersectionObserver[] = [];
  target: Element | null = null;
  constructor(
    readonly callback: IntersectionObserverCallback,
    readonly options: IntersectionObserverInit,
  ) {
    FakeIntersectionObserver.all.push(this);
  }
  observe(target: Element) {
    this.target = target;
  }
  disconnect() {
    this.target = null;
  }
}

beforeEach(() => {
  FakeResizeObserver.all = [];
  FakeIntersectionObserver.all = [];
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A chart whose plot starts at `top` on a screen 800 px high, before anything is painted. */
function chartAt(top: number, onScreen = true) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return this.hasAttribute("data-screen-scroller")
      ? new DOMRect(0, 0, 1000, 800)
      : new DOMRect(0, top, 1000, 180);
  });
  const chart = (
    <BarChart title="Reviews" data={[{ key: "0", label: "Wed", values: [3] }]} xLabel="Day" />
  );
  render(onScreen ? <div data-screen-scroller="">{chart}</div> : chart);
}
const bars = () => screen.queryAllByTestId("chart-bar").length;
const cells = () => screen.queryAllByRole("rowheader").length;

it("draws a chart in view before the first paint", () => {
  chartAt(700);
  expect([bars(), cells()]).toEqual([1, 1]);
  expect(FakeIntersectionObserver.all).toHaveLength(0);
});

it("outside a screen (the gallery, a sheet) draws every chart", () => {
  chartAt(5000, false);
  expect([bars(), cells()]).toEqual([1, 1]);
});

it("below the view has its title and summary, and is drawn when it comes near, for good", () => {
  chartAt(2000);
  expect([bars(), cells()]).toEqual([0, 0]);
  expect(screen.getByRole("figure", { name: "Reviews" })).toHaveAccessibleDescription(/3 in total/);
  const [near] = FakeIntersectionObserver.all;
  expect(near?.options.root).toBe(document.querySelector("[data-screen-scroller]"));
  const tell = (isIntersecting: boolean) => {
    act(() => {
      near?.callback(
        [{ isIntersecting } as IntersectionObserverEntry],
        near as unknown as IntersectionObserver,
      );
    });
  };
  tell(false);
  expect(bars()).toBe(0);
  tell(true);
  expect([bars(), cells()]).toEqual([1, 1]);
  expect(near?.target).toBeNull();
});
