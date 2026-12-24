/**
 * GAP-SCREENS G2: a setting undone (or changed in another window) while Settings is open. The
 * control follows, and no later change writes the undone value back.
 */
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockWindows } from "@tauri-apps/api/mocks";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { commands, type OpChangesEvent } from "../../ipc/bindings";
import { NO_CHANGES } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { createQueryClient, IpcQueryProvider, useOpApplied } from "../../ipc/queries";
import { INSIGHTS_KEYS } from "./insightsModel";
import type { SettingsApi } from "./api";
import { UI_PREFS_KEY } from "./model";
import { SettingsWindow } from "./SettingsWindow";

let heard: number;
beforeEach(() => {
  mockWindows("main");
  installMockIpc("?dataset=typical");
  heard = 0;
});
afterEach(async () => {
  // The bridge unsubscribes while the mocked events are still there.
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

function Heard() {
  useOpApplied(() => {
    heard += 1;
  });
  return null;
}

const tell = (config: boolean) =>
  act(() =>
    emit("op_changes", {
      changes: { ...NO_CHANGES, config },
      op: "updateConfig",
      originWindow: "main",
    } satisfies OpChangesEvent),
  );

/** Edit > Undo, as the frame does it: core undoes and every window hears of it. */
const undo = async () => {
  const r = await commands.collectionUndo(null, null);
  expect(r.status).toBe("ok");
  await tell(true);
};

async function open(initialTab: "study" | "editing" | "appearance" | "advanced", api = {}) {
  renderThemed(
    <IpcQueryProvider client={createQueryClient()}>
      <Heard />
      <SettingsWindow initialTab={initialTab} api={{ ...commands, ...api }} />
    </IpcQueryProvider>,
  );
  await waitFor(async () => {
    await tell(false);
    expect(heard).toBeGreaterThan(0);
  });
}
const control = (name: string | RegExp) => screen.findByRole("switch", { name });
const ui = async () => {
  const r = await commands.configGetJson(UI_PREFS_KEY);
  return r.status === "ok" ? r.data : null;
};

describe("Settings follows an undo", { timeout: 30_000 }, () => {
  it("in the value kept as one: the next change leaves what was undone", async () => {
    await open("study");
    const timer = await control("Show answer timer");
    await userEvent.click(timer);
    await waitFor(async () => {
      expect(await ui()).toMatchObject({ showTimer: true });
    });
    await undo();
    await waitFor(() => {
      expect(timer).not.toBeChecked();
    });
    await userEvent.click(await control("Focus mode while studying"));
    await waitFor(async () => {
      expect(await ui()).toMatchObject({ studyFocus: false, showTimer: false });
    });
  });

  it("writes on top of what is stored, even before the screen has heard of the undo", async () => {
    await open("study");
    await userEvent.click(await control("Show answer timer"));
    await waitFor(async () => {
      expect(await ui()).toMatchObject({ showTimer: true });
    });
    await commands.collectionUndo(null, null);
    await userEvent.click(await control("Focus mode while studying"));
    await waitFor(async () => {
      expect(await ui()).toMatchObject({ studyFocus: false, showTimer: false });
    });
  });

  it("two quick changes are both saved", async () => {
    await open("study");
    const timer = await control("Show answer timer");
    const focus = await control("Focus mode while studying");
    act(() => {
      timer.click();
      focus.click();
    });
    await waitFor(async () => {
      expect(await ui()).toMatchObject({ studyFocus: false, showTimer: true });
    });
    expect(timer).toBeChecked();
    expect(focus).not.toBeChecked();
  });

  it("an undo heard while a save is on its way shows once it has answered", async () => {
    const waiting: (() => void)[] = [];
    const configSetPreferences: SettingsApi["configSetPreferences"] = async (...args) => {
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
      });
      return commands.configSetPreferences(...args);
    };
    await open("advanced", { configSetPreferences });
    const fsrs = await control("FSRS");
    const balancer = await control(/load/i);
    const was = fsrs.getAttribute("aria-checked");
    await userEvent.click(balancer);
    // Another window changes FSRS meanwhile.
    const now = await commands.configGetPreferences();
    if (now.status !== "ok") throw new Error("mock");
    await commands.configSetPreferences({ ...now.data, fsrs: !now.data.fsrs }, now.data);
    await tell(true);
    expect(fsrs.getAttribute("aria-checked")).toBe(was);
    await act(async () => {
      waiting[0]?.();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(fsrs.getAttribute("aria-checked")).not.toBe(was);
    });
  });

  it("in a setting saved on its own (Editing)", async () => {
    await open("editing");
    const accents = await control(/accents/i);
    const was = accents.getAttribute("aria-checked");
    await userEvent.click(accents);
    await waitFor(async () => {
      const r = await commands.configGetBool("ignoreAccentsInSearch");
      expect(r.status === "ok" && String(r.data)).not.toBe(was);
    });
    // The mock keeps no undo of these; core's undo writes the old value back like this.
    await commands.configSetBool("ignoreAccentsInSearch", was === "true");
    await tell(true);
    await waitFor(() => {
      expect(accents.getAttribute("aria-checked")).toBe(was);
    });
  });

  it("in the Insights settings", async () => {
    await open("appearance");
    const insights = await control("Show Insights");
    expect(insights).not.toBeChecked();
    await userEvent.click(insights);
    await waitFor(async () => {
      expect(await commands.configGetJson(INSIGHTS_KEYS.enabled)).toMatchObject({ data: true });
    });
    await undo();
    await waitFor(() => {
      expect(insights).not.toBeChecked();
    });
  });
});
