import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";
import type { QueuedCard } from "../../../ipc/bindings";
import { fakeCard } from "../test-fixtures";
import { scriptCustomizer } from ".";
import {
  CustomScheduler,
  chosenAnswer,
  type SandboxReply,
  type ScriptInput,
  type ScriptSandbox,
} from "./runner";
import { toProtoJson } from "./proto-json";
import { HIDDEN_GLOBALS, sandboxDocument, SANDBOX_CSP, workerSource } from "./sandbox-source";

/**
 * Runs the real worker source in a fresh V8 context that stands in for a worker global scope
 * (with the network/IPC globals a worker might have), then feeds it one input message.
 */
async function runInFakeWorker(script: string, input: unknown): Promise<SandboxReply> {
  return new Promise((resolve) => {
    let onMessage: ((e: { data: unknown }) => void) | null = null;
    const scope: Record<string, unknown> = {
      fetch: () => "network!",
      XMLHttpRequest: () => "xhr!",
      WebSocket: () => "ws!",
      importScripts: () => "imported!",
      __TAURI_INTERNALS__: { invoke: () => "ipc!" },
      __TAURI__: {},
      postMessage: (data: SandboxReply | { ready: true }) => {
        if ("ready" in data) return; // start-up handshake (the frame then sends the input)
        resolve(data);
      },
      addEventListener: (_type: string, fn: (e: { data: unknown }) => void) => {
        onMessage = fn;
      },
    };
    scope["self"] = scope;
    runInNewContext(workerSource(script, HIDDEN_GLOBALS), scope);
    const deliver = onMessage as ((e: { data: unknown }) => void) | null;
    deliver?.({ data: input });
  });
}

const input = (q: QueuedCard): ScriptInput => ({
  states: toProtoJson(q.states, null),
  customData: { again: {}, hard: {}, good: {}, easy: {} },
  ctx: { deckName: "Spanish", seed: q.card.id + q.card.reps },
});

/** Sandbox double that runs the real worker source in-process. */
const vmSandbox = (): ScriptSandbox & { resets: number } => ({
  resets: 0,
  run: (script, i) => runInFakeWorker(script, structuredClone(i)),
  reset() {
    this.resets += 1;
  },
});

describe("worker source (P14.02b)", () => {
  it("hides network, IPC and messaging globals from the script", async () => {
    const reply = await runInFakeWorker(
      `const seen = [typeof fetch, typeof XMLHttpRequest, typeof WebSocket, typeof importScripts,
        typeof __TAURI_INTERNALS__, typeof __TAURI__, typeof self.postMessage, typeof document];
       customData.good.seen = seen.join(",");`,
      input(fakeCard(1)),
    );
    expect(reply.ok).toBe(true);
    const cd = (reply as { customData: { good: { seen: string } } }).customData;
    expect(cd.good.seen.split(",")).toEqual(Array(8).fill("undefined"));
  });

  it("reports a throw (even of an object whose toString throws)", async () => {
    const reply = await runInFakeWorker(
      `throw { get message() { throw new Error("x"); } };`,
      input(fakeCard(1)),
    );
    expect(reply).toEqual({ ok: false, error: "error" });
  });

  it("uses the reference contract: mutate states/customData in place, ctx has deckName and seed", async () => {
    const reply = await runInFakeWorker(
      `if (states.good.normal?.review) states.good.normal.review.scheduledDays = ctx.seed;
       customData.good.d = ctx.deckName.length;`,
      input(fakeCard(10)),
    );
    expect(reply.ok).toBe(true);
    const r = reply as { states: QueuedCard["states"]; customData: Record<string, object> };
    expect(r.states.good).toEqual({
      normal: { review: expect.objectContaining({ scheduledDays: 11 }) as unknown },
    });
    expect(r.customData["good"]).toEqual({ d: 7 });
  });

  it("the sandbox document is opaque-origin ready and blocks connections", () => {
    expect(SANDBOX_CSP).toContain("connect-src 'none'");
    expect(SANDBOX_CSP).toContain("default-src 'none'");
    expect(sandboxDocument()).toContain(SANDBOX_CSP);
  });
});

describe("CustomScheduler", () => {
  it("a valid script changes the chosen state and packs customData", async () => {
    const q = fakeCard(5);
    const s = new CustomScheduler(
      `states.good.normal.review.scheduledDays = 30; customData.good.n = 1;`,
      vmSandbox(),
    );
    const out = await s.customize(q, "Deck");
    expect(out).not.toBeNull();
    const chosen = chosenAnswer(q.states, out, "good");
    expect(chosen.newState).toEqual({
      normal: { review: expect.objectContaining({ scheduledDays: 30 }) as unknown },
    });
    expect(chosen.customData).toBe('{"n":1}');
    // Other buttons keep the core's state; an empty object packs to "".
    expect(chosenAnswer(q.states, out, "easy")).toEqual({
      newState: q.states.easy,
      customData: "",
    });
  });

  it("starts each button's customData from the card's stored cd", async () => {
    const q = fakeCard(5);
    q.card.data.cd = '{"c":2}';
    const out = await new CustomScheduler(`customData.again.c += 1;`, vmSandbox()).customize(q, "");
    expect(out?.customData).toEqual({
      again: '{"c":3}',
      hard: '{"c":2}',
      good: '{"c":2}',
      easy: '{"c":2}',
    });
  });

  it.each([
    ["a throw", `throw new Error("boom")`],
    ["a wrong state shape", `states.good = { normal: { review: { scheduledDays: -1 } } }`],
    ["a changed current state", `states.current.normal.review.scheduledDays = 99`],
    ["an extra key", `states.extra = 1`],
    ["non-object customData", `customData.good = 5`],
    ["customData key over 8 bytes", `customData.good.toolongkey = 1`],
    ["customData over 100 bytes", `customData.good.x = "y".repeat(120)`],
  ])("falls back on %s with a warning", async (_name, script) => {
    const warn = vi.fn();
    const q = fakeCard(5);
    const out = await new CustomScheduler(script, vmSandbox(), { warn }).customize(q, "");
    expect(out).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    expect(chosenAnswer(q.states, out, "good")).toEqual({
      newState: q.states.good,
      customData: null,
    });
  });

  it("times out: the watchdog tears the sandbox down and falls back", async () => {
    vi.useFakeTimers();
    try {
      const warn = vi.fn();
      const hung: ScriptSandbox & { resets: number } = {
        resets: 0,
        run: () => new Promise<SandboxReply>(() => undefined),
        reset() {
          this.resets += 1;
        },
      };
      const pending = new CustomScheduler("while (true) {}", hung, { warn }).customize(
        fakeCard(1),
        "",
      );
      await vi.advanceTimersByTimeAsync(1700);
      expect(await pending).toBeNull();
      expect(hung.resets).toBe(1);
      expect(warn.mock.calls[0]?.[0]).toContain("timeout");
    } finally {
      vi.useRealTimers();
    }
  });

  it("passes the time limit to the sandbox and treats a frame timeout as a fallback", async () => {
    const run = vi.fn<ScriptSandbox["run"]>(() => Promise.resolve({ ok: false, error: "timeout" }));
    const warn = vi.fn();
    const out = await new CustomScheduler("x", { run, reset: vi.fn() }, { warn }).customize(
      fakeCard(1),
      "",
    );
    expect(out).toBeNull();
    expect(run.mock.calls[0]?.[2]).toBe(100);
  });

  // CUSTOM-SCRIPT-RECONCILE (b): `attempt` tells a run worth retrying from a script that is broken.
  it.each(["timeout", "reset"])("attempt rejects when the run ended in %s", async (error) => {
    const run = vi.fn<ScriptSandbox["run"]>(() => Promise.resolve({ ok: false, error }));
    const s = new CustomScheduler("x", { run, reset: vi.fn() }, { warn: vi.fn() });
    await expect(s.attempt(fakeCard(1), "")).rejects.toThrow(error);
  });

  it("attempt rejects when the watchdog tears a hung sandbox down", async () => {
    vi.useFakeTimers();
    try {
      const hung = { run: () => new Promise<SandboxReply>(() => undefined), reset: vi.fn() };
      const pending = new CustomScheduler("x", hung, { warn: vi.fn() }).attempt(fakeCard(1), "");
      const settled = pending.then(
        () => "resolved",
        () => "rejected",
      );
      await vi.advanceTimersByTimeAsync(1700);
      expect(await settled).toBe("rejected");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["a throw", `throw new Error("boom")`],
    ["bad output", `states.extra = 1`],
  ])("attempt resolves null on %s", async (_name, script) => {
    const s = new CustomScheduler(script, vmSandbox(), { warn: vi.fn() });
    expect(await s.attempt(fakeCard(1), "")).toBeNull();
  });

  it("does nothing for an empty script", async () => {
    const run = vi.fn<ScriptSandbox["run"]>();
    expect(
      await new CustomScheduler("  ", { run, reset: vi.fn() }).customize(fakeCard(1), ""),
    ).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });
});

describe("scriptCustomizer", () => {
  it("creates no sandbox when the script is unset, and loads it once", async () => {
    const load = vi.fn(() => Promise.resolve(""));
    const make = vi.fn(vmSandbox);
    const c = scriptCustomizer(load, "D", make);
    expect(await c.customize(fakeCard(1))).toBeNull();
    expect(await c.customize(fakeCard(2))).toBeNull();
    expect(load).toHaveBeenCalledOnce();
    expect(make).not.toHaveBeenCalled();
  });

  it("dispose resets the sandbox", async () => {
    const sb = vmSandbox();
    const c = scriptCustomizer(
      () => Promise.resolve("customData.good.k = 1"),
      "D",
      () => sb,
    );
    expect(await c.customize(fakeCard(1))).not.toBeNull();
    c.dispose();
    expect(sb.resets).toBe(1);
    expect(await c.customize(fakeCard(2))).toBeNull();
  });
});
