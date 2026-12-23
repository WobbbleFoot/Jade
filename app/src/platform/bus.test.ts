import { mockCommands } from "../ipc/bindings";
import { buildMockHandlers } from "../ipc/mock/install";
import {
  type ActionHandler,
  createCommandBus,
  DECLINED,
  installKeyboardShortcuts,
  isEditableTarget,
} from "./bus";
import { installCommandBus } from "./index";
import { currentWindowKind } from "./windows";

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
    bus.register("openBrowse", handler);
    const off = installKeyboardShortcuts(bus, window, { platform: "mac", nativeMenu: true });
    press({ key: "b", code: "KeyB", metaKey: true });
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
