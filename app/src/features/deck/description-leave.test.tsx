/** ASK-BEFORE-LOSING: the deck description sheet asks before its window goes too. */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { renderThemed } from "../../design/testing";
import { commands } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { wouldLose } from "../../platform/leave";
import { type FakeWindow, fakeWindow } from "../../platform/test-window";
import { DescriptionSheet } from "./DeckMore";

let win: FakeWindow;
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win.api }));

beforeEach(() => {
  installMockIpc("?dataset=typical");
  win = fakeWindow();
});
afterEach(() => {
  clearMocks();
  vi.restoreAllMocks();
});

function Host() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button
        onClick={() => {
          setOpen(true);
        }}
      >
        Open
      </button>
      <DescriptionSheet open={open} onOpenChange={setOpen} deckId={1} />
    </>
  );
}
const sheet = () => screen.findByRole("dialog", { name: "Edit Description" });
const box = async () => within(await sheet()).findByRole<HTMLTextAreaElement>("textbox");
const question = () => screen.findByRole("alertdialog", { name: "Discard your changes?" });
const answer = async (name: string) =>
  userEvent.click(within(await question()).getByRole("button", { name }));
const closeWindow = () =>
  act(async () => {
    win.requestClose();
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });
async function typed() {
  renderThemed(<Host />);
  await userEvent.type(await box(), "draft");
  await waitFor(() => {
    expect(win.listeners).toBe(1);
  });
}

it("closing the window or Quit asks; Keep Editing keeps the text and drops the quit", async () => {
  const cancelQuit = vi.spyOn(commands, "windowsCancelQuit");
  await typed();
  await closeWindow();
  await answer("Keep Editing");
  expect(win.closed).toBe(false);
  expect((await box()).value).toContain("draft");
  expect(cancelQuit).toHaveBeenCalledOnce();
  await closeWindow();
  await answer("Discard");
  await waitFor(() => {
    expect(win.closed).toBe(true);
  });
  expect(cancelQuit).toHaveBeenCalledOnce();
});

it("nothing typed doesn't hold the window, also after a discarded draft", async () => {
  await typed();
  await userEvent.click(within(await sheet()).getByRole("button", { name: "Done" }));
  await answer("Discard");
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(wouldLose()).toBe(false);
  await userEvent.click(screen.getByRole("button", { name: "Open" }));
  expect((await box()).value).not.toContain("draft");
  expect(wouldLose()).toBe(false);
  await closeWindow();
  expect(win.closed).toBe(true);
});

it.each([true, false])("a close during a save waits for it (saved: %s)", async (ok) => {
  let finish: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const update = commands.decksUpdate;
  vi.spyOn(commands, "decksUpdate").mockImplementation(async (...args) => {
    await gate;
    return ok ? update(...args) : { status: "error", error: { kind: "Db", message: "x" } };
  });
  await typed();
  await userEvent.click(within(await sheet()).getByRole("button", { name: "Save" }));
  await closeWindow();
  expect(win.closed).toBe(false);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  act(finish);
  if (ok) {
    await waitFor(() => {
      expect(win.closed).toBe(true);
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();
  } else {
    expect(await question()).toBeInTheDocument();
    expect(win.closed).toBe(false);
    // The question covers the sheet; staying shows the text again.
    await answer("Keep Editing");
    expect((await box()).value).toContain("draft");
  }
});

it("Done during a save closes the sheet once it is saved", async () => {
  let finish: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const update = commands.decksUpdate;
  vi.spyOn(commands, "decksUpdate").mockImplementation(async (...args) => {
    await gate;
    return update(...args);
  });
  await typed();
  await userEvent.click(within(await sheet()).getByRole("button", { name: "Save" }));
  await userEvent.click(within(await sheet()).getByRole("button", { name: "Done" }));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  act(finish);
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  expect(screen.queryByRole("alertdialog")).toBeNull();
});
