/**
 * The Windows in-window ••• menu (DESIGN_SYSTEM §6): Windows has no native menu bar, so the frame
 * draws the same menus from this data. It mirrors the non-mac `layout` in
 * `app/src-tauri/src/shell/menu.rs` minus the webview-native roles (Cut/Copy/Paste/Select All)
 * and the shell items (Close Window, Quit), which Windows' own caption and Alt+F4 cover.
 * A test keeps every catalogue action in it exactly once.
 */
import type { MenuAction } from "../ipc/bindings";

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
