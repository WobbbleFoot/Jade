/**
 * AW-MOTION review r2 (DESIGN_SYSTEM §2.5 "Hold, then swap"): a screen whose code failed to load is
 * asked for again on the next hover or focus of whatever leads to it, through the app's real
 * `preloadScreen`: Browse's module throws while `browse.fail` is set, as a chunk that failed to
 * download does.
 */
import { fireEvent } from "@testing-library/react";
import { installPreloadIntent } from "./preload-intent";
import { preloadScreen } from "./screens";

const browse = vi.hoisted(() => ({ fail: true, loads: 0 }));

vi.mock("../features/browser/Browser.tsx", () => {
  browse.loads += 1;
  if (browse.fail) throw new Error("chunk failed to load");
  return { Browser: () => null };
});

let root: HTMLElement;
let uninstall: () => void;
/** The app's `preloadScreen`, counted: how often the intent asked for a screen. */
const asked = vi.fn(preloadScreen);

beforeEach(() => {
  root = document.createElement("div");
  root.innerHTML = `<button data-screen-intent="browse">Browse</button>`;
  document.body.append(root);
  uninstall = installPreloadIntent(root, asked);
});

afterEach(() => {
  uninstall();
  root.remove();
});

function browseButton(): HTMLElement {
  const button = root.querySelector("button");
  if (!button) throw new Error("no Browse button");
  return button;
}

/** Lets a load settle before the next intent. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

const hoverBrowse = async () => {
  fireEvent.pointerOver(browseButton());
  await settled();
};

describe("preloading on intent with the app's preloadScreen", () => {
  it("asks again for a screen whose code failed to load, and not again once it loaded", async () => {
    await hoverBrowse();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(browse.loads).toBe(1);

    browse.fail = false;
    await hoverBrowse();
    expect(asked).toHaveBeenCalledTimes(2);
    expect(browse.loads).toBe(2);

    // Loaded now: further intents ask for nothing.
    await hoverBrowse();
    fireEvent.focusIn(browseButton());
    await settled();
    expect(asked).toHaveBeenCalledTimes(2);
    expect(browse.loads).toBe(2);
  });
});
