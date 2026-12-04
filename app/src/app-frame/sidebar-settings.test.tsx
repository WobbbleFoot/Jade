/**
 * SIDEBAR-SETTINGS (A-SIDEBAR-SETTINGS, DESIGN_SYSTEM §4): Settings is pinned to the bottom of the
 * sidebar. It is the existing `openSettings` action behind a row-shaped button, outside the tree.
 */
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { toast } from "../design/primitives/Toast";
import { renderThemed } from "../design/testing";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform";
import { AppFrame, type FrameStorage, SIDEBAR_COLLAPSED_KEY } from "./AppFrame";
import type { Route } from "./navigation";
import type { ScreenRegistry } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

/** Stands in for the real Settings screen: like it, it owns the page's one h1. */
const WITH_SETTINGS: ScreenRegistry = { settings: () => <h1>Settings</h1> };

let bus: CommandBus;
let uninstall: (() => void) | undefined;

function memoryStorage(entries: Record<string, string> = {}): FrameStorage {
  const data = new Map(Object.entries(entries));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

function renderFrame({
  screens = WITH_SETTINGS,
  insightsEnabled = false,
  storage = memoryStorage(),
  initialRoute,
}: {
  screens?: ScreenRegistry;
  insightsEnabled?: boolean;
  storage?: FrameStorage;
  initialRoute?: Route;
} = {}) {
  bus = createCommandBus();
  uninstall = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: false });
  return renderThemed(
    <CommandBusContext value={bus}>
      <AppFrame
        platform="linux"
        tauri={false}
        storage={storage}
        screens={screens}
        overlays={{}}
        insightsEnabled={insightsEnabled}
        initialRoute={initialRoute}
      />
    </CommandBusContext>,
    { platform: "linux" },
  );
}

afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

const tree = () => screen.getByRole("tree", { name: "Sidebar" });
const settingsRow = () => screen.getByRole("button", { name: "Settings" });
const h1 = () => screen.getByRole("heading", { level: 1 });
const routeIs = (name: string) =>
  waitFor(() => {
    expect(h1()).toHaveTextContent(name);
  });

describe("Settings pinned to the sidebar (SIDEBAR-SETTINGS)", () => {
  it("a. is a button in the sidebar pane, after the tree, and not a tree item", () => {
    const { container } = renderFrame();
    const row = settingsRow();
    expect(container.querySelector("[data-pane=fixed]")).toContainElement(row);
    expect(tree().compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(tree()).not.toContainElement(row);
    expect(within(tree()).queryByRole("treeitem", { name: "Settings" })).not.toBeInTheDocument();
  });

  it("b. opens Settings through the existing openSettings action", async () => {
    const user = userEvent.setup();
    renderFrame();
    const dispatch = vi.spyOn(bus, "dispatch");
    await user.click(settingsRow());
    expect(dispatch).toHaveBeenCalledWith("openSettings", "program");
    await routeIs("Settings");
  });

  it("c. is the current page while Settings shows, and the tree selects nothing then", async () => {
    const user = userEvent.setup();
    renderFrame();
    expect(settingsRow()).not.toHaveAttribute("aria-current");
    expect(within(tree()).getByRole("treeitem", { name: "Today" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await user.click(settingsRow());
    await routeIs("Settings");
    expect(settingsRow()).toHaveAttribute("aria-current", "page");
    for (const item of within(tree()).getAllByRole("treeitem")) {
      expect(item).toHaveAttribute("aria-selected", "false");
    }
    await user.click(within(tree()).getByRole("treeitem", { name: "Decks" }));
    await routeIs("Decks");
    expect(settingsRow()).not.toHaveAttribute("aria-current");
  });

  it("c2. is current from the first frame when the window opens on Settings", () => {
    renderFrame({ initialRoute: { screen: "settings" } });
    expect(settingsRow()).toHaveAttribute("aria-current", "page");
  });

  it.each([false, true])("d. stays whether Insights is on or off (Insights %s)", (insights) => {
    renderFrame({ insightsEnabled: insights });
    expect(settingsRow()).toBeInTheDocument();
    const names = within(tree())
      .getAllByRole("treeitem")
      .map((item) => item.textContent);
    expect(names.includes("Insights")).toBe(insights);
  });

  it("e. is the Tab stop after the tree; Enter opens Settings and focus stays on it", async () => {
    const user = userEvent.setup();
    renderFrame();
    await user.tab();
    expect(tree()).toContainElement(document.activeElement as HTMLElement);
    await user.tab();
    expect(settingsRow()).toHaveFocus();
    await user.keyboard("{Enter}");
    await routeIs("Settings");
    expect(settingsRow()).toHaveFocus();
  });

  it("f. is gone with the collapsed sidebar, and Ctrl+, still opens Settings", async () => {
    const user = userEvent.setup();
    renderFrame({ storage: memoryStorage({ [SIDEBAR_COLLAPSED_KEY]: "true" }) });
    expect(screen.queryByRole("button", { name: "Settings" })).not.toBeInTheDocument();
    await user.keyboard("{Control>},{/Control}");
    await routeIs("Settings");
  });

  it("h. leaves the palette with one Settings entry (no second path)", async () => {
    const user = userEvent.setup();
    renderFrame();
    await user.keyboard("{Control>}k{/Control}");
    const input = await screen.findByRole("combobox", { name: "Search actions and screens" });
    await user.type(input, "settings");
    const options = await screen.findAllByRole("option");
    const named = options.filter((option) => option.textContent.startsWith("Settings"));
    expect(named).toHaveLength(1);
  });

  it("i. is not drawn when there is no Settings screen to open", () => {
    renderFrame({ screens: {} });
    expect(screen.queryByRole("button", { name: "Settings" })).not.toBeInTheDocument();
  });

  describe("narrow window", () => {
    beforeEach(() => {
      vi.stubGlobal("matchMedia", () => ({
        matches: true,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }));
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("g. closes the peeking sidebar after opening Settings", async () => {
      const user = userEvent.setup();
      renderFrame();
      const toggle = screen.getByRole("button", { name: "Toggle Sidebar" });
      await user.click(toggle);
      expect(toggle).toHaveAttribute("aria-pressed", "true");
      await user.click(settingsRow());
      await routeIs("Settings");
      expect(toggle).toHaveAttribute("aria-pressed", "false");
    });
  });
});
