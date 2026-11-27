import { describe, expect, it, vi } from "vitest";
import type { Permission } from "./capabilities";
import { PluginHost } from "./host";
import type { HostToPlugin } from "./protocol";
import { PluginSession } from "./session";

function plugin(host: PluginHost, id: string, perms: Permission[]) {
  const sent: HostToPlugin[] = [];
  const session = new PluginSession({
    pluginId: id,
    permissions: new Set(perms),
    handlers: {},
    send: (m) => sent.push(m),
    onDisable: vi.fn(),
  });
  const sink = host.register(id, id, session);
  const register = (hook: string) => {
    session.receive({ v: 1, type: "hook:register", hook });
  };
  /** Answers every hook the host sends with `value`. */
  const answer = (value: unknown) => {
    const orig = session.dispatch.bind(session);
    session.dispatch = (hook, payload) => {
      const p = orig(hook, payload);
      const last = sent[sent.length - 1];
      if (last?.type === "hook") {
        session.receive({ v: 1, type: "hook:result", id: last.id, ok: true, value });
      }
      return p;
    };
  };
  return { session, sink, sent, register, answer };
}

describe("PluginHost hook points (P14.01b)", () => {
  it("dispatches reviewer hooks only to plugins that registered them with permission", async () => {
    const host = new PluginHost();
    const a = plugin(host, "a.plugin", ["reviewer:hooks"]);
    const b = plugin(host, "b.plugin", ["search:read"]);
    a.register("reviewer.didShowQuestion");
    b.register("reviewer.didShowQuestion"); // no permission: ignored
    a.answer(undefined);
    await host.dispatchAll("reviewer.didShowQuestion", { cardId: 5 });
    expect(a.sent).toContainEqual(
      expect.objectContaining({
        type: "hook",
        hook: "reviewer.didShowQuestion",
        payload: { cardId: 5 },
      }),
    );
    expect(b.sent).toEqual([]);
  });

  it("willAnswer is observe-only: the plugin's return value is dropped (A-P11.04)", async () => {
    const host = new PluginHost();
    const a = plugin(host, "a.plugin", ["reviewer:hooks"]);
    a.register("reviewer.willAnswer");
    a.answer({ ease: 4, cancel: true });
    await expect(
      host.dispatchAll("reviewer.willAnswer", { cardId: 1, ease: 1 }),
    ).resolves.toBeUndefined();
  });

  it("a hanging plugin cannot stall the caller beyond the hook timeout and gets disabled", async () => {
    vi.useFakeTimers();
    const host = new PluginHost();
    const sent: HostToPlugin[] = [];
    const onDisable = vi.fn();
    const session = new PluginSession({
      pluginId: "slow.plugin",
      permissions: new Set<Permission>(["reviewer:hooks"]),
      handlers: {},
      send: (m) => sent.push(m),
      onDisable,
      hookTimeoutMs: 100,
      maxStrikes: 2,
    });
    host.register("slow.plugin", "Slow", session);
    session.receive({ v: 1, type: "hook:register", hook: "reviewer.didShowAnswer" });
    const run = async () => {
      const p = host.dispatchAll("reviewer.didShowAnswer", { cardId: 1 });
      await vi.advanceTimersByTimeAsync(150);
      await p;
    };
    await run();
    await run();
    expect(onDisable).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it("stores toolbar/menu contributions as data and removes them on unregister", () => {
    const host = new PluginHost();
    const a = plugin(host, "a.plugin", ["editor:toolbar", "decklist:menu"]);
    a.sink.setToolbarButtons([{ id: "go", label: "Go" }]);
    a.sink.setDeckMenuItems([{ id: "ex", label: "Export" }]);
    expect(host.toolbarButtons()).toEqual([{ pluginId: "a.plugin", id: "go", label: "Go" }]);
    expect(host.deckMenuItems()).toEqual([{ pluginId: "a.plugin", id: "ex", label: "Export" }]);
    host.unregister("a.plugin");
    expect(host.toolbarButtons()).toEqual([]);
    expect(host.deckMenuItems()).toEqual([]);
    // A stale sink cannot bring contributions back.
    a.sink.setToolbarButtons([{ id: "zombie", label: "Zombie" }]);
    expect(host.toolbarButtons()).toEqual([]);
  });

  it("a click is delivered only for an item the plugin really contributed", async () => {
    const host = new PluginHost();
    const a = plugin(host, "a.plugin", ["editor:toolbar", "decklist:menu"]);
    a.register("editor.toolbarClick");
    a.register("deckList.menuClick");
    a.answer(null);
    a.sink.setToolbarButtons([{ id: "go", label: "Go" }]);
    a.sink.setDeckMenuItems([{ id: "ex", label: "Export" }]);
    await host.click("toolbar", "a.plugin", "ghost", { noteId: 1 });
    await host.click("toolbar", "nobody", "go", { noteId: 1 });
    expect(a.sent.filter((m) => m.type === "hook")).toEqual([]);
    await host.click("toolbar", "a.plugin", "go", { noteId: 4 });
    await host.click("deck", "a.plugin", "ex", { deckId: 9 });
    expect(a.sent).toContainEqual(
      expect.objectContaining({
        hook: "editor.toolbarClick",
        payload: { itemId: "go", noteId: 4 },
      }),
    );
    expect(a.sent).toContainEqual(
      expect.objectContaining({ hook: "deckList.menuClick", payload: { itemId: "ex", deckId: 9 } }),
    );
  });

  it("collects card-frame injections from all plugins and notifies subscribers", () => {
    const host = new PluginHost();
    const listener = vi.fn();
    host.subscribe(listener);
    const a = plugin(host, "a.plugin", ["cardframe:css"]);
    const b = plugin(host, "b.plugin", ["cardframe:js"]);
    a.sink.setCardCss("b{color:red}");
    b.sink.setCardJs("1+1");
    expect(host.cardFrameInjections()).toEqual({ css: ["b{color:red}"], js: ["1+1"] });
    expect(listener).toHaveBeenCalled();
    const v = host.getVersion();
    host.unregister("a.plugin");
    expect(host.getVersion()).toBeGreaterThan(v);
    expect(host.cardFrameInjections().css).toEqual([]);
  });
});
