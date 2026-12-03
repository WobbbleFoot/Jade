import { shortcutText } from "../design/primitives/shortcut";
import type { MenuAction } from "../ipc/bindings";
import {
  MENU_ACTIONS,
  actionShortcut,
  actionShortcutLabel,
  formatShortcut,
  parseShortcut,
  shortcutToString,
} from "../platform";
import table from "../platform/actions.json";
import { fuzzyMatch } from "./fuzzy";
import {
  MAX_HISTORY,
  back,
  canGoBack,
  canGoForward,
  currentRoute,
  forward,
  initialNavigation,
  navigate,
  entryKey,
} from "./navigation";
import {
  MAX_RECENTS,
  type PaletteItem,
  type RecentsStorage,
  pushRecent,
  rankPalette,
  readRecents,
} from "./palette-model";
import { highlightRuns } from "./CommandPalette";
import { type MenuEntry, WINDOWS_MENU } from "./windows-menu";

describe("navigation stack (DESIGN_SYSTEM §4: back/forward like a native app)", () => {
  it("pushes, goes back and forward, and drops forward history on a new push", () => {
    let state = initialNavigation();
    expect(canGoBack(state)).toBe(false);
    state = navigate(state, { screen: "decks" });
    state = navigate(state, { screen: "stats" });
    state = back(state);
    expect(currentRoute(state).screen).toBe("decks");
    expect(canGoForward(state)).toBe(true);
    state = forward(state);
    expect(currentRoute(state).screen).toBe("stats");
    state = back(back(state));
    expect(currentRoute(state).screen).toBe("today");
    state = navigate(state, { screen: "browse" });
    expect(canGoForward(state)).toBe(false);
    expect(state.stack.map((route) => route.screen)).toEqual(["today", "browse"]);
  });

  it("ignores navigating to the current route and stops at the ends", () => {
    const state = initialNavigation();
    expect(navigate(state, { screen: "today" })).toBe(state);
    expect(back(state)).toBe(state);
    expect(forward(state)).toBe(state);
    const withParam = navigate(state, { screen: "today", param: "1" });
    expect(withParam.index).toBe(1);
  });

  // AW-MOTION: each entry has a key, so a screen's scroll position can be kept per visit.
  it("gives every entry its own key, kept by Back and Forward and new for a new visit", () => {
    let state = initialNavigation();
    const today = entryKey(state);
    state = navigate(state, { screen: "decks" });
    const decks = entryKey(state);
    expect(decks).not.toBe(today);
    state = back(state);
    expect(entryKey(state)).toBe(today);
    state = forward(state);
    expect(entryKey(state)).toBe(decks);
    state = back(state);
    state = navigate(state, { screen: "decks" });
    expect(entryKey(state)).not.toBe(decks);
  });

  it("caps the history", () => {
    let state = initialNavigation();
    for (let i = 0; i < MAX_HISTORY + 10; i += 1) {
      state = navigate(state, { screen: "decks", param: String(i) });
    }
    expect(state.stack).toHaveLength(MAX_HISTORY);
    expect(state.index).toBe(MAX_HISTORY - 1);
  });
});

describe("fuzzyMatch (DESIGN_SYSTEM §5.11 fuzzy search)", () => {
  it("matches case-insensitive subsequences and rejects missing letters", () => {
    expect(fuzzyMatch("nd", "New Deck…")?.indices).toEqual([0, 4]);
    expect(fuzzyMatch("xyz", "New Deck…")).toBeNull();
    expect(fuzzyMatch("", "Anything")).toEqual({ score: 0, indices: [] });
  });

  it("requires every token and folds accents", () => {
    expect(fuzzyMatch("deck new", "New Deck…")).not.toBeNull();
    expect(fuzzyMatch("deck old", "New Deck…")).toBeNull();
    expect(fuzzyMatch("resume", "Résumé")).not.toBeNull();
  });

  it("ranks word-prefix and contiguous hits above scattered ones", () => {
    const score = (query: string, text: string) => fuzzyMatch(query, text)?.score ?? -Infinity;
    expect(score("sync", "Sync")).toBeGreaterThan(score("sync", "Async Something"));
    expect(score("nd", "New Deck…")).toBeGreaterThan(score("nd", "Add Note…"));
    expect(score("deck", "New Deck…")).toBeGreaterThan(score("deck", "Delete Check"));
  });

  it("highlights runs of matched characters", () => {
    expect(highlightRuns("Sync", [0, 1])).toEqual([
      { text: "Sy", hit: true },
      { text: "nc", hit: false },
    ]);
  });
});

const item = (id: string, title: string, group: PaletteItem["group"] = "actions"): PaletteItem => ({
  id,
  title,
  group,
  run: () => undefined,
});

describe("rankPalette (grouped results, recent actions first)", () => {
  const items = [
    item("go:today", "Today", "navigation"),
    item("go:decks", "Decks", "navigation"),
    item("action:sync", "Sync"),
    item("action:import", "Import…"),
    item("action:export", "Export…"),
  ];

  it("lists Recent, Go To, then Actions with an empty query", () => {
    const sections = rankPalette(items, "", ["action:export", "go:decks"]);
    expect(sections.map((s) => s.group)).toEqual(["recent", "navigation", "actions"]);
    expect(sections[0]?.items.map((r) => r.item.id)).toEqual(["action:export", "go:decks"]);
    expect(sections[1]?.items.map((r) => r.item.id)).toEqual(["go:today"]);
    expect(sections[2]?.items.map((r) => r.item.id)).toEqual(["action:sync", "action:import"]);
  });

  it("filters by query, drops empty groups and sorts by score", () => {
    const sections = rankPalette(items, "port", []);
    expect(sections.map((s) => s.group)).toEqual(["actions"]);
    expect(sections[0]?.items.map((r) => r.item.id)).toEqual(["action:import", "action:export"]);
    expect(rankPalette(items, "zzz", [])).toEqual([]);
  });

  it("finds items by keyword, below title matches", () => {
    const withKeywords = [
      { ...item("go:today", "Today", "navigation"), keywords: ["home"] },
      item("action:home", "Home Page"),
    ];
    const sections = rankPalette(withKeywords, "home", []);
    expect(sections.map((s) => s.items[0]?.item.id)).toEqual(["go:today", "action:home"]);
    expect(sections[0]?.items[0]?.indices).toEqual([]);
  });

  it("a loose title match does not hide the item's own exact keyword match", () => {
    // A translated (here: pseudo-locale) title matches the typed English word only loosely.
    // Statistics must still come first: it shares the keyword with Insights and is listed first.
    const screens = [
      { ...item("go:stats", "[Śţááţĩĩśţĩĩćś]", "navigation"), keywords: ["statistics", "charts"] },
      {
        ...item("go:insights", "[Ĩĩñśĩĩĝĥţś]", "navigation"),
        keywords: ["statistics", "progress"],
      },
    ];
    const sections = rankPalette(screens, "Statistics", []);
    expect(sections[0]?.items.map((r) => r.item.id)).toEqual(["go:stats", "go:insights"]);
  });
});

describe("palette recents", () => {
  const memory = (): RecentsStorage => {
    const data = new Map<string, string>();
    return {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => {
        data.set(key, value);
      },
    };
  };

  it("keeps the most recent first, unique, capped", () => {
    const storage = memory();
    for (const id of ["a", "b", "c", "a", "d", "e", "f"]) pushRecent(storage, id);
    expect(readRecents(storage)).toEqual(["f", "e", "d", "a", "c"]);
    expect(readRecents(storage)).toHaveLength(MAX_RECENTS);
  });

  it("survives corrupt or missing storage", () => {
    const storage = memory();
    storage.setItem("athena.palette.recents", "{not json");
    expect(readRecents(storage)).toEqual([]);
    expect(readRecents(null)).toEqual([]);
    expect(pushRecent(null, "a")).toEqual(["a"]);
  });
});

describe("one shortcut formatter (DESIGN_SYSTEM §6)", () => {
  it("renders every catalogue shortcut through the design system's formatter", () => {
    for (const platform of ["mac", "win", "linux"] as const) {
      for (const action of MENU_ACTIONS) {
        const shortcut = actionShortcut(action, platform);
        if (!shortcut) continue;
        expect(actionShortcutLabel(action, platform)).toBe(
          shortcutText(shortcutToString(shortcut, platform), platform),
        );
        expect(parseShortcut(shortcutToString(shortcut, platform))).toEqual(
          platform === "mac" || !shortcut.ctrl ? shortcut : { ...shortcut, ctrl: false },
        );
      }
    }
  });

  it("merges Mod and Ctrl off macOS", () => {
    expect(formatShortcut(parseShortcut("Mod+Ctrl+S"), "mac")).toBe("⌃⌘S");
    expect(formatShortcut(parseShortcut("Mod+Ctrl+S"), "win")).toBe("Ctrl+S");
    expect(formatShortcut(parseShortcut("Ctrl+S"), "linux")).toBe("Ctrl+S");
  });
});

describe("Windows ••• menu (DESIGN_SYSTEM §6)", () => {
  it("holds every catalogue action exactly once, under a known menu title", () => {
    const seen: MenuAction[] = [];
    const walk = (entries: readonly MenuEntry[]) => {
      for (const entry of entries) {
        if (entry === "-") continue;
        if (typeof entry === "object") {
          expect(table.menus).toHaveProperty(entry.submenu);
          walk(entry.items);
        } else seen.push(entry);
      }
    };
    for (const section of WINDOWS_MENU) {
      expect(table.menus).toHaveProperty(section.menu);
      walk(section.items);
    }
    // A-Q24: Stats lives in the main window, so the Window menu has no openStats entry.
    expect([...seen].sort()).toEqual([...MENU_ACTIONS].sort());
  });
});
