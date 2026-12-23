/**
 * FRESH-SCREENS a: one `op_changes` event per change reaches every window, the one that made it
 * included, so a screen that didn't ask for the change (behind a sheet, or left and come back to)
 * is right without anybody refreshing it by hand.
 */
import { useQuery } from "@tanstack/react-query";
import { emit } from "@tauri-apps/api/event";
import { clearMocks, mockWindows } from "@tauri-apps/api/mocks";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { renderThemed } from "../design/testing";
import { DecksScreen } from "../features/home/DecksScreen";
import { ImportFlow } from "../features/import/ImportSheet";
import { StudyScreen } from "../features/study/StudyScreen";
import { fakeApi } from "../features/study/test-fixtures";
import { commands, type OpChanges, type OpChangesEvent } from "./bindings";
import { changes, type MockStore, NO_CHANGES } from "./mock/base";
import { installMockIpc } from "./mock/install";
import {
  applyChanges,
  applyProfileSwitch,
  createQueryClient,
  IpcQueryProvider,
  OWN_OPS_MS,
  useOpApplied,
  useStatsInsightsTree,
  useStudyDeckTree,
} from "./queries";

let store: MockStore;

beforeEach(() => {
  mockWindows("main");
  store = installMockIpc("?dataset=typical");
});
afterEach(async () => {
  // The bridge unsubscribes while the mocked events are still there.
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
});

const tell = (over: Partial<OpChanges>, originWindow = "main") =>
  emit("op_changes", {
    changes: { ...NO_CHANGES, ...over },
    op: "updateDeck",
    originWindow,
  } satisfies OpChangesEvent);

/** Longer than the wait that merges a window's own events. */
const merged = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, OWN_OPS_MS * 3));
  });

let heard: { changes: OpChanges; op: unknown; own: boolean }[];
function Heard() {
  useOpApplied((c, op, own) => {
    heard.push({ changes: c, op, own });
  });
  return null;
}

/** The provider, its listeners subscribed (they load on demand). */
function setup() {
  heard = [];
  const client = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <IpcQueryProvider client={client}>
      <Heard />
      {children}
    </IpcQueryProvider>
  );
  const listening = async () => {
    await waitFor(async () => {
      await act(() => tell({}));
      expect(heard.length).toBeGreaterThan(0);
    });
    await merged();
    heard.length = 0;
  };
  return { client, wrapper, listening };
}

/** A mounted read under ["decks", "tree"], counted. */
async function mountRead(meta?: Record<string, unknown>) {
  const s = setup();
  const read = vi.fn(() => Promise.resolve(read.mock.calls.length));
  renderHook(
    () => useQuery({ queryKey: ["decks", "tree"], queryFn: read, ...(meta && { meta }) }),
    { wrapper: s.wrapper },
  );
  await s.listening();
  read.mockClear();
  return { ...s, read };
}

describe("a window's own op_changes", () => {
  it("refresh a mounted read whose caller applied nothing", async () => {
    const { wrapper, listening } = setup();
    const { result } = renderHook(() => useStudyDeckTree(), { wrapper });
    await listening();
    await act(() => commands.decksAdd("Physics"));
    await waitFor(() => {
      expect(result.current.data?.children.map((d) => d.name)).toContain("Physics");
    });
  });

  it("read once when the caller applies the changes too", async () => {
    const { client, read } = await mountRead();
    await act(async () => {
      const r = await commands.decksAdd("Physics");
      if (r.status !== "ok") throw new Error("mock");
      await applyChanges(client, r.data.changes);
    });
    await merged();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("read again for a change made after the caller's refresh", async () => {
    const { client, read } = await mountRead();
    await act(async () => {
      await tell({ decks: true });
      await applyChanges(client, changes("decks"));
      await tell({ decks: true });
    });
    await merged();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("read once for several changes in quick succession", async () => {
    const { read } = await mountRead();
    await act(async () => {
      await tell({ decks: true });
      await tell({ decks: true, deckConfig: true });
      await tell({ decks: true, cards: true });
    });
    await merged();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("read once for one bulk action", async () => {
    const { wrapper, listening } = setup();
    const { result } = renderHook(() => useStudyDeckTree(), { wrapper });
    await listening();
    const before = result.current.dataUpdatedAt;
    const read = vi.spyOn(commands, "studyDeckTree");
    await act(() => commands.schedulerBuryNotes([1, 2, 3]));
    await merged();
    expect(read).toHaveBeenCalledTimes(1);
    expect(result.current.dataUpdatedAt).toBeGreaterThan(before);
  });

  it("don't reach a read that opted out; another window's and applyChanges do", async () => {
    const { client, read } = await mountRead({ ownOps: false });
    await act(() => tell({ decks: true }));
    await merged();
    expect(read).not.toHaveBeenCalled();
    await act(() => tell({ decks: true }, "browse"));
    await waitFor(() => {
      expect(read).toHaveBeenCalledTimes(1);
    });
    await act(() => applyChanges(client, changes("decks")));
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("waiting when another collection opens are dropped with the old cache", async () => {
    const { client, read } = await mountRead();
    await act(async () => {
      await tell({ decks: true });
      applyProfileSwitch(client);
    });
    await merged();
    // Once, for the new collection.
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe("useOpApplied", () => {
  it("tells each change once, with whose it was, whoever applied it", async () => {
    const { client, wrapper, listening } = setup();
    render(<span />, { wrapper });
    await listening();
    await act(async () => {
      const r = await commands.decksAdd("Physics");
      if (r.status === "ok") await applyChanges(client, r.data.changes);
      await tell({ notes: true }, "browse");
    });
    await merged();
    expect(heard.map((h) => h.own)).toEqual([true, false]);
    expect(heard[0]).toMatchObject({ op: "addDeck", changes: { decks: true } });
    expect(heard[1]?.changes.notes).toBe(true);
  });
});

describe("screens that didn't make the change", { timeout: 30_000 }, () => {
  it("Decks behind the Import sheet shows the deck that came in", async () => {
    const { wrapper: Wrapper, listening } = setup();
    renderThemed(
      <Wrapper>
        <DecksScreen />
        <ImportFlow
          initialPath="/x/Physics.apkg"
          files={{
            pickImport: () => Promise.resolve(null),
            pickSave: () => Promise.resolve(null),
            reveal: () => Promise.resolve(),
          }}
        />
      </Wrapper>,
    );
    await screen.findByRole("tree", { name: "Decks" });
    await listening();
    const template = store.decks[0];
    if (!template) throw new Error("mock deck");
    store.decks.push({ ...structuredClone(template), id: 77, name: "Physics" });
    expect(screen.queryByRole("treeitem", { name: /^Physics/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByText("Import complete")).toBeInTheDocument();
    expect(await screen.findByRole("treeitem", { name: /^Physics/ })).toBeInTheDocument();
  });

  it("Insights reads again on the visit after an answer", async () => {
    const { wrapper: Wrapper, listening } = setup();
    const read = vi.spyOn(commands, "statsInsightsTree");
    function Insights() {
      return <p>{useStatsInsightsTree("month").isSuccess ? "numbers" : "loading"}</p>;
    }
    const app = (visiting: boolean) => <Wrapper>{visiting && <Insights />}</Wrapper>;
    const { rerender } = render(app(true));
    await screen.findByText("numbers");
    await listening();
    rerender(app(false));
    rerender(app(true));
    expect(read).toHaveBeenCalledTimes(1);
    rerender(app(false));
    await act(() => tell({ cards: true, studyQueues: true, mtime: true }));
    await merged();
    // Not on show: only marked, so answering card after card reads nothing.
    expect(read).toHaveBeenCalledTimes(1);
    rerender(app(true));
    await waitFor(() => {
      expect(read).toHaveBeenCalledTimes(2);
    });
  });

  it("Study's card on show stays as it is: own changes start nothing over", async () => {
    const { wrapper: Wrapper, listening } = setup();
    const f = fakeApi(3);
    const queued = vi.spyOn(f.api, "queuedCards");
    renderThemed(
      <Wrapper>
        <StudyScreen deckName="Spanish" api={f.api} />
      </Wrapper>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Show Answer/ }));
    const good = await screen.findByRole("button", { name: /^Good/ });
    await listening();
    const reads = queued.mock.calls.length;
    const all = Object.fromEntries(Object.keys(NO_CHANGES).map((k) => [k, true]));
    await act(() => tell(all as Partial<OpChanges>));
    await merged();
    expect(screen.getByRole("button", { name: /^Good/ })).toBe(good);
    expect(queued.mock.calls.length).toBe(reads);
  });
});
