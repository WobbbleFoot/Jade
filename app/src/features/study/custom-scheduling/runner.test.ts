import { runInNewContext } from "node:vm";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { QueuedCard } from "../../../ipc/bindings";
import { fakeCard } from "../test-fixtures";
import { scriptCustomizer } from ".";
import {
  CustomScheduler,
  chosenAnswer,
  createIframeSandbox,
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
  // STUDY-BACKSTOP-FOLLOW: by the sandbox's `retry` tag, never by the error text.
  it.each(["timeout", "reset"])("attempt rejects when the run ended in %s", async (error) => {
    const run = vi.fn<ScriptSandbox["run"]>(() =>
      Promise.resolve({ ok: false, error, retry: true }),
    );
    const s = new CustomScheduler("x", { run, reset: vi.fn() }, { warn: vi.fn() });
    await expect(s.attempt(fakeCard(1), "")).rejects.toThrow(error);
  });

  // r1: a rejected `sandbox.run` is the host's failure, not the script's: the card is not cached.
  it("attempt rejects when the sandbox itself fails (run rejects)", async () => {
    const run = vi.fn<ScriptSandbox["run"]>(() => Promise.reject(new Error("frame gone")));
    const s = new CustomScheduler("x", { run, reset: vi.fn() }, { warn: vi.fn() });
    await expect(s.attempt(fakeCard(1), "")).rejects.toThrow("frame gone");
  });

  it("a script that throws Error('timeout') is a broken script, not a retry", async () => {
    const s = new CustomScheduler(`throw new Error("timeout")`, vmSandbox(), { warn: vi.fn() });
    expect(await s.attempt(fakeCard(1), "")).toBeNull();
  });

  it("warns about a run worth retrying once per script, not on every showing", async () => {
    const warn = vi.fn();
    const run = () => Promise.resolve<SandboxReply>({ ok: false, error: "timeout", retry: true });
    const s = new CustomScheduler("x", { run, reset: vi.fn() }, { warn });
    for (const id of [1, 1, 2]) await s.attempt(fakeCard(id), "").catch(() => undefined);
    expect(warn).toHaveBeenCalledOnce();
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

// STUDY-BACKSTOP-FOLLOW (item 4): the frame tags the failures it causes itself `retry: true`; a
// script's own error never carries the tag, whatever its text.
describe("sandbox frame retry tags", () => {
  interface FakeWorker {
    onmessage: ((m: { data: unknown }) => void) | null;
    onerror: ((e: { message?: string; preventDefault(): void }) => void) | null;
  }

  /** Runs the real frame script with a fake Worker; returns the frame's reply to one run. */
  function frame(makeWorker: () => void = () => undefined) {
    const html = sandboxDocument();
    const script = html.slice(html.indexOf("<script>") + 8, html.lastIndexOf("</script>"));
    const sent: { type: string; reply?: unknown }[] = [];
    const parent = { postMessage: (m: { type: string }) => sent.push(m) };
    let listener: ((e: unknown) => void) | null = null;
    const workers: FakeWorker[] = [];
    runInNewContext(script, {
      parent,
      addEventListener: (_t: string, fn: (e: unknown) => void) => {
        listener = fn;
      },
      setTimeout,
      clearTimeout,
      Blob: Object,
      URL: { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined },
      Worker: class implements FakeWorker {
        onmessage: FakeWorker["onmessage"] = null;
        onerror: FakeWorker["onerror"] = null;
        postMessage = () => undefined;
        terminate = () => undefined;
        constructor() {
          makeWorker();
          workers.push(this);
        }
      },
    });
    const run = listener as ((e: unknown) => void) | null;
    run?.({
      source: parent,
      data: { type: "jade-sched-run", id: 1, script: "", input: {}, timeoutMs: 100 },
    });
    return {
      worker: () => {
        const [w] = workers;
        if (!w) throw new Error("no worker");
        return w;
      },
      reply: () => sent.find((m) => m.type === "jade-sched-result")?.reply,
    };
  }

  const error = (message: string) => ({ message, preventDefault: () => undefined });

  it.each<[string, (f: ReturnType<typeof frame>) => Promise<void> | void]>([
    ["the worker never starts", () => vi.advanceTimersByTimeAsync(1000).then(() => undefined)],
    [
      "the run times out",
      async (f) => {
        f.worker().onmessage?.({ data: { ready: true } });
        await vi.advanceTimersByTimeAsync(100);
      },
    ],
    // A failed fetch of the worker script fires a plain Event (no message): not the script's fault.
    ["the worker fails to load", (f) => f.worker().onerror?.({ preventDefault: () => undefined })],
  ])("tags retry when %s", async (_name, act) => {
    vi.useFakeTimers();
    try {
      const f = frame();
      await act(f);
      expect(f.reply()).toMatchObject({ ok: false, retry: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("tags retry when the Worker can't be constructed", () => {
    const f = frame(() => {
      throw new Error("blocked");
    });
    expect(f.reply()).toEqual({ ok: false, error: "blocked", retry: true });
  });

  // r1 Should 4: before "ready" only the user script can raise an ErrorEvent (a compile error, or
  // top-level code after escaping the function body) or post anything: its own deterministic fault.
  it.each<[string, (w: FakeWorker) => void, unknown]>([
    [
      "the script fails to compile",
      (w) => w.onerror?.(error("Uncaught SyntaxError: Unexpected end of input")),
      { ok: false, error: "Uncaught SyntaxError: Unexpected end of input" },
    ],
    [
      "an escaped script posts before ready",
      (w) => w.onmessage?.({ data: { ok: false, error: "x", retry: true } }),
      { ok: false, error: "protocol" },
    ],
  ])("does not tag retry when %s", (_name, act, expected) => {
    const f = frame();
    act(f.worker());
    expect(f.reply()).toEqual(expected);
  });

  it.each<[string, (w: FakeWorker) => void]>([
    ["the script throws", (w) => w.onmessage?.({ data: { ok: false, error: "timeout" } })],
    ["the worker errors after the run started", (w) => w.onerror?.(error("late"))],
  ])("does not tag retry when %s after start", (_name, act) => {
    const f = frame();
    f.worker().onmessage?.({ data: { ready: true } });
    act(f.worker());
    expect(f.reply()).not.toHaveProperty("retry");
  });

  // r1 Must 1: the user script shares the worker scope with the prelude's `__post`, so anything
  // the worker sends after start is the script's word: the frame rebuilds the reply from the known
  // fields and never forwards a `retry` it didn't decide itself.
  it.each<[unknown, unknown]>([
    [
      { ok: false, error: "forged", retry: true },
      { ok: false, error: "forged" },
    ],
    [
      { ok: true, states: { a: 1 }, customData: { b: 2 }, retry: true, extra: 3 },
      { ok: true, states: { a: 1 }, customData: { b: 2 } },
    ],
    [
      { ok: false, error: { toString: 1 }, retry: true },
      { ok: false, error: "error" },
    ],
    [null, { ok: false, error: "error" }],
  ])("rebuilds the worker's reply %j from known fields only", (data, expected) => {
    const f = frame();
    f.worker().onmessage?.({ data: { ready: true } });
    f.worker().onmessage?.({ data });
    expect(f.reply()).toEqual(expected);
  });
});

describe("iframe sandbox host (createIframeSandbox)", () => {
  /** A sandbox whose frame said "ready" and got run 1 (jsdom runs no frame script). */
  async function host() {
    const sb = createIframeSandbox(document);
    onTestFinished(() => {
      sb.reset();
    });
    const pending = sb.run("x", input(fakeCard(1)), 100);
    const iframe = [...document.querySelectorAll("iframe")].at(-1);
    const post = (data: unknown) => {
      window.dispatchEvent(
        new MessageEvent("message", { data, source: iframe?.contentWindow ?? null }),
      );
    };
    post({ type: "jade-sched-ready" });
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    return { sb, pending, post };
  }

  it.each<[unknown, SandboxReply]>([
    [
      { ok: false, error: "timeout", retry: true },
      { ok: false, error: "timeout", retry: true },
    ],
    [
      { ok: false, error: "timeout" },
      { ok: false, error: "timeout" },
    ],
    [
      { ok: false, error: "x", retry: "yes" },
      { ok: false, error: "x" },
    ],
  ])("copies only retry === true from the frame (%j)", async (reply, expected) => {
    const t = await host();
    t.post({ type: "jade-sched-result", id: 1, reply });
    expect(await t.pending).toEqual(expected);
  });

  it("a reset run is worth retrying", async () => {
    const t = await host();
    t.sb.reset();
    expect(await t.pending).toEqual({ ok: false, error: "reset", retry: true });
  });
});
