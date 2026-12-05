/**
 * AW-MOTION-b b3 (DESIGN_SYSTEM §2.5 "Frame-time probe and the degrade ladder"): `changeScreen`
 * runs at the device's ladder level, 3 full, 2 without the shared title, 1 fade only, 0 instant
 * swap, and times the frames of each animated change from the swap to the transition's end.
 */
import { changeScreen, withSharedTitle } from "./screen-transition";

interface FakeRun {
  updated: Promise<void>;
  skipTransition: () => void;
  finished: Promise<void>;
  end: () => void;
}

/** A view transition as the browser runs it: the update runs after the call, `end` finishes it. */
function installFakeApi() {
  const runs: FakeRun[] = [];
  const api = (update: () => Promise<void> | void) => {
    let end: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => {
      end = resolve;
    });
    const run: FakeRun = {
      updated: Promise.resolve().then(update),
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

/** Lets the `finished` handlers run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const root = document.documentElement;

afterEach(() => {
  Reflect.deleteProperty(document, "startViewTransition");
  root.removeAttribute("data-nav");
  root.removeAttribute("data-screen-kind");
  document.body.innerHTML = "";
});

describe("changeScreen at each ladder level (§2.5)", () => {
  it("level 2 keeps the movement: the direction and the screen kind are marked", async () => {
    const runs = installFakeApi();
    void changeScreen({ direction: "forward", kind: "title", commit: vi.fn(), level: () => 2 });
    await settle();
    await runs[0]?.updated;
    expect(root.getAttribute("data-nav")).toBe("forward");
    expect(root.getAttribute("data-screen-kind")).toBe("title");
  });

  it("level 1 is a fade only: no direction or kind marks (no rise, no settle), earlier ones cleared", async () => {
    const runs = installFakeApi();
    root.setAttribute("data-nav", "back");
    root.setAttribute("data-screen-kind", "tool");
    void changeScreen({ direction: "forward", kind: "title", commit: vi.fn(), level: () => 1 });
    await settle();
    await runs[0]?.updated;
    expect(runs).toHaveLength(1);
    expect(root.hasAttribute("data-nav")).toBe(false);
    expect(root.hasAttribute("data-screen-kind")).toBe(false);
  });

  it("level 1 names no shared title either", async () => {
    const runs = installFakeApi();
    document.body.innerHTML = `<main><button class="tile-name">Japanese</button></main>`;
    const name = document.querySelector(".tile-name");
    const seen: boolean[] = [];
    withSharedTitle(name, () => {
      void changeScreen({
        direction: "forward",
        commit: () => {
          seen.push(document.querySelector("[data-shared-title]") !== null);
          document.body.innerHTML = `<main><h1 id="deck-title">Japanese</h1></main>`;
        },
        level: () => 1,
      });
    });
    await settle();
    await runs[0]?.updated;
    expect(seen).toEqual([false]);
    expect(document.querySelector("[data-shared-title]")).toBeNull();
  });
});

describe("changeScreen's frame timing", () => {
  it("starts timing once the swap is in, and stops when the transition ends", async () => {
    const runs = installFakeApi();
    const order: string[] = [];
    const stop = vi.fn((ran: boolean) => order.push(`stop ${String(ran)}`));
    void changeScreen({
      direction: "forward",
      commit: () => order.push("commit"),
      measure: () => {
        order.push("start");
        return stop;
      },
    });
    await settle();
    await runs[0]?.updated;
    expect(order).toEqual(["commit", "start"]);
    runs[0]?.end();
    await settle();
    expect(order).toEqual(["commit", "start", "stop true"]);
  });

  it("a change a newer navigation skipped stops as not run to its end", async () => {
    const runs = installFakeApi();
    const stop = vi.fn();
    void changeScreen({ direction: "forward", commit: vi.fn(), measure: () => stop });
    await settle();
    await runs[0]?.updated;
    void changeScreen({ direction: "back", commit: vi.fn() });
    await settle();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledWith(false);
  });

  it("times nothing for an instant swap: level 0, or no View Transitions API", async () => {
    const measure = vi.fn(() => vi.fn());
    await changeScreen({ direction: "forward", commit: vi.fn(), measure });
    installFakeApi();
    await changeScreen({ direction: "forward", commit: vi.fn(), level: () => 0, measure });
    expect(measure).not.toHaveBeenCalled();
  });

  it("times nothing under Reduce Motion: its 150 ms crossfade is not for the ladder to remove", async () => {
    const runs = installFakeApi();
    root.classList.add("reduce-motion");
    try {
      const measure = vi.fn(() => vi.fn());
      const commit = vi.fn();
      void changeScreen({ direction: "forward", commit, measure });
      await settle();
      await runs[0]?.updated;
      runs[0]?.end();
      await settle();
      expect(commit).toHaveBeenCalledTimes(1);
      expect(measure).not.toHaveBeenCalled();
    } finally {
      root.classList.remove("reduce-motion");
    }
  });

  it("a probe that isn't there yet (still loading) times nothing and changes nothing", async () => {
    const runs = installFakeApi();
    const commit = vi.fn();
    void changeScreen({ direction: "forward", commit, measure: () => undefined });
    await settle();
    await runs[0]?.updated;
    runs[0]?.end();
    await settle();
    expect(commit).toHaveBeenCalledTimes(1);
  });
});
