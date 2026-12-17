/**
 * The v1 hide, read from the shipped switches (A-V1-NO-SYNC-PLUGINS, AW-REST-r1): in a build
 * without sync and plugins the command palette offers no sync or plugin action. Nothing here mocks
 * `platform/features`: the frame's default mounts read `features.json` through the real
 * `featureEnabled`, so setting `sync` or `plugins` to true in that file makes this test fail.
 * (`v1-hide.test.tsx` mocks the switches to test the gate both ways; this one guards the file.)
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "../design/primitives/Toast";
import { renderThemed } from "../design/testing";
import { installMockIpc } from "../ipc/mock/install";
import shipped from "../platform/features.json";
import { type CommandBus, createCommandBus, installKeyboardShortcuts } from "../platform";
import { AppFrame } from "./AppFrame";
import { CommandBusContext } from "./useActionHandlers";

// The frame's post-paint mounts are lazy chunks: load them first, so a sync or plugin mount that
// a switched-on build would add registers before the palette is read.
beforeAll(async () => {
  await Promise.all([
    import("./HeadlessMounts"),
    import("./SyncMount"),
    import("../features/plugins/PluginRuntime"),
    import("../features/onboarding/OnboardingHost"),
    import("../features/maintenance/MaintenanceMount"),
  ]);
});

let bus: CommandBus;
let uninstall: () => void = () => undefined;

beforeEach(() => {
  // A returning user: the welcome flow would open over the palette and hide it from the queries.
  installMockIpc("?dataset=typical").config.set("onboardingDone", true);
});

afterEach(() => {
  act(() => {
    cleanup();
  });
  uninstall();
  uninstall = () => undefined;
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

/** The main window as `App.tsx` renders it: default screens and default mounts. */
function renderApp() {
  bus = createCommandBus();
  uninstall = installKeyboardShortcuts(bus, window, { platform: "win", nativeMenu: false });
  return renderThemed(
    <CommandBusContext value={bus}>
      <AppFrame platform="win" storage={null} />
    </CommandBusContext>,
    { platform: "win" },
  );
}

const optionNames = () =>
  within(screen.getByRole("listbox"))
    .queryAllByRole("option")
    .map((option) => option.textContent);

describe("v1 hide: the palette offers no sync or plugin action (shipped switches)", () => {
  it("lists nothing for “sync” or “plugin”", { timeout: 60_000 }, async () => {
    expect(
      !shipped.sync && !shipped.plugins,
      "features.json must ship sync and plugins off: this guard is the v1 hide (A-V1-NO-SYNC-PLUGINS)",
    ).toBe(true);

    renderApp();
    expect(await screen.findByRole("heading", { level: 1 }, { timeout: 10_000 })).toBeVisible();
    // Every default mount has started (the Profiles sheet and maintenance register their actions
    // as they mount); a sync or plugin mount would have mounted beside them.
    await waitFor(
      () => {
        expect(bus.handles("switchProfile")).toBe(true);
        expect(bus.handles("checkDatabase")).toBe(true);
      },
      { timeout: 20_000 },
    );

    act(() => {
      bus.dispatch("commandPalette", "menu");
    });
    // Not hidden behind another modal: the queries below would then find no option and pass.
    await screen.findByRole("dialog", { name: "Command Palette" });
    const input = screen.getByRole("combobox", { name: "Search actions and screens" });
    await waitFor(() => {
      expect(input).toHaveFocus();
    });
    const user = userEvent.setup();

    // The harness sees the frame's registered actions (a mount's action is listed).
    await user.type(input, "check database");
    expect(optionNames().some((name) => /check database/i.test(name))).toBe(true);
    await user.clear(input);

    await user.type(input, "sync");
    expect(optionNames().filter((name) => /sync/i.test(name))).toEqual([]);

    await user.clear(input);
    await user.type(input, "plugin");
    expect(optionNames().filter((name) => /plugin/i.test(name))).toEqual([]);
  });
});
