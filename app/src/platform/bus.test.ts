import { mockCommands } from "../ipc/bindings";
import { buildMockHandlers } from "../ipc/mock/install";
import {
  type ActionHandler,
  createCommandBus,
  DECLINED,
  installKeyboardShortcuts,
  isEditableTarget,
} from "./bus";
import table from "./actions.json";
import { MENU_ACTIONS, actionShortcut, isPageKey } from "./catalogue";
import { connectMenuEvents, installCommandBus, registerDefaultHandlers } from "./index";
import { hasCommandModifier } from "./shortcuts";
import { currentWindowKind } from "./windows";

/** The menu listener `connectMenuEvents` installs, so a test can send it a native click. */
const listener = vi.hoisted(() => ({
  send: undefined as ((event: { payload: { action: string } }) => void) | undefined,
}));
vi.mock("@tauri-apps/api/webviewWindow", () => ({ getCurrentWebviewWindow: () => ({}) }));
vi.mock("../ipc/bindings", async (importOriginal) => {
  const real = await importOriginal<typeof import("../ipc/bindings")>();
  return {
    ...real,
    events: {
      ...real.events,
      menuAction: () => ({
        listen: (send: typeof listener.send) => {
          listener.send = send;
          return Promise.resolve(() => undefined);
        },
      }),
    },
  };
});

function press(init: KeyboardEventInit, target: EventTarget = window): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

describe("command bus", () => {
  it("runs the most recent handler and restores the previous one", () => {
    const bus = createCommandBus();
    const calls: string[] = [];
    bus.register("studyNow", () => void calls.push("default"));
    const off = bus.register("studyNow", ({ source }) => void calls.push(`screen:${source}`));
    expect(bus.dispatch("studyNow", "menu")).toBe(true);
    off();
    bus.dispatch("studyNow");
    expect(calls).toEqual(["screen:menu", "default"]);
  });

  it("keeps a fallback under every other handler, whichever registered first", () => {
    const bus = createCommandBus();
    const calls: string[] = [];
    const screenOff = bus.register("undo", () => void calls.push("screen"));
    const fallbackOff = bus.register("undo", () => void calls.push("fallback"), {
      fallback: true,
    });
    bus.dispatch("undo");
    screenOff();
    bus.dispatch("undo");
    fallbackOff();
    expect(bus.dispatch("undo")).toBe(false);
    expect(calls).toEqual(["screen", "fallback"]);
  });

  it("reports unhandled actions and notifies subscribers", () => {
    const bus = createCommandBus();
    const seen: string[] = [];
    bus.subscribe(({ action }) => void seen.push(action));
    expect(bus.dispatch("sync")).toBe(false);
    expect(bus.handles("sync")).toBe(false);
    expect(seen).toEqual(["sync"]);
  });

  it("keeps Undo inside a focused text field", () => {
    const input = document.createElement("input");
    const editUndo = vi.fn(() => true);
    const collectionUndo = vi.fn();
    const bus = createCommandBus({ editUndo, activeElement: () => input });
    bus.register("undo", collectionUndo);
    bus.dispatch("undo", "menu");
    expect(editUndo).toHaveBeenCalledWith("undo");
    expect(collectionUndo).not.toHaveBeenCalled();
  });

  it("routes handler failures to onError", async () => {
    const onError = vi.fn();
    const bus = createCommandBus({ onError });
    bus.register("sync", () => Promise.reject(new Error("offline")));
    bus.dispatch("sync");
    await Promise.resolve();
    expect(onError).toHaveBeenCalledWith("sync", expect.any(Error));
  });

  it("reveals bug: a throwing handlers-change watcher does not break register or unregister", () => {
    const onError = vi.fn();
    const bus = createCommandBus({ onError });
    const failure = new Error("watcher failed");
    const later = vi.fn();
    bus.onHandlersChange(() => {
      throw failure;
    });
    bus.onHandlersChange(later);
    const handler = vi.fn();
    let off: (() => void) | undefined;
    expect(() => {
      off = bus.register("sync", handler);
    }).not.toThrow();
    expect(onError).toHaveBeenCalledWith("sync", failure);
    expect(later).toHaveBeenCalledTimes(1);
    expect(bus.dispatch("sync")).toBe(true);
    expect(handler).toHaveBeenCalledTimes(1);

    expect(() => {
      off?.();
    }).not.toThrow();
    expect(onError).toHaveBeenCalledTimes(2);
    expect(later).toHaveBeenCalledTimes(2);
    expect(bus.handles("sync")).toBe(false);
  });

  // STUDY-ANSWER-MENU: a handler may decline an action by source (the reviewer serves menu and
  // palette only; its keys stay on its own guarded path), and then the keyboard layer must not
  // swallow the key.
  it("lets a handler decline: dispatch is false and the key keeps its default", () => {
    const bus = createCommandBus();
    const declined = vi.fn<ActionHandler>(() => DECLINED);
    bus.register("answerGood", declined);
    const off = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: true });
    const event = press({ key: "3", code: "Digit3" });
    off();
    expect(declined).toHaveBeenCalledWith({ action: "answerGood", source: "keyboard" });
    expect(event.defaultPrevented).toBe(false);
    expect(bus.dispatch("answerGood", "keyboard")).toBe(false);
  });

  it("treats a normal handler and one returning false as handled (unchanged behaviour)", () => {
    const bus = createCommandBus();
    bus.register("answerGood", () => undefined);
    expect(bus.dispatch("answerGood", "menu")).toBe(true);
    const falsy = createCommandBus();
    falsy.register("answerGood", (() => false) as never);
    expect(falsy.dispatch("answerGood", "menu")).toBe(true);
    const off = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: true });
    const event = press({ key: "3", code: "Digit3" });
    off();
    expect(event.defaultPrevented).toBe(true);
  });
});

describe("keyboard shortcuts", () => {
  it("dispatches modifier shortcuts when there is no native menu (Windows, browser mock)", () => {
    const bus = createCommandBus();
    const handler = vi.fn();
    bus.register("openBrowse", handler);
    const off = installKeyboardShortcuts(bus, window, { platform: "win", nativeMenu: false });
    const event = press({ key: "b", code: "KeyB", ctrlKey: true });
    off();
    expect(handler).toHaveBeenCalledWith({ action: "openBrowse", source: "keyboard" });
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves modifier shortcuts to the native menu", () => {
    const bus = createCommandBus();
    const handler = vi.fn();
    bus.register("openAdd", handler);
    const off = installKeyboardShortcuts(bus, window, { platform: "mac", nativeMenu: true });
    press({ key: "n", code: "KeyN", metaKey: true });
    off();
    expect(handler).not.toHaveBeenCalled();
  });

  it("handles bare keys, but never while typing", () => {
    const bus = createCommandBus();
    const handler = vi.fn();
    bus.register("answerGood", handler);
    const off = installKeyboardShortcuts(bus, window, { platform: "mac", nativeMenu: true });
    press({ key: "3", code: "Digit3" });
    const input = document.createElement("textarea");
    document.body.append(input);
    press({ key: "3", code: "Digit3" }, input);
    input.remove();
    off();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("lets unhandled keys keep their default (Space scrolls)", () => {
    const bus = createCommandBus();
    const off = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: true });
    const event = press({ key: " ", code: "Space" });
    off();
    expect(event.defaultPrevented).toBe(false);
  });

  it("knows editable targets", () => {
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    expect(isEditableTarget(checkbox)).toBe(false);
    expect(isEditableTarget(document.createElement("input"))).toBe(true);
    expect(isEditableTarget(null)).toBe(false);
  });
});

describe("installCommandBus in the browser mock", () => {
  // Owner-approved update (2026-11-29): under A-Q24, Mod+B shows Browse in the main window, so
  // the keyboard-opens-a-window path is exercised with Mod+N (the Add window) instead.
  it("opens windows through windows_open from the keyboard", async () => {
    const { handlers } = buildMockHandlers("empty");
    const windowsOpen = vi.fn(handlers.windowsOpen);
    mockCommands({ ...handlers, windowsOpen });
    const bus = createCommandBus();
    const off = installCommandBus(bus, { platform: "linux", tauri: false });
    press({ key: "n", code: "KeyN", ctrlKey: true });
    off();
    await vi.waitFor(() => {
      expect(windowsOpen).toHaveBeenCalledWith({ window: "add", deck: null, suggested: false });
    });
  });

  it("Mod+B shows Browse in the main window without opening a window (A-Q24)", async () => {
    const { handlers } = buildMockHandlers("empty");
    const windowsOpen = vi.fn(handlers.windowsOpen);
    mockCommands({ ...handlers, windowsOpen });
    const bus = createCommandBus();
    // Stand-in for the main window's frame, which registers openBrowse → go("browse").
    const showBrowseInMain = vi.fn();
    const offFrame = bus.register("openBrowse", showBrowseInMain);
    const off = installCommandBus(bus, { platform: "linux", tauri: false });
    press({ key: "b", code: "KeyB", ctrlKey: true });
    await vi.waitFor(() => {
      expect(showBrowseInMain).toHaveBeenCalledTimes(1);
    });
    off();
    offFrame();
    expect(windowsOpen).not.toHaveBeenCalled();
  });

  it("reads the window kind from the URL", () => {
    expect(currentWindowKind("")).toBe("main");
    expect(currentWindowKind("?window=note-types")).toBe("noteTypes");
    expect(currentWindowKind("?window=../../etc")).toBe("main");
  });
});

// A-V1-GAPS: Help and Keyboard Shortcuts are switched off in v1 (`features.json`), so nothing
// reaches them even when something registered a handler.
describe("an action this build does not ship (shipped flags: help and shortcuts off)", () => {
  it("is not handled, not dispatched and not in the palette's handles()", () => {
    const bus = createCommandBus();
    const ran = vi.fn();
    const seen = vi.fn();
    bus.subscribe(seen);
    bus.register("openHelp", ran);
    bus.register("showShortcuts", ran);
    expect(bus.handles("openHelp")).toBe(false);
    expect(bus.handles("showShortcuts")).toBe(false);
    for (const source of ["menu", "keyboard", "palette", "program"] as const) {
      expect(bus.dispatch("openHelp", source)).toBe(false);
      expect(bus.dispatch("showShortcuts", source)).toBe(false);
    }
    expect(ran).not.toHaveBeenCalled();
    expect(seen).not.toHaveBeenCalled();
  });

  it("F1 and Ctrl+/ do nothing and are left to the page", () => {
    const bus = createCommandBus();
    const ran = vi.fn();
    bus.register("openHelp", ran);
    bus.register("showShortcuts", ran);
    const off = installKeyboardShortcuts(bus, window, { platform: "win", nativeMenu: false });
    expect(press({ key: "F1", code: "F1" }).defaultPrevented).toBe(false);
    expect(press({ ctrlKey: true, key: "/", code: "Slash" }).defaultPrevented).toBe(false);
    expect(ran).not.toHaveBeenCalled();
    off();
  });

  it("an action that is shipped still works (the gate is not a blanket refusal)", () => {
    const bus = createCommandBus();
    const ran = vi.fn();
    bus.register("openAdd", ran);
    expect(bus.dispatch("openAdd")).toBe(true);
    expect(ran).toHaveBeenCalledTimes(1);
  });
});

/** Puts an element with `role` in the page for one test (and the palette's mark, if asked). */
function openSheet(role: "dialog" | "alertdialog", palette = false): HTMLElement {
  const sheet = document.createElement("div");
  sheet.setAttribute("role", role);
  if (palette) sheet.setAttribute("data-command-palette", "");
  document.body.append(sheet);
  return sheet;
}

describe("KEYS-GUARD: nothing reaches a card behind a sheet", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it.each(["dialog", "alertdialog"] as const)(
    "an open %s stops keys, menu items and palette entries",
    (role) => {
      const bus = createCommandBus();
      const ran = vi.fn();
      const seen = vi.fn();
      for (const action of ["buryCard", "deleteNote", "flagRed", "undo"] as const)
        bus.register(action, ran);
      bus.subscribe(seen);
      const off = installKeyboardShortcuts(bus, window, { platform: "win", nativeMenu: false });
      openSheet(role);
      expect(press({ key: "-", code: "Minus" }).defaultPrevented).toBe(false);
      expect(press({ key: "Backspace", ctrlKey: true }).defaultPrevented).toBe(false);
      for (const source of ["menu", "keyboard", "palette"] as const)
        for (const action of ["buryCard", "deleteNote", "flagRed", "undo"] as const)
          expect(bus.dispatch(action, source)).toBe(false);
      off();
      expect(ran).not.toHaveBeenCalled();
      expect(seen).not.toHaveBeenCalled();
    },
  );

  it("a control in the sheet still runs its action (program)", () => {
    const bus = createCommandBus();
    const ran = vi.fn();
    bus.register("buryCard", ran);
    openSheet("dialog");
    expect(bus.dispatch("buryCard")).toBe(true);
    expect(ran).toHaveBeenCalledOnce();
  });

  it("the command palette is not a sheet, and a closed sheet stops nothing", () => {
    const bus = createCommandBus();
    const ran = vi.fn();
    bus.register("buryCard", ran);
    openSheet("dialog", true);
    expect(bus.dispatch("buryCard", "palette")).toBe(true);
    openSheet("dialog").remove();
    expect(bus.dispatch("buryCard", "menu")).toBe(true);
  });

  it("text undo in a sheet's field still works", () => {
    const input = document.createElement("input");
    openSheet("dialog").append(input);
    const editUndo = vi.fn(() => true);
    const bus = createCommandBus({ editUndo, activeElement: () => input });
    expect(bus.dispatch("undo", "menu")).toBe(true);
    expect(editUndo).toHaveBeenCalledWith("undo");
  });

  it("only these actions work under a sheet", () => {
    const bus = createCommandBus();
    for (const action of MENU_ACTIONS) bus.register(action, () => undefined);
    openSheet("dialog");
    expect(MENU_ACTIONS.filter((action) => bus.dispatch(action, "menu"))).toEqual([
      "about",
      "openAdd",
      "zoomIn",
      "zoomOut",
      "zoomReset",
      "customStudy",
      "openMain",
      "openBrowseWindow",
    ]);
  });
});

describe("KEYS-FOLLOWUP: under a sheet", () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it("Mod+F does nothing but is still taken: WebView2 would open its own Find bar", () => {
    const bus = createCommandBus();
    const ran = vi.fn();
    bus.register("find", ran);
    bus.register("openBrowse", ran);
    const off = installKeyboardShortcuts(bus, window, { platform: "win", nativeMenu: false });
    const input = document.createElement("input");
    openSheet("dialog").append(input);
    const F = { key: "f", code: "KeyF", ctrlKey: true };
    expect(press(F).defaultPrevented).toBe(true);
    expect(press(F, input).defaultPrevented).toBe(true);
    // Every other refused key keeps its normal effect.
    expect(press({ key: "b", code: "KeyB", ctrlKey: true }, input).defaultPrevented).toBe(false);
    off();
    expect(ran).not.toHaveBeenCalled();
  });

  it("Settings and Note Types open where they are a window, and not where a screen shows them", async () => {
    const { handlers } = buildMockHandlers("empty");
    const windowsOpen = vi.fn(handlers.windowsOpen);
    mockCommands({ ...handlers, windowsOpen });
    const bus = createCommandBus();
    const off = registerDefaultHandlers(bus, "linux");
    openSheet("dialog");
    expect(bus.dispatch("openSettings", "menu")).toBe(true);
    expect(bus.dispatch("openNoteTypes", "keyboard")).toBe(true);
    await vi.waitFor(() => {
      expect(windowsOpen.mock.calls.map(([args]) => args.window)).toEqual([
        "settings",
        "noteTypes",
      ]);
    });
    // Deck Options follows the current deck, which the sheet covers.
    expect(bus.dispatch("openDeckOptions", "menu")).toBe(false);
    // The main window's frame shows Settings as a screen, over the default.
    const go = vi.fn();
    const offFrame = bus.register("openSettings", go);
    expect(bus.dispatch("openSettings", "menu")).toBe(false);
    expect(go).not.toHaveBeenCalled();
    offFrame();
    expect(bus.dispatch("openSettings", "menu")).toBe(true);
    off();
  });
});

describe("KEYS-GUARD: keys while typing", () => {
  it("Mod+Backspace and Mod+1 edit the text, not the card", () => {
    const bus = createCommandBus();
    const ran = vi.fn();
    bus.register("deleteNote", ran);
    bus.register("flagRed", ran);
    const input = document.createElement("input");
    document.body.append(input);
    const off = installKeyboardShortcuts(bus, window, { platform: "win", nativeMenu: false });
    expect(press({ key: "Backspace", ctrlKey: true }, input).defaultPrevented).toBe(false);
    expect(press({ key: "1", code: "Digit1", ctrlKey: true }, input).defaultPrevented).toBe(false);
    expect(ran).not.toHaveBeenCalled();
    input.remove();
    press({ key: "1", code: "Digit1", ctrlKey: true });
    off();
    expect(ran).toHaveBeenCalledOnce();
  });
});

describe("KEYS-GUARD: keys the page owns", () => {
  it("are exactly the menu keys a screen also uses", () => {
    expect(MENU_ACTIONS.filter(isPageKey)).toEqual([
      "find",
      "flagRed",
      "flagOrange",
      "flagGreen",
      "flagBlue",
      "flagPink",
      "flagTurquoise",
      "flagPurple",
      "deleteNote",
      "openBrowse",
    ]);
    // A bare key never had a native accelerator: marking one would say nothing.
    for (const action of MENU_ACTIONS.filter(isPageKey)) {
      const shortcut = actionShortcut(action, "mac");
      expect(shortcut && hasCommandModifier(shortcut)).toBe(true);
    }
    expect(Object.values(table.actions).length).toBe(MENU_ACTIONS.length);
  });

  it("run from the page under a native menu, unless the page took the key first", () => {
    const bus = createCommandBus();
    const ran = vi.fn();
    bus.register("openBrowse", ran);
    const off = installKeyboardShortcuts(bus, window, { platform: "mac", nativeMenu: true });
    expect(press({ key: "b", code: "KeyB", metaKey: true }).defaultPrevented).toBe(true);
    expect(ran).toHaveBeenCalledOnce();
    // The editor's own Mod+B (bold).
    const editor = document.createElement("div");
    editor.addEventListener("keydown", (e) => {
      e.preventDefault();
    });
    document.body.append(editor);
    press({ key: "b", code: "KeyB", metaKey: true }, editor);
    editor.remove();
    off();
    expect(ran).toHaveBeenCalledOnce();
  });
});

describe("KEYS-GUARD: page keys on a layout that moves the letters", () => {
  it("Dvorak: Ctrl+X in a text field stays Cut; Ctrl+B and Ctrl+F are where they are typed", () => {
    const bus = createCommandBus();
    const browse = vi.fn();
    const find = vi.fn();
    bus.register("openBrowse", browse);
    bus.register("find", find);
    const off = installKeyboardShortcuts(bus, window, { platform: "linux", nativeMenu: true });
    const input = document.createElement("input");
    document.body.append(input);
    const cut = press({ key: "x", code: "KeyB", ctrlKey: true }, input);
    input.remove();
    expect(cut.defaultPrevented).toBe(false);
    expect(browse).not.toHaveBeenCalled();
    press({ key: "b", code: "KeyN", ctrlKey: true });
    expect(browse).toHaveBeenCalledOnce();
    press({ key: "f", code: "KeyY", ctrlKey: true });
    expect(find).toHaveBeenCalledOnce();
    // Cyrillic: the B key types и.
    press({ key: "и", code: "KeyB", ctrlKey: true });
    off();
    expect(browse).toHaveBeenCalledTimes(2);
  });
});

describe("KEYS-GUARD: a menu item that can't run here says so", () => {
  it("reports an action nothing handles, and not one a sheet stopped", async () => {
    const bus = createCommandBus();
    bus.register("buryCard", () => undefined);
    const unavailable = vi.fn();
    await connectMenuEvents(bus, unavailable);
    listener.send?.({ payload: { action: "buryCard" } });
    const sheet = openSheet("dialog");
    listener.send?.({ payload: { action: "buryCard" } });
    sheet.remove();
    expect(unavailable).not.toHaveBeenCalled();
    listener.send?.({ payload: { action: "suspendCard" } });
    expect(unavailable.mock.calls).toEqual([["suspendCard"]]);
  });
});
