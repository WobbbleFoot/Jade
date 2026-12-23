/**
 * Installs the mock backend (`VITE_IPC=mock`): base handlers + feature scenarios over one store.
 * Dataset via `?dataset=empty|typical` (default typical); latency via `?latency=<ms>`;
 * links queued before launch via `?deepLink=<url>` (repeatable; DEEPLINK-WIRE).
 */
import { type MockCommandHandlers, mockCommands } from "../bindings";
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
  mockCommands(withLatency(handlers, Number.isFinite(latency) ? latency : 0));
  return store;
}
