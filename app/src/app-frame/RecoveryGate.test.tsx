import { clearMocks } from "@tauri-apps/api/mocks";
import { act, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { type CollectionHealth, commands, events } from "../ipc/bindings";
import { collectionEpoch } from "../ipc/collection-epoch";
import { installMockIpc } from "../ipc/mock/install";
import { RecoveryGate } from "./RecoveryGate";

let mounts = 0;
/** Stands for the app: knows which mount it is. */
function App() {
  const [n] = useState(() => (mounts += 1));
  return (
    <main>
      <h1>App {n}</h1>
    </main>
  );
}
const DAMAGED: CollectionHealth = {
  openProblem: { profile: "Bio", reason: "damaged", folder: "/p", backups: [] },
  switchProblem: null,
  backupTrouble: null,
};
const tell = (health: CollectionHealth) => act(() => events.collectionHealth.emit(health));

beforeEach(() => {
  mounts = 0;
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  vi.restoreAllMocks();
  clearMocks();
});

it("leaves a healthy app alone, and shows it before the answer is in", async () => {
  let answer: ((r: { status: "ok"; data: CollectionHealth }) => void) | undefined;
  const asked = vi
    .spyOn(commands, "profilesHealth")
    .mockReturnValue(new Promise((resolve) => (answer = resolve)));
  render(
    <RecoveryGate>
      <App />
    </RecoveryGate>,
  );
  expect(screen.getByRole("heading")).toHaveTextContent("App 1");
  expect(asked).toHaveBeenCalledTimes(1);
  await act(async () => {
    answer?.({
      status: "ok",
      data: { openProblem: null, switchProblem: null, backupTrouble: null },
    });
    await Promise.resolve();
  });
  await tell({ openProblem: null, switchProblem: null, backupTrouble: null });
  expect(screen.getByRole("heading")).toHaveTextContent("App 1");
});

it("replaces the app while nothing can be opened, then starts it afresh", async () => {
  vi.spyOn(commands, "profilesHealth").mockResolvedValue({ status: "ok", data: DAMAGED });
  render(
    <RecoveryGate>
      <App />
    </RecoveryGate>,
  );
  expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("App 1");
  const other = await screen.findByRole("button", { name: "Open Another Profile…" });
  await waitFor(() => {
    expect(other).toHaveFocus();
  });
  expect(screen.queryByText(/^App/)).toBeNull();

  await tell({ openProblem: null, switchProblem: null, backupTrouble: null });
  const heading = await screen.findByRole("heading", { name: "App 2" });
  await waitFor(() => {
    expect(heading).toHaveFocus();
  });
});

// The shell tells of the switch first; the health may have to wait for a long search.
it("leaves the recovery screen by the health, once, when the switch was told before it", async () => {
  vi.spyOn(commands, "profilesHealth").mockResolvedValue({ status: "ok", data: DAMAGED });
  render(
    <RecoveryGate>
      <App />
    </RecoveryGate>,
  );
  const other = await screen.findByRole("button", { name: "Open Another Profile…" });
  await waitFor(() => {
    expect(other).toHaveFocus();
  });
  const before = collectionEpoch();
  await act(() => events.profileSwitched.emit({ profile: "Other" }));
  expect(screen.queryByText(/^App/)).toBeNull();
  await tell({ openProblem: null, switchProblem: null, backupTrouble: null });
  expect(await screen.findByRole("heading", { name: "App 2" })).toBeInTheDocument();
  expect(mounts).toBe(2);
  // Whoever counts the collections is behind the screen and heard nothing.
  expect(collectionEpoch()).toBe(before + 1);
});

it("follows what happens later, not an answer from before it", async () => {
  let answer: ((r: { status: "ok"; data: CollectionHealth }) => void) | undefined;
  vi.spyOn(commands, "profilesHealth").mockReturnValue(
    new Promise((resolve) => (answer = resolve)),
  );
  render(
    <RecoveryGate>
      <App />
    </RecoveryGate>,
  );
  await tell(DAMAGED);
  expect(await screen.findByText("“Bio” can’t be opened", { selector: "h2" })).toBeInTheDocument();
  await act(async () => {
    answer?.({
      status: "ok",
      data: { openProblem: null, switchProblem: null, backupTrouble: null },
    });
    await Promise.resolve();
  });
  expect(screen.getByText("“Bio” can’t be opened", { selector: "h2" })).toBeInTheDocument();
});
