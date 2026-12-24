import { onlineManager, useQuery } from "@tanstack/react-query";
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { toast } from "../design/primitives/Toast";
import { commands } from "./bindings";
import { installMockIpc } from "./mock/install";
import * as queries from "./queries";
import {
  CommandError,
  IpcQueryProvider,
  READ_QUERIES,
  createQueryClient,
  queryKey,
  unwrap,
  useDecksGetAll,
  useMutationOp,
  useStudyDeckTree,
} from "./queries";

function setup() {
  installMockIpc("?dataset=typical");
  const client = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <IpcQueryProvider client={client}>{children}</IpcQueryProvider>
  );
  return { client, wrapper };
}

afterEach(() => {
  clearMocks();
  act(() => {
    toast.dismiss();
  });
});

describe("read hooks", () => {
  it("every read command has a named hook and an existing binding", () => {
    for (const name of Object.keys(READ_QUERIES)) {
      expect(name in commands, name).toBe(true);
      const hookName = `use${name.charAt(0).toUpperCase()}${name.slice(1)}`;
      expect(typeof (queries as Record<string, unknown>)[hookName], hookName).toBe("function");
    }
  });

  it("keys are [namespace, endpoint, ...args]", () => {
    expect(queryKey("studyCounts", [5])).toEqual(["study", "counts", 5]);
    expect(queryKey("decksConfigAll", [])).toEqual(["deckConfig", "all"]);
  });

  it("loads data through the mock backend", async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useStudyDeckTree(), { wrapper });
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data?.children.map((d) => d.name)).toContain("Spanish");
  });

  it("turns error results into CommandError", () => {
    expect(() =>
      unwrap({ status: "error", error: { kind: "InvalidInput", message: "bad" } } as never),
    ).toThrow(CommandError);
    expect(unwrap({ status: "ok", data: 3 })).toBe(3);
    expect(unwrap({ name: "Jade" })).toEqual({ name: "Jade" });
  });
});

describe("useMutationOp", () => {
  it("invalidates stale reads and offers undo", async () => {
    const { client, wrapper } = setup();
    const { result } = renderHook(
      () => ({
        decks: useDecksGetAll(),
        add: useMutationOp((name: string) => commands.decksAdd(name), {
          undoToast: { title: "Deck added", undoLabel: "Undo" },
        }),
      }),
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.decks.isSuccess).toBe(true);
    });
    const before = result.current.decks.data?.length ?? 0;

    await act(async () => {
      await result.current.add.mutateAsync("Physics");
    });
    await waitFor(() => {
      expect(result.current.decks.data?.length).toBe(before + 1);
    });

    const shown = toast.getVisible();
    expect(shown.map((t) => t.title)).toContain("Deck added");
    const undo = shown.find((t) => t.title === "Deck added")?.action;
    if (!undo) throw new Error("undo toast has no action");
    // The mock undo pops the op without reverting data, so check that Undo ran and refetched.
    const invalidate = vi.spyOn(client, "invalidateQueries");
    act(() => {
      undo.onAction();
    });
    await waitFor(() => {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: ["decks"] });
    });
    const again = await commands.collectionUndo(null, null);
    expect(again.status).toBe("error");
  });

  it("offers no Undo when nothing changed (UNDO-RIGHT)", async () => {
    const { wrapper } = setup();
    await commands.configSetJson("k", 1, true);
    const { result } = renderHook(
      () =>
        useMutationOp((v: number) => commands.configSetJson("k", v, true), {
          undoToast: { title: "Saved k", undoLabel: "Undo" },
        }),
      { wrapper },
    );
    await act(async () => {
      await result.current.mutateAsync(1);
    });
    const shown = toast.getVisible().find((t) => t.title === "Saved k");
    expect(shown).toBeDefined();
    expect(shown?.action).toBeUndefined();
  });

  it("surfaces AppErrors without toasting", async () => {
    const { wrapper } = setup();
    const { result } = renderHook(
      () =>
        useMutationOp((name: string) => commands.decksAdd(name), {
          undoToast: { title: "Deck added", undoLabel: "Undo" },
        }),
      { wrapper },
    );
    await act(async () => {
      await result.current.mutateAsync("   ").catch(() => undefined);
    });
    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
    expect(result.current.error).toBeInstanceOf(CommandError);
    expect(result.current.error?.appError.kind).toBe("InvalidInput");
    expect(toast.getVisible()).toHaveLength(0);
  });
});

describe("without a network (GAP-SCREENS G20)", () => {
  afterEach(() => {
    window.dispatchEvent(new Event("online"));
  });

  it("reads and changes still run: they never leave this computer", async () => {
    const { client, wrapper } = setup();
    // Someone listens, as any mounted query does; then the machine says the network is gone.
    const stop = onlineManager.subscribe(() => undefined);
    window.dispatchEvent(new Event("offline"));
    expect(onlineManager.isOnline()).toBe(false);
    const read = renderHook(() => useStudyDeckTree(), { wrapper });
    await waitFor(() => {
      expect(read.result.current.isSuccess).toBe(true);
    });
    // A refresh of what is on show runs too.
    const readAt = () => client.getQueryState(queryKey("studyDeckTree", []))?.dataUpdatedAt ?? 0;
    const before = readAt();
    expect(before).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await act(() => client.invalidateQueries());
    expect(readAt()).toBeGreaterThan(before);
    const change = renderHook(() => useMutationOp((name: string) => commands.decksAdd(name)), {
      wrapper,
    });
    act(() => {
      change.result.current.mutate("Offline");
    });
    await waitFor(() => {
      expect(change.result.current.isSuccess).toBe(true);
    });
    stop();
  });
});

describe("profile_switched event (CCR-15)", () => {
  it("clears the cache of a window that did not switch", async () => {
    mockWindows("browse");
    mockIPC(() => null, { shouldMockEvents: true });
    const client = createQueryClient();
    client.setQueryData(["study", "counts", 1], { stale: true });
    const clear = vi.spyOn(client, "clear");
    const { unmount } = render(
      <IpcQueryProvider client={client}>
        <span />
      </IpcQueryProvider>,
    );
    // Let the provider's listeners subscribe.
    await waitFor(async () => {
      await emit("profile_switched", { profile: "User 2" });
      expect(clear).toHaveBeenCalled();
    });
    expect(client.getQueryData(["study", "counts", 1])).toBeUndefined();
    unmount(); // unsubscribe while the event mock still exists
  });
});

describe("a mounted read after a profile switch (FRESH-SCREENS b)", () => {
  it("reads the new collection, and never shows the old answer meanwhile", async () => {
    const { client, wrapper } = setup();
    let answer = "old profile";
    const read = vi.fn(() => Promise.resolve(answer));
    const seen: (string | undefined)[] = [];
    const { result } = renderHook(
      () => {
        const q = useQuery({ queryKey: ["config", "json", "k"], queryFn: read });
        seen.push(q.data);
        return q;
      },
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.data).toBe("old profile");
    });
    answer = "new profile";
    seen.length = 0;
    act(() => {
      queries.applyProfileSwitch(client);
    });
    await waitFor(() => {
      expect(result.current.data).toBe("new profile");
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(seen).not.toContain("old profile");
    // Still attached: a later change reaches it as before.
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["config"] });
    });
    expect(read).toHaveBeenCalledTimes(3);
  });
});

describe("day rollover and profile switch (P09.07)", () => {
  it("rollover invalidates study counts and queues", async () => {
    const { client } = setup();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await queries.applyDayRollover(client);
    const keys = invalidate.mock.calls.map((c) => JSON.stringify(c[0]?.queryKey));
    expect(keys).toContain(JSON.stringify(["study"]));
    expect(keys).toContain(JSON.stringify(["scheduler"]));
  });

  it("switching profile clears every cached query", async () => {
    const { client, wrapper } = setup();
    const { result } = renderHook(
      () => ({ tree: useStudyDeckTree(), open: queries.useOpenProfile() }),
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.tree.isSuccess).toBe(true);
    });
    const clear = vi.spyOn(client, "clear");
    await act(async () => {
      await result.current.open.mutateAsync("User 2");
    });
    expect(clear).toHaveBeenCalledTimes(1);
  });
});
