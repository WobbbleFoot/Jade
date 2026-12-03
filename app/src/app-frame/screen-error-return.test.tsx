/**
 * SCREEN-ERROR-BOUNDARY (DESIGN_SYSTEM §2.5 "Screen change": a failed screen), through the app's
 * real lazy screens: leaving a screen whose code failed to load and coming back starts clean once
 * the code has loaded by any path (the screen change's hold and hover intent preload it), not only
 * through Try Again. React's `lazy` keeps a rejected import forever: the screen needs a fresh one.
 */
import type { MockInstance } from "vitest";
import { screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { renderThemed } from "../design/testing";
import { preloadScreen, Screen } from "./screens";

const decks = vi.hoisted(() => ({
  fail: true,
  render: (): ReactNode => null,
}));

vi.mock("../features/home/DecksScreen.tsx", () => {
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

it("renders the screen on a later visit once its code loaded by a preload, without Try Again", async () => {
  const first = renderDecks();
  await screen.findByRole("alert");

  // The code can load now, and a preload (the screen change's hold, hover intent) fetches it.
  decks.fail = false;
  await expect(preloadScreen("decks")).resolves.toBe(true);

  // The user left (the screen unmounted) and comes back: a new visit, no Try Again pressed.
  first.unmount();
  renderDecks();
  expect(await screen.findByRole("heading", { level: 1, name: "Decks loaded" })).toBeVisible();
  expect(screen.queryByRole("alert")).toBeNull();
});
