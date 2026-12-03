/**
 * Job ids come from the core (JOBID-UI): `newJobId` asks `jobs_new_id` every time and keeps no
 * state, a failure is an error (never a made-up id), and the shared `useJob` hook runs the job
 * under the issued id.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { type AppError, events, type Progress } from "../../ipc/bindings";
import { useJob } from "../import/api";
import { failing as importFailing } from "../import/gallery";
import { useJob as useFsrsJob } from "../options/fsrsJob";
import { newJobId } from "./api";
import { failing as maintenanceFailing } from "./gallery";

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const ISSUED = 1_048_577;
const DB_ERR: AppError = { kind: "Db", message: "x" };

/** A core that issues the given ids in order. */
function issuer(...ids: number[]) {
  const queue = [...ids];
  return vi.fn(() => ok(queue.shift() ?? -1));
}

function captureProgress() {
  const listeners = new Set<(e: { payload: { jobId: number; progress: Progress } }) => void>();
  vi.spyOn(events.progress, "listen").mockImplementation(((cb: never) => {
    listeners.add(cb);
    return Promise.resolve(() => {
      listeners.delete(cb);
    });
  }) as never);
  return (jobId: number, progress: Progress) => {
    act(() => {
      for (const cb of listeners) cb({ payload: { jobId, progress } });
    });
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("newJobId", () => {
  it("returns the id the core issued, asking once per call (T1)", async () => {
    const jobsNewId = issuer(ISSUED, ISSUED + 1);
    expect(await newJobId({ jobsNewId })).toEqual({ status: "ok", data: ISSUED });
    expect(jobsNewId).toHaveBeenCalledTimes(1);
    expect(await newJobId({ jobsNewId })).toEqual({ status: "ok", data: ISSUED + 1 });
    expect(jobsNewId).toHaveBeenCalledTimes(2);
  });

  it("keeps no id of its own, across backends or a fresh module (T2)", async () => {
    expect(await newJobId({ jobsNewId: issuer(7) })).toEqual({ status: "ok", data: 7 });
    expect(await newJobId({ jobsNewId: issuer(7) })).toEqual({ status: "ok", data: 7 });
    vi.resetModules();
    const fresh = await import("./api");
    expect(await fresh.newJobId({ jobsNewId: issuer(7) })).toEqual({ status: "ok", data: 7 });
  });

  it.each([
    ["an error result", () => Promise.resolve({ status: "error" as const, error: DB_ERR })],
    ["a rejection", () => Promise.reject(new Error("bridge gone"))],
    [
      "a TypeError",
      () => {
        throw new TypeError("not a function");
      },
    ],
    ["null", () => ok(null)],
    ["a fraction", () => ok(1.5)],
    ["a negative id", () => ok(-3)],
    ["an unsafe id", () => ok(2 ** 53)],
  ])("turns %s into an error, never an id (T3)", async (_, jobsNewId) => {
    const r = await newJobId({ jobsNewId: jobsNewId as never });
    expect(r.status).toBe("error");
  });
});

describe("useJob", () => {
  it("runs the command, cancels and filters progress under the issued id (T4)", async () => {
    const push = captureProgress();
    const jobsCancel = vi.fn(() => ok(null));
    let finish: () => void = () => undefined;
    const command = vi.fn<(id: number) => Promise<{ status: "ok"; data: string }>>(
      () =>
        new Promise<{ status: "ok"; data: string }>((resolve) => {
          finish = () => {
            resolve({ status: "ok", data: "done" });
          };
        }),
    );
    const api = { jobsNewId: issuer(ISSUED), jobsCancel };
    const { result } = renderHook(() => useJob<string>(api));
    act(() => {
      void result.current.start(command);
    });
    await waitFor(() => {
      expect(command).toHaveBeenCalledWith(ISSUED);
    });
    push(ISSUED + 9, { label: "other", current: 9, total: 9 });
    expect(result.current.job).toEqual({ state: "running", progress: null, cancelling: false });
    push(ISSUED, { label: "mine", current: 1, total: 2 });
    expect(result.current.job).toMatchObject({ progress: { label: "mine" } });
    await act(() => result.current.cancel());
    expect(jobsCancel).toHaveBeenCalledWith(ISSUED);
    await act(async () => {
      finish();
      await Promise.resolve();
    });
    expect(result.current.job).toEqual({ state: "ok", data: "done" });
  });

  it("a cancel before the id arrives never starts the job (T4)", async () => {
    captureProgress();
    let issue: (id: number) => void = () => undefined;
    const jobsNewId = vi.fn(
      () =>
        new Promise<{ status: "ok"; data: number }>((resolve) => {
          issue = (data) => {
            resolve({ status: "ok", data });
          };
        }),
    );
    const jobsCancel = vi.fn(() => ok(null));
    const command = vi.fn(() => ok("never"));
    const { result } = renderHook(() => useJob<string>({ jobsNewId, jobsCancel }));
    let started: Promise<void> = Promise.resolve();
    act(() => {
      started = result.current.start(command);
    });
    await act(() => result.current.cancel());
    await act(async () => {
      issue(ISSUED);
      await started;
    });
    expect(command).not.toHaveBeenCalled();
    expect(jobsCancel).not.toHaveBeenCalled();
    expect(result.current.job).toEqual({ state: "cancelled" });
  });

  it("FSRS jobs show only their own progress, and a cancel before the id stops them (T5)", async () => {
    const push = captureProgress();
    let finish: () => void = () => undefined;
    const command = vi.fn<(id: number) => Promise<{ status: "ok"; data: string }>>(
      () =>
        new Promise<{ status: "ok"; data: string }>((resolve) => {
          finish = () => {
            resolve({ status: "ok", data: "fit" });
          };
        }),
    );
    const api = { jobsNewId: issuer(ISSUED, ISSUED + 1), jobsCancel: vi.fn(() => ok(null)) };
    const { result } = renderHook(() => useFsrsJob(api));
    let out: Promise<string | null> = Promise.resolve(null);
    act(() => {
      out = result.current.run(command);
    });
    await waitFor(() => {
      expect(command).toHaveBeenCalledWith(ISSUED);
    });
    push(ISSUED + 5, { label: "other", current: 1, total: 1 });
    expect(result.current.job).toMatchObject({ progress: null });
    push(ISSUED, { label: "mine", current: 1, total: 3 });
    expect(result.current.job).toMatchObject({ progress: { label: "mine" } });
    act(() => {
      result.current.cancel();
    });
    expect(api.jobsCancel).toHaveBeenCalledWith(ISSUED);
    await act(async () => {
      finish();
      await out;
    });

    let issue: (id: number) => void = () => undefined;
    api.jobsNewId.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          issue = (data) => {
            resolve({ status: "ok", data });
          };
        }),
    );
    act(() => {
      out = result.current.run(command);
    });
    act(() => {
      result.current.cancel();
    });
    await act(async () => {
      issue(ISSUED + 1);
      expect(await out).toBeNull();
    });
    expect(command).toHaveBeenCalledTimes(1);
    expect(api.jobsCancel).toHaveBeenCalledTimes(1);
    expect(result.current.job).toEqual({ state: "cancelled" });
  });

  it("an id failure is the error state, and the command never runs (T3)", async () => {
    captureProgress();
    const command = vi.fn(() => ok("never"));
    const { result } = renderHook(() =>
      useJob<string>({ jobsNewId: () => Promise.reject(new Error("gone")), jobsCancel: vi.fn() }),
    );
    await act(() => result.current.start(command));
    expect(command).not.toHaveBeenCalled();
    expect(result.current.job).toMatchObject({ state: "error", error: { kind: "Internal" } });
  });
});

describe("gallery error stories (JOBID-UI-r1)", () => {
  it.each([
    [
      "import",
      importFailing,
      (id: number) => importFailing.importApkg("/a/x.apkg", {} as never, id),
      "ImportFailed",
    ],
    [
      "maintenance",
      maintenanceFailing,
      (id: number) => maintenanceFailing.maintenanceCheckDatabase(id),
      "Db",
    ],
  ] as const)(
    "reveals bug: the %s error story gets an id, so the job command's own error is the one shown",
    async (_, api, jobCommand, kind) => {
      captureProgress();
      const command = vi.fn(jobCommand);
      const { result } = renderHook(() => useJob<unknown>(api));
      await act(() => result.current.start(command as never));
      expect(command).toHaveBeenCalledWith(expect.any(Number));
      expect(result.current.job).toMatchObject({ state: "error", error: { kind } });
    },
  );
});

type IdResult = { status: "ok"; data: number } | { status: "error"; error: AppError };

/** A core whose id answers the test hands out one at a time, by call number. */
function heldIds() {
  const answers: ((r: IdResult) => void)[] = [];
  const jobsNewId = vi.fn(
    () =>
      new Promise<IdResult>((resolve) => {
        answers.push(resolve);
      }),
  );
  const answer = (call: number, r: IdResult) => {
    answers[call]?.(r);
  };
  return { jobsNewId, answer };
}

describe("cancel or supersede while the id is on its way (JOBID-UI-r1)", () => {
  it("reveals bug: a superseded FSRS run never starts its command, and Cancel reaches the newer job", async () => {
    captureProgress();
    const ids = heldIds();
    const jobsCancel = vi.fn(() => ok(null));
    const older = vi.fn(() => ok("older"));
    let finishNewer: () => void = () => undefined;
    const newer = vi.fn<(id: number) => Promise<{ status: "ok"; data: string }>>(
      () =>
        new Promise((resolve) => {
          finishNewer = () => {
            resolve({ status: "ok", data: "newer" });
          };
        }),
    );
    const { result } = renderHook(() => useFsrsJob({ jobsNewId: ids.jobsNewId, jobsCancel }));
    let a: Promise<string | null> = Promise.resolve(null);
    let b: Promise<string | null> = Promise.resolve(null);
    act(() => {
      a = result.current.run(older);
      b = result.current.run(newer);
    });
    await act(async () => {
      ids.answer(0, { status: "ok", data: ISSUED });
      expect(await a).toBeNull();
    });
    expect(older).not.toHaveBeenCalled();
    expect(result.current.job).toMatchObject({ state: "running" });
    act(() => {
      ids.answer(1, { status: "ok", data: ISSUED + 1 });
    });
    await waitFor(() => {
      expect(newer).toHaveBeenCalledWith(ISSUED + 1);
    });
    act(() => {
      result.current.cancel();
    });
    expect(jobsCancel.mock.calls).toEqual([[ISSUED + 1]]);
    await act(async () => {
      finishNewer();
      expect(await b).toBe("newer");
    });
    expect(result.current.job).toEqual({ state: "idle" });
  });

  it("a superseded import/maintenance job never starts its command (guard: already held)", async () => {
    captureProgress();
    const ids = heldIds();
    const older = vi.fn(() => ok("older"));
    const newer = vi.fn(() => ok("newer"));
    const { result } = renderHook(() =>
      useJob<string>({ jobsNewId: ids.jobsNewId, jobsCancel: vi.fn(() => ok(null)) }),
    );
    let a: Promise<void> = Promise.resolve();
    let b: Promise<void> = Promise.resolve();
    act(() => {
      a = result.current.start(older);
      b = result.current.start(newer);
    });
    await act(async () => {
      ids.answer(0, { status: "ok", data: ISSUED });
      await a;
    });
    expect(older).not.toHaveBeenCalled();
    expect(result.current.job).toMatchObject({ state: "running" });
    await act(async () => {
      ids.answer(1, { status: "ok", data: ISSUED + 1 });
      await b;
    });
    expect(newer).toHaveBeenCalledWith(ISSUED + 1);
    expect(result.current.job).toEqual({ state: "ok", data: "newer" });
  });

  it("reveals bug: Cancel, then a failed id request, reads as cancelled in an import/maintenance job", async () => {
    captureProgress();
    const ids = heldIds();
    const command = vi.fn(() => ok("never"));
    const { result } = renderHook(() =>
      useJob<string>({ jobsNewId: ids.jobsNewId, jobsCancel: vi.fn(() => ok(null)) }),
    );
    let started: Promise<void> = Promise.resolve();
    act(() => {
      started = result.current.start(command);
    });
    await act(() => result.current.cancel());
    await act(async () => {
      ids.answer(0, { status: "error", error: DB_ERR });
      await started;
    });
    expect(command).not.toHaveBeenCalled();
    expect(result.current.job).toEqual({ state: "cancelled" });
  });

  it("reveals bug: Cancel, then a failed id request, reads as cancelled in an FSRS job", async () => {
    captureProgress();
    const ids = heldIds();
    const command = vi.fn(() => ok("never"));
    const { result } = renderHook(() =>
      useFsrsJob({ jobsNewId: ids.jobsNewId, jobsCancel: vi.fn(() => ok(null)) }),
    );
    let out: Promise<string | null> = Promise.resolve(null);
    act(() => {
      out = result.current.run(command);
    });
    act(() => {
      result.current.cancel();
    });
    await act(async () => {
      ids.answer(0, { status: "error", error: DB_ERR });
      expect(await out).toBeNull();
    });
    expect(command).not.toHaveBeenCalled();
    expect(result.current.job).toEqual({ state: "cancelled" });
  });
});
