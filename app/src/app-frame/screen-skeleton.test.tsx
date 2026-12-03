/**
 * AW-MOTION (DESIGN_SYSTEM §2.5 "Hold, then swap"): while a screen's code loads, the frame shows
 * a skeleton shaped like the screen, only after 150 ms (a fast load never flashes), and no
 * spinner. Screen readers still hear that it is busy, and the page keeps exactly one h1.
 */
import { act, screen } from "@testing-library/react";
import { lazy } from "react";
import { SKELETON_DELAY_MS } from "../design/primitives/Skeleton";
import { renderThemed } from "../design/testing";
import { type ScreenId } from "./navigation";
import { Screen, screenKind } from "./screens";
import { STRINGS } from "./strings";

const context = {
  onExit: () => undefined,
  onBrowse: () => undefined,
  onOpenDeck: () => undefined,
  onStudy: () => undefined,
  onOpenStats: () => undefined,
  onOpenCardInfo: () => undefined,
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function renderLoading(id: ScreenId) {
  const NeverLoads = lazy(() => new Promise<never>(() => undefined));
  return renderThemed(
    <main>
      <Screen screen={id} registry={{ [id]: NeverLoads }} {...context} />
    </main>,
  );
}

describe.each([
  ["today", "title"],
  ["decks", "title"],
  ["deck", "title"],
  ["browse", "tool"],
  ["settings", "tool"],
] as const)("while %s's code loads", (id, kind) => {
  it(`shows nothing before ${String(SKELETON_DELAY_MS)} ms, then a ${kind}-screen skeleton`, () => {
    expect(screenKind(id)).toBe(kind);
    const view = renderLoading(id);
    const shape = () => view.container.querySelector("[data-skeleton-shape]");

    act(() => {
      vi.advanceTimersByTime(SKELETON_DELAY_MS - 1);
    });
    expect(shape()).toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(shape()).toHaveAttribute("data-skeleton-shape", kind);
    expect(shape()).toHaveAttribute("aria-hidden", "true");
  });

  it("is busy for screen readers, with the status text, one h1 and no spinner", () => {
    const view = renderLoading(id);
    act(() => {
      vi.advanceTimersByTime(SKELETON_DELAY_MS);
    });
    expect(view.container.querySelector("[aria-busy='true']")).not.toBeNull();
    expect(screen.getByText(STRINGS.loading)).toHaveClass("sr-only");
    expect(view.container.querySelectorAll("main h1")).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(STRINGS.screens[id]);
    expect(view.container.querySelector("svg")).toBeNull();
  });
});

describe("a title screen's skeleton", () => {
  it("has a title block, a lead line and tiles", () => {
    const view = renderLoading("today");
    act(() => {
      vi.advanceTimersByTime(SKELETON_DELAY_MS);
    });
    const parts = [...view.container.querySelectorAll("[data-skeleton-part]")].map((el) =>
      el.getAttribute("data-skeleton-part"),
    );
    expect(parts).toEqual(["title", "lead", "tile", "tile"]);
  });
});
