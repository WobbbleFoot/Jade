/**
 * Installs the mock backend (`VITE_IPC=mock`): base handlers + feature scenarios over one store.
 * Dataset via `?dataset=empty|typical` (default typical); latency via `?latency=<ms>`;
 * links queued before launch via `?deepLink=<url>` (repeatable; DEEPLINK-WIRE).
 */
import { emit } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { mockWindows } from "@tauri-apps/api/mocks";
import { currentWindowKind, windowLabel } from "../../platform";
import {
  type MockCommandHandlers,
  mockCommands,
  type OpChangesEvent,
  type OpOutput,
} from "../bindings";
import { baseHandlers, createStore, type MockStore } from "./base";
import type { DatasetName } from "./fixtures";
import { scenarios } from "./scenarios";

export function buildMockHandlers(dataset: DatasetName = "typical"): {
  store: MockStore;
  handlers: MockCommandHandlers;
} {
  const store = createStore(dataset);
  let handlers = baseHandlers(store);
  for (const scenario of scenarios) {
    handlers = { ...handlers, ...scenario(store) };
  }
  return { store, handlers };
}

/** The window this page stands for: the mocked one's label, else the page's `?window=`. */
function pageWindow(): string {
  try {
    return getCurrentWebviewWindow().label;
  } catch {
    return windowLabel(currentWindowKind());
  }
}

/** An op's result with something changed (the rule of `op_changes_event`, profile/ops.rs). */
function changedOp(result: unknown): Pick<OpOutput<unknown>, "changes" | "op"> | null {
  if (typeof result !== "object" || result === null || !("changes" in result) || !("op" in result))
    return null;
  const out = result as OpOutput<unknown>;
  return Object.values(out.changes).some(Boolean) ? out : null;
}

/** Every op tells every window what it changed, before it answers its caller, as Rust does. */
function withOpChanges(handlers: MockCommandHandlers): MockCommandHandlers {
  const wrapped: Record<string, unknown> = {};
  for (const [name, handler] of Object.entries(handlers) as [
    string,
    (args: unknown) => unknown,
  ][]) {
    wrapped[name] = async (args: unknown) => {
      const result = await handler(args);
      const out = changedOp(result);
      if (out) {
        const event = { changes: out.changes, op: out.op, originWindow: pageWindow() };
        // As in Rust, a failed broadcast never fails the op that was made.
        await emit("op_changes", event satisfies OpChangesEvent).catch(() => undefined);
      }
      return result;
    };
  }
  return wrapped as MockCommandHandlers;
}

function withLatency(handlers: MockCommandHandlers, ms: number): MockCommandHandlers {
  if (ms <= 0) return handlers;
  const wrapped: Record<string, unknown> = {};
  for (const [name, handler] of Object.entries(handlers) as [
    string,
    (args: unknown) => unknown,
  ][]) {
    wrapped[name] = async (args: unknown) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      return handler(args);
    };
  }
  return wrapped as MockCommandHandlers;
}

/** Installs the mock IPC for the running page. */
export function installMockIpc(search = window.location.search): MockStore {
  const params = new URLSearchParams(search);
  const dataset: DatasetName = params.get("dataset") === "empty" ? "empty" : "typical";
  const latency = Number(params.get("latency") ?? "0");
  const { store, handlers } = buildMockHandlers(dataset);
  store.deepLinks.push(...params.getAll("deepLink"));
  // The browser build is a window like the app's, so it hears events. Tests name theirs themselves.
  if (import.meta.env.VITE_IPC === "mock") mockWindows(windowLabel(currentWindowKind()));
  mockCommands(withLatency(withOpChanges(handlers), Number.isFinite(latency) ? latency : 0));
  return store;
}
