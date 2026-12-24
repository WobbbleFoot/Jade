import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast, ToastViewport } from "../design/primitives";
import { renderThemed } from "../design/testing";
import { type BackupCause, commands, events } from "../ipc/bindings";
import { installMockIpc } from "../ipc/mock/install";
import { createCommandBus } from "../platform";
import BackupNotice from "./BackupNotice";
import { CommandBusContext } from "./useActionHandlers";

const health = (cause: BackupCause | null) => ({
  openProblem: null,
  switchProblem: null,
  backupTrouble: cause && { profile: "Bio", cause },
});
const tell = (cause: BackupCause | null) => act(() => events.collectionHealth.emit(health(cause)));

async function show(atStart: BackupCause | null = null) {
  const asked = vi
    .spyOn(commands, "profilesHealth")
    .mockResolvedValue({ status: "ok", data: health(atStart) });
  const bus = createCommandBus();
  const checkDatabase = vi.fn();
  bus.register("checkDatabase", checkDatabase);
  const view = renderThemed(
    <CommandBusContext value={bus}>
      <BackupNotice />
      <ToastViewport label="Notifications" closeLabel="Dismiss" />
    </CommandBusContext>,
  );
  await waitFor(() => {
    expect(asked).toHaveBeenCalled();
  });
  return { checkDatabase, ...view };
}

const TITLE = "Automatic backups aren’t working";
const titles = () => toast.getVisible().map((t) => t.title);
const notice = async () => {
  const region = screen.getByRole("region", { name: "Notifications" });
  const item = (await within(region).findByText(TITLE)).closest("li");
  if (!item) throw new Error("no message");
  return item;
};
const close = async () => {
  await userEvent.click(within(await notice()).getByRole("button", { name: "Dismiss" }));
};

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  vi.restoreAllMocks();
  clearMocks();
});

it("says nothing while backups work", async () => {
  await show();
  await tell(null);
  expect(titles()).toEqual([]);
});

it("data that can't be read: one lasting message that offers Check Database", async () => {
  const { checkDatabase } = await show();
  await tell("data");
  const item = await notice();
  expect(item).toHaveTextContent(
    "Your latest changes aren’t backed up. Check Database can find and repair problems.",
  );
  expect(toast.getVisible()[0]?.duration).toBe(Infinity);
  // The same news again (other commands send it too) says nothing new.
  await tell("data");
  expect(titles()).toEqual([TITLE]);
  expect(toast.getVisible()[0]?.version).toBe(0);
  await userEvent.click(within(item).getByRole("button", { name: "Check Database" }));
  expect(checkDatabase).toHaveBeenCalledTimes(1);
});

it("a disk or folder problem: no button that couldn't help", async () => {
  await show();
  await tell("disk");
  const item = await notice();
  expect(item).toHaveTextContent(
    "Your latest changes aren’t backed up. Check that the disk has free space.",
  );
  expect(within(item).getAllByRole("button")).toHaveLength(1);
});

it("goes when backups work again or another profile is open", async () => {
  await show();
  await tell("disk");
  await notice();
  await tell(null);
  expect(titles()).toEqual([]);
});

it("closed, it stays away until backups work and fail again", async () => {
  await show();
  await tell("data");
  await close();
  await tell("data");
  await tell("disk");
  expect(titles()).toEqual([]);
  await tell(null);
  await tell("data");
  await notice();
});

it("shows what went wrong before the window was there, and goes with the window", async () => {
  const { unmount } = await show("data");
  await notice();
  unmount();
  expect(titles()).toEqual([]);
});
