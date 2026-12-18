import { vi } from "vitest";
import type { ActionContext } from "./bus";
import { createCommandBus, installKeyboardShortcuts } from "./bus";
import { isForwardedKey } from "./bus";
import { installCommandBus } from "./index";
import {
  ZOOM_ACTUAL,
  ZOOM_MAX,
  ZOOM_MIN,
  createZoomHandlers,
  registerZoomHandlers,
  stepZoom,
} from "./zoom";

function press(init: KeyboardEventInit, target: EventTarget = window): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

/** A bus with the zoom handlers on it and the factors they applied. */
function zoomBus(
  platform: "win" | "mac" | "linux" = "win",
  active: () => Element | null = () => null,
) {
  const bus = createCommandBus();
  const factors: number[] = [];
  const off = registerZoomHandlers(bus, {
    platform,
    apply: (factor) => void factors.push(factor),
    activeElement: active,
  });
  return { bus, factors, off };
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("stepZoom", () => {
  it("steps by a tenth from 100 %", () => {
    expect(stepZoom(ZOOM_ACTUAL, "zoomIn")).toBe(11);
    expect(stepZoom(ZOOM_ACTUAL, "zoomOut")).toBe(9);
  });

  it("stops exactly at the limits, 50 % and 200 %", () => {
    expect(stepZoom(ZOOM_MAX, "zoomIn")).toBe(ZOOM_MAX);
    expect(stepZoom(ZOOM_MAX - 1, "zoomIn")).toBe(ZOOM_MAX);
    expect(stepZoom(ZOOM_MIN, "zoomOut")).toBe(ZOOM_MIN);
    expect(stepZoom(ZOOM_MIN + 1, "zoomOut")).toBe(ZOOM_MIN);
  });

  it("resets to actual size from anywhere", () => {
    for (const from of [ZOOM_MIN, 7, ZOOM_ACTUAL, 13, ZOOM_MAX]) {
      expect(stepZoom(from, "zoomReset")).toBe(ZOOM_ACTUAL);
    }
  });
});

describe("the zoom handlers", () => {
  it("zoom in steps 1.0, 1.1, 1.2 and out comes back without drift", async () => {
    const { bus, factors } = zoomBus();
    bus.dispatch("zoomIn");
    bus.dispatch("zoomIn");
    bus.dispatch("zoomIn");
    bus.dispatch("zoomOut");
    bus.dispatch("zoomOut");
    bus.dispatch("zoomOut");
    await settle();
    expect(factors).toEqual([1.1, 1.2, 1.3, 1.2, 1.1, 1]);
  });

  it("does not call the webview once a limit is reached", async () => {
    const { bus, factors } = zoomBus();
    for (let i = 0; i < 15; i += 1) bus.dispatch("zoomIn");
    await settle();
    expect(factors.at(-1)).toBe(2);
    expect(factors).toHaveLength(ZOOM_MAX - ZOOM_ACTUAL);
    for (let i = 0; i < 40; i += 1) bus.dispatch("zoomOut");
    await settle();
    expect(factors.at(-1)).toBe(0.5);
    expect(Math.min(...factors)).toBe(0.5);
  });

  it("Actual Size sets 1 and does nothing when already there", async () => {
    const { bus, factors } = zoomBus();
    bus.dispatch("zoomReset");
    await settle();
    expect(factors).toEqual([]);
    bus.dispatch("zoomOut");
    bus.dispatch("zoomReset");
    await settle();
    expect(factors).toEqual([0.9, 1]);
  });

  it("each window keeps its own zoom", async () => {
    const a = zoomBus();
    const b = zoomBus();
    a.bus.dispatch("zoomIn");
    b.bus.dispatch("zoomOut");
    await settle();
    expect(a.factors).toEqual([1.1]);
    expect(b.factors).toEqual([0.9]);
  });

  it("reports a webview that cannot zoom and keeps working", async () => {
    const onError = vi.fn();
    const handlers = createZoomHandlers({
      platform: "win",
      apply: () => Promise.reject(new Error("no")),
      onError,
    });
    const context: ActionContext = { action: "zoomIn", source: "menu" };
    void handlers.zoomIn(context);
    await settle();
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it("is a fallback: a screen's own handler wins and the zoom returns when it unmounts", async () => {
    const { bus, factors } = zoomBus();
    const own = vi.fn();
    const off = bus.register("zoomIn", own);
    bus.dispatch("zoomIn");
    expect(own).toHaveBeenCalledTimes(1);
    off();
    bus.dispatch("zoomIn");
    await settle();
    expect(factors).toEqual([1.1]);
  });

  it("unregisters", () => {
    const { bus, off } = zoomBus();
    expect(bus.handles("zoomIn")).toBe(true);
    off();
    expect(bus.handles("zoomIn")).toBe(false);
  });
});

describe("the default handlers carry the zoom", () => {
  it("installCommandBus registers all three, so every window can zoom", () => {
    const bus = createCommandBus();
    const off = installCommandBus(bus, { platform: "win", tauri: false });
    for (const action of ["zoomIn", "zoomOut", "zoomReset"] as const) {
      expect(bus.handles(action), action).toBe(true);
    }
    off();
    expect(bus.handles("zoomIn")).toBe(false);
  });
});

describe("zoom keys", () => {
  function keyed(platform: "win" | "mac" | "linux", nativeMenu: boolean) {
    const { bus, factors, off } = zoomBus(platform);
    const uninstall = installKeyboardShortcuts(bus, window, { platform, nativeMenu });
    return {
      factors,
      done: () => {
        uninstall();
        off();
      },
    };
  }

  it("on Windows, Ctrl+= and Ctrl+- zoom", async () => {
    const k = keyed("win", false);
    expect(press({ ctrlKey: true, key: "=", code: "Equal" }).defaultPrevented).toBe(true);
    press({ ctrlKey: true, key: "-", code: "Minus" });
    await settle();
    expect(k.factors).toEqual([1.1, 1]);
    k.done();
  });

  it("Ctrl++ (Shift+=), the numpad plus and the numpad minus zoom too", async () => {
    const k = keyed("win", false);
    press({ ctrlKey: true, shiftKey: true, key: "+", code: "Equal" });
    press({ ctrlKey: true, key: "+", code: "NumpadAdd" });
    press({ ctrlKey: true, key: "-", code: "NumpadSubtract" });
    await settle();
    expect(k.factors).toEqual([1.1, 1.2, 1.1]);
    k.done();
  });

  it("with a native menu the aliases still reach the page: Cmd+Shift+= zooms in", async () => {
    const k = keyed("mac", true);
    press({ metaKey: true, shiftKey: true, key: "+", code: "Equal" });
    // The table accelerator itself stays the menu's: the page ignores it.
    press({ metaKey: true, key: "=", code: "Equal" });
    await settle();
    expect(k.factors).toEqual([1.1]);
    k.done();
  });

  it("does not take Alt, or Ctrl on a Mac, with the plus", async () => {
    const k = keyed("mac", true);
    press({ metaKey: true, altKey: true, key: "+", code: "Equal" });
    press({ ctrlKey: true, key: "+", code: "Equal" });
    press({ key: "+", code: "Equal" });
    await settle();
    expect(k.factors).toEqual([]);
    k.done();
  });

  it("an editor that took Ctrl+= (subscript) gets no zoom", async () => {
    const k = keyed("win", false);
    const field = document.createElement("div");
    field.contentEditable = "true";
    field.addEventListener("keydown", (e) => {
      if (e.ctrlKey && e.key === "=") e.preventDefault();
    });
    document.body.append(field);
    press({ ctrlKey: true, key: "=", code: "Equal" }, field);
    await settle();
    expect(k.factors).toEqual([]);
    // Ctrl+- is not the editor's: it zooms.
    press({ ctrlKey: true, key: "-", code: "Minus" }, field);
    await settle();
    expect(k.factors).toEqual([0.9]);
    field.remove();
    k.done();
  });
});

describe("a menu zoom while an editor is focused (the native accelerator took the key)", () => {
  function focusedEditor(consume: (e: KeyboardEvent) => boolean) {
    const field = document.createElement("div");
    field.contentEditable = "true";
    const seen: KeyboardEvent[] = [];
    field.addEventListener("keydown", (e) => {
      seen.push(e);
      if (consume(e)) e.preventDefault();
    });
    document.body.append(field);
    return { field, seen };
  }

  it("is handed to the editor as the key, and a consumed key is not also a zoom", async () => {
    const { field, seen } = focusedEditor((e) => e.key === "=");
    const { bus, factors } = zoomBus("linux", () => field);
    bus.dispatch("zoomIn", "menu");
    await settle();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.ctrlKey).toBe(true);
    expect(seen[0]?.key).toBe("=");
    expect(factors).toEqual([]);
    field.remove();
  });

  it("zooms when the editor does not use the key", async () => {
    const { field, seen } = focusedEditor(() => false);
    const { bus, factors } = zoomBus("linux", () => field);
    bus.dispatch("zoomOut", "menu");
    await settle();
    expect(seen).toHaveLength(1);
    expect(factors).toEqual([0.9]);
    field.remove();
  });

  it("uses Cmd on a Mac and never offers Actual Size to the editor", async () => {
    const { field, seen } = focusedEditor(() => true);
    const { bus, factors } = zoomBus("mac", () => field);
    bus.dispatch("zoomIn", "menu");
    expect(seen[0]?.metaKey).toBe(true);
    expect(seen[0]?.ctrlKey).toBe(false);
    bus.dispatch("zoomOut", "menu");
    bus.dispatch("zoomReset", "menu");
    await settle();
    expect(seen).toHaveLength(2);
    expect(factors).toEqual([]);
    field.remove();
  });

  it("only a menu delivery is offered to the editor: the palette zooms", async () => {
    const { field, seen } = focusedEditor(() => true);
    const { bus, factors } = zoomBus("linux", () => field);
    bus.dispatch("zoomIn", "palette");
    await settle();
    expect(seen).toEqual([]);
    expect(factors).toEqual([1.1]);
    field.remove();
  });
});

describe("one menu zoom is one step (the forwarded key must not zoom twice)", () => {
  for (const [platform, nativeMenu] of [
    ["linux", true],
    ["mac", true],
    // Not a real combination (Windows has no native menu), but it is the one where the bus
    // handles command keys itself, so it is the one that would pick the forwarded key up.
    ["win", false],
  ] as const) {
    it(`${platform} (native menu: ${String(nativeMenu)}), no editor focused`, async () => {
      const { bus, factors, off } = zoomBus(platform, () => document.body);
      const uninstall = installKeyboardShortcuts(bus, window, { platform, nativeMenu });
      bus.dispatch("zoomIn", "menu");
      await settle();
      expect(factors).toEqual([1.1]);
      bus.dispatch("zoomOut", "menu");
      await settle();
      expect(factors).toEqual([1.1, 1]);
      uninstall();
      off();
    });
  }
});

describe("the forwarded key belongs to the editor alone", () => {
  it("is marked, and the bus's key bindings ignore it", async () => {
    const { bus, factors, off } = zoomBus("win");
    const uninstall = installKeyboardShortcuts(bus, window, { platform: "win", nativeMenu: false });
    const field = document.createElement("input");
    document.body.append(field);
    let seen: KeyboardEvent | null = null;
    field.addEventListener("keydown", (e) => {
      seen = e;
    });
    const rebuilt = createZoomHandlers({ platform: "win", activeElement: () => field });
    void rebuilt.zoomIn({ action: "zoomIn", source: "menu" });
    expect(seen).not.toBeNull();
    expect(isForwardedKey(seen as unknown as KeyboardEvent)).toBe(true);
    // The bus saw that event bubble to the window and did nothing with it.
    await settle();
    expect(factors).toEqual([]);
    field.remove();
    uninstall();
    off();
  });
});
