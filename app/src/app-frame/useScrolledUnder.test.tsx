/**
 * AW-MOTION (DESIGN_SYSTEM §2.5, Scroll): the toolbar gains its hairline and material once content
 * scrolls beneath it. `useScrolledUnder` reports that from the screen's own scroller.
 */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef } from "react";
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

  it("re-reads when a tab switch puts a new scroller in, with no scroll event", async () => {
    // Settings and Notetypes: each tab has its own scroller; a new one mounts at the top.
    function Tabbed({ tab }: { tab: "a" | "b" }) {
      const ref = useRef<HTMLElement>(null);
      const scrolled = useScrolledUnder(ref, "settings");
      return (
        <>
          <output data-testid="scrolled">{String(scrolled)}</output>
          <main ref={ref}>
            <div key={tab} data-testid={tab} data-screen-scroller={tab}>
              <p>tab {tab}</p>
            </div>
          </main>
        </>
      );
    }
    const { rerender } = render(<Tabbed tab="a" />);
    scrollTo(screen.getByTestId("a"), 120);
    expect(screen.getByTestId("scrolled")).toHaveTextContent("true");

    rerender(<Tabbed tab="b" />);
    expect(screen.getByTestId("b").scrollTop).toBe(0);
    await waitFor(() => {
      expect(screen.getByTestId("scrolled")).toHaveTextContent("false");
    });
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
