/**
 * WIRE-WINDOWS: the real entry point. Every secondary window loads `index.html?window=<label>`
 * and `App` picks the screen from that parameter. Gallery tests mount a screen directly and so
 * never caught that Add, Settings, Browse… were not mounted in their windows (R27 reopened).
 */
import { QueryClient } from "@tanstack/react-query";
import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup, screen } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderThemed } from "./design/testing";
import { commands, type MockCommandHandlers, mockCommands, type WindowKind } from "./ipc/bindings";
import { buildMockHandlers } from "./ipc/mock/install";
import { IpcQueryProvider } from "./ipc/queries";
import { windowLabel, windowTitle } from "./platform";
import App from "./App";

const PLACEHOLDER = "This window is coming soon.";
const TIMEOUT = { timeout: 20_000 };

afterEach(() => {
  clearMocks();
  cleanup();
  window.history.replaceState(null, "", "/");
});

/** Commands the mock backend was asked to run, by camelCase name. */
interface Run {
  commands: Set<string>;
}

function openWindow(kind: WindowKind, prepare?: (handlers: MockCommandHandlers) => void): Run {
  window.history.replaceState(null, "", `/?window=${windowLabel(kind)}`);
  const { handlers } = buildMockHandlers();
  prepare?.(handlers);
  const run: Run = { commands: new Set() };
  const recorded: Record<string, unknown> = {};
  for (const [name, handler] of Object.entries(handlers) as [string, (a: unknown) => unknown][]) {
    recorded[name] = (args: unknown) => {
      run.commands.add(name);
      return handler(args);
    };
  }
  mockCommands(recorded);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderThemed(
    <IpcQueryProvider client={client}>
      <App />
    </IpcQueryProvider>,
  );
  return run;
}

/** What proves the real screen (not the placeholder) is on show in each window. */
const SCREENS: Readonly<
  Record<Exclude<WindowKind, "main" | "about" | "stats">, () => Promise<unknown>>
> = {
  add: () => screen.findByText("Note type", undefined, TIMEOUT),
  browse: () => screen.findByRole("tree", { name: "Browser sidebar" }, TIMEOUT),
  noteTypes: () => screen.findByRole("heading", { level: 2, name: "Basic" }, TIMEOUT),
  settings: () => screen.findByRole("tablist", undefined, TIMEOUT),
  cardInfo: () => screen.findByText("No card selected", undefined, TIMEOUT),
  deckOptions: () => screen.findByRole("combobox", { name: "Preset" }, TIMEOUT),
};

describe("secondary windows mount their screen (R27)", () => {
  for (const [kind, proof] of Object.entries(SCREENS) as [
    keyof typeof SCREENS,
    () => Promise<unknown>,
  ][]) {
    it(`${kind}: ?window=${windowLabel(kind)} shows the screen, not the placeholder`, async () => {
      openWindow(kind);
      await proof();
      expect(screen.queryByText(PLACEHOLDER)).not.toBeInTheDocument();
      // The window keeps its title as the page heading and a main landmark.
      expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toContain(
        windowTitle(kind),
      );
      expect(screen.getByRole("main")).toHaveAttribute("data-window", windowLabel(kind));
    });
  }

  it("stats stays a placeholder: Statistics is main-window only (A-Q24)", async () => {
    openWindow("stats");
    expect(await screen.findByText(PLACEHOLDER)).toBeInTheDocument();
  });

  it("add opens on the current deck when no deck was named", async () => {
    // The mock's decks_set_current stores the deck; config_get_json("curDeck") reports it.
    openWindow("add", (h) => {
      void (h.decksSetCurrent as (a: { id: number }) => unknown)({ id: 1005 });
    });
    const deck = await screen.findByRole("combobox", { name: /deck/i }, TIMEOUT);
    expect(deck).toHaveValue("Biology");
  });
});

describe("each window's screen only calls commands its capability allows", () => {
  const root = resolve(process.cwd(), "src-tauri");
  const groups = new Map<string, Set<string>>();
  const toml = readFileSync(resolve(root, "permissions/command-groups.toml"), "utf8");
  for (const block of toml.split("[[set]]").slice(1)) {
    const id = /identifier\s*=\s*"([^"]+)"/.exec(block)?.[1];
    const perms = /permissions\s*=\s*\[([^\]]*)\]/.exec(block)?.[1] ?? "";
    if (id) groups.set(id, new Set([...perms.matchAll(/"allow-([^"]+)"/g)].map((m) => m[1] ?? "")));
  }

  const allowed = (kind: WindowKind): Set<string> => {
    const cap = JSON.parse(
      readFileSync(resolve(root, `capabilities/commands-${windowLabel(kind)}.json`), "utf8"),
    ) as { permissions: (string | object)[] };
    const out = new Set<string>();
    // An entry with a scope is a plugin's permission, not one of the app's commands.
    for (const p of cap.permissions)
      if (typeof p === "string") for (const c of groups.get(p) ?? []) out.add(c);
    return out;
  };
  const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

  for (const kind of Object.keys(SCREENS) as (keyof typeof SCREENS)[]) {
    it(`${kind} (${windowLabel(kind)})`, async () => {
      const run = openWindow(kind);
      await SCREENS[kind]();
      // Let the mount-time loads settle.
      await new Promise((r) => setTimeout(r, 300));
      const ok = allowed(kind);
      const denied = [...run.commands].filter((c) => !ok.has(kebab(c)));
      expect(denied, `${kind} calls commands its capability denies`).toEqual([]);
    });
  }
});

/**
 * The mount-time check above only sees what a screen calls while loading. This one reads the
 * source: any `api.<command>(` / `commands.<command>(` in the folders a window's screen lives in
 * must be allowed for that window, so a call behind a button cannot fail silently in the real app
 * ("not allowed" in the console). It over-approximates on purpose (a folder may hold code the
 * window never reaches): if it flags something, either the capability or this map needs a look.
 */
describe("static: commands used by each window's feature folders are allowed", () => {
  const FOLDERS: Readonly<Record<keyof typeof SCREENS, string[]>> = {
    add: ["add", "editor"],
    browse: ["browser", "card-info"],
    noteTypes: ["notetypes"],
    settings: ["settings"],
    cardInfo: ["card-info"],
    deckOptions: ["options"],
  };
  const root = resolve(process.cwd(), "src-tauri");
  const groups = new Map<string, Set<string>>();
  const toml = readFileSync(resolve(root, "permissions/command-groups.toml"), "utf8");
  for (const block of toml.split("[[set]]").slice(1)) {
    const id = /identifier\s*=\s*"([^"]+)"/.exec(block)?.[1];
    const perms = /permissions\s*=\s*\[([^\]]*)\]/.exec(block)?.[1] ?? "";
    if (id) groups.set(id, new Set([...perms.matchAll(/"allow-([^"]+)"/g)].map((m) => m[1] ?? "")));
  }
  const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  const known = new Set(Object.keys(commands));

  function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = resolve(dir, e.name);
      if (e.isDirectory()) return sources(path);
      return /\.tsx?$/.test(e.name) && !/\.test\.|gallery/.test(e.name) ? [path] : [];
    });
  }

  for (const kind of Object.keys(FOLDERS) as (keyof typeof FOLDERS)[]) {
    it(`${kind} (${windowLabel(kind)})`, () => {
      const cap = JSON.parse(
        readFileSync(resolve(root, `capabilities/commands-${windowLabel(kind)}.json`), "utf8"),
      ) as { permissions: (string | object)[] };
      const ok = new Set<string>();
      for (const p of cap.permissions) {
        if (typeof p !== "string") continue; // a plugin's, with a scope
        for (const c of groups.get(p) ?? (p.startsWith("allow-") ? [p.slice(6)] : [])) ok.add(c);
      }
      const used = new Map<string, string>();
      for (const folder of FOLDERS[kind]) {
        for (const file of sources(resolve(process.cwd(), "src/features", folder))) {
          const text = readFileSync(file, "utf8");
          for (const m of text.matchAll(/\b(?:api|commands|mediaApi)\.(\w+)\(/g)) {
            const name = m[1] ?? "";
            if (known.has(name)) used.set(name, file.replace(process.cwd(), ""));
          }
        }
      }
      // card-info only reads one command; every other screen calls several.
      expect(used.size, "the scan found no command calls").toBeGreaterThanOrEqual(1);
      const denied = [...used].filter(([c]) => !ok.has(kebab(c))).map(([c, f]) => `${c} (${f})`);
      expect(denied, `${kind} may call commands its capability denies`).toEqual([]);
    });
  }
});
