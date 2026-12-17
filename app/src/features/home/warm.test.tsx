/**
 * SCREEN-DATA-WARM: the screens' data stays in the app's query client, so a return visit shows
 * the last answer on its first frame and refreshes it behind (stale-while-revalidate, Q1).
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { toast } from "../../design/primitives/toast-store";
import { commands, type OpChanges } from "../../ipc/bindings";
import {
  applyProfileSwitch,
  CommandError,
  IpcQueryProvider,
  createQueryClient,
} from "../../ipc/queries";
import { STRINGS } from "./strings";
import { apiTag, decksKey, deckOverviewKey, settleOp, todayKey, useWarmQuery } from "./warm";

const KEY = ["study", "deckTree", "warm:test"];

function withClient() {
  const client = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <IpcQueryProvider client={client}>{children}</IpcQueryProvider>
  );
  return { client, wrapper };
}

describe("useWarmQuery", () => {
  it("keeps the same object when a refresh brings back equal data", async () => {
    const { client, wrapper } = withClient();
    const { result } = renderHook(() => useWarmQuery(KEY, () => Promise.resolve({ due: 3 })), {
      wrapper,
    });
    await waitFor(() => {
      expect(result.current.data).toEqual({ due: 3 });
    });
    const first = result.current.data;
    await act(async () => {
      await result.current.refetch();
    });
    expect(client.getQueryState(KEY)?.dataUpdateCount).toBe(2);
    expect(client.getQueryData(KEY)).toBe(first);
    // TanStack tells React on its next tick.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(result.current.data).toBe(first);
  });

  it("replaces the data when a refresh brings back something new", async () => {
    const { wrapper } = withClient();
    let due = 3;
    const { result } = renderHook(() => useWarmQuery(KEY, () => Promise.resolve({ due })), {
      wrapper,
    });
    await waitFor(() => {
      expect(result.current.data).toEqual({ due: 3 });
    });
    due = 5;
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() => {
      expect(result.current.data).toEqual({ due: 5 });
    });
  });

  it("shares nothing between mounts without a provider", async () => {
    let calls = 0;
    const fetch = () => Promise.resolve({ call: (calls += 1) });
    const first = renderHook(() => useWarmQuery(KEY, fetch));
    await waitFor(() => {
      expect(first.result.current.data).toEqual({ call: 1 });
    });
    first.unmount();
    const second = renderHook(() => useWarmQuery(KEY, fetch));
    expect(second.result.current.data).toBeUndefined();
    await waitFor(() => {
      expect(second.result.current.data).toEqual({ call: 2 });
    });
  });

  it("turns a thrown non-command error into an Internal command error", async () => {
    const { wrapper } = withClient();
    const { result } = renderHook(
      () => useWarmQuery(KEY, () => Promise.reject(new Error("socket closed"))),
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.error).toBeInstanceOf(CommandError);
    });
    expect(result.current.error?.appError.kind).toBe("Internal");
    expect(result.current.error?.appError.message).toMatch(/socket closed/);
  });
});

describe("useWarmQuery: answers not worth keeping (SCREEN-DATA-WARM r1)", () => {
  const missing = (d: { found: boolean } | null) => d === null;

  it("shows a forgettable answer while mounted, and drops it when the screen leaves", async () => {
    const { client, wrapper } = withClient();
    const { result, unmount } = renderHook(
      () => useWarmQuery(KEY, () => Promise.resolve(null), { forget: missing }),
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.data).toBeNull();
    });
    unmount();
    expect(client.getQueryCache().find({ queryKey: KEY, exact: true })).toBeUndefined();
  });

  it("keeps a forgettable answer while another screen still shows it", async () => {
    const { client, wrapper } = withClient();
    const load = () => Promise.resolve(null);
    const first = renderHook(() => useWarmQuery(KEY, load, { forget: missing }), { wrapper });
    const second = renderHook(() => useWarmQuery(KEY, load, { forget: missing }), { wrapper });
    await waitFor(() => {
      expect(second.result.current.data).toBeNull();
    });
    first.unmount();
    expect(client.getQueryData(KEY)).toBeNull();
    second.unmount();
  });
});

describe("useWarmQuery: review round 2 (SCREEN-DATA-WARM r2)", () => {
  const missing = (d: { found: boolean } | null) => d === null;
  const KEY_B = ["study", "deckTree", "warm:test-b"];

  it("hides a kept forgettable answer when this mount's refresh fails, and reports the error", async () => {
    const { client, wrapper } = withClient();
    client.setQueryData(KEY, null);
    const show = vi.spyOn(toast, "show");
    const { result } = renderHook(
      () =>
        useWarmQuery<{ found: boolean } | null>(
          KEY,
          () => Promise.reject(new CommandError({ kind: "Db", message: "x" })),
          { forget: missing },
        ),
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.error).toBeInstanceOf(CommandError);
    });
    expect(result.current.data).toBeUndefined();
    expect(show).not.toHaveBeenCalled();
  });

  it("says whether the answer was read during this mount", async () => {
    const { client, wrapper } = withClient();
    client.setQueryData(KEY, { found: true });
    let release: (v: { found: boolean }) => void = () => undefined;
    const { result } = renderHook(
      () => useWarmQuery(KEY, () => new Promise<{ found: boolean }>((r) => (release = r))),
      { wrapper },
    );
    expect(result.current.data).toEqual({ found: true });
    expect(result.current.fresh).toBe(false);
    await act(async () => {
      release({ found: true });
      await new Promise((r) => setTimeout(r, 0));
    });
    await waitFor(() => {
      expect(result.current.fresh).toBe(true);
    });
  });

  it("drops the old key's forgettable answer when the key changes within a mount", async () => {
    const { client, wrapper } = withClient();
    const { result, rerender } = renderHook(
      ({ k }: { k: string[] }) =>
        useWarmQuery<{ found: boolean } | null>(
          k,
          () => Promise.resolve(k === KEY ? null : { found: true }),
          { forget: missing },
        ),
      { wrapper, initialProps: { k: KEY } },
    );
    await waitFor(() => {
      expect(result.current.data).toBeNull();
    });
    rerender({ k: KEY_B });
    await waitFor(() => {
      expect(result.current.data).toEqual({ found: true });
    });
    expect(client.getQueryCache().find({ queryKey: KEY, exact: true })).toBeUndefined();
  });

  it("does not toast a failure from before the key changed to it", async () => {
    const { client, wrapper } = withClient();
    // KEY_B holds data and a failure from an earlier visit.
    client.setQueryData(KEY_B, { found: true });
    await client
      .query({
        queryKey: KEY_B,
        queryFn: () => Promise.reject(new Error("x")),
        retry: false,
        staleTime: 0,
      })
      .catch(() => undefined);
    expect(client.getQueryState(KEY_B)?.status).toBe("error");
    const show = vi.spyOn(toast, "show");
    let fail: (e: Error) => void = () => undefined;
    const { result, rerender } = renderHook(
      ({ k }: { k: string[] }) =>
        useWarmQuery(k, () =>
          k === KEY
            ? new Promise<{ found: boolean }>(() => undefined)
            : new Promise<{ found: boolean }>((_, reject) => (fail = reject)),
        ),
      { wrapper, initialProps: { k: KEY } },
    );
    // `rerender` runs in act: the render that brought KEY_B and its effects have run, and the old
    // failure is read from the cache on that same render.
    rerender({ k: KEY_B });
    expect(result.current.data).toEqual({ found: true });
    expect(show).not.toHaveBeenCalled();
    // Positive control: a failure during this visit does toast, so the path above was live.
    act(() => {
      void result.current.refetch();
    });
    act(() => {
      fail(new Error("y"));
    });
    await waitFor(() => {
      expect(show).toHaveBeenCalledTimes(1);
    });
    expect(show).toHaveBeenCalledWith(
      expect.objectContaining({ title: STRINGS.toast.refreshFailed }),
    );
  });
});

describe("useWarmQuery: WARM-TIDY", () => {
  const missing = (d: { found: boolean } | null) => d === null;

  afterEach(() => {
    vi.useRealTimers();
  });

  it("counts a read after a profile switch cleared a mounted screen's cache as fresh", async () => {
    // FLAKE-WARM-FRESH: the clock stands still, so the mount's read lands in the same millisecond
    // as the seed (as it can on a fast run): equal data, equal `dataUpdatedAt`, and still fresh.
    vi.useFakeTimers({ toFake: ["Date"], now: 1_000_000 });
    const { client, wrapper } = withClient();
    client.setQueryData(KEY, { found: true });
    let answer: { found: boolean } | null = { found: true };
    const { result, rerender } = renderHook(
      () => useWarmQuery(KEY, () => Promise.resolve(answer), { forget: missing }),
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.fresh).toBe(true);
    });
    // The new profile has no such deck: the read after the switch says it is missing.
    answer = null;
    act(() => {
      applyProfileSwitch(client);
    });
    rerender();
    await waitFor(() => {
      expect(result.current.data === null && result.current.fresh).toBe(true);
    });
  });

  it("counts a setQueryData during this visit as fresh", async () => {
    const { client, wrapper } = withClient();
    client.setQueryData(KEY, { found: true });
    const { result } = renderHook(
      () => useWarmQuery(KEY, () => new Promise<{ found: boolean }>(() => undefined)),
      { wrapper },
    );
    expect(result.current.fresh).toBe(false);
    act(() => {
      client.setQueryData(KEY, { found: false });
    });
    await waitFor(() => {
      expect(result.current.fresh).toBe(true);
    });
    expect(result.current.data).toEqual({ found: false });
  });
});

describe("settleOp (SCREEN-DATA-WARM r2)", () => {
  const changes: OpChanges = {
    cards: false,
    notes: false,
    decks: true,
    tags: false,
    notetypes: false,
    config: false,
    deckConfig: false,
    studyQueues: false,
    browserTable: false,
    noteText: false,
    mtime: true,
  };

  it("does not wait for the background refresh of a screen that is not shown", async () => {
    const client = createQueryClient();
    const today = todayKey(commands);
    let reads = 0;
    const queryFn = () => {
      reads += 1;
      // The first read answers; the background one hangs (a stats read that never returns).
      return reads === 1 ? Promise.resolve({ due: 1 }) : new Promise<never>(() => undefined);
    };
    await client.query({ queryKey: today, queryFn });
    const own = decksKey(commands);
    // The background read never answers: were it waited for, this could never resolve (the
    // test would fail on Vitest's timeout).
    await settleOp(client, changes, own);
    // The background refresh was still started, and is still running.
    expect(reads).toBe(2);
    expect(client.getQueryState(today)?.fetchStatus).toBe("fetching");
  });
});

describe("screen keys", () => {
  it("give an injected backend its own key, never the real one's", () => {
    const injected = { ...commands };
    expect(apiTag(commands)).toBe(0);
    expect(apiTag(injected)).not.toBe(0);
    expect(apiTag(injected)).toBe(apiTag(injected));
    expect(apiTag({ ...commands })).not.toBe(apiTag(injected));
    expect(decksKey(injected)).not.toEqual(decksKey(commands));
  });

  it("put every screen under study/deckTree, so deck and card changes refresh them", () => {
    for (const key of [todayKey(commands), decksKey(commands), deckOverviewKey(7, commands)]) {
      expect(key.slice(0, 2)).toEqual(["study", "deckTree"]);
    }
    expect(todayKey(commands)).not.toEqual(decksKey(commands));
    expect(deckOverviewKey(7, commands)).not.toEqual(deckOverviewKey(8, commands));
  });
});
