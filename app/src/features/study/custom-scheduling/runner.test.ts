import { createContext, runInContext, runInNewContext } from "node:vm";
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
import sandboxCspFixture from "../../../../e2e/fixtures/script-sandbox-csp.txt?raw";
import {
  HIDDEN_GLOBALS,
  SANDBOX_PATH,
  sandboxDocument,
  SANDBOX_CSP,
  SANDBOX_RESPONSE_CSP,
  workerSource,
} from "./sandbox-source";

/** A `Blob` stand-in that keeps its text, for the fake blob store below. */
class FakeBlob {
  readonly text: string;
  constructor(parts: unknown[]) {
    this.text = parts.map(String).join("");
  }
}

/** A blob URL store, as `URL.createObjectURL` keeps one: what `importScripts` / `Worker` load. */
function blobStore() {
  const blobs = new Map<string, string>();
  let n = 0;
  return {
    blobs,
    URL: {
      createObjectURL: (b: FakeBlob) => {
        n += 1;
        const url = `blob:fake/${String(n)}`;
        blobs.set(url, b.text);
        return url;
      },
      revokeObjectURL: (url: string) => {
        blobs.delete(url);
      },
    },
  };
}

/**
 * Starts the real worker source in a fresh V8 context that stands in for a worker global scope
 * (with the network/IPC globals a worker might have, and `importScripts` of blob URLs). Returns
 * what it posted while starting and a way to send it the input message.
 */
function bootFakeWorker(
  script: string,
  onPost: (data: unknown) => void = () => undefined,
  /** A host failure to inject: the blob store or the script load throws this. */
  hostFails?: { at: "createObjectURL" | "importScripts"; error: () => unknown },
) {
  const posts: unknown[] = [];
  let onMessage: ((e: { data: unknown }) => void) | null = null;
  const store = blobStore();
  const scope: Record<string, unknown> = {
    fetch: () => "network!",
    XMLHttpRequest: () => "xhr!",
    WebSocket: () => "ws!",
    importScripts: (url: string) => {
      if (hostFails?.at === "importScripts") throw hostFails.error();
      // A blob that fails to compile throws its SyntaxError here, as a browser's does.
      runInContext(store.blobs.get(url) ?? "", context);
    },
    __TAURI_INTERNALS__: { invoke: () => "ipc!" },
    __TAURI__: {},
    performance,
    Blob: FakeBlob,
    URL:
      hostFails?.at === "createObjectURL"
        ? {
            ...store.URL,
            createObjectURL: () => {
              throw hostFails.error();
            },
          }
        : store.URL,
    postMessage: (data: unknown) => {
      posts.push(data);
      onPost(data);
    },
    addEventListener: (_type: string, fn: (e: { data: unknown }) => void) => {
      onMessage = fn;
    },
  };
  scope["self"] = scope;
  const context = createContext(scope);
  runInContext(workerSource(script, HIDDEN_GLOBALS), context);
  return {
    posts,
    send: (data: unknown) => {
      onMessage?.({ data });
    },
  };
}

/** Runs the real worker source in a fake worker scope and feeds it one input message. */
async function runInFakeWorker(script: string, input: unknown): Promise<SandboxReply> {
  return new Promise((resolve) => {
    const w = bootFakeWorker(script, (data) => {
      // The start-up handshake (the frame then sends the input) is not the reply.
      if (typeof data === "object" && data !== null && "ready" in data) return;
      resolve(data as SandboxReply);
    });
    w.send(input);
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

  // STUDY-BACKSTOP-FOLLOW-b: the prelude loads the script itself, so a compile error is an
  // exception it catches and reports, whatever the engine reports for a worker that fails to
  // compile (webkit2gtk: a plain Event, which the frame takes for a load failure).
  it("a script that fails to compile posts a load error with its SyntaxError, and never ready", () => {
    const w = bootFakeWorker("(");
    expect(w.posts).toEqual([{ loadError: expect.stringContaining("SyntaxError") as unknown }]);
  });

  it("the script cannot reach the prelude's saved importScripts", async () => {
    const reply = await runInFakeWorker(
      `customData.good.i = typeof __import + typeof importScripts;`,
      input(fakeCard(1)),
    );
    expect((reply as { customData: { good: { i: string } } }).customData.good.i).toBe(
      "undefinedundefined",
    );
  });

  // FOLLOW-b r1 Should 2: the prelude failing to load the script for a reason of the host's (the
  // network/CSP refusing the blob, the blob store failing) is not the script's error: the frame
  // tags it retry. Only a compile error or the script's own top-level throw is a load error.
  it.each<[string, NonNullable<Parameters<typeof bootFakeWorker>[2]>]>([
    [
      "importScripts refuses the blob (NetworkError)",
      {
        at: "importScripts",
        error: () => new DOMException("Failed to load 'blob:x'", "NetworkError"),
      },
    ],
    [
      "the blob URL can't be made",
      { at: "createObjectURL", error: () => new TypeError("blob store gone") },
    ],
  ])("a host load failure (%s) posts a host error, and never ready", (_name, hostFails) => {
    const w = bootFakeWorker("customData.good.x = 1;", undefined, hostFails);
    expect(w.posts).toEqual([{ hostError: expect.any(String) as unknown }]);
  });

  it("the script's own top-level throw stays its load error, whatever it is named", () => {
    const w = bootFakeWorker(`}; const e = new Error("mine"); e.name = "NetworkError"; throw e; {`);
    expect(w.posts).toEqual([{ loadError: "NetworkError: mine" }]);
  });

  it("a very long load error is cut to 500 characters", () => {
    const w = bootFakeWorker(`}; throw new Error("${"x".repeat(2000)}"); {`);
    const [post] = w.posts as { loadError: string }[];
    expect(post?.loadError.length).toBeLessThanOrEqual(501);
    expect(post?.loadError.startsWith("Error: xxx")).toBe(true);
  });

  // FLAKE-CUSTOM-SCRIPT-WEBKIT (e): the prelude times the script itself, so the frame can hold it
  // to its limit even when the reply is handled late.
  it("reports the script's own run time as a number with an ok reply", async () => {
    const reply = await runInFakeWorker("customData.good.x = 1;", input(fakeCard(1)));
    expect(reply).toMatchObject({ ok: true, ms: expect.any(Number) as unknown });
    expect((reply as unknown as { ms: number }).ms).toBeGreaterThanOrEqual(0);
  });

  it("a script that compiles posts ready once, and nothing else before its input", () => {
    expect(bootFakeWorker("customData.good.x = 1;").posts).toEqual([{ ready: true }]);
  });

  it("the sandbox document is opaque-origin ready and blocks connections", () => {
    expect(SANDBOX_CSP).toContain("connect-src 'none'");
    expect(SANDBOX_CSP).toContain("default-src 'none'");
    // connect-src doesn't cover WebRTC (SEC-CUSTOM-SCRIPT-WEBRTC).
    expect(SANDBOX_CSP.split("; ")).toContain("webrtc 'block'");
    expect(sandboxDocument()).toContain(SANDBOX_CSP);
  });

  // SCRIPT-SANDBOX-CSP: a Rust test pins the header the app sends to the same file.
  it("the response header is the document's own policy plus the sandbox", () => {
    expect(SANDBOX_RESPONSE_CSP).toBe(`${SANDBOX_CSP}; sandbox allow-scripts`);
    expect(sandboxCspFixture.trimEnd()).toBe(SANDBOX_RESPONSE_CSP);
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
    terminated: boolean;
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
        terminated = false;
        postMessage = () => undefined;
        terminate = () => {
          this.terminated = true;
        };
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
    // The timeout lands one task turn (the expiry hop) after the limit: FLAKE-CUSTOM-SCRIPT-WEBKIT.
    ["the worker never starts", () => vi.advanceTimersByTimeAsync(1001).then(() => undefined)],
    [
      "the run times out",
      async (f) => {
        f.worker().onmessage?.({ data: { ready: true } });
        await vi.advanceTimersByTimeAsync(101);
      },
    ],
    // A failed fetch of the worker script fires a plain Event (no message): not the script's fault.
    ["the worker fails to load", (f) => f.worker().onerror?.({ preventDefault: () => undefined })],
    // FOLLOW-b r1 Should 2: the prelude could not load the script for a host reason.
    [
      "the prelude reports a host load failure",
      (f) => f.worker().onmessage?.({ data: { hostError: "NetworkError: refused" } }),
    ],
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
    // STUDY-BACKSTOP-FOLLOW-b: the prelude caught the script's compile error and reported it.
    [
      "the prelude reports the script's load error",
      (w) => w.onmessage?.({ data: { loadError: "SyntaxError: Unexpected end of input" } }),
      { ok: false, error: "SyntaxError: Unexpected end of input" },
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
      { ok: true, states: { a: 1 }, customData: { b: 2 }, ms: 1, retry: true, extra: 3 },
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

  // FLAKE-CUSTOM-SCRIPT-WEBKIT: WebKit runs an overdue timer before a worker reply that is already
  // queued, so a main-thread stall in the frame (it shares the app's main thread there) turned a
  // valid 1 ms script into "timeout". The frame now takes one more task turn when a timer runs
  // out, and holds the script to the time the prelude measured inside the worker.
  describe("time limits", () => {
    const ok = (ms: number) => ({ data: { ok: true, states: {}, customData: {}, ms } });

    function withFakeTimers(fn: () => void) {
      vi.useFakeTimers();
      try {
        fn();
      } finally {
        vi.useRealTimers();
      }
    }

    it("(a) a reply already queued when the run timer comes due is still accepted", () => {
      withFakeTimers(() => {
        const f = frame();
        f.worker().onmessage?.({ data: { ready: true } });
        vi.advanceTimersByTime(100); // the overdue timer fires first, as WebKit does
        f.worker().onmessage?.(ok(1)); // then the reply that was already waiting
        vi.advanceTimersByTime(10);
        expect(f.reply()).toEqual({ ok: true, states: {}, customData: {} });
      });
    });

    it("(b) an ok reply from a script that ran past its limit is a timeout", () => {
      const f = frame();
      f.worker().onmessage?.({ data: { ready: true } });
      f.worker().onmessage?.(ok(150));
      expect(f.reply()).toEqual({ ok: false, error: "timeout", retry: true });
    });

    it("(c) an endless script is still cut off: timeout, retry, worker terminated", () => {
      withFakeTimers(() => {
        const f = frame();
        f.worker().onmessage?.({ data: { ready: true } });
        vi.advanceTimersByTime(101);
        expect(f.reply()).toEqual({ ok: false, error: "timeout", retry: true });
        expect(f.worker().terminated).toBe(true);
      });
    });

    it("(d) a ready already queued when the boot timer comes due still starts the run", () => {
      withFakeTimers(() => {
        const f = frame();
        vi.advanceTimersByTime(1000); // the overdue boot timer fires first
        f.worker().onmessage?.({ data: { ready: true } }); // then the ready that was waiting
        f.worker().onmessage?.(ok(1));
        vi.advanceTimersByTime(10);
        expect(f.reply()).toEqual({ ok: true, states: {}, customData: {} });
      });
    });
  });
});

/**
 * MODEL TEST (STUDY-BACKSTOP-FOLLOW-b): webkit2gtk, the Linux app's webview, reports a dedicated
 * worker whose script fails to compile as a plain `error` Event, without the ErrorEvent message
 * Chromium gives. The frame reads a plain Event as "the worker script failed to load" and tags it
 * retry (sandbox-source.ts `worker.onerror`), so before this step a script with a syntax error
 * was retried on every showing, never reported as its own error.
 *
 * The real frame script runs in node:vm with a Worker double that runs the real worker source in
 * its own vm context and behaves like webkit2gtk: a compile error of the worker's own source
 * fires a plain Event; anything else posts as usual. It models the engine, not the code under
 * test; a real WebKit run is the e2e "a script that fails to compile reports SyntaxError" in the
 * `webkit` Playwright project, and webkit2gtk itself is a manual check (report).
 */
describe("sandbox frame on a WebKit-like engine (model)", () => {
  async function runFrame(script: string): Promise<unknown> {
    const html = sandboxDocument();
    const frameScript = html.slice(html.indexOf("<script>") + 8, html.lastIndexOf("</script>"));
    const store = blobStore();
    const replies: { type: string; reply?: unknown }[] = [];
    let listener: ((e: unknown) => void) | null = null;
    const parent = { postMessage: (m: { type: string }) => replies.push(m) };

    class WebKitLikeWorker {
      onmessage: ((m: { data: unknown }) => void) | null = null;
      onerror: ((e: { message?: string; preventDefault(): void }) => void) | null = null;
      onmessageerror: (() => void) | null = null;
      private inbox: ((e: { data: unknown }) => void) | null = null;
      private dead = false;
      constructor(url: string) {
        const scope: Record<string, unknown> = {
          performance,
          Blob: FakeBlob,
          URL: store.URL,
          importScripts: (u: string) => {
            runInContext(store.blobs.get(u) ?? "", context);
          },
          postMessage: (data: unknown) => {
            setTimeout(() => {
              if (!this.dead) this.onmessage?.({ data: structuredClone(data) });
            });
          },
          addEventListener: (_t: string, fn: (e: { data: unknown }) => void) => {
            this.inbox = fn;
          },
        };
        scope["self"] = scope;
        const context = createContext(scope);
        try {
          runInContext(store.blobs.get(url) ?? "", context);
        } catch (e) {
          const compile = (e as { name?: unknown } | null)?.name === "SyntaxError";
          setTimeout(() => {
            // webkit2gtk: no message for a compile error; an uncaught throw is an ErrorEvent.
            this.onerror?.(
              compile
                ? { preventDefault: () => undefined }
                : { message: String(e), preventDefault: () => undefined },
            );
          });
        }
      }
      postMessage(data: unknown) {
        setTimeout(() => this.inbox?.({ data: structuredClone(data) }));
      }
      terminate() {
        this.dead = true;
      }
    }

    runInNewContext(frameScript, {
      parent,
      addEventListener: (_t: string, fn: (e: unknown) => void) => {
        listener = fn;
      },
      setTimeout,
      clearTimeout,
      Blob: FakeBlob,
      URL: store.URL,
      Worker: WebKitLikeWorker,
    });
    const run = listener as ((e: unknown) => void) | null;
    run?.({
      source: parent,
      data: { type: "jade-sched-run", id: 1, script, input: INPUT_FOR_FRAME, timeoutMs: 100 },
    });
    await vi.waitFor(
      () => {
        if (!replies.some((m) => m.type === "jade-sched-result")) throw new Error("no reply yet");
      },
      { timeout: 2000 },
    );
    return replies.find((m) => m.type === "jade-sched-result")?.reply;
  }

  const INPUT_FOR_FRAME = input(fakeCard(1));

  it("a script that fails to compile is reported as its SyntaxError, not tagged retry", async () => {
    expect(await runFrame("(")).toEqual({
      ok: false,
      error: expect.stringContaining("SyntaxError") as unknown,
    });
  });

  it("a valid script still runs (guard)", async () => {
    expect(await runFrame("customData.good.k = 1;")).toMatchObject({
      ok: true,
      customData: { good: { k: 1 } },
    });
  });
});

describe("iframe sandbox host (createIframeSandbox)", () => {
  // SCRIPT-SANDBOX-CSP: a srcdoc frame inherits the app's CSP, which refuses its inline script.
  it("loads the sandbox from its own URL, never as srcdoc", () => {
    const sb = createIframeSandbox(document);
    onTestFinished(() => {
      sb.reset();
    });
    void sb.ready?.();
    const iframe = [...document.querySelectorAll("iframe")].at(-1);
    expect(iframe?.getAttribute("src")).toBe("/script-sandbox.html");
    // The path vite.config.ts writes and serves the page under.
    expect(SANDBOX_PATH).toBe("/script-sandbox.html");
    expect(iframe?.hasAttribute("srcdoc")).toBe(false);
    expect(iframe?.getAttribute("sandbox")).toBe("allow-scripts");
  });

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

  // STUDY-BACKSTOP-FOLLOW-b: input that can't be cloned into the frame fails the same way every
  // time for these states, so it is the card's failure (cached), not a retry on every showing.
  it("a run whose input can't be sent to the frame (DataCloneError) is not tagged retry", async () => {
    const sb = createIframeSandbox(document);
    onTestFinished(() => {
      sb.reset();
    });
    const pending = sb.run("x", input(fakeCard(1)), 100);
    const win = [...document.querySelectorAll("iframe")].at(-1)?.contentWindow;
    if (!win) throw new Error("no frame");
    vi.spyOn(win, "postMessage").mockImplementation(() => {
      throw new DOMException("could not be cloned", "DataCloneError");
    });
    window.dispatchEvent(
      new MessageEvent("message", { data: { type: "jade-sched-ready" }, source: win }),
    );
    expect(await pending).toEqual({ ok: false, error: "DataCloneError: could not be cloned" });
  });

  // FOLLOW-b r1 Should 3: only a DataCloneError is the card's own failure; any other synchronous
  // throw (the frame went away mid-send, a host bug) is the host's, worth another try.
  it.each([
    ["a TypeError", () => new TypeError("contentWindow is gone")],
    ["another DOMException", () => new DOMException("detached", "InvalidStateError")],
  ])("a postMessage that throws %s is tagged retry", async (_name, make) => {
    const sb = createIframeSandbox(document);
    onTestFinished(() => {
      sb.reset();
    });
    const pending = sb.run("x", input(fakeCard(1)), 100);
    const win = [...document.querySelectorAll("iframe")].at(-1)?.contentWindow;
    if (!win) throw new Error("no frame");
    vi.spyOn(win, "postMessage").mockImplementation(() => {
      throw make();
    });
    window.dispatchEvent(
      new MessageEvent("message", { data: { type: "jade-sched-ready" }, source: win }),
    );
    expect(await pending).toMatchObject({ ok: false, retry: true });
  });

  it("a reset run is worth retrying", async () => {
    const t = await host();
    t.sb.reset();
    expect(await t.pending).toEqual({ ok: false, error: "reset", retry: true });
  });
});

// CUSTOM-SCRIPT-WATCHDOG-BOOT: the host watchdog (script limit + grace, 1600 ms) counted a cold
// frame's load as well, so a slow frame load under sustained load reset the frame and fell back
// on every showing. The frame load now has its own cap; the watchdog starts once the frame is
// ready and still cuts off a run the frame never answers 1600 ms after it is sent.
describe("host watchdog and frame load (CUSTOM-SCRIPT-WATCHDOG-BOOT)", () => {
  function setup() {
    vi.useFakeTimers();
    const sb = createIframeSandbox(document);
    onTestFinished(() => {
      sb.reset();
      vi.useRealTimers();
    });
    const scheduler = new CustomScheduler("x", sb, { warn: vi.fn() });
    const start = () => {
      const q = fakeCard(1);
      const attempt = scheduler.attempt(q, "Spanish");
      const outcome = attempt.then(
        (value) => ({ settled: "resolved" as const, value, error: undefined }),
        (error: unknown) => ({ settled: "rejected" as const, value: undefined, error }),
      );
      return { q, outcome };
    };
    const iframe = () => [...document.querySelectorAll("iframe")].at(-1) ?? null;
    return { sb, start, iframe };
  }
  const post = (win: Window | null | undefined, data: unknown) => {
    window.dispatchEvent(new MessageEvent("message", { data, source: win ?? null }));
  };
  const flush = async () => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  };

  it("reveals bug: a cold frame that loads after 1700 ms still runs the script", async () => {
    const t = setup();
    const { q, outcome } = t.start();
    const frame = t.iframe();
    const win = frame?.contentWindow;
    await vi.advanceTimersByTimeAsync(1700);
    post(win, { type: "jade-sched-ready" });
    await flush();
    const echo = input(q);
    post(win, {
      type: "jade-sched-result",
      id: 1,
      reply: { ok: true, states: echo.states, customData: echo.customData, ms: 1 },
    });
    const result = await outcome;
    expect(result.settled).toBe("resolved");
    expect(result.value).not.toBeNull();
    expect(frame?.isConnected).toBe(true);
  });

  it("guard: a frame that never loads is reset after the frame-load cap and retried", async () => {
    const t = setup();
    const { outcome } = t.start();
    const frame = t.iframe();
    // FRAME_LOAD_TIMEOUT_MS in runner.ts (5000 ms, the same as LOAD_TIMEOUT_MS).
    await vi.advanceTimersByTimeAsync(5000);
    const result = await outcome;
    expect(result.settled).toBe("rejected");
    expect(String(result.error)).toContain("timeout");
    expect(frame?.isConnected).toBe(false);
  });

  it("guard (security): a ready frame that never answers is cut off 1600 ms after the run", async () => {
    const t = setup();
    const { outcome } = t.start();
    const frame = t.iframe();
    post(frame?.contentWindow, { type: "jade-sched-ready" });
    await flush();
    await vi.advanceTimersByTimeAsync(1599);
    expect(frame?.isConnected).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    const result = await outcome;
    expect(result.settled).toBe("rejected");
    expect(String(result.error)).toContain("timeout");
    expect(frame?.isConnected).toBe(false);
  });

  it("guard: a reset settles every attempt still waiting for the frame at once", async () => {
    const t = setup();
    const a = t.start();
    const b = t.start();
    await flush();
    t.sb.reset();
    let settled = 0;
    void a.outcome.then(() => (settled += 1));
    void b.outcome.then(() => (settled += 1));
    await flush();
    expect(settled).toBe(2);
    for (const r of [await a.outcome, await b.outcome]) {
      expect(r.settled).toBe("rejected");
      expect(String(r.error)).toContain("reset");
    }
  });
});
