// CUSTOM-SCRIPT-LIVE: a custom scheduling script saved while studying (an `op_changes {config}`
// broadcast, i.e. an invalidation of ["config"]) applies to the card on screen and later cards,
// without leaving the study screen.
import { QueryClientProvider } from "@tanstack/react-query";
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, waitFor } from "@testing-library/react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { renderThemed } from "../../design/testing";
import { mockCommands } from "../../ipc/bindings";
import { buildMockHandlers } from "../../ipc/mock/install";
import { createQueryClient } from "../../ipc/queries";
import { type CommandBus, createCommandBus, installCommandBus } from "../../platform";
import { type ScriptCustomizer, scriptCustomizer } from "./custom-scheduling";
import type { ScriptSandbox } from "./custom-scheduling/runner";
import { StudySession } from "./session";
import { StudyScreen } from "./StudyScreen";
import { fakeApi } from "./test-fixtures";

// The real customizer, observed: the unmount test checks it is not asked to run after unmount.
vi.mock(import("./custom-scheduling"), { spy: true });

async function flush() {
  await act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });
}

type EchoSandbox = ScriptSandbox & { resets: number; runs: { script: string; card: number }[] };

function setup(initial: string, bus: CommandBus = createCommandBus(), holdFirst = false) {
  const f = fakeApi(3);
  let script = initial;
  let hold: ((s: string) => void) | null = null;
  const loads = { count: 0 };
  /** Holds the next read until `release` is called (a refresh in flight). */
  const holdNext = () => {
    hold = () => undefined;
  };
  let releaseHeld: (() => void) | null = null;
  const customScript = vi.fn(() => {
    loads.count += 1;
    if (hold) {
      hold = null;
      return new Promise<string>((resolve) => {
        releaseHeld = () => {
          resolve(script);
        };
      });
    }
    return Promise.resolve(script);
  });
  const sandboxes: EchoSandbox[] = [];
  const makeSandbox = () => {
    const sb: EchoSandbox = {
      resets: 0,
      runs: [],
      run(s, input) {
        // The fake cards all have reps = 1, so the seed (id + reps) names the card.
        sb.runs.push({ script: s, card: input.ctx.seed - 1 });
        return Promise.resolve({
          ok: true,
          states: input.states,
          customData: { ...input.customData, good: { s } },
        });
      },
      reset() {
        sb.resets += 1;
      },
    };
    sandboxes.push(sb);
    return sb;
  };
  if (holdFirst) holdNext();
  const client = createQueryClient();
  const view = renderThemed(
    <QueryClientProvider client={client}>
      <CommandBusContext.Provider value={bus}>
        <StudyScreen
          deckName="Spanish"
          api={{ ...f.api, customScript }}
          makeSandbox={makeSandbox}
        />
      </CommandBusContext.Provider>
    </QueryClientProvider>,
  );
  return {
    ...f,
    ...view,
    client,
    sandboxes,
    loads,
    holdNext,
    release: () => releaseHeld?.(),
    setScript: (s: string) => {
      script = s;
    },
    saved: () => act(() => client.invalidateQueries({ queryKey: ["config"] })),
  };
}

const allRuns = (sbs: EchoSandbox[]) => sbs.flatMap((sb) => sb.runs);

describe("StudyScreen custom script live (CUSTOM-SCRIPT-LIVE)", () => {
  it("a saved script runs for the shown and prefetched cards, in a fresh sandbox", async () => {
    const t = setup("customData.good.v = 1");
    await flush();
    expect(
      allRuns(t.sandboxes)
        .map((r) => r.card)
        .sort(),
    ).toEqual([1, 2]); // run order is microtask timing
    t.setScript("customData.good.v = 2");
    await t.saved();
    await waitFor(() => {
      expect(t.sandboxes).toHaveLength(2);
    });
    await flush();
    expect(t.sandboxes[0]?.resets).toBe(1);
    expect(t.sandboxes[1]?.runs).toEqual([
      { script: "customData.good.v = 2", card: 1 },
      { script: "customData.good.v = 2", card: 2 },
    ]);
  });

  it("a refetch with unchanged text leaves the sandbox and the cached results alone", async () => {
    const t = setup("customData.good.v = 1");
    await flush();
    const loadsBefore = t.loads.count;
    await t.saved(); // e.g. another config key was saved
    await waitFor(() => {
      expect(t.loads.count).toBe(loadsBefore + 1);
    });
    await flush();
    expect(t.sandboxes).toHaveLength(1);
    expect(t.sandboxes[0]?.resets).toBe(0);
    // No re-run: the session's results for cards 1 and 2 stand.
    expect(t.sandboxes[0]?.runs.map((r) => r.card).sort()).toEqual([1, 2]);
  });

  it("Undo in the reviewer (a session restart) re-reads the script; the first start reads it once", async () => {
    mockCommands({
      ...buildMockHandlers("typical").handlers,
      collectionUndo: (() => ({ output: null, op: "updateConfig", changes: {} })) as never,
    });
    const bus = createCommandBus();
    const off = installCommandBus(bus, { platform: "linux", tauri: false });
    const t = setup("customData.good.v = 1", bus);
    await flush();
    expect(t.loads.count).toBe(1);
    // Undoing a script save in this window: no config broadcast reaches it, only the restart.
    t.setScript("customData.good.v = 2");
    act(() => {
      bus.dispatch("undo", "keyboard");
    });
    await waitFor(() => {
      expect(t.loads.count).toBe(2);
    });
    // Both cards of the restarted session run the new script, whichever lands first.
    await waitFor(() => {
      expect(t.sandboxes[1]?.runs.map((r) => `${String(r.card)}:${r.script}`).sort()).toEqual([
        "1:customData.good.v = 2",
        "2:customData.good.v = 2",
      ]);
    });
    expect(t.sandboxes[0]?.resets).toBe(1);
    off();
    clearMocks();
  });

  // STUDY-BACKSTOP-FOLLOW-b: the shown cards gave up on a read past the load timeout; when its
  // text arrives they run it (`onLateApply` → `session.recustomize()`), not only on next showing.
  it("a first read that answers after the load timeout still runs the script for the shown cards", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    onTestFinished(() => {
      vi.useRealTimers();
      warn.mockRestore();
    });
    const t = setup("customData.good.v = 1", createCommandBus(), true);
    await flush();
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await flush();
    expect(warn).toHaveBeenCalledOnce();
    expect(allRuns(t.sandboxes)).toEqual([]);
    t.release();
    await flush();
    expect(
      allRuns(t.sandboxes)
        .map((r) => `${String(r.card)}:${r.script}`)
        .sort(),
    ).toEqual(["1:customData.good.v = 1", "2:customData.good.v = 1"]);
  });

  // FOLLOW-b r1 Must 1a: an Undo restart's re-read times out and then brings the same text. The
  // restarted cards gave up on it, so they run the script once it lands, not the core's states.
  it("a restart's re-read that answers after the load timeout with unchanged text still runs the script", async () => {
    mockCommands({
      ...buildMockHandlers("typical").handlers,
      collectionUndo: (() => ({ output: null, op: "updateConfig", changes: {} })) as never,
    });
    const bus = createCommandBus();
    const off = installCommandBus(bus, { platform: "linux", tauri: false });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    onTestFinished(() => {
      vi.useRealTimers();
      warn.mockRestore();
      off();
      clearMocks();
    });
    const t = setup("customData.good.v = 1", bus);
    await flush();
    expect(allRuns(t.sandboxes)).toHaveLength(2);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    t.holdNext();
    act(() => {
      bus.dispatch("undo", "keyboard");
    });
    await flush();
    expect(t.loads.count).toBe(2);
    await act(() => vi.advanceTimersByTimeAsync(5000));
    await flush();
    expect(warn).toHaveBeenCalledOnce();
    expect(allRuns(t.sandboxes)).toHaveLength(2); // the restarted cards gave up
    t.release(); // same text: no swap
    await flush();
    expect(t.sandboxes).toHaveLength(1);
    expect(
      allRuns(t.sandboxes)
        .slice(2)
        .map((r) => `${String(r.card)}:${r.script}`)
        .sort(),
    ).toEqual(["1:customData.good.v = 1", "2:customData.good.v = 1"]);
  });

  it("unmounting during a refresh tears its sandbox down and does nothing afterwards", async () => {
    const errors = vi.spyOn(console, "error");
    onTestFinished(() => {
      errors.mockRestore();
    });
    const starts = vi.spyOn(StudySession.prototype, "start");
    const t = setup("customData.good.v = 1");
    await flush();
    const session = starts.mock.contexts[0] as StudySession;
    const customizer = vi.mocked(scriptCustomizer).mock.results.at(-1)?.value as ScriptCustomizer;
    const customize = vi.spyOn(customizer, "customize");
    const notified = vi.fn();
    session.subscribe(notified);
    t.holdNext();
    t.setScript("customData.good.v = 2");
    await t.saved();
    await waitFor(() => {
      expect(t.loads.count).toBe(2);
    });
    t.unmount();
    expect(t.sandboxes[0]?.resets).toBe(1);
    notified.mockClear();
    customize.mockClear();
    t.release();
    await flush();
    // No sandbox after unmount (no orphaned hidden frame), and the script ran no more.
    expect(t.sandboxes).toHaveLength(1);
    expect(allRuns(t.sandboxes)).toHaveLength(2);
    // The late read changes nothing: no session update and no script run is even asked for.
    expect(notified).not.toHaveBeenCalled();
    expect(customize).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });
});
