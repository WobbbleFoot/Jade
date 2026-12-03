/**
 * SCREEN-ERROR-BOUNDARY (DESIGN_SYSTEM §2.5 "Screen change": a failed screen), through the app's
 * real lazy screens, in StrictMode as the app runs: a new visit to a screen whose code failed to
 * load starts a fresh attempt. The screen change's hold fetches the code but gives up after 150 ms;
 * on a slow load the new visit mounts while that fetch is still on its way, and must wait for it
 * (the skeleton, as any load) instead of showing the old failure. While the code still fails, each
 * visit asks once more and shows the error state again.
 */
import type { MockInstance } from "vitest";
import { act, screen } from "@testing-library/react";
import { type ReactNode, StrictMode } from "react";
import { renderThemed } from "../design/testing";
import { preloadScreen, Screen } from "./screens";

const decks = vi.hoisted(() => ({
  fail: true,
  loads: 0,
  /** Holds the module's fetch open until it settles. */
  gate: null as Promise<void> | null,
  render: (): ReactNode => null,
}));

vi.mock("../features/home/DecksScreen.tsx", async () => {
  decks.loads += 1;
  if (decks.gate) await decks.gate;
  if (decks.fail) throw new Error("chunk failed to load");
  return { DecksScreen: () => decks.render() };
});

decks.render = () => <h1>Decks loaded</h1>;

let errors: MockInstance<typeof console.error>;
beforeEach(() => {
  errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  errors.mockRestore();
});

function renderDecks() {
  const noop = () => undefined;
  return renderThemed(
    <StrictMode>
      <main>
        <Screen
          screen="decks"
          onExit={noop}
          onBrowse={noop}
          onOpenDeck={noop}
          onStudy={noop}
          onOpenStats={noop}
          onOpenCardInfo={noop}
        />
      </main>
    </StrictMode>,
  );
}

/** Lets pending fetches and React's work run for a while. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

// In this order: once Decks' code has loaded, it stays loaded for the rest of the file.
describe("a new visit to a screen whose code failed to load", () => {
  it("asks for the code once more while it still fails, and shows the error state again", async () => {
    const first = renderDecks();
    await screen.findByRole("alert");
    await settle();
    const before = decks.loads;

    first.unmount();
    renderDecks();
    await screen.findByRole("alert");
    await settle();
    // One fresh attempt for the visit; none after it (no loop).
    expect(decks.loads).toBe(before + 1);
    expect(screen.getByRole("alert")).toBeVisible();
  });

  it("waits for code still on its way, then opens the screen", async () => {
    const first = renderDecks();
    await screen.findByRole("alert");
    await settle();

    // The code can load now, but slowly: the screen change's hold starts the fetch and gives up
    // waiting before it arrives.
    decks.fail = false;
    let arrive: () => void = () => undefined;
    decks.gate = new Promise((resolve) => {
      arrive = resolve;
    });
    const before = decks.loads;
    const preload = preloadScreen("decks");

    // The new visit mounts while the fetch is still on its way: no error state.
    first.unmount();
    renderDecks();
    await settle();
    expect(screen.queryByRole("alert")).toBeNull();

    arrive();
    expect(await screen.findByRole("heading", { level: 1, name: "Decks loaded" })).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
    await expect(preload).resolves.toBe(true);
    // The hold and the visit shared one fetch.
    expect(decks.loads).toBe(before + 1);
  });
});
