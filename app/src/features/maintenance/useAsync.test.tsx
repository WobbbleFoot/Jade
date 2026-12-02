import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import type { AppError } from "../../ipc/bindings";
import { type Refreshed, type Result, useAsync } from "./api";

const ERR: AppError = { kind: "Db", message: "boom" };

/** A call whose result the test settles by hand. */
function deferred<T>() {
  let resolve!: (r: Result<T>) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<Result<T>>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const ok = <T,>(data: T): Result<T> => ({ status: "ok", data });
const err = (): Result<string> => ({ status: "error", error: ERR });

/** Hook driven by a queue of calls: the n-th invocation of `fn` returns the n-th promise. */
function setup(auto: boolean, calls: Promise<Result<string>>[]) {
  let n = 0;
  const fn = vi.fn(() => {
    const p = calls[n++];
    if (!p) throw new Error("unexpected call");
    return p;
  });
  const hook = renderHook(() => useAsync<string>(fn, auto));
  return { fn, ...hook };
}

describe("useAsync run", () => {
  it("auto: loading, then ok", async () => {
    const d = deferred<string>();
    const h = setup(true, [d.promise]);
    expect(h.result.current[0]).toEqual({ state: "loading" });
    await act(async () => {
      d.resolve(ok("a"));
      await d.promise;
    });
    expect(h.result.current[0]).toEqual({ state: "ok", data: "a" });
  });

  it("an error result becomes the error state", async () => {
    const h = setup(true, [Promise.resolve(err())]);
    await act(async () => {
      await Promise.resolve();
    });
    expect(h.result.current[0]).toEqual({ state: "error", error: ERR });
  });

  it("a thrown call becomes an Internal error", async () => {
    const d = deferred<string>();
    const h = setup(true, [d.promise]);
    await act(async () => {
      d.reject(new Error("kaput"));
      await d.promise.catch(() => undefined);
    });
    const v = h.result.current[0];
    expect(v.state === "error" && v.error.kind).toBe("Internal");
    expect(v.state === "error" && v.error.message).toContain("kaput");
  });

  it("ignores a stale run", async () => {
    const first = deferred<string>();
    const second = deferred<string>();
    const h = setup(false, [first.promise, second.promise]);
    let p1!: Promise<void>;
    let p2!: Promise<void>;
    act(() => {
      p1 = h.result.current[1]();
    });
    act(() => {
      p2 = h.result.current[1]();
    });
    await act(async () => {
      second.resolve(ok("new"));
      await p2;
      first.resolve(ok("old"));
      await p1;
    });
    expect(h.result.current[0]).toEqual({ state: "ok", data: "new" });
  });

  it("run() after ok shows loading again", async () => {
    const second = deferred<string>();
    const h = setup(true, [Promise.resolve(ok("a")), second.promise]);
    await act(async () => {
      await Promise.resolve();
    });
    expect(h.result.current[0].state).toBe("ok");
    act(() => {
      void h.result.current[1]();
    });
    expect(h.result.current[0]).toEqual({ state: "loading" });
  });
});

describe("useAsync refresh", () => {
  /** Loads `a`, then returns the hook ready for refreshes. */
  async function loaded(calls: Promise<Result<string>>[]) {
    const h = setup(true, [Promise.resolve(ok("a")), ...calls]);
    await act(async () => {
      await Promise.resolve();
    });
    expect(h.result.current[0]).toEqual({ state: "ok", data: "a" });
    return h;
  }
  /** Starts a refresh inside act and returns its result promise. */
  function startRefresh(h: Awaited<ReturnType<typeof loaded>>) {
    let p!: Promise<Refreshed<string>>;
    act(() => {
      p = h.result.current[3]();
    });
    return p;
  }

  it("keeps the old data on screen while pending, never loading, then shows the new", async () => {
    const d = deferred<string>();
    const h = await loaded([d.promise]);
    const p = startRefresh(h);
    expect(h.result.current[0]).toEqual({ state: "ok", data: "a" });
    let out!: Refreshed<string>;
    await act(async () => {
      d.resolve(ok("b"));
      out = await p;
    });
    expect(h.result.current[0]).toEqual({ state: "ok", data: "b" });
    expect(out).toEqual({ status: "ok", data: "b" });
  });

  it("never passes through loading", async () => {
    const d = deferred<string>();
    const seen: string[] = [];
    const fn = vi.fn().mockResolvedValueOnce(ok("a")).mockReturnValueOnce(d.promise);
    const h = renderHook(() => {
      const r = useAsync<string>(fn as () => Promise<Result<string>>, true);
      seen.push(r[0].state);
      return r;
    });
    await act(async () => {
      await Promise.resolve();
    });
    seen.length = 0;
    let p!: Promise<Refreshed<string>>;
    act(() => {
      p = h.result.current[3]();
    });
    await act(async () => {
      d.resolve(ok("b"));
      await p;
    });
    expect(seen).not.toContain("loading");
    expect(seen).toContain("ok");
  });

  it("the new data is already in the state when the promise resolves", async () => {
    const d = deferred<string>();
    const h = await loaded([d.promise]);
    const p = startRefresh(h);
    let atResolve: unknown;
    const after = p.then(() => {
      atResolve = h.result.current[0];
    });
    await act(async () => {
      d.resolve(ok("b"));
      await after;
    });
    expect(atResolve).toEqual({ state: "ok", data: "b" });
  });

  it("onLanded's updates commit together with the new data (no render in between)", async () => {
    const d = deferred<string>();
    const fn = vi.fn().mockResolvedValueOnce(ok("a")).mockReturnValueOnce(d.promise);
    const seen: string[] = [];
    const h = renderHook(() => {
      const r = useAsync<string>(fn as () => Promise<Result<string>>, true);
      const [cleared, setCleared] = useState(false);
      seen.push(`${r[0].state === "ok" ? r[0].data : r[0].state}/${String(cleared)}`);
      return { r, setCleared };
    });
    await act(async () => {
      await Promise.resolve();
    });
    let p!: Promise<Refreshed<string>>;
    const landed = vi.fn((res: Result<string>) => {
      if (res.status === "ok") h.result.current.setCleared(true);
    });
    act(() => {
      p = h.result.current.r[3](landed);
    });
    await act(async () => {
      d.resolve(ok("b"));
      await p;
    });
    expect(landed).toHaveBeenCalledExactlyOnceWith({ status: "ok", data: "b" });
    expect(seen).toContain("b/true");
    expect(seen).not.toContain("b/false");
  });

  it("onLanded gets a failed result, and is not called when superseded", async () => {
    const d1 = deferred<string>();
    const d2 = deferred<string>();
    const h = await loaded([d1.promise, d2.promise]);
    const first = vi.fn();
    const second = vi.fn();
    let p1!: Promise<Refreshed<string>>;
    let p2!: Promise<Refreshed<string>>;
    act(() => {
      p1 = h.result.current[3](first);
      p2 = h.result.current[3](second);
    });
    await act(async () => {
      d2.resolve(err());
      await p2;
      d1.resolve(ok("old"));
      await p1;
    });
    expect(second).toHaveBeenCalledExactlyOnceWith({ status: "error", error: ERR });
    expect(first).not.toHaveBeenCalled();
  });

  it("a newer refresh wins; the older one is superseded and cannot overwrite", async () => {
    const d1 = deferred<string>();
    const d2 = deferred<string>();
    const h = await loaded([d1.promise, d2.promise]);
    const p1 = startRefresh(h);
    const p2 = startRefresh(h);
    let o1!: Refreshed<string>;
    let o2!: Refreshed<string>;
    await act(async () => {
      d2.resolve(ok("new"));
      o2 = await p2;
      d1.resolve(ok("old"));
      o1 = await p1;
    });
    expect(h.result.current[0]).toEqual({ state: "ok", data: "new" });
    expect(o2).toEqual({ status: "ok", data: "new" });
    expect(o1).toEqual({ status: "superseded" });
  });

  it("a run() after a refresh wins", async () => {
    const d1 = deferred<string>();
    const d2 = deferred<string>();
    const h = await loaded([d1.promise, d2.promise]);
    const p1 = startRefresh(h);
    let p2!: Promise<void>;
    act(() => {
      p2 = h.result.current[1]();
    });
    let o1!: Refreshed<string>;
    await act(async () => {
      d2.resolve(ok("run"));
      await p2;
      d1.resolve(ok("refresh"));
      o1 = await p1;
    });
    expect(h.result.current[0]).toEqual({ state: "ok", data: "run" });
    expect(o1).toEqual({ status: "superseded" });
  });

  it("a refresh supersedes a pending run()", async () => {
    const dRun = deferred<string>();
    const dRef = deferred<string>();
    const h = await loaded([dRun.promise, dRef.promise]);
    let pRun!: Promise<void>;
    act(() => {
      pRun = h.result.current[1]();
    });
    const pRef = startRefresh(h);
    await act(async () => {
      dRef.resolve(ok("refresh"));
      await pRef;
      dRun.resolve(ok("run"));
      await pRun;
    });
    expect(h.result.current[0]).toEqual({ state: "ok", data: "refresh" });
  });

  it("unmounting mid-refresh is superseded and sets no state", async () => {
    const d = deferred<string>();
    const h = await loaded([d.promise]);
    const p = startRefresh(h);
    h.unmount();
    let out!: Refreshed<string>;
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await act(async () => {
      d.resolve(ok("b"));
      out = await p;
    });
    expect(out).toEqual({ status: "superseded" });
    expect(h.result.current[0]).toEqual({ state: "ok", data: "a" });
    errors.mockRestore();
  });

  it("a failed refresh keeps the old data and returns the error", async () => {
    const h = await loaded([Promise.resolve(err())]);
    let out!: Refreshed<string>;
    await act(async () => {
      out = await h.result.current[3]();
    });
    expect(out).toEqual({ status: "error", error: ERR });
    expect(h.result.current[0]).toEqual({ state: "ok", data: "a" });
  });

  it("a thrown refresh keeps the old data and returns an Internal error", async () => {
    const d = deferred<string>();
    const h = await loaded([d.promise]);
    const p = startRefresh(h);
    let out!: Refreshed<string>;
    await act(async () => {
      d.reject(new Error("kaput"));
      out = await p;
    });
    expect(out.status).toBe("error");
    expect(out.status === "error" && out.error.kind).toBe("Internal");
    expect(h.result.current[0]).toEqual({ state: "ok", data: "a" });
  });

  it("a refresh that supersedes a pending run() and fails shows the error, not loading", async () => {
    const dRun = deferred<string>();
    const dRef = deferred<string>();
    const h = await loaded([dRun.promise, dRef.promise]);
    let pRun!: Promise<void>;
    act(() => {
      pRun = h.result.current[1]();
    });
    expect(h.result.current[0]).toEqual({ state: "loading" });
    const pRef = startRefresh(h);
    await act(async () => {
      dRef.resolve(err());
      await pRef;
      dRun.resolve(ok("run"));
      await pRun;
    });
    expect(h.result.current[0]).toEqual({ state: "error", error: ERR });
  });

  it("refresh from the error state recovers to ok", async () => {
    const h = setup(true, [Promise.resolve(err()), Promise.resolve(ok("b"))]);
    await act(async () => {
      await Promise.resolve();
    });
    expect(h.result.current[0].state).toBe("error");
    await act(async () => {
      await h.result.current[3]();
    });
    expect(h.result.current[0]).toEqual({ state: "ok", data: "b" });
  });

  it("uses the latest function passed to the hook", async () => {
    const first = vi.fn(() => Promise.resolve(ok("a")));
    const second = vi.fn(() => Promise.resolve(ok("from-second")));
    const h = renderHook(({ fn }) => useAsync<string>(fn, true), { initialProps: { fn: first } });
    await act(async () => {
      await Promise.resolve();
    });
    h.rerender({ fn: second });
    await act(async () => {
      await h.result.current[3]();
    });
    expect(h.result.current[0]).toEqual({ state: "ok", data: "from-second" });
  });
});
