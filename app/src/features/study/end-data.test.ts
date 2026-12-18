// The end data's streak tick (DESIGN_SYSTEM §5.3, AW-MOTION-c-m4): `streakFrom` is the old streak
// only when Today's cached data had one (≥ 1) and this session made it longer.
import { clearMocks } from "@tauri-apps/api/mocks";
import { commands, mockCommands } from "../../ipc/bindings";
import { buildMockHandlers } from "../../ipc/mock/install";
import { createQueryClient } from "../../ipc/queries";
import { todayKey } from "../home/warm";
import { loadEnd } from "./end-data";

const fail = () => {
  throw new Error("backend down");
};

/** Loads the end data with the streak now at `now`, and Today's cache at `before` (or none). */
async function streakFromOf(
  now: number,
  before: number | null,
  overrides: Parameters<typeof mockCommands>[0] = {},
) {
  const { handlers } = buildMockHandlers("typical");
  mockCommands({ ...handlers, statsStudyStreak: () => ({ days: now }) });
  const client = createQueryClient();
  if (before !== null) {
    const tree = await commands.studyDeckTree();
    if (tree.status !== "ok") throw new Error("mock");
    client.setQueryData(todayKey(commands), { tree: tree.data, graphs: null, streak: before });
  }
  mockCommands({ ...handlers, statsStudyStreak: () => ({ days: now }), ...overrides });
  const end = await loadEnd(commands, Promise.resolve(null), client, "currentDeck");
  return { streak: end.streak, streakFrom: end.streakFrom };
}

afterEach(() => {
  clearMocks();
});

describe("loadEnd: streakFrom", () => {
  it("is the cached streak when this session extended it", async () => {
    expect(await streakFromOf(13, 12)).toEqual({ streak: 13, streakFrom: 12 });
    expect(await streakFromOf(2, 1)).toEqual({ streak: 2, streakFrom: 1 });
  });

  it("is null with no cached Today data (a cold start)", async () => {
    expect(await streakFromOf(13, null)).toEqual({ streak: 13, streakFrom: null });
  });

  it("is null when the streak did not change", async () => {
    expect(await streakFromOf(12, 12)).toEqual({ streak: 12, streakFrom: null });
  });

  it("is null for a new streak of 1 (it says Day 1, no tick)", async () => {
    expect(await streakFromOf(1, 0)).toEqual({ streak: 1, streakFrom: null });
  });

  it("is null when the cached streak was 0, however long the new one", async () => {
    expect(await streakFromOf(5, 0)).toEqual({ streak: 5, streakFrom: null });
  });

  it("is null when the streak went down (a missed day since the cache)", async () => {
    expect(await streakFromOf(1, 12)).toEqual({ streak: 1, streakFrom: null });
  });

  it("is null when Today's read fails", async () => {
    expect(await streakFromOf(13, 12, { studyDeckTree: fail })).toEqual({
      streak: null,
      streakFrom: null,
    });
  });
});
