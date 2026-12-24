// Study's messages stay clear of the answer bar: the room it reports for them (DESIGN_SYSTEM §5.3).
import { act, fireEvent, screen } from "@testing-library/react";
import { renderThemed } from "../../design/testing";
import { Reviewer } from "./Reviewer";
import { StudySession } from "./session";
import { fakeApi } from "./test-fixtures";
import { TOAST_ROOM } from "./toast-room";

/** Reports sizes only for what it was asked to observe, as the browser's does. */
class FakeResizeObserver {
  static all: FakeResizeObserver[] = [];
  readonly observed = new Set<Element>();
  constructor(private readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.all.push(this);
  }
  observe(target: Element) {
    this.observed.add(target);
  }
  unobserve(target: Element) {
    this.observed.delete(target);
  }
  disconnect() {
    this.observed.clear();
  }
  /** The browser's report for `target`: its border box is `height` px tall. */
  static report(target: Element, height: number) {
    const entry = { target, borderBoxSize: [{ blockSize: height, inlineSize: 800 }] };
    for (const observer of FakeResizeObserver.all)
      if (observer.observed.has(target))
        observer.callback([entry as unknown as ResizeObserverEntry], observer);
  }
  static watching = (target: Element) =>
    FakeResizeObserver.all.filter((o) => o.observed.has(target)).length;
}

const rootStyle = document.documentElement.style;
const room = () => rootStyle.getPropertyValue(TOAST_ROOM);

async function flush() {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
}

async function study(count = 3) {
  const f = fakeApi(count);
  const session = new StudySession(f.api);
  const utils = renderThemed(<Reviewer session={session} deckName="Spanish" />);
  await act(() => session.start());
  await flush();
  const footer = utils.container.querySelector("footer");
  if (!footer) throw new Error("no answer bar");
  return { ...f, ...utils, session, footer };
}

const reveal = () => {
  fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
};
const answerGood = async () => {
  fireEvent.click(screen.getByRole("button", { name: /^Good\b/ }));
  await flush();
};

describe("the room Study keeps for its answer bar", () => {
  beforeEach(() => {
    FakeResizeObserver.all = [];
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("is the bar's height, follows it, and goes with the bar", async () => {
    const t = await study();
    expect(room()).toBe("");
    FakeResizeObserver.report(t.footer, 105);
    expect(room()).toBe("105px");
    // A larger text size, then the intervals switched off.
    FakeResizeObserver.report(t.footer, 126.5);
    expect(room()).toBe("126.5px");
    FakeResizeObserver.report(t.footer, 81);
    expect(room()).toBe("81px");
    // A screen kept but hidden takes no room.
    FakeResizeObserver.report(t.footer, 0);
    expect(room()).toBe("");
    FakeResizeObserver.report(t.footer, 105);
    t.unmount();
    expect(room()).toBe("");
    expect(FakeResizeObserver.watching(t.footer)).toBe(0);
  });

  it("writes nothing on a reveal or on the next card", async () => {
    const t = await study(4);
    FakeResizeObserver.report(t.footer, 105);
    expect(room()).toBe("105px");
    const observers = FakeResizeObserver.all.length;
    const set = vi.spyOn(rootStyle, "setProperty");
    const remove = vi.spyOn(rootStyle, "removeProperty");
    const measured = vi.spyOn(t.footer, "getBoundingClientRect");
    for (let card = 0; card < 3; card += 1) {
      reveal();
      await answerGood();
    }
    expect(t.answers).toHaveLength(3);
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    expect(measured).not.toHaveBeenCalled();
    expect(FakeResizeObserver.all).toHaveLength(observers);
    expect(FakeResizeObserver.watching(t.footer)).toBe(1);
    // The same height reported again (a new width) writes nothing either.
    FakeResizeObserver.report(t.footer, 105);
    expect(set).not.toHaveBeenCalled();
    expect(room()).toBe("105px");
  });

  it("goes on the end screen, which has no bar", async () => {
    const t = await study(1);
    FakeResizeObserver.report(t.footer, 105);
    expect(room()).toBe("105px");
    reveal();
    await answerGood();
    expect(t.session.getSnapshot().phase).toBe("done");
    expect(room()).toBe("");
  });

  it("goes on the error screen, which has no bar", async () => {
    const t = await study();
    FakeResizeObserver.report(t.footer, 105);
    expect(room()).toBe("105px");
    t.api.fail.queue = true;
    await act(() => t.session.start());
    await flush();
    expect(t.session.getSnapshot().phase).toBe("error");
    expect(room()).toBe("");
  });

  it("with two Reviewers on a page, is the taller bar's until that one leaves", async () => {
    const a = await study();
    const b = await study();
    FakeResizeObserver.report(a.footer, 105);
    FakeResizeObserver.report(b.footer, 126);
    expect(room()).toBe("126px");
    b.unmount();
    expect(room()).toBe("105px");
    a.unmount();
    expect(room()).toBe("");
  });
});
