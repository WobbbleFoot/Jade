import { DEFAULT_APPEARANCE } from "./preferences";
import {
  APPEARANCE_STORAGE_KEY,
  createLocalAppearanceStorage,
  LEGACY_APPEARANCE_STORAGE_KEY,
} from "./storage";

/** A Map-backed Storage; `full` makes every write throw like a full or blocked localStorage. */
function fakeStorage(seed: Record<string, string> = {}, { full = false } = {}): Storage {
  const data = new Map(Object.entries(seed));
  return {
    get length() {
      return data.size;
    },
    clear: () => {
      data.clear();
    },
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => {
      data.delete(key);
    },
    setItem(key, value) {
      if (full) throw new DOMException("Storage is full", "QuotaExceededError");
      data.set(key, value);
    },
  };
}

/** A store over `storage` seeded with `v1` under the old key, plus a check that v1 is never changed. */
function seededV1(v1: string, options?: { full?: boolean }) {
  const storage = fakeStorage({ [LEGACY_APPEARANCE_STORAGE_KEY]: v1 }, options);
  return {
    storage,
    load: () => createLocalAppearanceStorage(undefined, storage).load(),
    expectV1Untouched: () => {
      expect(storage.getItem(LEGACY_APPEARANCE_STORAGE_KEY)).toBe(v1);
    },
  };
}

// CLAUDE.md: identifiers keep their athena-* names until JADE-RENAME's script renames them
// (review AW-PRIM round 1). Only the version moves.
it("keeps the athena prefix until JADE-RENAME: athena.appearance.v1 → v2", () => {
  expect(APPEARANCE_STORAGE_KEY).toBe("athena.appearance.v2");
  expect(LEGACY_APPEARANCE_STORAGE_KEY).toBe("athena.appearance.v1");
});

describe("createLocalAppearanceStorage", () => {
  it("moves a saved blue accent to glaukos once", () => {
    const seed = JSON.stringify({ ...DEFAULT_APPEARANCE, accent: "blue" });
    const { storage, load, expectV1Untouched } = seededV1(seed);

    expect(load().accent).toBe("glaukos");
    const v2 = storage.getItem(APPEARANCE_STORAGE_KEY);
    expect(JSON.parse(v2 ?? "null")).toMatchObject({ accent: "glaukos" });

    expect(load().accent).toBe("glaukos");
    expect(storage.getItem(APPEARANCE_STORAGE_KEY)).toBe(v2);
    expectV1Untouched();
  });

  it("keeps any other saved accent", () => {
    const seed = JSON.stringify({ ...DEFAULT_APPEARANCE, accent: "purple" });
    const { storage, load, expectV1Untouched } = seededV1(seed);

    expect(load().accent).toBe("purple");
    expect(JSON.parse(storage.getItem(APPEARANCE_STORAGE_KEY) ?? "null")).toMatchObject({
      accent: "purple",
    });
    expectV1Untouched();
  });

  it("keeps every other saved field when it moves the accent", () => {
    const saved = {
      theme: "graphite",
      colorScheme: "dark",
      accent: "blue",
      textSize: "large",
      reduceMotion: "on",
      reduceTransparency: "off",
      increaseContrast: "on",
    };
    const { load, expectV1Untouched } = seededV1(JSON.stringify(saved));

    expect(load()).toEqual({ ...saved, accent: "glaukos" });
    expectV1Untouched();
  });

  it("keeps Blue when it is chosen after the move", () => {
    const seed = JSON.stringify({ ...DEFAULT_APPEARANCE, accent: "blue" });
    const { storage, load, expectV1Untouched } = seededV1(seed);
    const chosen = { ...load(), accent: "blue" as const };
    createLocalAppearanceStorage(undefined, storage).save(chosen);

    expect(load().accent).toBe("blue");
    expect(JSON.parse(storage.getItem(APPEARANCE_STORAGE_KEY) ?? "null")).toMatchObject({
      accent: "blue",
    });
    expectV1Untouched();
  });

  it.each(["{not json", "42", "null", "[]"])("gives the defaults for a saved %s", (seed) => {
    const { load, expectV1Untouched } = seededV1(seed);

    expect(load()).toEqual(DEFAULT_APPEARANCE);
    expectV1Untouched();
  });

  it("still moves the accent for this session when storage is full", () => {
    const seed = JSON.stringify({ ...DEFAULT_APPEARANCE, colorScheme: "dark", accent: "blue" });
    const { load, expectV1Untouched } = seededV1(seed, { full: true });

    const expected = { ...DEFAULT_APPEARANCE, colorScheme: "dark", accent: "glaukos" };
    expect(load()).toEqual(expected);
    expectV1Untouched();
    expect(load()).toEqual(expected);
  });

  it("gives the defaults, with the glaukos accent, when nothing is saved", () => {
    const loaded = createLocalAppearanceStorage(undefined, fakeStorage()).load();
    expect(loaded).toEqual(DEFAULT_APPEARANCE);
    expect(loaded.accent).toBe("glaukos");
  });
});
