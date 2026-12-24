/**
 * After the shell refused a command because another collection was opened, it would accept the next
 * one, for the new collection. The page sends none until it has heard of it (RECOVERY-SEAMS-r3).
 */
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { type AppError, commands } from "./bindings";
import source from "./bindings.ts?raw";
import { nextCollection } from "./collection-epoch";
import { FREE, HOLD_MS } from "./invoke";

const OTHER: AppError = {
  kind: "Conflict",
  message: "another collection was opened meanwhile",
  details: { reason: "anotherCollection" },
};
/** As the shell sends it: a plain object. */
const thrown = OTHER as unknown as Error;
const refused = { status: "error", error: OTHER };
const done = { status: "ok", data: null };

/** The commands that reached the shell, and what it says to `decks_rename`. */
let sent: string[];
let answer: () => Promise<unknown>;

beforeEach(() => {
  sent = [];
  answer = () => Promise.reject(thrown);
  mockIPC((command) => {
    sent.push(command);
    return command === "decks_rename" ? answer() : null;
  });
});
afterEach(() => {
  vi.useRealTimers();
  nextCollection();
  clearMocks();
});

it("sends nothing that needs the collection until the window has heard of the other one", async () => {
  expect(await commands.decksRename(1, "x")).toEqual(refused);
  expect(await commands.tagsRename("a", "b")).toEqual(refused);
  expect(await commands.notesRemove([1])).toEqual(refused);
  expect(await commands.decksTree()).toEqual(refused);
  expect(sent).toEqual(["decks_rename"]);

  nextCollection();
  expect(await commands.tagsRename("a", "b")).toEqual(done);
  expect(sent).toEqual(["decks_rename", "tags_rename"]);
});

it("holds nothing back when the refusal comes after the news", async () => {
  let refuse: () => void = () => undefined;
  answer = () =>
    new Promise((_, reject) => {
      refuse = () => {
        reject(thrown);
      };
    });
  const waiting = commands.decksRename(1, "x");
  await Promise.resolve();
  nextCollection();
  refuse();
  expect(await waiting).toEqual(refused);
  expect(await commands.tagsRename("a", "b")).toEqual(done);
});

it.each([
  { ...OTHER, details: { reason: "notLatest" } },
  { kind: "NotFound", message: "no collection is open" },
])("any other error holds nothing back: %o", async (error) => {
  const other = error as unknown as Error;
  answer = () => Promise.reject(other);
  await commands.decksRename(1, "x");
  expect(await commands.tagsRename("a", "b")).toEqual(done);
});

it("lets the commands on the list through, and every one of them exists", async () => {
  await commands.decksRename(1, "x");
  await commands.profilesHealth();
  await commands.profilesOpen("Work");
  await commands.importColpkg("/b.colpkg", "Work", 1);
  await commands.windowsOpen("add", null, false);
  expect(sent.slice(1)).toEqual([
    "profiles_health",
    "profiles_open",
    "import_colpkg",
    "windows_open",
  ]);
  const all = [...source.matchAll(/__TAURI_INVOKE(?:<.*?>)?\("(\w+)"/g)].map((m) => m[1]);
  expect(all.length).toBeGreaterThan(100);
  expect([...FREE].filter((name) => !all.includes(name))).toEqual([]);
});

it("goes on after a while when the news never comes", async () => {
  vi.useFakeTimers();
  await commands.decksRename(1, "x");
  vi.advanceTimersByTime(HOLD_MS - 1);
  expect(await commands.tagsRename("a", "b")).toEqual(refused);
  vi.advanceTimersByTime(1);
  expect(await commands.tagsRename("a", "b")).toEqual(done);
});

it("is the only way to the shell", () => {
  const files = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.{ts,tsx}"], {
    query: "?raw",
    import: "default",
    eager: true,
  });
  const direct = /import\s*\{[^}]*\binvoke\b[^}]*\}\s*from\s*"@tauri-apps\/api\/core"/;
  const found = Object.keys(files).filter((path) => direct.test(files[path] ?? ""));
  expect(Object.keys(files).length).toBeGreaterThan(300);
  expect(found).toEqual(["./invoke.ts"]);
});
