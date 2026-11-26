import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { toast } from "../design/primitives/Toast";
import { renderThemed } from "../design/testing";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform";
import { AppFrame, type FrameStorage, SIDEBAR_COLLAPSED_KEY } from "./AppFrame";
import { RECENTS_KEY } from "./palette-model";
import { CommandBusContext } from "./useActionHandlers";

function memoryStorage(): FrameStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

let bus: CommandBus;
let uninstall: () => void;

function renderFrame(storage = memoryStorage()) {
  bus = createCommandBus();
  // The browser mock has no native menu: the keyboard layer handles every shortcut (linux).
  uninstall = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: false });
  const result = renderThemed(
    <CommandBusContext value={bus}>
      <AppFrame platform="linux" tauri={false} storage={storage} />
    </CommandBusContext>,
    { platform: "linux" },
  );
  return { ...result, storage };
}

afterEach(() => {
  uninstall();
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

const title = () => screen.getByRole("heading", { level: 1 });

describe("AppFrame navigation (DESIGN_SYSTEM §4)", () => {
  it("navigates from the sidebar and goes back/forward from toolbar and keyboard", async () => {
    const user = userEvent.setup();
    renderFrame();
    expect(title()).toHaveTextContent("Today");
    expect(screen.getByRole("main", { name: "Today" })).toBeInTheDocument();
    const back = screen.getByRole("button", { name: "Back" });
    expect(back).toBeDisabled();

    await user.click(screen.getByRole("treeitem", { name: "Decks" }));
    expect(title()).toHaveTextContent("Decks");
    await user.click(screen.getByRole("treeitem", { name: "Statistics" }));
    expect(title()).toHaveTextContent("Statistics");

    await user.click(back);
    expect(title()).toHaveTextContent("Decks");
    // Ctrl+[ / Ctrl+] (⌘[ / ⌘] on macOS).
    await user.keyboard("{Control>}[[{/Control}");
    expect(title()).toHaveTextContent("Today");
    await user.keyboard("{Control>}]{/Control}");
    expect(title()).toHaveTextContent("Decks");
    expect(screen.getByRole("treeitem", { name: "Decks" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("dispatches the menu actions the frame owns from any source", () => {
    renderFrame();
    act(() => {
      bus.dispatch("goDecks", "menu");
    });
    expect(title()).toHaveTextContent("Decks");
    act(() => {
      bus.dispatch("about", "menu");
    });
    expect(title()).toHaveTextContent("About Athena");
    act(() => {
      bus.dispatch("goBack", "menu");
    });
    expect(title()).toHaveTextContent("Decks");
  });

  it("opens Browse inside the main window (A-Q24), not as a new window", () => {
    renderFrame();
    act(() => {
      bus.dispatch("openBrowse", "keyboard");
    });
    expect(title()).toHaveTextContent("Browse");
  });

  it("toggles the sidebar with its shortcut and remembers it", async () => {
    const user = userEvent.setup();
    const { storage } = renderFrame();
    const toggle = screen.getByRole("button", { name: "Toggle Sidebar" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    // Ctrl+Alt+S off macOS (⌘⌃S on macOS).
    await user.keyboard("{Control>}{Alt>}s{/Alt}{/Control}");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(storage.data.get(SIDEBAR_COLLAPSED_KEY)).toBe("true");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(storage.data.get(SIDEBAR_COLLAPSED_KEY)).toBe("false");
  });

  it("says when a toolbar action has no handler yet", async () => {
    const user = userEvent.setup();
    renderFrame();
    await user.click(screen.getByRole("button", { name: "Sync" }));
    expect(await screen.findAllByText("Sync isn't available yet.")).not.toHaveLength(0);
  });

  it("lets a mounted screen override a frame action and restores it on unmount", () => {
    renderFrame();
    const screenHandler = vi.fn();
    const unregister = bus.register("goDecks", screenHandler);
    act(() => {
      bus.dispatch("goDecks", "keyboard");
    });
    expect(screenHandler).toHaveBeenCalledOnce();
    expect(title()).toHaveTextContent("Today");
    unregister();
    act(() => {
      bus.dispatch("goDecks", "keyboard");
    });
    expect(title()).toHaveTextContent("Decks");
  });
});

describe("command palette (DESIGN_SYSTEM §5.11)", () => {
  const input = () => screen.getByRole("combobox", { name: "Search actions and screens" });
  const options = () => within(screen.getByRole("listbox")).getAllByRole("option");
  const active = () => options().find((option) => option.getAttribute("aria-selected") === "true");

  it("opens with ⌘K, filters, moves with arrows, runs with Enter and remembers recents", async () => {
    const user = userEvent.setup();
    const { storage } = renderFrame();
    const appInfo = vi.fn();
    bus.register("openSettings", appInfo);

    await user.keyboard("{Control>}k{/Control}");
    expect(await screen.findByRole("dialog", { name: "Command Palette" })).toBeInTheDocument();
    await waitFor(() => {
      expect(input()).toHaveFocus();
    });
    expect(screen.getByRole("group", { name: "Go To" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Actions" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Recent" })).not.toBeInTheDocument();
    expect(active()).toHaveTextContent("Today");
    expect(input()).toHaveAttribute("aria-activedescendant", active()?.id);

    await user.keyboard("{ArrowDown}");
    expect(active()).toHaveTextContent("Decks");
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(active()).toBe(options().at(-1));

    await user.type(input(), "settings");
    expect(options()[0]).toHaveTextContent("Settings…");
    expect(active()).toHaveTextContent("Settings…");
    expect(options()[0]?.querySelector("kbd")).toHaveTextContent("Ctrl+,");
    await user.keyboard("{Enter}");

    expect(appInfo).toHaveBeenCalledWith({ action: "openSettings", source: "palette" });
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(storage.data.get(RECENTS_KEY)).toBe(JSON.stringify(["action:openSettings"]));

    // Reopened: the recent action comes first, in its own group.
    await user.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog");
    expect(screen.getByRole("group", { name: "Recent" })).toBeInTheDocument();
    expect(options()[0]).toHaveTextContent("Settings…");
  });

  it("navigates to a screen, shows an empty state and closes with Escape or ⌘K", async () => {
    const user = userEvent.setup();
    renderFrame();
    await user.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog");
    await waitFor(() => {
      expect(input()).toHaveFocus();
    });
    await user.type(input(), "zzzz");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(within(screen.getByRole("dialog")).getByRole("status")).toHaveTextContent("No matches");
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    await user.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog");
    await user.keyboard("{Control>}k{/Control}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    await user.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog");
    await waitFor(() => {
      expect(input()).toHaveFocus();
    });
    await user.type(input(), "stats");
    await user.click(screen.getByRole("option", { name: "Statistics" }));
    expect(title()).toHaveTextContent("Statistics");
  });

  it("lists only actions something handles, and Find opens it", async () => {
    renderFrame();
    act(() => {
      bus.dispatch("find", "menu");
    });
    await screen.findByRole("dialog");
    const titles = options().map((option) => option.querySelector("span")?.textContent);
    expect(titles).toContain("About Athena");
    expect(titles).toContain("Toggle Sidebar");
    // No handler for Sync in this window yet, and the palette never lists itself.
    expect(titles.some((text) => text?.startsWith("Sync"))).toBe(false);
    expect(titles.some((text) => text?.startsWith("Command Palette"))).toBe(false);
  });
});
