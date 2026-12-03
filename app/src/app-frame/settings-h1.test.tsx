/**
 * One h1 per page (DESIGN_SYSTEM §4): Settings in the main window names itself with its tab's
 * title, so the frame's `Screen` adds no screen-reader-only h1 of its own, loaded or loading.
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { screen } from "@testing-library/react";
import { renderThemed } from "../design/testing";
import { commands } from "../ipc/bindings";
import { installMockIpc } from "../ipc/mock/install";
import { SettingsWindow } from "../features/settings/SettingsWindow";
import { Screen, screenKind } from "./screens";

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

const context = {
  onExit: () => undefined,
  onBrowse: () => undefined,
  onOpenDeck: () => undefined,
  onStudy: () => undefined,
  onOpenStats: () => undefined,
  onOpenCardInfo: () => undefined,
};

const h1s = () => document.querySelectorAll("main h1");

describe("Settings in the main window", () => {
  it("has exactly one h1 once loaded", async () => {
    renderThemed(
      <main>
        <Screen screen="settings" {...context} />
      </main>,
    );
    expect(await screen.findByRole("switch", { name: "Show sidebar" })).toBeInTheDocument();
    expect(h1s()).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("General");
  });

  it("has exactly one h1 while its settings load", async () => {
    const pending = () => new Promise<never>(() => undefined);
    const api = { ...commands, configGetPreferences: pending, configGetJson: pending };
    renderThemed(
      <main>
        <Screen
          screen="settings"
          registry={{ settings: () => <SettingsWindow api={api} /> }}
          {...context}
        />
      </main>,
    );
    expect(await screen.findByRole("tab", { name: "General" })).toBeInTheDocument();
    expect(h1s()).toHaveLength(1);
  });

  it("enters as a tool screen", () => {
    expect(screenKind("settings")).toBe("tool");
  });
});
