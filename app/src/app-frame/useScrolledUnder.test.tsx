/**
 * AW-MOTION (DESIGN_SYSTEM §2.5, Scroll): the toolbar gains its hairline and material once content
 * scrolls beneath it. `useScrolledUnder` reports that from the screen's own scroller.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef, useState } from "react";
import { useScrolledUnder } from "./useScrolledUnder";

function Probe({ route }: { route: string }) {
  const ref = useRef<HTMLElement>(null);
  const scrolled = useScrolledUnder(ref, route);
  return (
    <>
      <output data-testid="scrolled">{String(scrolled)}</output>
      <main ref={ref}>
        <div data-testid="scroller" data-screen-scroller="">
          <p>content</p>
          <div data-testid="inner">
            <p>a text area, a code editor, a strip</p>
          </div>
        </div>
      </main>
    </>
  );
}

function scrollTo(element: HTMLElement, top: number) {
  element.scrollTop = top;
  fireEvent.scroll(element);
}

describe("useScrolledUnder", () => {
  it("is true while the screen's scroller is past the top, false back at 0", () => {
    render(<Probe route="today" />);
    const state = screen.getByTestId("scrolled");
    const scroller = screen.getByTestId("scroller");
    expect(state).toHaveTextContent("false");

    scrollTo(scroller, 40);
    expect(state).toHaveTextContent("true");

    scrollTo(scroller, 0);
    expect(state).toHaveTextContent("false");
  });

  it("ignores an inner scroller: the page stays scrolled while it moves", () => {
    render(<Probe route="today" />);
    scrollTo(screen.getByTestId("scroller"), 120);
    scrollTo(screen.getByTestId("inner"), 30);
    scrollTo(screen.getByTestId("inner"), 0);
    expect(screen.getByTestId("scrolled")).toHaveTextContent("true");
  });

  it("resets to false when the route changes", () => {
    const { rerender } = render(<Probe route="today" />);
    scrollTo(screen.getByTestId("scroller"), 40);
    expect(screen.getByTestId("scrolled")).toHaveTextContent("true");

    rerender(<Probe route="decks" />);
    expect(screen.getByTestId("scrolled")).toHaveTextContent("false");
  });

  // Settings and Notetypes: each tab has its own scroller; a new one mounts at the top. The tab
  // changes on input in the page (a click, or arrow keys in the tab list).
  function Tabbed() {
    const ref = useRef<HTMLElement>(null);
    const scrolled = useScrolledUnder(ref, "settings");
    const [tab, setTab] = useState<"a" | "b">("a");
    return (
      <>
        <output data-testid="scrolled">{String(scrolled)}</output>
        <main ref={ref}>
          <button
            type="button"
            onClick={() => {
              setTab("b");
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") setTab("b");
            }}
          >
            Tab B
          </button>
          <div key={tab} data-testid={tab} data-screen-scroller={tab}>
            <p>tab {tab}</p>
          </div>
        </main>
      </>
    );
  }

  it("re-reads when a tab switch puts a new scroller in, with no scroll event", async () => {
    render(<Tabbed />);
    scrollTo(screen.getByTestId("a"), 120);
    expect(screen.getByTestId("scrolled")).toHaveTextContent("true");

    fireEvent.click(screen.getByRole("button", { name: "Tab B" }));
    expect(screen.getByTestId("b").scrollTop).toBe(0);
    await waitFor(() => {
      expect(screen.getByTestId("scrolled")).toHaveTextContent("false");
    });
  });

  it("re-reads when a tab switch by keyboard puts a new scroller in", async () => {
    render(<Tabbed />);
    scrollTo(screen.getByTestId("a"), 120);
    expect(screen.getByTestId("scrolled")).toHaveTextContent("true");

    const tabB = screen.getByRole("button", { name: "Tab B" });
    fireEvent.keyDown(tabB, { key: "ArrowRight" });
    fireEvent.keyUp(tabB, { key: "ArrowRight" });
    expect(screen.getByTestId("b").scrollTop).toBe(0);
    await waitFor(() => {
      expect(screen.getByTestId("scrolled")).toHaveTextContent("false");
    });
  });

  it("doesn't look for the scroller on DOM changes without input (Browse's rows churn)", async () => {
    render(<Probe route="browse" />);
    const scroller = screen.getByTestId("scroller");
    scrollTo(scroller, 40);
    const main = scroller.closest("main");
    if (!main) throw new Error("no main");
    const reads = vi.spyOn(main, "querySelector");

    for (let i = 0; i < 50; i += 1) {
      const row = document.createElement("p");
      scroller.append(row);
      row.remove();
    }
    // Past any observer's delivery and the next frame.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(reads).not.toHaveBeenCalled();
    expect(screen.getByTestId("scrolled")).toHaveTextContent("true");
  });

  it("ignores scrolling outside the element", () => {
    render(
      <>
        <div data-testid="outside" />
        <Probe route="today" />
      </>,
    );
    scrollTo(screen.getByTestId("outside"), 40);
    expect(screen.getByTestId("scrolled")).toHaveTextContent("false");
  });
});
