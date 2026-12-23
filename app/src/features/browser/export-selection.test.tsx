/** HOST-WIRE: Export Selection exports the selected notes; Browse's own window doesn't offer it. */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "../../App";
import { AppFrame } from "../../app-frame/AppFrame";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { renderThemed } from "../../design/testing";
import { commands } from "../../ipc/bindings";
import type { MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { createCommandBus } from "../../platform";
import { tauriFiles } from "../import/api";

const LOAD = { timeout: 15_000 };
let store: MockStore;
beforeEach(() => {
  store = installMockIpc("?dataset=typical");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearMocks();
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

/** Selects the first row and opens the Actions menu. */
async function openActions() {
  const grid = await screen.findByRole("grid", { name: "Cards" }, LOAD);
  await waitFor(() => {
    expect(within(grid).getAllByRole("row").length).toBeGreaterThan(1);
  }, LOAD);
  const row = within(grid).getAllByRole("row")[1];
  if (!row) throw new Error("no row");
  await userEvent.click(row);
  await userEvent.click(screen.getByRole("button", { name: "Actions" }));
  await screen.findByRole("menuitem", { name: "Find Duplicates…" });
}

/** The main window on Browse; answers its command bus. */
function renderMain() {
  const bus = createCommandBus();
  renderThemed(
    <CommandBusContext value={bus}>
      <AppFrame
        platform="linux"
        tauri={false}
        storage={null}
        initialRoute={{ screen: "browse" }}
        insightsEnabled={false}
      />
    </CommandBusContext>,
    { platform: "linux" },
  );
  return bus;
}
const exportSheet = () => screen.findByRole("dialog", { name: "Export" }, LOAD);

describe("Export Selection", { timeout: 40_000 }, () => {
  it("in the main window exports the notes of the selected cards", async () => {
    vi.spyOn(tauriFiles, "pickSave").mockResolvedValue("/tmp/picked.apkg");
    const apkg = vi.spyOn(commands, "exportApkg");
    renderMain();
    await openActions();
    await userEvent.click(screen.getByRole("menuitem", { name: "Export Selection…" }));
    const sheet = await exportSheet();
    expect(await within(sheet).findByRole("radio", { name: "Selected 1 note" })).toBeChecked();
    await userEvent.click(within(sheet).getByRole("button", { name: "Export…" }));
    await waitFor(() => {
      expect(apkg).toHaveBeenCalled();
    });
    const scope = apkg.mock.calls[0]?.[1].scope;
    // The first card's note, not its card id.
    expect(scope).toEqual({ notes: [store.cards[0]?.noteId] });
  });

  it("a running export keeps its sheet when the user leaves Browse or asks for Export", async () => {
    vi.spyOn(tauriFiles, "pickSave").mockResolvedValue("/tmp/picked.apkg");
    type Reply = Awaited<ReturnType<typeof commands.exportApkg>>;
    let finish: (reply: Reply) => void = () => undefined;
    const apkg = vi.spyOn(commands, "exportApkg").mockReturnValue(
      new Promise<Reply>((done) => {
        finish = done;
      }),
    );
    const bus = renderMain();
    await openActions();
    await userEvent.click(screen.getByRole("menuitem", { name: "Export Selection…" }));
    await userEvent.click(
      await within(await exportSheet()).findByRole("button", { name: "Export…" }),
    );
    await waitFor(() => {
      expect(apkg).toHaveBeenCalled();
    });
    act(() => {
      bus.dispatch("export", "keyboard");
      bus.dispatch("goDecks", "keyboard");
    });
    await waitFor(() => {
      expect(screen.queryByRole("grid", { name: "Cards" })).not.toBeInTheDocument();
    }, LOAD);
    expect(screen.getAllByRole("dialog", { name: "Export" })).toHaveLength(1);
    // The export fails: its sheet is there to say so.
    act(() => {
      finish({ status: "error", error: { kind: "Internal", message: "x" } });
    });
    expect(await within(await exportSheet()).findByRole("alert", undefined, LOAD)).toBeVisible();
  });

  it("File > Export after it offers the collection, not the old selection", async () => {
    const bus = renderMain();
    await openActions();
    await userEvent.click(screen.getByRole("menuitem", { name: "Export Selection…" }));
    await within(await exportSheet()).findByRole("radio", { name: "Selected 1 note" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Export" })).not.toBeInTheDocument();
    });
    act(() => {
      bus.dispatch("export", "menu");
    });
    await within(await exportSheet()).findByRole("button", { name: "Export…" });
    expect(screen.queryByRole("radio", { name: "Selected 1 note" })).not.toBeInTheDocument();
  });

  it("isn't offered in Browse's own window, which may not write files", async () => {
    window.history.replaceState(null, "", "/?window=browse");
    renderThemed(<App />);
    await openActions();
    expect(screen.queryByRole("menuitem", { name: "Export Selection…" })).not.toBeInTheDocument();
  });
});
