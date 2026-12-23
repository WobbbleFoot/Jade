/**
 * App-wide settings: what the rest of the app reads. Saved values arrive from the collection,
 * and a change made in the Settings window reaches every reader without a restart.
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { commands } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { IpcQueryProvider, createQueryClient } from "../../ipc/queries";
import { AppSettingsContext, AppSettingsProvider, useAppSettings } from "./AppSettings";
import { useSettings } from "./api";
import { DEFAULT_UI_PREFS, UI_PREFS_KEY } from "./model";

function Probe() {
  const { ui, prefs, loaded } = useAppSettings();
  return (
    <output aria-label="settings">
      {loaded ? "loaded" : "loading"} two={String(ui.twoButtonMode)} timer={String(ui.showTimer)}{" "}
      limit={prefs === null ? "none" : String(prefs.timeLimitMins)}
    </output>
  );
}

function app(children: ReactNode) {
  return (
    <IpcQueryProvider client={createQueryClient()}>
      <AppSettingsProvider>{children}</AppSettingsProvider>
    </IpcQueryProvider>
  );
}

afterEach(() => {
  clearMocks();
});

describe("AppSettingsProvider", () => {
  it("gives the defaults until the saved values arrive, then the saved values", async () => {
    installMockIpc("?dataset=typical");
    await commands.configSetJson(UI_PREFS_KEY, { ...DEFAULT_UI_PREFS, twoButtonMode: true }, true);
    render(app(<Probe />));
    expect(screen.getByLabelText("settings")).toHaveTextContent("loading two=false");
    await waitFor(() => {
      expect(screen.getByLabelText("settings")).toHaveTextContent("loaded two=true");
    });
    expect(screen.getByLabelText("settings")).not.toHaveTextContent("limit=none");
  });

  it("falls back to the defaults for anything unreadable", async () => {
    installMockIpc("?dataset=typical");
    await commands.configSetJson(UI_PREFS_KEY, { twoButtonMode: "yes", showTimer: true }, true);
    render(app(<Probe />));
    await waitFor(() => {
      expect(screen.getByLabelText("settings")).toHaveTextContent("loaded two=false timer=true");
    });
  });

  it("a change saved in the Settings window reaches readers at once", async () => {
    installMockIpc("?dataset=typical");
    function Toggle() {
      const settings = useSettings(commands);
      const ready = settings.state.state === "ok";
      return (
        <>
          <button
            type="button"
            disabled={!ready}
            onClick={() => {
              settings.setUi({ showTimer: true });
            }}
          >
            timer
          </button>
          <button
            type="button"
            disabled={!ready}
            onClick={() => {
              settings.setPrefs({ timeLimitMins: 25 });
            }}
          >
            limit
          </button>
        </>
      );
    }
    render(
      app(
        <>
          <Probe />
          <Toggle />
        </>,
      ),
    );
    await waitFor(() => {
      expect(screen.getByLabelText("settings")).toHaveTextContent("loaded");
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "timer" })).toBeEnabled();
    });
    await userEvent.click(screen.getByRole("button", { name: "timer" }));
    await waitFor(() => {
      expect(screen.getByLabelText("settings")).toHaveTextContent("timer=true");
    });
    await userEvent.click(screen.getByRole("button", { name: "limit" }));
    await waitFor(() => {
      expect(screen.getByLabelText("settings")).toHaveTextContent("timer=true limit=25");
    });
    // And it is what the collection holds, so the next session reads the same.
    const saved = await commands.configGetJson(UI_PREFS_KEY);
    expect(saved).toMatchObject({ status: "ok", data: { showTimer: true } });
  });
});

describe("useAppSettings without a provider", () => {
  it("returns the defaults, not yet loaded (tests, the gallery)", () => {
    render(<Probe />);
    expect(screen.getByLabelText("settings")).toHaveTextContent("loading two=false");
  });

  it("can be given fixed values", () => {
    render(
      <AppSettingsContext
        value={{
          ui: { ...DEFAULT_UI_PREFS, twoButtonMode: true },
          prefs: null,
          lastDeckId: null,
          loaded: true,
        }}
      >
        <Probe />
      </AppSettingsContext>,
    );
    expect(screen.getByLabelText("settings")).toHaveTextContent("loaded two=true");
  });
});
