/**
 * FOCUS-COLD-START: two lazy triggers on one element (the Windows "Menu" button is a Menu trigger
 * inside a Tooltip) must each find the element again after their own swap, so a keyboard user who
 * just Tabbed onto it keeps focus when the popup code arrives.
 */
import { act, render, screen } from "@testing-library/react";
import { type LazyModule, lazyModule, useLazyTrigger } from "./lazy-popup";

interface Impl {
  ready: true;
}

function controlled() {
  let resolve: (impl: Impl) => void = () => undefined;
  const module = lazyModule<Impl>(
    () =>
      new Promise<Impl>((res) => {
        resolve = res;
      }),
  );
  return {
    module,
    arrive: async () => {
      await act(async () => {
        resolve({ ready: true });
        await Promise.resolve();
      });
    },
  };
}

/** One button marked by two triggers; each swap rebuilds it (a wrapper appears around it). */
function Shared({ outer, inner }: { outer: LazyModule<Impl>; inner: LazyModule<Impl> }) {
  const a = useLazyTrigger(outer);
  const b = useLazyTrigger(inner);
  const button = (
    <button type="button" {...a.marker} {...b.marker}>
      Menu
    </button>
  );
  let tree = button;
  if (b.impl) tree = <section>{tree}</section>;
  if (a.impl) tree = <article>{tree}</article>;
  return tree;
}

describe("a trigger that is focused just as its code arrives", () => {
  it("keeps focus when focus moves onto it between the swap being decided and the rebuild", async () => {
    const menu = controlled();
    const tooltip = controlled();
    render(<Shared outer={menu.module} inner={tooltip.module} />);
    void menu.module.load();
    void tooltip.module.load();
    // Runs right after the trigger's own load listener (registered earlier), in the same task:
    // a user (or Playwright) focusing the button at that moment, before React has rebuilt it.
    const unsubscribe = menu.module.subscribe(() => {
      screen.getByRole("button", { name: "Menu" }).focus();
    });
    await menu.arrive();
    await tooltip.arrive();
    unsubscribe();
    expect(screen.getByRole("button", { name: "Menu" })).toHaveFocus();
  });
});

describe("two lazy triggers on one element", () => {
  it("keeps focus on the button when both popup chunks arrive", async () => {
    const menu = controlled();
    const tooltip = controlled();
    render(<Shared outer={menu.module} inner={tooltip.module} />);
    const before = screen.getByRole("button", { name: "Menu" });
    before.focus();
    void menu.module.load();
    void tooltip.module.load();
    await menu.arrive();
    await tooltip.arrive();
    const after = screen.getByRole("button", { name: "Menu" });
    expect(after).not.toBe(before);
    expect(after).toHaveFocus();
  });
});
