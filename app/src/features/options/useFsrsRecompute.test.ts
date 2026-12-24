/**
 * Saves that overlap (ANSWERS-UI-r1): the one that waits behind a cancelled update runs the whole
 * update again, as a job of its own that nobody cancelled.
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, cleanup, renderHook } from "@testing-library/react";
import { events } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { FSRS_RECOMPUTE_JOB_ID, useFsrsRecompute } from "./useFsrsRecompute";

beforeEach(() => {
  installMockIpc("?dataset=typical");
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

async function open() {
  const jobsCancel = vi.fn(() => Promise.resolve({ status: "ok" as const, data: null }));
  const api = { jobsCancel };
  const { result } = renderHook(() => useFsrsRecompute(api));
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  /** Starts a save; the function it returns lets it answer. */
  const save = () => {
    let end: () => void = () => undefined;
    act(() => {
      void result.current.during(
        () =>
          new Promise<void>((resolve) => {
            end = resolve;
          }),
      );
    });
    return () =>
      act(async () => {
        end();
        await Promise.resolve();
      });
  };
  return { result, save, jobsCancel, cancel: () => act(() => result.current.cancel()) };
}
const running = (current: number, cancelling: boolean) => ({
  state: "running",
  progress: { label: "progress.fsrsRecomputing", current, total: 900 },
  cancelling,
});

it.each(["the first save answers", "its first report comes"])(
  "a Cancel stops one update: the next can be cancelled too once %s",
  async (sign) => {
    const t = await open();
    const endFirst = t.save();
    const endSecond = t.save();
    await report(300);
    await t.cancel();
    expect(t.result.current.job).toEqual(running(300, true));
    if (sign === "the first save answers") await endFirst();
    await report(1);
    expect(t.result.current.job).toEqual(running(1, false));
    if (sign !== "the first save answers") await endFirst();
    await report(900);
    await endSecond();
    // Every card was updated: nothing says otherwise.
    expect(t.result.current.job).toEqual({ state: "idle" });
  },
);

it("each update cancelled by itself ends as cancelled", async () => {
  const t = await open();
  const endFirst = t.save();
  const endSecond = t.save();
  await report(300);
  await t.cancel();
  await endFirst();
  await report(5);
  await t.cancel();
  await endSecond();
  expect(t.jobsCancel).toHaveBeenCalledTimes(2);
  expect(t.result.current.job).toEqual({ state: "cancelled" });
});

it("an update already running at launch, cancelled, isn't the save's own", async () => {
  const t = await open();
  const end = t.save(); // waits behind it
  await report(300);
  await t.cancel();
  await report(400); // still the one that was cancelled
  expect(t.result.current.job).toEqual(running(400, true));
  await report(0);
  expect(t.result.current.job).toEqual(running(0, false));
  await end();
  expect(t.result.current.job).toEqual({ state: "idle" });
});
