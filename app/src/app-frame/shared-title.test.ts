/**
 * AW-MOTION-b b1 (DESIGN_SYSTEM §2.5 "Shared element"): the deck name the user activated on Today
 * or Decks glides into the deck page's title. One pair at most is named `deck-title` (the
 * `data-shared-title` mark, which theme.css maps to the name): the activated name in the old
 * state, the deck page's h1 in the new one, and neither once the change has ended or was skipped.
 * No pair below ladder level 3, under Reduce Motion, when the deck page's code is not in within
 * the hold, or when the navigation did not start from a name.
 */
import { cancelScreenChange, changeScreen, withSharedTitle } from "./screen-transition";

/** A view transition as the browser runs it: the old state is read at the call, the update runs later. */
interface FakeRun {
  /** The marked elements when the old snapshot is taken (at the call). */
  old: string[];
  /** The marked elements when the new snapshot is taken (once the update settles). */
  new: string[] | null;
  updated: Promise<void>;
  skipTransition: () => void;
  finished: Promise<void>;
  /** Ends the transition's animations. */
  end: () => void;
}

const marked = () =>
  [...document.querySelectorAll("[data-shared-title]")].map((el) => el.id || el.className);

function installFakeApi() {
  const runs: FakeRun[] = [];
  const api = (update: () => Promise<void> | void) => {
    let end: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => {
      end = resolve;
    });
    const run: FakeRun = {
      old: marked(),
      new: null,
      // The browser calls the update callback after the old snapshot, not inside the call.
      updated: Promise.resolve()
        .then(update)
        .then(() => {
          run.new = marked();
        }),
      skipTransition: () => {
        end();
      },
      finished,
      end: () => {
        end();
      },
    };
    runs.push(run);
    return run;
  };
  Object.defineProperty(document, "startViewTransition", { value: api, configurable: true });
  return runs;
}

/** Today with one deck tile's name; the deck page's h1 goes in when `showDeck` runs. */
function today() {
  document.body.innerHTML = `<main><div data-screen-scroller=""><button class="tile-name">Japanese</button><button class="other">Spanish</button></div></main>`;
  const name = document.querySelector<HTMLElement>(".tile-name");
  if (!name) throw new Error("no tile name");
  const showDeck = () => {
    document.body.innerHTML = `<main><h1 id="deck-title"><bdi>Japanese</bdi></h1></main>`;
  };
  return { name, showDeck };
}

/**
 * A view transition timed like the browser's: the old snapshot is taken at the next frame (16 ms
 * after the call), just before the update callback runs.
 */
function installFrameApi() {
  const runs: { old: string[] | null }[] = [];
  const api = (update: () => Promise<void> | void) => {
    const run: { old: string[] | null } = { old: null };
    runs.push(run);
    setTimeout(() => {
      run.old = marked();
      void update();
    }, 16);
    return { skipTransition: () => undefined, finished: new Promise<void>(() => undefined) };
  };
  Object.defineProperty(document, "startViewTransition", { value: api, configurable: true });
  return runs;
}

/** Gives `el` a layout box (jsdom has none). */
const box = (el: Element, top: number, bottom: number, left = 300, right = 600) =>
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    top,
    bottom,
    left,
    right,
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  } as DOMRect);

/** Lets the `finished` handlers run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  Reflect.deleteProperty(document, "startViewTransition");
  document.documentElement.classList.remove("reduce-motion");
  document.documentElement.removeAttribute("data-nav");
  document.documentElement.removeAttribute("data-screen-kind");
  document.body.innerHTML = "";
});

describe("the shared deck title (§2.5)", () => {
  it("names only the activated name in the old state, the deck page's h1 in the new, then neither", async () => {
    const runs = installFakeApi();
    const { name, showDeck } = today();
    withSharedTitle(name, () => {
      void changeScreen({ direction: "forward", kind: "title", commit: showDeck });
    });
    await settle();
    const run = runs[0];
    if (!run) throw new Error("no transition");
    await run.updated;
    expect(run.old).toEqual(["tile-name"]);
    expect(run.new).toEqual(["deck-title"]);
    run.end();
    await settle();
    expect(marked(), "cleared once the change has ended").toEqual([]);
  });

  it("clears the name when the change is skipped before it swaps", async () => {
    const runs = installFakeApi();
    const { name, showDeck } = today();
    withSharedTitle(name, () => {
      void changeScreen({ direction: "forward", commit: showDeck });
    });
    // At once: the fake's update has not run yet, so the change has not committed.
    cancelScreenChange();
    await runs[0]?.updated;
    await settle();
    expect(runs[0]?.old).toEqual(["tile-name"]);
    expect(marked()).toEqual([]);
  });

  it("clears the first pair when a second navigation skips the first, before its own old snapshot", async () => {
    const runs = installFakeApi();
    const { name, showDeck } = today();
    withSharedTitle(name, () => {
      void changeScreen({ direction: "forward", commit: showDeck });
    });
    await settle();
    await runs[0]?.updated;
    expect(marked()).toEqual(["deck-title"]);
    // Back, while the glide still runs: no pair of its own (one-way), and the h1 is unnamed.
    await changeScreen({ direction: "back", commit: vi.fn() });
    expect(runs[1]?.old).toEqual([]);
    await runs[1]?.updated;
    expect(runs[1]?.new).toEqual([]);
    expect(marked()).toEqual([]);
  });

  it("names nothing for a navigation that did not start from a name", async () => {
    const runs = installFakeApi();
    const { name, showDeck } = today();
    // An activation that led to no screen change leaves nothing armed for the next one.
    withSharedTitle(name, () => undefined);
    void changeScreen({ direction: "forward", commit: showDeck });
    await settle();
    await runs[0]?.updated;
    expect(runs[0]?.old).toEqual([]);
    expect(runs[0]?.new).toEqual([]);
  });

  it("names nothing under Reduce Motion", async () => {
    const runs = installFakeApi();
    document.documentElement.classList.add("reduce-motion");
    const { name, showDeck } = today();
    withSharedTitle(name, () => {
      void changeScreen({ direction: "forward", commit: showDeck });
    });
    await settle();
    await runs[0]?.updated;
    expect(runs[0]?.old).toEqual([]);
    expect(runs[0]?.new).toEqual([]);
  });

  it("names nothing below ladder level 3", async () => {
    const runs = installFakeApi();
    const { name, showDeck } = today();
    withSharedTitle(name, () => {
      void changeScreen({ direction: "forward", commit: showDeck, level: () => 2 });
    });
    await settle();
    await runs[0]?.updated;
    expect(runs).toHaveLength(1);
    expect(runs[0]?.old).toEqual([]);
    expect(runs[0]?.new).toEqual([]);
  });

  it("names nothing when the deck page's code is not in within the hold", async () => {
    vi.useFakeTimers();
    try {
      const runs = installFakeApi();
      const { name, showDeck } = today();
      withSharedTitle(name, () => {
        void changeScreen({
          direction: "forward",
          commit: showDeck,
          prepare: () => new Promise(() => undefined),
        });
      });
      await vi.advanceTimersByTimeAsync(200);
      await runs[0]?.updated;
      expect(runs[0]?.old).toEqual([]);
      expect(runs[0]?.new).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("names no h1 when the deck page shows none, and still clears the old name", async () => {
    const runs = installFakeApi();
    const { name } = today();
    withSharedTitle(name, () => {
      void changeScreen({
        direction: "forward",
        commit: () => {
          document.body.innerHTML = "<main><p>Loading</p></main>";
        },
      });
    });
    await settle();
    await runs[0]?.updated;
    expect(runs[0]?.old).toEqual(["tile-name"]);
    expect(runs[0]?.new).toEqual([]);
  });

  it("never names two elements in the new state, even if the activated name stays in the document", async () => {
    // Two elements with one name abort the browser's transition.
    const runs = installFakeApi();
    const { name } = today();
    withSharedTitle(name, () => {
      void changeScreen({
        direction: "forward",
        commit: () => {
          document.body.insertAdjacentHTML("beforeend", `<h1 id="deck-title">Japanese</h1>`);
        },
      });
    });
    await settle();
    await runs[0]?.updated;
    expect(runs[0]?.new).toEqual(["deck-title"]);
  });

  it("keeps a newer change's start when an older change's swap wait ends after it", async () => {
    vi.useFakeTimers();
    try {
      const runs = installFrameApi();
      const { name } = today();
      const other = document.querySelector(".other");
      // The first change's swap waits up to 50 ms for its data, which never comes.
      void changeScreen({
        direction: "forward",
        commit: () => undefined,
        ready: () => new Promise(() => undefined),
      });
      // Its frame comes at 16 ms and its wait ends at 66 ms.
      await vi.advanceTimersByTimeAsync(55);
      // A second, from a name, while that wait runs; its old snapshot comes a frame later, after
      // the first's wait has ended.
      withSharedTitle(name, () => {
        void changeScreen({ direction: "forward", commit: () => undefined });
      });
      expect(other).not.toHaveAttribute("data-shared-title");
      await vi.advanceTimersByTimeAsync(40);
      expect(runs[1]?.old, "the second's start is in its old snapshot").toEqual(["tile-name"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("starts only from a name shown whole in its screen's scroller", async () => {
    const runs = installFakeApi();
    const { name, showDeck } = today();
    const scroller = document.querySelector("[data-screen-scroller]");
    if (!scroller) throw new Error("no scroller");
    box(scroller, 48, 648);
    // Half under the toolbar (the scroller's top edge): no glide over the frame.
    box(name, 40, 62);
    withSharedTitle(name, () => {
      void changeScreen({ direction: "forward", commit: vi.fn() });
    });
    await settle();
    await runs[0]?.updated;
    expect(runs[0]?.old, "partly hidden").toEqual([]);
    // Past the end edge (under the sidebar in RTL, or a narrow window).
    box(name, 100, 122, 500, 1300);
    withSharedTitle(name, () => {
      void changeScreen({ direction: "forward", commit: vi.fn() });
    });
    await settle();
    await runs[1]?.updated;
    expect(runs[1]?.old, "partly hidden sideways").toEqual([]);
    // Shown whole.
    box(name, 100, 122);
    withSharedTitle(name, () => {
      void changeScreen({ direction: "forward", commit: showDeck });
    });
    await settle();
    await runs[2]?.updated;
    expect(runs[2]?.old, "shown whole").toEqual(["tile-name"]);
  });

  it("names nothing without the API", () => {
    const { name, showDeck } = today();
    let seen: string[] = ["unread"];
    withSharedTitle(name, () => {
      void changeScreen({
        direction: "forward",
        commit: () => {
          seen = marked();
          showDeck();
        },
      });
    });
    expect(seen).toEqual([]);
    expect(marked()).toEqual([]);
  });
});
