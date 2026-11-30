/**
 * The card browser reopens the way it was left: density, cards/notes mode, sort order and
 * columns are remembered on the device across sessions.
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { commands } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { Browser } from "./Browser";
import {
  BROWSER_VIEW_KEY,
  DEFAULT_BROWSER_VIEW,
  loadBrowserView,
  sanitizeBrowserView,
  saveBrowserView,
  type ViewStorage,
} from "./view-prefs";

function memoryStorage(): ViewStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

describe("browser view preferences", () => {
  it("defaults when nothing is stored, or storage is unavailable", () => {
    expect(loadBrowserView(memoryStorage())).toEqual(DEFAULT_BROWSER_VIEW);
    expect(loadBrowserView(null)).toEqual(DEFAULT_BROWSER_VIEW);
  });

  it("round-trips a view", () => {
    const storage = memoryStorage();
    const view = {
      density: "compact" as const,
      mode: "notes" as const,
      column: "deck" as const,
      reverse: true,
      columns: { cards: ["sortField" as const, "due" as const] },
    };
    saveBrowserView(storage, view);
    expect(loadBrowserView(storage)).toEqual(view);
  });

  it("repairs anything unreadable, field by field", () => {
    expect(
      sanitizeBrowserView({
        density: "huge",
        mode: "notes",
        column: "no-such-column",
        reverse: "yes",
        columns: { cards: ["due", "bogus"], notes: [] },
      }),
    ).toEqual({ ...DEFAULT_BROWSER_VIEW, mode: "notes", columns: { cards: ["due"] } });
    const storage = memoryStorage();
    storage.setItem(BROWSER_VIEW_KEY, "{not json");
    expect(loadBrowserView(storage)).toEqual(DEFAULT_BROWSER_VIEW);
  });
});

describe("Browser across sessions", { timeout: 20_000 }, () => {
  beforeEach(() => {
    installMockIpc("?dataset=typical");
  });
  afterEach(() => {
    clearMocks();
  });

  it("reopens with the row density and sort order it was closed with", async () => {
    const storage = memoryStorage();
    const user = userEvent.setup();

    // Today: the user tweaks the view.
    const today = renderThemed(<Browser storage={storage} />);
    await screen.findByRole("grid", { name: "Cards" });
    await user.click(screen.getByRole("button", { name: "View" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Compact" }));
    await user.keyboard("{Escape}");
    await user.click(await screen.findByRole("button", { name: "Deck" }));
    await waitFor(() => {
      expect(loadBrowserView(storage)).toMatchObject({ density: "compact", column: "deck" });
    });
    today.unmount();

    // Tomorrow: a new session asks the core for the same order and shows the same density.
    const search = vi.fn(commands.browserSearchPage);
    renderThemed(<Browser storage={storage} api={{ ...commands, browserSearchPage: search }} />);
    await screen.findByRole("grid", { name: "Cards" });
    expect(search).toHaveBeenCalledWith("", "cards", "deck", false, 0, 100);
    await user.click(screen.getByRole("button", { name: "View" }));
    expect(await screen.findByRole("menuitemradio", { name: "Compact" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
  });

  it("reopens in notes mode when it was closed in notes mode", async () => {
    const storage = memoryStorage();
    const today = renderThemed(<Browser storage={storage} />);
    await screen.findByRole("grid", { name: "Cards" });
    await userEvent.click(screen.getByRole("radio", { name: "Notes" }));
    await screen.findByRole("grid", { name: "Notes" });
    await waitFor(() => {
      expect(loadBrowserView(storage).mode).toBe("notes");
    });
    today.unmount();

    renderThemed(<Browser storage={storage} />);
    expect(await screen.findByRole("grid", { name: "Notes" })).toBeInTheDocument();
  });

  it("an explicit mode from the caller wins over the remembered one", async () => {
    const storage = memoryStorage();
    saveBrowserView(storage, { ...DEFAULT_BROWSER_VIEW, mode: "notes" });
    renderThemed(<Browser storage={storage} initialMode="cards" />);
    expect(await screen.findByRole("grid", { name: "Cards" })).toBeInTheDocument();
  });
});
