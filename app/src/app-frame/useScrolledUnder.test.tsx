/**
 * AW-MOTION (DESIGN_SYSTEM §2.5, Scroll): the toolbar gains its hairline and material once content
 * scrolls beneath it. `useScrolledUnder` reports that from the screen's own scroller.
 */
import { fireEvent, render, screen } from "@testing-library/react";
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
