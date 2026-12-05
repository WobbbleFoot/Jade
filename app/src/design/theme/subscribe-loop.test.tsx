/**
 * THEME-SUBSCRIBE-LOOP (docs/research/BLANK-WINDOW.md): the system appearance source must keep
 * its snapshot stable across unsubscribe/resubscribe, or `useSyncExternalStore` with an inline
 * `subscribe` re-renders forever ("Maximum update depth exceeded") and the root unmounts (white
 * window).
 */
import { act, render } from "@testing-library/react";
import { StrictMode, useState, useSyncExternalStore } from "react";
import {
  createMemoryAppearanceStorage,
  createSystemAppearanceSource,
  type SystemAppearanceSource,
  ThemeProvider,
  useAppearance,
} from ".";
import { fakeMatchMedia } from "./fake-media";

const DARK = "(prefers-color-scheme: dark)";
const MOTION = "(prefers-reduced-motion: reduce)";
const TRANSPARENCY = "(prefers-reduced-transparency: reduce)";

const html = () => document.documentElement;

afterEach(() => {
  html().className = "";
  delete html().dataset["accent"];
  delete html().dataset["textSize"];
  localStorage.clear();
});

describe("system appearance source: snapshot across resubscribe (A)", () => {
  it("returns the same object after unsubscribe and resubscribe when nothing changed", () => {
    const mm = fakeMatchMedia({ [MOTION]: true });
    const source = createSystemAppearanceSource({ matchMedia: mm.matchMedia });
    const first = source.get();

    const unsubscribe = source.subscribe(() => undefined);
    expect(source.get()).toBe(first);
    unsubscribe();
    const again = source.subscribe(() => undefined);
    expect(source.get()).toBe(first);
    again();
  });

  it("picks up a change made while nobody was subscribed", () => {
    const mm = fakeMatchMedia({});
    const source = createSystemAppearanceSource({ matchMedia: mm.matchMedia });
    source.subscribe(() => undefined)();
    const before = source.get();

    mm.set(DARK, true); // no listener attached: the source cannot hear this
    const unsubscribe = source.subscribe(() => undefined);
    expect(source.get()).not.toBe(before);
    expect(source.get().dark).toBe(true);
    unsubscribe();
  });
});

/** Subscribes with a new inline function every render, the way an uncompiled component does. */
function InlineSubscriber({ source }: { source: SystemAppearanceSource }) {
  "use no memo";
  const [, setTick] = useState(0);
  const system = useSyncExternalStore(
    (onChange) => source.subscribe(onChange),
    () => source.get(),
  );
  return (
    <button
      type="button"
      onClick={() => {
        setTick((n) => n + 1);
      }}
    >
      {system.dark ? "dark" : "light"}
    </button>
  );
}

describe("useSyncExternalStore with an inline subscribe on the real source (B)", () => {
  it("settles instead of re-rendering until React gives up", () => {
    const mm = fakeMatchMedia({ [DARK]: true });
    const source = createSystemAppearanceSource({ matchMedia: mm.matchMedia });
    const view = render(
      <StrictMode>
        <InlineSubscriber source={source} />
      </StrictMode>,
    );
    const button = view.getByRole("button");
    act(() => {
      button.click();
    });
    act(() => {
      button.click();
    });
    expect(view.getByRole("button")).toHaveTextContent("dark");

    act(() => {
      mm.set(DARK, false);
    });
    expect(view.getByRole("button")).toHaveTextContent("light");
  });
});

function Rerender() {
  const { resolved } = useAppearance();
  const [n, setN] = useState(0);
  return (
    <button
      type="button"
      onClick={() => {
        setN(n + 1);
      }}
    >
      {resolved.scheme}
    </button>
  );
}

describe("ThemeProvider subscribes once (C)", () => {
  it("does not resubscribe on re-render, and still follows the OS", () => {
    const mm = fakeMatchMedia({});
    const source = createSystemAppearanceSource({ matchMedia: mm.matchMedia });
    const subscribe = vi.spyOn(source, "subscribe");
    const storage = createMemoryAppearanceStorage();
    // A new element each time, so the provider itself re-renders (not only its child).
    const providerTree = () => (
      <StrictMode>
        <ThemeProvider source={source} platform="linux" storage={storage}>
          <Rerender />
        </ThemeProvider>
      </StrictMode>
    );
    const view = render(providerTree());
    for (let i = 0; i < 3; i += 1) {
      act(() => {
        view.getByRole("button").click();
      });
      view.rerender(providerTree());
    }
    // StrictMode mounts effects twice: one subscribe, one unsubscribe, one subscribe.
    expect(subscribe.mock.calls.length).toBeLessThanOrEqual(2);
    expect(html()).toHaveClass("theme-light");

    act(() => {
      mm.set(DARK, true);
      mm.set(MOTION, true);
      mm.set(TRANSPARENCY, true);
    });
    expect(html()).toHaveClass("theme-dark", "reduce-motion", "reduce-transparency");
    expect(view.getByRole("button")).toHaveTextContent("dark");
  });
});
