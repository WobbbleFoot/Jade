/**
 * A-HOOK-FSRS: turning FSRS on in Settings updates every card before the save answers. The job
 * reports under a fixed id, so its progress and a Cancel show beside the switch meanwhile.
 */
import { readFileSync } from "node:fs";
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { commands, events } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { FSRS_RECOMPUTE_JOB_ID } from "../options/useFsrsRecompute";
import type { SettingsApi } from "./api";
import { SettingsWindow } from "./SettingsWindow";

beforeEach(async () => {
  installMockIpc("?dataset=typical");
  await commands.configSetBool("fsrs", false);
});
afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

const report = (current: number) =>
  act(() =>
    events.progress.emit({
      jobId: FSRS_RECOMPUTE_JOB_ID,
      progress: { label: "progress.fsrsRecomputing", current, total: 900 },
    }),
  );

/** Settings › Advanced; each save writes at once and answers when `end` is called. */
async function open() {
  let end: () => void = () => undefined;
  const ended = new Promise<void>((resolve) => {
    end = resolve;
  });
  const cancel = vi.fn(() => Promise.resolve({ status: "ok" as const, data: null }));
  const configSetPreferences: SettingsApi["configSetPreferences"] = async (...args) => {
    const r = await commands.configSetPreferences(...args);
    await ended;
    return r;
  };
  renderThemed(
    <SettingsWindow
      initialTab="advanced"
      api={{ ...commands, configSetPreferences, jobsCancel: cancel }}
    />,
  );
  const fsrs = await screen.findByRole("switch", { name: "FSRS" });
  expect(fsrs).not.toBeChecked();
  return { fsrs, cancel, end, user: userEvent.setup() };
}

it("the fixed id is the shell's", () => {
  const source = readFileSync("src-tauri/src/commands/config.rs", "utf8");
  expect(source).toContain("pub const FSRS_RECOMPUTE_JOB_ID: u32 = u32::MAX - 1;");
  expect(FSRS_RECOMPUTE_JOB_ID).toBe(2 ** 32 - 2);
});

describe("turning FSRS on in Settings", { timeout: 20_000 }, () => {
  it("shows how far the update is; Cancel stops it and says what is left", async () => {
    const t = await open();
    await t.user.click(t.fsrs);
    expect(t.fsrs).toBeChecked();
    expect(screen.queryByRole("progressbar")).toBeNull();
    await report(300);
    expect(await screen.findByRole("progressbar", { name: /300 of 900/ })).toBeVisible();
    await t.user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(t.cancel.mock.calls).toEqual([[FSRS_RECOMPUTE_JOB_ID]]);
    t.end();
    expect(await screen.findByText(/^Cancelled\. Smart scheduling is on/)).toBeVisible();
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(t.fsrs).toBeChecked();
    // Off again, the sentence would no longer be true.
    await t.user.click(t.fsrs);
    expect(screen.queryByText(/^Cancelled/)).toBeNull();
  });

  // Every save of a preference also runs an update that is waiting, one cancelled before for example.
  it("shows on every tab, and what would save waits meanwhile", async () => {
    const t = await open();
    await t.user.click(screen.getByRole("tab", { name: "Study" }));
    const learnAhead = await screen.findByRole("textbox", { name: "Show learning cards early by" });
    await t.user.clear(learnAhead);
    await t.user.type(learnAhead, "7");
    await t.user.tab();
    await report(300);
    expect(await screen.findAllByRole("progressbar", { name: /300 of 900/ })).toHaveLength(1);
    expect(learnAhead).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Session time limit" })).toBeDisabled();
    expect(screen.getByRole("combobox", { name: "Next day starts at" })).toHaveAttribute(
      "data-disabled",
    );
    // These save without it.
    expect(screen.getByRole("switch", { name: "Show answer timer" })).toBeEnabled();
    await t.user.click(screen.getByRole("tab", { name: "Backups" }));
    for (const box of await screen.findAllByRole("textbox")) expect(box).toBeDisabled();
    await t.user.click(screen.getByRole("tab", { name: "Editing" }));
    expect(await screen.findByRole("switch", { name: /current deck/i })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await t.user.click(screen.getByRole("tab", { name: "Advanced" }));
    const switches = await screen.findAllByRole("switch");
    expect(switches).toHaveLength(4);
    for (const s of switches) expect(s).toHaveAttribute("aria-disabled", "true");
    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    await t.user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(t.cancel).toHaveBeenCalledTimes(1);
    t.end();
    await waitFor(() => {
      expect(screen.queryByRole("progressbar")).toBeNull();
    });
    for (const s of screen.getAllByRole("switch")) expect(s).toBeEnabled();
  });

  it("a failed Cancel can be pressed again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const t = await open();
    t.cancel.mockRejectedValueOnce(new Error("gone"));
    await t.user.click(t.fsrs);
    await report(1);
    await t.user.click(await screen.findByRole("button", { name: "Cancel" }));
    const again = await screen.findByRole("button", { name: "Cancel" });
    await waitFor(() => {
      expect(again).toBeEnabled();
    });
    t.end();
    await waitFor(() => {
      expect(screen.queryByRole("progressbar")).toBeNull();
    });
    expect(screen.queryByText(/^Cancelled/)).toBeNull();
  });

  it("the same job, run for another window, shows nothing here", async () => {
    await open();
    await report(300);
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});
