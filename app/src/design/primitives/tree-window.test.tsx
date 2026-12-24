import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderThemed } from "../testing";
import { Sidebar } from "./Sidebar";
import { FIRST_ROWS, nextRange, WINDOW_FROM } from "./tree-window";

const ROW = 44;
const VIEW = 440;
const nodes = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: String(i), label: `Deck-${String(i)}` }));
const drawn = () => screen.getAllByRole("treeitem").map((row) => Number(row.dataset["treeId"]));

const focused = () => document.activeElement ?? document.body;

describe("nextRange", () => {
  const view = (top: number) => ({ top, bottom: top + VIEW, rowHeight: ROW });

  it("keeps the rows drawn while they cover the view, and moves on before the edge shows", () => {
    const first = { start: 0, end: 40 };
    expect(nextRange(first, 500, view(20 * ROW))).toBe(first);
    expect(nextRange(first, 500, view(27 * ROW))).toEqual({ start: 19, end: 45 });
  });
  it("stops at both ends", () => {
    expect(nextRange({ start: 200, end: 240 }, 500, view(0))).toEqual({ start: 0, end: 18 });
    expect(nextRange({ start: 0, end: 40 }, 500, view(490 * ROW))).toEqual({
      start: 482,
      end: 500,
    });
  });
  it("draws everything where nothing can be measured", () => {
    expect(nextRange({ start: 0, end: 40 }, 500, { top: 0, bottom: 0, rowHeight: 0 })).toEqual({
      start: 0,
      end: 500,
    });
  });
});

describe("a long tree", () => {
  let scrolled = 0;
  beforeEach(() => {
    scrolled = 0;
    // The scroller stands still; the tree moves up inside it.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const role = this.getAttribute("role");
      if (role === "treeitem") return new DOMRect(0, 0, 300, ROW);
      if (role === "tree") return new DOMRect(0, -scrolled, 300, 500 * ROW);
      return new DOMRect(0, 0, 300, VIEW);
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const show = (n = 500, size: "list" | "chrome" = "list") =>
    renderThemed(
      <div data-testid="port" style={{ overflowY: "auto" }}>
        <Sidebar size={size} label="Decks" nodes={nodes(n)} selectionFollowsFocus={false} />
      </div>,
    );
  const scrollTo = (row: number) => {
    scrolled = row * ROW;
    fireEvent.scroll(screen.getByTestId("port"));
  };

  it("draws the rows in view, says how many there are, and keeps the whole height", () => {
    const { container } = show();
    expect(drawn()).toEqual(Array.from({ length: FIRST_ROWS }, (_, i) => i));
    expect(screen.getAllByRole("treeitem")[3]).toHaveAttribute("aria-setsize", "500");
    expect(screen.getAllByRole("treeitem")[3]).toHaveAttribute("aria-posinset", "4");
    const rest = container.querySelector<HTMLElement>("[data-tree-gap]");
    expect(rest?.style.height).toBe("calc(var(--row-list) * 476)");
  });

  it("draws the rows scrolled to at once; the tab stop stays in the page", () => {
    show();
    scrollTo(250);
    expect(drawn()).toEqual([0, ...Array.from({ length: 26 }, (_, i) => i + 242)]);
    expect(screen.getAllByRole("treeitem")[0]).toHaveAttribute("tabindex", "0");
  });

  it("End, Home and typing reach rows that are not drawn", () => {
    show();
    const [first] = screen.getAllByRole("treeitem");
    if (!first) throw new Error("no rows");
    act(() => {
      first.focus();
    });
    fireEvent.keyDown(first, { key: "End" });
    expect(document.activeElement).toHaveAttribute("data-tree-id", "499");
    fireEvent.keyDown(focused(), { key: "Home" });
    expect(document.activeElement).toHaveAttribute("data-tree-id", "0");
    for (const key of "Deck-321") fireEvent.keyDown(focused(), { key });
    expect(document.activeElement).toHaveAttribute("data-tree-id", "321");
  });

  it("a short list, and the app's own sidebar, are drawn whole", () => {
    const { unmount } = show(WINDOW_FROM);
    expect(drawn()).toHaveLength(WINDOW_FROM);
    unmount();
    show(500, "chrome");
    expect(drawn()).toHaveLength(500);
  });
});
