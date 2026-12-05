/**
 * Job ids come from the core (JOBID-UI): `newJobId` asks `jobs_new_id` every time and keeps no
 * state, a failure is an error (never a made-up id), and the shared `useJob` hook runs the job
 * under the issued id.
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { StrictMode, useEffect, useRef } from "react";
import { type AppError, events, type Progress } from "../../ipc/bindings";
import { failing as importFailing } from "../import/gallery";
import { newJobId } from "./api";
import { failing as maintenanceFailing } from "./gallery";
import { useJob } from "./useJob";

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
      void result.current.run(command);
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
    let started: Promise<unknown> = Promise.resolve();
    act(() => {
      started = result.current.run(command);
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
    const { result } = renderHook(() => useJob(api));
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
      void result.current.cancel();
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
      void result.current.cancel();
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
    await act(() => result.current.run(command));
    expect(command).not.toHaveBeenCalled();
    expect(result.current.job).toMatchObject({ state: "error", error: { kind: "Internal" } });
  });
});

/** A progress bridge whose `listen` stays pending until the test calls `release`. */
function heldListen() {
  const listeners = new Set<(e: { payload: { jobId: number; progress: Progress } }) => void>();
  let release: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  const stopped = vi.fn();
  vi.spyOn(events.progress, "listen").mockImplementation(((cb: never) =>
    ready.then(() => {
      listeners.add(cb);
      return () => {
        stopped();
        listeners.delete(cb);
      };
    })) as never);
  const push = (jobId: number, progress: Progress) => {
    act(() => {
      for (const cb of listeners) cb({ payload: { jobId, progress } });
    });
  };
  return {
    push,
    release: () => {
      release();
    },
    stopped,
    listeners,
  };
}

/** Lets pending promise chains run (several microtask turns and one macrotask). */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

describe("one job hook (JOB-HOOK-ONE)", () => {
  it("reveals bug: an import/maintenance job starts before its progress listener, so early progress is lost (N1)", async () => {
    const bridge = heldListen();
    let finish: () => void = () => undefined;
    const command = vi.fn<(id: number) => Promise<{ status: "ok"; data: string }>>(
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve({ status: "ok", data: "done" });
          };
        }),
    );
    const api = { jobsNewId: issuer(ISSUED), jobsCancel: vi.fn(() => ok(null)) };
    const { result } = renderHook(() => useJob<string>(api));
    let started: Promise<unknown> = Promise.resolve();
    act(() => {
      started = result.current.run(command);
    });
    await settle();
    expect(command).not.toHaveBeenCalled();
    await act(async () => {
      bridge.release();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(command).toHaveBeenCalledWith(ISSUED);
    });
    bridge.push(ISSUED, { label: "early", current: 1, total: 4 });
    expect(result.current.job).toMatchObject({ state: "running", progress: { label: "early" } });
    await act(async () => {
      finish();
      await started;
    });
    expect(result.current.job).toEqual({ state: "ok", data: "done" });
  });

  it("reveals bug: a superseded FSRS run whose command already started leaves the newer run's state alone (N2)", async () => {
    captureProgress();
    let finishOlder: () => void = () => undefined;
    let finishNewer: () => void = () => undefined;
    const older = vi.fn<(id: number) => Promise<{ status: "ok"; data: string }>>(
      () =>
        new Promise((resolve) => {
          finishOlder = () => {
            resolve({ status: "ok", data: "older" });
          };
        }),
    );
    const newer = vi.fn<(id: number) => Promise<{ status: "ok"; data: string }>>(
      () =>
        new Promise((resolve) => {
          finishNewer = () => {
            resolve({ status: "ok", data: "newer" });
          };
        }),
    );
    const api = { jobsNewId: issuer(ISSUED, ISSUED + 1), jobsCancel: vi.fn(() => ok(null)) };
    const { result } = renderHook(() => useJob(api));
    let a: Promise<string | null> = Promise.resolve(null);
    let b: Promise<string | null> = Promise.resolve(null);
    act(() => {
      a = result.current.run(older);
    });
    await waitFor(() => {
      expect(older).toHaveBeenCalledWith(ISSUED);
    });
    act(() => {
      b = result.current.run(newer);
    });
    await waitFor(() => {
      expect(newer).toHaveBeenCalledWith(ISSUED + 1);
    });
    await act(async () => {
      finishOlder();
      expect(await a).toBeNull();
    });
    expect(result.current.job).toMatchObject({ state: "running" });
    await act(async () => {
      finishNewer();
      expect(await b).toBe("newer");
    });
    expect(result.current.job).toEqual({ state: "ok", data: "newer" });
  });

  it("after unmount a run resolves null, sets nothing, and stops its listener when it settles (N3)", async () => {
    const bridge = heldListen();
    bridge.release();
    let finish: () => void = () => undefined;
    const command = vi.fn<(id: number) => Promise<{ status: "ok"; data: string }>>(
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve({ status: "ok", data: "late" });
          };
        }),
    );
    const api = { jobsNewId: issuer(ISSUED), jobsCancel: vi.fn(() => ok(null)) };
    const { result, unmount } = renderHook(() => useJob<string>(api));
    let out: Promise<string | null> = Promise.resolve(null);
    act(() => {
      out = result.current.run(command);
    });
    await waitFor(() => {
      expect(command).toHaveBeenCalledWith(ISSUED);
    });
    const errors = vi.spyOn(console, "error");
    unmount();
    bridge.push(ISSUED, { label: "after", current: 1, total: 2 });
    expect(bridge.stopped).not.toHaveBeenCalled();
    await act(async () => {
      finish();
      expect(await out).toBeNull();
    });
    expect(bridge.stopped).toHaveBeenCalledTimes(1);
    expect(bridge.listeners.size).toBe(0);
    expect(result.current.job).toEqual({ state: "running", progress: null, cancelling: false });
    expect(errors).not.toHaveBeenCalled();
  });

  it("under StrictMode a job started on mount gets its progress and settles to ok (N4)", async () => {
    const push = captureProgress();
    let finish: () => void = () => undefined;
    const command = vi.fn<(id: number) => Promise<{ status: "ok"; data: string }>>(
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve({ status: "ok", data: "mounted" });
          };
        }),
    );
    const api = { jobsNewId: issuer(ISSUED), jobsCancel: vi.fn(() => ok(null)) };
    const { result } = renderHook(
      () => {
        const job = useJob<string>(api);
        const started = useRef(false);
        useEffect(() => {
          if (started.current) return;
          started.current = true;
          void job.run(command);
          // Mount only, as `useAutoStart` does.
          // eslint-disable-next-line react-hooks/exhaustive-deps
        }, []);
        return job;
      },
      { wrapper: StrictMode },
    );
    await waitFor(() => {
      expect(command).toHaveBeenCalledWith(ISSUED);
    });
    expect(command).toHaveBeenCalledTimes(1);
    push(ISSUED, { label: "checking", current: 1, total: 2 });
    expect(result.current.job).toMatchObject({ progress: { label: "checking" } });
    await act(async () => {
      finish();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.job).toEqual({ state: "ok", data: "mounted" });
    });
  });

  it("when the progress bridge throws, the command still runs and progress stays empty (N5)", async () => {
    vi.spyOn(events.progress, "listen").mockImplementation(() =>
      Promise.reject(new Error("no bridge")),
    );
    let finish: () => void = () => undefined;
    const command = vi.fn<(id: number) => Promise<{ status: "ok"; data: string }>>(
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve({ status: "ok", data: "fine" });
          };
        }),
    );
    const api = { jobsNewId: issuer(ISSUED), jobsCancel: vi.fn(() => ok(null)) };
    const { result } = renderHook(() => useJob<string>(api));
    let out: Promise<string | null> = Promise.resolve(null);
    act(() => {
      out = result.current.run(command);
    });
    await waitFor(() => {
      expect(command).toHaveBeenCalledWith(ISSUED);
    });
    expect(result.current.job).toEqual({ state: "running", progress: null, cancelling: false });
    await act(async () => {
      finish();
      expect(await out).toBe("fine");
    });
    expect(result.current.job).toEqual({ state: "ok", data: "fine" });
  });

  it.each([
    ["a typed job (import/maintenance)", true],
    ["an untyped job (FSRS)", false],
  ] as const)(
    "run returns the data on ok and null on error or cancel, for %s (N6)",
    async (_, typed) => {
      captureProgress();
      const api = {
        jobsNewId: issuer(ISSUED, ISSUED + 1, ISSUED + 2),
        jobsCancel: vi.fn(() => ok(null)),
      };
      const { result } = renderHook(() => (typed ? useJob<string>(api) : useJob(api)));
      const results: unknown[] = [];
      await act(async () => {
        results.push(await result.current.run(() => ok("data")));
      });
      expect(result.current.job).toEqual({ state: "ok", data: "data" });
      await act(async () => {
        results.push(
          await result.current.run(() =>
            Promise.resolve({ status: "error" as const, error: DB_ERR }),
          ),
        );
      });
      expect(result.current.job).toEqual({ state: "error", error: DB_ERR });
      await act(async () => {
        results.push(
          await result.current.run(() =>
            Promise.resolve({
              status: "error" as const,
              error: { kind: "Interrupted" as const, message: "stop" },
            }),
          ),
        );
      });
      expect(result.current.job).toEqual({ state: "cancelled" });
      expect(results).toEqual(["data", null, null]);
    },
  );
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
      const { result } = renderHook(() => useJob(api));
      await act(() => result.current.run(command as never));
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
    const { result } = renderHook(() => useJob({ jobsNewId: ids.jobsNewId, jobsCancel }));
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
      void result.current.cancel();
    });
    expect(jobsCancel.mock.calls).toEqual([[ISSUED + 1]]);
    await act(async () => {
      finishNewer();
      expect(await b).toBe("newer");
    });
    expect(result.current.job).toEqual({ state: "ok", data: "newer" });
  });

  it("a superseded import/maintenance job never starts its command (guard: already held)", async () => {
    captureProgress();
    const ids = heldIds();
    const older = vi.fn(() => ok("older"));
    const newer = vi.fn(() => ok("newer"));
    const { result } = renderHook(() =>
      useJob<string>({ jobsNewId: ids.jobsNewId, jobsCancel: vi.fn(() => ok(null)) }),
    );
    let a: Promise<unknown> = Promise.resolve();
    let b: Promise<unknown> = Promise.resolve();
    act(() => {
      a = result.current.run(older);
      b = result.current.run(newer);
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
    let started: Promise<unknown> = Promise.resolve();
    act(() => {
      started = result.current.run(command);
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
      useJob({ jobsNewId: ids.jobsNewId, jobsCancel: vi.fn(() => ok(null)) }),
    );
    let out: Promise<string | null> = Promise.resolve(null);
    act(() => {
      out = result.current.run(command);
    });
    act(() => {
      void result.current.cancel();
    });
    await act(async () => {
      ids.answer(0, { status: "error", error: DB_ERR });
      expect(await out).toBeNull();
    });
    expect(command).not.toHaveBeenCalled();
    expect(result.current.job).toEqual({ state: "cancelled" });
  });
});

/** A progress bridge whose `listen` calls the test settles one at a time, by call number. */
function heldListenByCall() {
  const releases: (() => void)[] = [];
  const listen = vi.spyOn(events.progress, "listen").mockImplementation(
    (() =>
      new Promise((resolve) => {
        releases.push(() => {
          resolve(() => undefined);
        });
      })) as never,
  );
  const release = (call: number) => {
    releases[call]?.();
  };
  return { listen, release };
}

describe("job hook guards (JOB-HOOK-GUARDS)", () => {
  it("reveals bug: a Cancel while the progress listener registers never starts the command (G1)", async () => {
    const held = heldListenByCall();
    const jobsCancel = vi.fn(() => ok(null));
    const command = vi.fn(() => ok("never"));
    const { result } = renderHook(() => useJob<string>({ jobsNewId: issuer(ISSUED), jobsCancel }));
    let started: Promise<unknown> = Promise.resolve();
    act(() => {
      started = result.current.run(command);
    });
    await waitFor(() => {
      expect(held.listen).toHaveBeenCalledTimes(1);
    });
    await act(() => result.current.cancel());
    await act(async () => {
      held.release(0);
      await started;
    });
    expect(command).not.toHaveBeenCalled();
    expect(result.current.job).toEqual({ state: "cancelled" });
  });

  it("reveals bug: a run superseded while its listener registers never starts its command (G2)", async () => {
    const held = heldListenByCall();
    const older = vi.fn(() => ok("older"));
    const newer = vi.fn(() => ok("newer"));
    // One api for every render, so the two runs share one id queue.
    const api = { jobsNewId: issuer(ISSUED, ISSUED + 1), jobsCancel: vi.fn(() => ok(null)) };
    const { result } = renderHook(() => useJob<string>(api));
    let a: Promise<unknown> = Promise.resolve();
    let b: Promise<unknown> = Promise.resolve();
    act(() => {
      a = result.current.run(older);
    });
    await waitFor(() => {
      expect(held.listen).toHaveBeenCalledTimes(1);
    });
    act(() => {
      b = result.current.run(newer);
    });
    await waitFor(() => {
      expect(held.listen).toHaveBeenCalledTimes(2);
    });
    await act(async () => {
      held.release(0);
      expect(await a).toBeNull();
    });
    expect(older).not.toHaveBeenCalled();
    expect(result.current.job).toMatchObject({ state: "running" });
    await act(async () => {
      held.release(1);
      expect(await b).toBe("newer");
    });
    expect(newer).toHaveBeenCalledWith(ISSUED + 1);
    expect(result.current.job).toEqual({ state: "ok", data: "newer" });
  });

  it("reveals bug: a rejected jobs_cancel is caught, and Cancel works again (G3)", async () => {
    captureProgress();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const jobsCancel = vi
      .fn<(id: number) => Promise<{ status: "ok"; data: null }>>()
      .mockImplementationOnce(() => Promise.reject(new Error("bridge gone")))
      .mockImplementation(() => ok(null));
    let finish: () => void = () => undefined;
    const command = vi.fn<(id: number) => Promise<{ status: "ok"; data: string }>>(
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve({ status: "ok", data: "done" });
          };
        }),
    );
    const { result } = renderHook(() => useJob<string>({ jobsNewId: issuer(ISSUED), jobsCancel }));
    let started: Promise<unknown> = Promise.resolve();
    act(() => {
      started = result.current.run(command);
    });
    await waitFor(() => {
      expect(command).toHaveBeenCalledWith(ISSUED);
    });
    await act(() => result.current.cancel());
    expect(warn).toHaveBeenCalled();
    expect(result.current.job).toEqual({ state: "running", progress: null, cancelling: false });
    await act(() => result.current.cancel());
    expect(jobsCancel.mock.calls).toEqual([[ISSUED], [ISSUED]]);
    expect(result.current.job).toMatchObject({ state: "running", cancelling: true });
    await act(async () => {
      finish();
      await started;
    });
    expect(result.current.job).toEqual({ state: "ok", data: "done" });
  });

  it("reveals bug: an error result from jobs_cancel clears the cancelling flag (G4)", async () => {
    captureProgress();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const jobsCancel = vi.fn(() => Promise.resolve({ status: "error" as const, error: DB_ERR }));
    let finish: () => void = () => undefined;
    const command = vi.fn<(id: number) => Promise<{ status: "ok"; data: string }>>(
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve({ status: "ok", data: "done" });
          };
        }),
    );
    const { result } = renderHook(() => useJob<string>({ jobsNewId: issuer(ISSUED), jobsCancel }));
    let started: Promise<unknown> = Promise.resolve();
    act(() => {
      started = result.current.run(command);
    });
    await waitFor(() => {
      expect(command).toHaveBeenCalledWith(ISSUED);
    });
    await act(() => result.current.cancel());
    expect(jobsCancel).toHaveBeenCalledWith(ISSUED);
    expect(result.current.job).toEqual({ state: "running", progress: null, cancelling: false });
    await act(async () => {
      finish();
      await started;
    });
    expect(result.current.job).toEqual({ state: "ok", data: "done" });
  });

  it("reveals bug: a rejected Cancel while the listener registers still stops the command (G5)", async () => {
    const held = heldListenByCall();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const jobsCancel = vi.fn(() => Promise.reject(new Error("bridge gone")));
    const command = vi.fn(() => ok("never"));
    const { result } = renderHook(() => useJob<string>({ jobsNewId: issuer(ISSUED), jobsCancel }));
    let started: Promise<unknown> = Promise.resolve();
    act(() => {
      started = result.current.run(command);
    });
    await waitFor(() => {
      expect(held.listen).toHaveBeenCalledTimes(1);
    });
    await act(() => result.current.cancel());
    expect(jobsCancel).toHaveBeenCalledWith(ISSUED);
    await act(async () => {
      held.release(0);
      await started;
    });
    expect(command).not.toHaveBeenCalled();
    expect(result.current.job).toEqual({ state: "cancelled" });
  });
});
