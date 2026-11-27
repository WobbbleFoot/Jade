/**
 * Host-side session of one sandboxed plugin (P14.01, docs/PLUGINS.md). Transport-agnostic: the
 * iframe wiring (`PluginFrame`) hands messages in and receives messages to send, so every
 * security property here is unit-testable without a DOM.
 *
 * Guarantees: a call without the approved permission never reaches a handler; hook registration
 * needs the hook's permission; calls are rate-limited; a plugin that errors, times out or floods
 * is disabled after `maxStrikes` (crash isolation) and then ignored entirely.
 */
import {
  HOOK_PERMISSIONS,
  METHOD_PERMISSIONS,
  type HookName,
  type MethodName,
  type Permission,
  isHook,
  isMethod,
} from "./capabilities";
import { type HostToPlugin, parsePluginMessage } from "./protocol";

/** Host implementations of the API. They run normal, undoable ops (docs/PLUGINS.md §4). */
export type MethodHandlers = Partial<Record<MethodName, (params: unknown) => Promise<unknown>>>;

export interface SessionOptions {
  pluginId: string;
  /** Permissions the user approved (never the ones merely declared). */
  permissions: ReadonlySet<Permission>;
  handlers: MethodHandlers;
  send: (message: HostToPlugin) => void;
  /** Called once when the plugin is disabled for misbehaving. */
  onDisable: (reason: string) => void;
  hookTimeoutMs?: number;
  maxStrikes?: number;
  /** Calls allowed per rolling second. */
  maxCallsPerSecond?: number;
  now?: () => number;
}

interface PendingHook {
  resolve: (value: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class PluginSession {
  private readonly registered = new Set<HookName>();
  private readonly pending = new Map<number, PendingHook>();
  private readonly callTimes: number[] = [];
  private strikes = 0;
  private nextHookId = 1;
  private disabled = false;
  private readonly opts: Required<Omit<SessionOptions, "send" | "onDisable" | "handlers">> &
    Pick<SessionOptions, "send" | "onDisable" | "handlers">;

  constructor(options: SessionOptions) {
    this.opts = {
      hookTimeoutMs: 2000,
      maxStrikes: 3,
      maxCallsPerSecond: 50,
      now: () => Date.now(),
      ...options,
    };
  }

  get isDisabled(): boolean {
    return this.disabled;
  }

  /** Handles an untrusted message from the plugin frame (source already checked by the caller). */
  receive(raw: unknown): void {
    if (this.disabled) return;
    const msg = parsePluginMessage(raw);
    if (!msg) {
      this.strike("sent a malformed message");
      return;
    }
    switch (msg.type) {
      case "hello":
        return;
      case "call":
        void this.handleCall(msg.id, msg.method, msg.params);
        return;
      case "hook:register":
        if (isHook(msg.hook) && this.opts.permissions.has(HOOK_PERMISSIONS[msg.hook])) {
          this.registered.add(msg.hook);
        }
        return;
      case "hook:result": {
        const p = this.pending.get(msg.id);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(msg.id);
        if (msg.ok) {
          p.resolve(msg.value);
        } else {
          p.resolve(undefined);
          this.strike(`hook failed: ${msg.error}`);
        }
        return;
      }
    }
  }

  /** Runs `hook` in the plugin. Resolves `undefined` if not registered, disabled or failed. */
  dispatch(hook: HookName, payload: unknown): Promise<unknown> {
    if (this.disabled || !this.registered.has(hook)) return Promise.resolve(undefined);
    const id = this.nextHookId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(undefined);
        this.strike(`hook ${hook} timed out`);
      }, this.opts.hookTimeoutMs);
      this.pending.set(id, { resolve, timer });
      this.opts.send({ v: 1, type: "hook", id, hook, payload });
    });
  }

  /** Stops the session (plugin disabled/uninstalled/frame unmounted). */
  dispose(): void {
    this.disabled = true;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.resolve(undefined);
    }
    this.pending.clear();
  }

  private async handleCall(id: number, method: string, params: unknown): Promise<void> {
    const reply = (m: { ok: true; value: unknown } | { ok: false; error: string }) => {
      if (!this.disabled) this.opts.send({ v: 1, type: "result", id, ...m });
    };
    const now = this.opts.now();
    while (this.callTimes.length > 0 && now - (this.callTimes[0] ?? now) >= 1000) {
      this.callTimes.shift();
    }
    this.callTimes.push(now);
    if (this.callTimes.length > this.opts.maxCallsPerSecond) {
      reply({ ok: false, error: "rate limited" });
      this.strike("exceeded the call rate limit");
      return;
    }
    if (!isMethod(method)) {
      reply({ ok: false, error: `unknown method ${method}` });
      return;
    }
    const needed = METHOD_PERMISSIONS[method];
    if (!this.opts.permissions.has(needed)) {
      reply({ ok: false, error: `permission denied: ${needed}` });
      return;
    }
    const handler = this.opts.handlers[method];
    if (!handler) {
      reply({ ok: false, error: `${method} is not available` });
      return;
    }
    try {
      reply({ ok: true, value: await handler(params) });
    } catch (e) {
      reply({ ok: false, error: e instanceof Error ? e.message : "failed" });
    }
  }

  private strike(reason: string): void {
    if (this.disabled) return;
    this.strikes += 1;
    if (this.strikes >= this.opts.maxStrikes) {
      this.dispose();
      this.opts.onDisable(`${this.opts.pluginId} ${reason}`);
    }
  }
}
