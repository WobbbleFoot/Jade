/**
 * AW-MOTION (DESIGN_SYSTEM §2.5 "Hold, then swap"): a screen's code is preloaded on hover and focus
 * of whatever leads to it. Anything that leads to a screen carries `data-screen-intent`.
 */
import { fireEvent } from "@testing-library/react";
import { installPreloadIntent } from "./preload-intent";

let root: HTMLElement;
let uninstall: () => void;
const preload = vi.fn<(screen: string) => unknown>();

beforeEach(() => {
  preload.mockReset();
  root = document.createElement("div");
  root.innerHTML = `
    <div data-screen-intent="decks"><span data-testid="inner">Decks</span></div>
    <button data-screen-intent="decks" data-testid="decks-button">Decks</button>
    <button data-screen-intent="browse" data-testid="browse">Browse</button>
    <button data-testid="plain">Plain</button>
    <span data-screen-intent="nowhere" data-testid="unknown">?</span>`;
  document.body.append(root);
  uninstall = installPreloadIntent(root, preload);
});

afterEach(() => {
  uninstall();
  root.remove();
});

function byId(id: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (!element) throw new Error(`no element ${id}`);
  return element;
}

describe("installPreloadIntent", () => {
  it("preloads a screen once when the pointer reaches something that leads to it", () => {
    fireEvent.pointerOver(byId("inner"));
    expect(preload).toHaveBeenCalledTimes(1);
    expect(preload).toHaveBeenCalledWith("decks");

    fireEvent.pointerOver(byId("inner"));
    fireEvent.pointerOver(byId("decks-button"));
    expect(preload).toHaveBeenCalledTimes(1);
  });

  it("preloads on focus too, and each screen once", () => {
    fireEvent.focusIn(byId("decks-button"));
    fireEvent.focusIn(byId("browse"));
    fireEvent.pointerOver(byId("browse"));
    expect(preload.mock.calls).toEqual([["decks"], ["browse"]]);
  });

  it("ignores elements without an intent and names that aren't screens", () => {
    fireEvent.pointerOver(byId("plain"));
    fireEvent.focusIn(byId("unknown"));
    expect(preload).not.toHaveBeenCalled();
  });

  it("asks again for a screen whose preload failed", async () => {
    preload.mockRejectedValueOnce(new Error("chunk failed to load"));
    fireEvent.pointerOver(byId("browse"));
    expect(preload).toHaveBeenCalledTimes(1);
    // Let the rejection settle before the next intent.
    await new Promise((resolve) => setTimeout(resolve, 0));

    fireEvent.pointerOver(byId("browse"));
    expect(preload.mock.calls).toEqual([["browse"], ["browse"]]);
    // It loaded this time: once is enough.
    await new Promise((resolve) => setTimeout(resolve, 0));
    fireEvent.focusIn(byId("browse"));
    expect(preload).toHaveBeenCalledTimes(2);
  });

  it("stops listening once uninstalled", () => {
    uninstall();
    fireEvent.pointerOver(byId("inner"));
    expect(preload).not.toHaveBeenCalled();
  });
});
