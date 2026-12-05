/**
 * AW-MOTION-b b1 (DESIGN_SYSTEM §2.5 "Shared element"): on Today and Decks, the deck name the user
 * activates is the start of the shared title: it alone carries the mark when the screen change's
 * old snapshot is taken. Any other way to the deck page (the Study pill, a screen change from
 * elsewhere) marks nothing.
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { changeScreen } from "../../app-frame/screen-transition";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { renderThemed } from "../../design/testing";
import { installMockIpc } from "../../ipc/mock/install";
import { createCommandBus } from "../../platform";
import { DecksScreen } from "./DecksScreen";
import { TodayScreen } from "./TodayScreen";

/** What carried the mark at each `startViewTransition` call (the old snapshot). */
let atCall: Element[][] = [];

beforeEach(() => {
  installMockIpc("?dataset=typical");
  atCall = [];
  const api = (update: () => Promise<void> | void) => {
    atCall.push([...document.querySelectorAll("[data-shared-title]")]);
    void Promise.resolve().then(update);
    return { skipTransition: () => undefined, finished: new Promise<void>(() => undefined) };
  };
  Object.defineProperty(document, "startViewTransition", { value: api, configurable: true });
});
afterEach(() => {
  Reflect.deleteProperty(document, "startViewTransition");
  clearMocks();
});

/** Opens the deck page the way the frame does: one screen change. */
const openDeck = () => {
  void changeScreen({ direction: "forward", kind: "title", commit: () => undefined });
};

function render(ui: React.ReactNode) {
  renderThemed(
    <CommandBusContext.Provider value={createCommandBus()}>{ui}</CommandBusContext.Provider>,
  );
  return userEvent.setup();
}

describe("the start of the shared deck title", () => {
  it("is the Today tile's name the user clicked, and only it", async () => {
    const user = render(<TodayScreen onOpenDeck={openDeck} onStudy={vi.fn()} />);
    const tile = await screen.findByRole("article", { name: "Japanese" });
    const name = within(tile).getByRole("button", { name: "Japanese" });
    await user.click(name);
    expect(atCall).toHaveLength(1);
    expect(atCall[0]).toHaveLength(1);
    expect(name).toContainElement(atCall[0]?.[0] as HTMLElement);
    expect(atCall[0]?.[0]).toHaveTextContent(/^Japanese$/);
  });

  it("is the Decks row's name the user clicked, and only it", async () => {
    const user = render(<DecksScreen onOpenDeck={openDeck} onStudy={vi.fn()} />);
    await screen.findByRole("tree", { name: "Decks" });
    const row = screen.getByRole("treeitem", { name: /^Japanese/ });
    await user.click(row);
    expect(atCall).toHaveLength(1);
    expect(atCall[0]).toHaveLength(1);
    expect(row).toContainElement(atCall[0]?.[0] as HTMLElement);
    // The tree's own mark for a row's name (Sidebar), not a guess at its markup.
    expect(atCall[0]?.[0]).toHaveAttribute("data-tree-label");
    expect(atCall[0]?.[0]).toHaveTextContent(/^Japanese$/);
  });

  it("is nothing for a change the name didn't start", async () => {
    const user = render(<TodayScreen onOpenDeck={openDeck} onStudy={openDeck} />);
    const tile = await screen.findByRole("article", { name: "Japanese" });
    await user.click(within(tile).getByRole("button", { name: "Study Japanese" }));
    openDeck();
    expect(atCall.length).toBeGreaterThan(0);
    expect(atCall.flat()).toEqual([]);
  });
});
