/**
 * usePresenceList (SIZE-2): the CSS replacement for Motion's AnimatePresence. A removed item
 * stays rendered, marked absent, until its exit transition has had time to finish.
 */
import { act, render, screen } from "@testing-library/react";
import { usePresenceList } from "./presence";

interface Item {
  id: string;
  text: string;
}

function List({ items, exitMs = 200 }: { items: readonly Item[]; exitMs?: number }) {
  const entries = usePresenceList(items, (item) => item.id, exitMs);
  return (
    <ul>
      {entries.map(({ key, item, present, appear }) => (
        <li key={key} data-present={String(present)} data-appear={String(appear)}>
          {item.text}
        </li>
      ))}
    </ul>
  );
}

const A: Item = { id: "a", text: "A" };
const B: Item = { id: "b", text: "B" };
const C: Item = { id: "c", text: "C" };

const rows = () =>
  screen
    .queryAllByRole("listitem")
    .map((li) => `${li.textContent}:${li.dataset["present"] ?? ""}:${li.dataset["appear"] ?? ""}`);

describe("usePresenceList", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("items there on the first render are present and do not animate in", () => {
    render(<List items={[A, B]} />);
    expect(rows()).toEqual(["A:true:false", "B:true:false"]);
  });

  it("an added item is appended and animates in", () => {
    const view = render(<List items={[A]} />);
    view.rerender(<List items={[A, B]} />);
    expect(rows()).toEqual(["A:true:false", "B:true:true"]);
  });

  it("a removed item stays in place, absent, until the exit time has passed", () => {
    const view = render(<List items={[A, B, C]} exitMs={200} />);
    view.rerender(<List items={[A, C]} exitMs={200} />);
    expect(rows()).toEqual(["A:true:false", "B:false:false", "C:true:false"]);
    act(() => {
      vi.advanceTimersByTime(199);
    });
    expect(rows()).toHaveLength(3);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(rows()).toEqual(["A:true:false", "C:true:false"]);
  });

  it("each removed item leaves on its own schedule", () => {
    const view = render(<List items={[A, B]} exitMs={200} />);
    view.rerender(<List items={[B]} exitMs={200} />);
    act(() => {
      vi.advanceTimersByTime(150);
    });
    view.rerender(<List items={[]} exitMs={200} />);
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(rows()).toEqual(["B:false:false"]);
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(rows()).toEqual([]);
  });

  it("an item that comes back while leaving is present again and is not removed", () => {
    const view = render(<List items={[A]} exitMs={200} />);
    view.rerender(<List items={[]} exitMs={200} />);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    view.rerender(<List items={[A]} exitMs={200} />);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(rows()).toEqual(["A:true:false"]);
  });

  it("shows the latest version of an item that is still present", () => {
    const view = render(<List items={[A]} />);
    view.rerender(<List items={[{ id: "a", text: "A2" }]} />);
    expect(rows()).toEqual(["A2:true:false"]);
  });

  it("with no exit time, a removed item goes at once", () => {
    const view = render(<List items={[A]} exitMs={0} />);
    view.rerender(<List items={[]} exitMs={0} />);
    act(() => {
      vi.advanceTimersByTime(0);
    });
    expect(rows()).toEqual([]);
  });
});
