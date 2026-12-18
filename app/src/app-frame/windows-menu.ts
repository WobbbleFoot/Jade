/**
 * The Windows in-window ••• menu (DESIGN_SYSTEM §6): Windows has no native menu bar, so the frame
 * draws the same menus from this data. It mirrors the non-mac `layout` in
 * `app/src-tauri/src/shell/menu.rs` minus the webview-native roles (Cut/Copy/Paste/Select All)
 * and the shell items (Close Window, Quit), which Windows' own caption and Alt+F4 cover.
 * A test keeps every catalogue action in it exactly once.
 */
import type { MenuAction } from "../ipc/bindings";
import { ACTION_FEATURE, type Feature, featureEnabled } from "../platform/features";

export type MenuEntry =
  MenuAction | "-" | { readonly submenu: string; readonly items: MenuAction[] };

export interface MenuSectionSpec {
  /** Key into `actions.json` → `menus`. */
  readonly menu: "file" | "edit" | "view" | "go" | "study" | "window" | "help";
  readonly items: readonly MenuEntry[];
}

export const WINDOWS_MENU: readonly MenuSectionSpec[] = [
  {
    menu: "file",
    items: [
      "openAdd",
      "newDeck",
      "newFilteredDeck",
      "-",
      "import",
      "export",
      "-",
      "sync",
      "-",
      "switchProfile",
      "createBackup",
      "-",
      "checkDatabase",
      "checkMedia",
      "emptyCards",
    ],
  },
  { menu: "edit", items: ["undo", "redo", "-", "find", "-", "openSettings"] },
  { menu: "view", items: ["toggleSidebar", "-", "zoomIn", "zoomOut", "zoomReset"] },
  {
    menu: "go",
    items: [
      "goBack",
      "goForward",
      "-",
      "goToday",
      "goDecks",
      "-",
      "openMain",
      "openBrowse",
      "openNoteTypes",
      "openStats",
      "-",
      "commandPalette",
    ],
  },
  {
    menu: "study",
    items: [
      "studyNow",
      "customStudy",
      "-",
      "showAnswer",
      "answerAgain",
      "answerHard",
      "answerGood",
      "answerEasy",
      "-",
      "editNote",
      {
        submenu: "flag",
        items: [
          "flagRed",
          "flagOrange",
          "flagGreen",
          "flagBlue",
          "flagPink",
          "flagTurquoise",
          "flagPurple",
        ],
      },
      "toggleMark",
      "-",
      "buryCard",
      "buryNote",
      "suspendCard",
      "suspendNote",
      "-",
      "openCardInfo",
      "openDeckOptions",
      "replayAudio",
      "recordVoice",
      "-",
      "deleteNote",
    ],
  },
  { menu: "window", items: ["openBrowseWindow"] },
  { menu: "help", items: ["openHelp", "showShortcuts", "showOnboarding", "-", "about"] },
];

/** The menu actions that belong to a feature a build can ship without (V1-HIDE-b). */
const FEATURE_OF: Partial<Record<MenuAction, Feature>> = { sync: "sync", ...ACTION_FEATURE };

/** Drops separators at either end and any separator that follows another. */
function tidy(items: readonly MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const entry of items) {
    if (entry === "-" && (out.length === 0 || out.at(-1) === "-")) continue;
    out.push(entry);
  }
  if (out.at(-1) === "-") out.pop();
  return out;
}

/**
 * The menu this build draws: `WINDOWS_MENU` without the actions of a switched-off feature
 * (A-V1-NO-SYNC-PLUGINS: no File › Sync in v1; A-V1-GAPS: no Help or Keyboard Shortcuts), as the native menu's `layout_for` does.
 */
export function windowsMenu(
  enabled: (feature: Feature) => boolean = featureEnabled,
): MenuSectionSpec[] {
  const keep = (entry: MenuEntry): MenuEntry[] => {
    if (entry === "-") return [entry];
    if (typeof entry === "object") {
      const items = entry.items.filter((action) => {
        const feature = FEATURE_OF[action];
        return feature === undefined || enabled(feature);
      });
      return items.length > 0 ? [{ submenu: entry.submenu, items }] : [];
    }
    const feature = FEATURE_OF[entry];
    return feature === undefined || enabled(feature) ? [entry] : [];
  };
  return WINDOWS_MENU.map((section) => ({
    menu: section.menu,
    items: tidy(section.items.flatMap(keep)),
  }));
}
