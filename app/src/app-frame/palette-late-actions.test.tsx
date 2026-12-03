/**
 * The open palette lists what becomes available while it is open (AW-MOTION-a fix-forward).
 *
 * Some actions register their handler from code that loads after first paint: the toolbar's sync
 * button (`SyncMount`, a lazy chunk) registers `sync`. The screen's loading state carries its h1,
 * so the window looks ready (and ⌘K works) a moment before that chunk is in. A palette opened in
 * that moment read its items once, without Sync, and typing "Sync" found nothing until it was
 * closed and opened again (e2e/a11y/palette-opener.spec.ts, 2 runs in 3). Here the late chunk is
 * the test registering `sync` on the bus while the palette is open.
 */
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../design/testing";
import { type CommandBus, createCommandBus } from "../platform";
import { AppFrame } from "./AppFrame";
import { CommandBusContext } from "./useActionHandlers";

let bus: CommandBus;

function renderFrame() {
  bus = createCommandBus();
  return renderThemed(
    <CommandBusContext value={bus}>
      <AppFrame platform="linux" tauri={false} storage={null} screens={{}} overlays={{}} />
    </CommandBusContext>,
    { platform: "linux" },
  );
}

const input = () => screen.getByRole("combobox", { name: "Search actions and screens" });
const optionTitles = () =>
  within(screen.getByRole("listbox"))
    .queryAllByRole("option")
    .map((option) => option.textContent);

async function openPalette() {
  act(() => {
    bus.dispatch("commandPalette", "menu");
  });
  await screen.findByRole("dialog", { name: "Command Palette" });
  await waitFor(() => {
    expect(input()).toHaveFocus();
  });
}

describe("command palette: actions that arrive while it is open", () => {
  it("reveals bug: an action registered after the palette opened is found by typing its name", async () => {
    const user = userEvent.setup();
    renderFrame();
    await openPalette();
    expect(optionTitles().some((title) => title.startsWith("Sync"))).toBe(false);

    // The sync button's code arrives with the palette open.
    const sync = vi.fn();
    act(() => {
      bus.register("sync", sync);
    });

    await user.type(input(), "Sync");
    expect(optionTitles()[0]).toMatch(/^Sync/);
    await user.keyboard("{Enter}");
    expect(sync).toHaveBeenCalledWith({ action: "sync", source: "palette" });
  });

  it("drops an action whose handler went away while the palette is open", async () => {
    renderFrame();
    const unregister = bus.register("sync", vi.fn());
    await openPalette();
    expect(optionTitles().some((title) => title.startsWith("Sync"))).toBe(true);
    act(() => {
      unregister();
    });
    expect(optionTitles().some((title) => title.startsWith("Sync"))).toBe(false);
  });
});
