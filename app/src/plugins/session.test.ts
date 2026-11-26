import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { HOOK_PERMISSIONS, METHOD_PERMISSIONS, PERMISSIONS, type Permission } from "./capabilities";
import { MAX_MESSAGE_BYTES, parsePluginMessage } from "./protocol";
import { type MethodHandlers, PluginSession } from "./session";
import type { HostToPlugin } from "./protocol";

const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(perms: Permission[], handlers: MethodHandlers = {}, extra = {}) {
  const sent: HostToPlugin[] = [];
  const onDisable = vi.fn();
  const session = new PluginSession({
    pluginId: "demo.plugin",
    permissions: new Set(perms),
    handlers,
    send: (m) => sent.push(m),
    onDisable,
    ...extra,
  });
  return { session, sent, onDisable };
}
const call = (id: number, method: string, params: unknown = {}) => ({
  v: 1,
  type: "call",
  id,
  method,
  params,
});

describe("PluginSession capability checks (P14.01)", () => {
  it("denies a mutation without the permission and never invokes the handler", async () => {
    const addTags = vi.fn(() => Promise.resolve(null));
    const setField = vi.fn(() => Promise.resolve(null));
    const { session, sent } = setup(["search:read"], {
      "note.addTags": addTags,
      "note.setField": setField,
    });
    session.receive(call(1, "note.addTags", { noteIds: [1], tags: ["x"] }));
    session.receive(call(2, "note.setField", { noteId: 1, field: "Front", value: "x" }));
    await flush();
    expect(addTags).not.toHaveBeenCalled();
    expect(setField).not.toHaveBeenCalled();
    expect(sent).toEqual([
      { v: 1, type: "result", id: 1, ok: false, error: "permission denied: tags:write" },
      { v: 1, type: "result", id: 2, ok: false, error: "permission denied: notes:write" },
    ]);
  });

  it("allows exactly what is approved", async () => {
    const addTags = vi.fn(() => Promise.resolve("done"));
    const { session, sent } = setup(["tags:write"], { "note.addTags": addTags });
    session.receive(call(1, "note.addTags", { noteIds: [1], tags: ["x"] }));
    await flush();
    expect(addTags).toHaveBeenCalledWith({ noteIds: [1], tags: ["x"] });
    expect(sent[0]).toEqual({ v: 1, type: "result", id: 1, ok: true, value: "done" });
  });

  it("a plugin cannot name IPC commands, Tauri plugins or prototype members", async () => {
    const { session, sent } = setup([...PERMISSIONS], {});
    for (const [i, m] of [
      "plugin:fs|read_file",
      "invoke",
      "core.invoke",
      "__proto__",
      "constructor",
      "toString",
      "note.get ",
    ].entries()) {
      session.receive(call(i + 1, m));
    }
    await flush();
    // Malformed names are dropped (strikes); well-formed unknown names get an error reply.
    for (const r of sent) expect(r).toMatchObject({ ok: false });
    expect(sent.length).toBeGreaterThan(0);
  });

  it("an approved method without a host handler is unavailable, not an error path to IPC", async () => {
    const { session, sent } = setup(["cards:read"], {});
    session.receive(call(1, "card.get", { id: 1 }));
    await flush();
    expect(sent[0]).toMatchObject({ ok: false, error: "card.get is not available" });
  });

  it("requires the hook's permission to register", async () => {
    const { session, sent } = setup([]);
    session.receive({ v: 1, type: "hook:register", hook: "reviewer.didShowQuestion" });
    await expect(session.dispatch("reviewer.didShowQuestion", {})).resolves.toBeUndefined();
    expect(sent).toHaveLength(0);

    const ok = setup(["reviewer:hooks"]);
    ok.session.receive({ v: 1, type: "hook:register", hook: "reviewer.didShowQuestion" });
    const p = ok.session.dispatch("reviewer.didShowQuestion", { cardId: 1 });
    expect(ok.sent[0]).toMatchObject({ type: "hook", hook: "reviewer.didShowQuestion" });
    ok.session.receive({ v: 1, type: "hook:result", id: 1, ok: true, value: "hi" });
    await expect(p).resolves.toBe("hi");
  });
});

describe("PluginSession crash isolation", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("disables a plugin whose hooks keep throwing, then ignores it", async () => {
    const { session, sent, onDisable } = setup(["reviewer:hooks"]);
    session.receive({ v: 1, type: "hook:register", hook: "reviewer.didShowAnswer" });
    for (let i = 1; i <= 3; i++) {
      const p = session.dispatch("reviewer.didShowAnswer", {});
      session.receive({ v: 1, type: "hook:result", id: i, ok: false, error: "boom" });
      await p;
    }
    expect(onDisable).toHaveBeenCalledTimes(1);
    expect(onDisable.mock.calls[0]?.[0]).toContain("demo.plugin");
    const before = sent.length;
    await session.dispatch("reviewer.didShowAnswer", {});
    session.receive(call(9, "search.notes"));
    expect(sent.length).toBe(before);
  });

  it("times out a hung hook so the reviewer is never blocked", async () => {
    const { session, onDisable } = setup(
      ["reviewer:hooks"],
      {},
      { hookTimeoutMs: 100, maxStrikes: 1 },
    );
    session.receive({ v: 1, type: "hook:register", hook: "reviewer.willAnswer" });
    const p = session.dispatch("reviewer.willAnswer", {});
    vi.advanceTimersByTime(150);
    await expect(p).resolves.toBeUndefined();
    expect(onDisable).toHaveBeenCalled();
  });

  it("rate-limits floods and disables the flooder", async () => {
    const { session, onDisable } = setup(
      ["search:read"],
      { "search.notes": () => Promise.resolve([]) },
      {
        maxCallsPerSecond: 5,
        now: () => 1000,
      },
    );
    for (let i = 0; i < 12; i++) session.receive(call(i, "search.notes"));
    await vi.advanceTimersByTimeAsync(0);
    expect(onDisable).toHaveBeenCalled();
  });

  it("strikes malformed messages", () => {
    const { session, onDisable } = setup([]);
    for (const junk of [null, 1, "x", { v: 2 }, { v: 1, type: "nope" }]) session.receive(junk);
    expect(onDisable).toHaveBeenCalledTimes(1);
  });
});

describe("plugin message protocol", () => {
  it("accepts well-formed messages and drops the rest", () => {
    expect(parsePluginMessage({ v: 1, type: "hello" })).toEqual({ v: 1, type: "hello" });
    expect(parsePluginMessage({ v: 1, type: "call", id: -1, method: "a.b" })).toBeNull();
    expect(parsePluginMessage({ v: 1, type: "call", id: 1.5, method: "a.b" })).toBeNull();
    expect(parsePluginMessage({ v: 1, type: "call", id: 1, method: "a|b" })).toBeNull();
    expect(parsePluginMessage({ v: 1, type: "call", id: 1, method: "x".repeat(65) })).toBeNull();
    expect(parsePluginMessage({ v: 1, type: "hook:result", id: 1, ok: "yes" })).toBeNull();
    expect(parsePluginMessage([])).toBeNull();
  });

  it("drops oversized messages", () => {
    const big = { v: 1, type: "call", id: 1, method: "a.b", params: "x".repeat(MAX_MESSAGE_BYTES) };
    expect(parsePluginMessage(big)).toBeNull();
  });

  it("drops messages JSON cannot serialise (cycles)", () => {
    const params: Record<string, unknown> = {};
    params["self"] = params;
    expect(parsePluginMessage({ v: 1, type: "call", id: 1, method: "a.b", params })).toBeNull();
  });
});

describe("capability table", () => {
  it("only references declared permissions", () => {
    for (const p of [...Object.values(METHOD_PERMISSIONS), ...Object.values(HOOK_PERMISSIONS)]) {
      expect(PERMISSIONS).toContain(p);
    }
  });

  it("matches the Rust Permission enum exactly", () => {
    const rust = readFileSync("src-tauri/src/protocols/plugin_manifest.rs", "utf8");
    const names = [...rust.matchAll(/#\[serde\(rename = "([a-z]+:[a-z]+)"\)\]/g)].map((m) => m[1]);
    expect(names.sort()).toEqual([...PERMISSIONS].sort());
  });
});

describe("plugin SDK (runs inside the frame)", () => {
  function run() {
    const posted: unknown[] = [];
    const listeners: ((e: unknown) => void)[] = [];
    const parent = { postMessage: (m: unknown) => posted.push(m) };
    const sandbox: Record<string, unknown> = {
      parent,
      addEventListener: (_: string, fn: (e: unknown) => void) => listeners.push(fn),
      Promise,
      Error,
      String,
      Map,
      Object,
    };
    sandbox["globalThis"] = sandbox;
    const ctx = createContext(sandbox);
    runInContext(readFileSync("src-tauri/src/protocols/plugin_sdk.js", "utf8"), ctx);
    return { posted, listeners, parent, ctx, sandbox };
  }

  it("exposes only a frozen `athena` and talks to the parent via messages", async () => {
    const { posted, listeners, parent, sandbox } = run();
    expect(posted[0]).toEqual({ v: 1, type: "hello" });
    const athena = sandbox["athena"] as {
      call(m: string, p: unknown): Promise<unknown>;
      on: unknown;
    };
    expect(Object.isFrozen(athena)).toBe(true);
    const p = athena.call("search.notes", { query: "x" });
    expect(posted[1]).toMatchObject({ type: "call", id: 1, method: "search.notes" });
    // Replies from anything but the parent are ignored.
    listeners[0]?.({ source: {}, data: { v: 1, type: "result", id: 1, ok: true, value: "evil" } });
    listeners[0]?.({
      source: parent,
      data: { v: 1, type: "result", id: 1, ok: true, value: "good" },
    });
    await expect(p).resolves.toBe("good");
  });

  it("has no handle on Tauri IPC", () => {
    const { sandbox } = run();
    expect("__TAURI_INTERNALS__" in sandbox).toBe(false);
    expect("__TAURI__" in sandbox).toBe(false);
    expect("fetch" in sandbox).toBe(false);
  });
});
