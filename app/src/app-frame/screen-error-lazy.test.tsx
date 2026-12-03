/**
 * SCREEN-ERROR-BOUNDARY (DESIGN_SYSTEM §2.5 "Screen change": a failed screen), through the app's
 * real lazy screens: Decks' module throws while `decks.fail` is set, as a chunk that failed to
 * download does. React's `lazy` keeps a rejected import forever, so Try Again must render a fresh
 * one once the code loads; while it still fails, the error state stays and Try Again is usable.
 * Decks reports its own readiness: its error state must report it instead.
 */
import type { MockInstance } from "vitest";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { renderThemed } from "../design/testing";
import { expectScreenReady } from "./ScreenReady";
import { Screen } from "./screens";
import { STRINGS } from "./strings";

const decks = vi.hoisted(() => ({
  fail: true,
  loads: 0,
  render: (): ReactNode => null,
}));

vi.mock("../features/home/DecksScreen.tsx", () => {
  decks.loads += 1;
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
  renderThemed(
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
    </main>,
  );
}

const retryButton = async () =>
  within(await screen.findByRole("alert")).getByRole("button", {
    name: STRINGS.screenError.retry,
  });

// In this order: once Decks' code has loaded, it stays loaded for the rest of the file.
describe("a screen whose code fails to load", () => {
  it("shows the error state with its h1, and reports the screen ready", async () => {
    let ready = false;
    void expectScreenReady("decks:").then(() => {
      ready = true;
    });
    renderDecks();
    await retryButton();
    expect(
      screen.getByRole("heading", { level: 1, name: STRINGS.screens.decks }),
    ).toBeInTheDocument();
    await act(async () => {
      await Promise.resolve();
    });
    expect(ready).toBe(true);
  });

  it("keeps the error state when Try Again fails too, with the button usable again", async () => {
    const user = userEvent.setup();
    renderDecks();
    // Counted once the visit's own attempt has failed (a new visit asks again too).
    const retry = await retryButton();
    const before = decks.loads;
    await user.click(retry);
    await waitFor(() => {
      expect(decks.loads).toBe(before + 1);
    });
    const button = await retryButton();
    await waitFor(() => {
      expect(button).not.toHaveAttribute("aria-busy");
    });
    expect(button).toBeEnabled();
    expect(screen.queryByRole("heading", { name: "Decks loaded" })).toBeNull();
  });

  it("renders the screen when Try Again loads its code (a fresh lazy component)", async () => {
    const user = userEvent.setup();
    renderDecks();
    const button = await retryButton();
    decks.fail = false;
    await user.click(button);
    expect(await screen.findByRole("heading", { level: 1, name: "Decks loaded" })).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
