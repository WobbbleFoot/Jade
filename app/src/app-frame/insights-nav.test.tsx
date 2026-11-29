import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { toast } from "../design/primitives/Toast";
import { renderThemed } from "../design/testing";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform";
import { AppFrame } from "./AppFrame";
import { AppSettingsContext, type AppSettings } from "../features/settings/AppSettings";
import { DEFAULT_UI_PREFS } from "../features/settings/model";
import { currentRoute, initialNavigation } from "./navigation";
import { DEFAULT_SCREENS, type ScreenRegistry } from "./screens";
import { CommandBusContext } from "./useActionHandlers";

let uninstall: (() => void) | undefined;

/** Stands in for the real screen: like it, it owns the page's one h1. */
const registry: ScreenRegistry = {
  insights: () => <h1>Insights</h1>,
};

function renderFrame(
  insightsEnabled: boolean | undefined = true,
  initialRoute = initialNavigation().stack[0],
) {
  const bus: CommandBus = createCommandBus();
  uninstall = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: false });
  return renderThemed(
    <CommandBusContext value={bus}>
      <AppFrame
        platform="linux"
        tauri={false}
        storage={null}
        screens={registry}
        overlays={{}}
        initialRoute={initialRoute}
        insightsEnabled={insightsEnabled}
      />
    </CommandBusContext>,
    { platform: "linux" },
  );
}

afterEach(() => {
  uninstall?.();
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

const sidebar = () => screen.getByRole("tree", { name: "Sidebar" });
const h1 = () => screen.getByRole("heading", { level: 1 });

describe("Insights navigation (P18.06)", () => {
  const settings = (insightsEnabled: boolean, loaded = true): AppSettings => ({
    ui: DEFAULT_UI_PREFS,
    prefs: null,
    lastDeckId: null,
    insightsEnabled,
    loaded,
  });
  function renderWithSettings(value: AppSettings, route = initialNavigation().stack[0]) {
    const bus: CommandBus = createCommandBus();
    uninstall = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: false });
    const ui = (v: AppSettings) => (
      <AppSettingsContext value={v}>
        <CommandBusContext value={bus}>
          <AppFrame
            platform="linux"
            tauri={false}
            storage={null}
            screens={registry}
            overlays={{}}
            initialRoute={route}
          />
        </CommandBusContext>
      </AppSettingsContext>
    );
    const view = renderThemed(ui(value), { platform: "linux" });
    return {
      ...view,
      set: (v: AppSettings) => {
        view.rerender(ui(v));
      },
    };
  }

  it("is off on a fresh profile: no entry, and a stored Insights route shows Today (P18.11)", () => {
    renderWithSettings(settings(false), { screen: "insights" });
    expect(screen.queryByRole("treeitem", { name: "Insights" })).not.toBeInTheDocument();
    expect(h1()).toHaveTextContent("Today");
  });

  it("is off while the setting has not loaded: no entry flashing in", () => {
    renderWithSettings({ ...settings(false, false) });
    expect(screen.queryByRole("treeitem", { name: "Insights" })).not.toBeInTheDocument();
  });

  it("shows the entry as soon as the setting turns on, and leaves the user on Today when it turns off", async () => {
    const user = userEvent.setup();
    const { set } = renderWithSettings(settings(false));
    expect(screen.queryByRole("treeitem", { name: "Insights" })).not.toBeInTheDocument();
    set(settings(true));
    await user.click(await screen.findByRole("treeitem", { name: "Insights" }));
    await waitFor(() => {
      expect(h1()).toHaveTextContent("Insights");
    });
    set(settings(false));
    await waitFor(() => {
      expect(h1()).toHaveTextContent("Today");
    });
    expect(screen.queryByRole("treeitem", { name: "Insights" })).not.toBeInTheDocument();
  });

  it("lists Insights right after Statistics and opens it on click", async () => {
    const user = userEvent.setup();
    renderFrame();
    const names = within(sidebar())
      .getAllByRole("treeitem")
      .map((item) => item.textContent);
    expect(names.indexOf("Insights")).toBe(names.indexOf("Statistics") + 1);

    await user.click(screen.getByRole("treeitem", { name: "Insights" }));
    await waitFor(() => {
      expect(h1()).toHaveTextContent("Insights");
    });
    expect(screen.getByRole("treeitem", { name: "Insights" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("is reached with the keyboard, opens with Enter and keeps focus in the sidebar", async () => {
    const user = userEvent.setup();
    renderFrame();
    await user.tab();
    const items = () => within(sidebar()).getAllByRole("treeitem");
    // Arrow down from Today through the entries to Insights.
    for (let i = 0; i < 8 && document.activeElement?.textContent !== "Insights"; i++) {
      await user.keyboard("{ArrowDown}");
    }
    const insights = items().find((item) => item.textContent === "Insights");
    expect(insights).toBeDefined();
    expect(insights).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(h1()).toHaveTextContent("Insights");
    });
    // Same as the other screens: choosing from the sidebar leaves focus on the entry.
    expect(insights).toHaveFocus();
  });

  it("is found and opened from the command palette", async () => {
    const user = userEvent.setup();
    renderFrame();
    await user.keyboard("{Control>}k{/Control}");
    const input = await screen.findByRole("combobox", { name: "Search actions and screens" });
    await user.type(input, "insights");
    await user.click(await screen.findByRole("option", { name: "Insights" }));
    await waitFor(() => {
      expect(h1()).toHaveTextContent("Insights");
    });
  });

  it("has exactly one h1 on the Insights screen", async () => {
    renderFrame(true, { screen: "insights" });
    expect(await screen.findAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("main", { name: "Insights" })).toBeInTheDocument();
  });

  it("hides the sidebar entry, the palette entry and the route when switched off", async () => {
    const user = userEvent.setup();
    renderFrame(false, { screen: "insights" });
    expect(screen.queryByRole("treeitem", { name: "Insights" })).not.toBeInTheDocument();
    // The route falls back to Today instead of showing the screen.
    expect(screen.queryByText("Insights", { selector: "h1" })).not.toBeInTheDocument();
    expect(h1()).toHaveTextContent("Today");

    await user.keyboard("{Control>}k{/Control}");
    const input = await screen.findByRole("combobox", { name: "Search actions and screens" });
    await user.type(input, "insights");
    expect(screen.queryByRole("option", { name: "Insights" })).not.toBeInTheDocument();
  });

  it("has a lazy screen in the default registry", () => {
    expect(DEFAULT_SCREENS.insights).toBeTypeOf("function");
    expect(currentRoute(initialNavigation({ screen: "insights" })).screen).toBe("insights");
  });
});
