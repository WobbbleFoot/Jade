import { clearMocks } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadToday } from "../features/home/warm";
import { commands } from "./bindings";
import { nextCollection } from "./collection-epoch";
import { FRESH_MS, readDecksAhead, takeDecksAhead } from "./first-read";
import { installMockIpc } from "./mock/install";

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  takeDecksAhead();
  vi.restoreAllMocks();
  clearMocks();
});

it("Today's first read takes the decks asked for at the start; the next one asks again", async () => {
  const tree = vi.spyOn(commands, "studyDeckTree");
  const streak = vi.spyOn(commands, "statsStudyStreak");
  readDecksAhead();
  const first = await loadToday(commands);
  expect(tree).toHaveBeenCalledTimes(1);
  expect(streak).toHaveBeenCalledTimes(1);
  expect(first.graphs).not.toBeNull();
  expect((await loadToday(commands)).tree).toEqual(first.tree);
  expect(tree).toHaveBeenCalledTimes(2);
});

it("an old answer is not used", async () => {
  readDecksAhead();
  const now = performance.now();
  vi.spyOn(performance, "now").mockReturnValue(now + FRESH_MS);
  expect(takeDecksAhead()).toBeNull();
  await loadToday(commands);
});

it("an answer from before another collection opened is not used", async () => {
  readDecksAhead();
  nextCollection();
  expect(takeDecksAhead()).toBeNull();
  await loadToday(commands);
});

it("another backend's screen never gets it", async () => {
  readDecksAhead();
  const api = { ...commands, studyDeckTree: vi.fn(commands.studyDeckTree) };
  await loadToday(api);
  expect(api.studyDeckTree).toHaveBeenCalledTimes(1);
});

it("a failed answer fails the read, as if it had been asked for then", async () => {
  vi.spyOn(commands, "studyDeckTree").mockResolvedValue({
    status: "error",
    error: { kind: "NotFound", message: "no collection is open" },
  });
  readDecksAhead();
  await expect(loadToday(commands)).rejects.toThrow("no collection is open");
});
