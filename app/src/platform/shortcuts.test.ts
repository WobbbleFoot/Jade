import { APP_NAME } from "../config/brand";
import {
  MENU_ACTIONS,
  actionShortcut,
  actionShortcutLabel,
  actionTitle,
  windowTitle,
} from "./catalogue";
import { type KeyLike, formatShortcut, matchesShortcut, parseShortcut } from "./shortcuts";

const key = (init: Partial<KeyLike> & Pick<KeyLike, "key">): KeyLike => ({
  code: "",
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...init,
});

describe("parseShortcut", () => {
  it("parses modifiers and keys", () => {
    expect(parseShortcut("Mod+Shift+N")).toEqual({
      primary: true,
      ctrl: false,
      alt: false,
      shift: true,
      key: "N",
    });
    expect(parseShortcut("Space").key).toBe("Space");
    expect(parseShortcut("Mod+-").key).toBe("-");
  });

  it("rejects what the Rust parser rejects", () => {
    for (const bad of ["Mod+Mod+A", "Hyper+A", "Mod+n", "Mod+", "F13"]) {
      expect(() => parseShortcut(bad)).toThrow();
    }
  });
});

describe("formatShortcut (DESIGN_SYSTEM §6 glyphs)", () => {
  it("uses Apple glyph order on macOS", () => {
    expect(formatShortcut(parseShortcut("Mod+Shift+N"), "mac")).toBe("⇧⌘N");
    expect(formatShortcut(parseShortcut("Mod+Ctrl+S"), "mac")).toBe("⌃⌘S");
    expect(formatShortcut(parseShortcut("Mod+Alt+N"), "mac")).toBe("⌥⌘N");
    expect(formatShortcut(parseShortcut("Mod+Backspace"), "mac")).toBe("⌘⌫");
  });

  it("spells modifiers out elsewhere", () => {
    expect(formatShortcut(parseShortcut("Mod+Shift+N"), "win")).toBe("Ctrl+Shift+N");
    expect(formatShortcut(parseShortcut("Mod+Alt+S"), "linux")).toBe("Ctrl+Alt+S");
    expect(formatShortcut(parseShortcut("Escape"), "linux")).toBe("Esc");
  });
});

describe("matchesShortcut", () => {
  const modN = parseShortcut("Mod+N");

  it("maps Mod to ⌘ on macOS and Ctrl elsewhere", () => {
    expect(matchesShortcut(modN, key({ key: "n", code: "KeyN", metaKey: true }), "mac")).toBe(true);
    expect(matchesShortcut(modN, key({ key: "n", code: "KeyN", ctrlKey: true }), "mac")).toBe(
      false,
    );
    expect(matchesShortcut(modN, key({ key: "n", code: "KeyN", ctrlKey: true }), "win")).toBe(true);
    expect(matchesShortcut(modN, key({ key: "n", code: "KeyN", metaKey: true }), "linux")).toBe(
      false,
    );
  });

  it("uses the physical key when Option changes the character", () => {
    const shortcut = parseShortcut("Mod+Alt+N");
    const event = key({ key: "˜", code: "KeyN", metaKey: true, altKey: true });
    expect(matchesShortcut(shortcut, event, "mac")).toBe(true);
  });

  it("goes by the letter typed, and by the key's place only when no Latin letter came (KEYS-GUARD)", () => {
    const modB = parseShortcut("Mod+B");
    const ctrl = (typed: string, code: string, more: Partial<KeyLike> = {}) =>
      matchesShortcut(modB, key({ key: typed, code, ctrlKey: true, ...more }), "linux");
    // Dvorak: the B key types x (Cut), the N key types b.
    expect(ctrl("x", "KeyB")).toBe(false);
    expect(ctrl("b", "KeyN")).toBe(true);
    // Cyrillic, Greek, Arabic: no Latin letter, so the key's place counts.
    for (const typed of ["и", "β", "لا"]) expect(ctrl(typed, "KeyB")).toBe(true);
    // Caps Lock, and Shift: the case never matters, Shift itself does.
    expect(ctrl("B", "KeyB")).toBe(true);
    expect(ctrl("B", "KeyB", { shiftKey: true })).toBe(false);
    expect(
      matchesShortcut(
        parseShortcut("Mod+Shift+N"),
        key({ key: "N", code: "KeyL", ctrlKey: true, shiftKey: true }),
        "linux",
      ),
    ).toBe(true);
  });

  it("goes by the key's place under Alt, and for the digit row (KEYS-GUARD)", () => {
    // Option types another character; on some layouts that is a Latin letter.
    const optionN = key({ key: "b", code: "KeyN", metaKey: true, altKey: true });
    expect(matchesShortcut(parseShortcut("Mod+Alt+N"), optionN, "mac")).toBe(true);
    expect(matchesShortcut(parseShortcut("Mod+Alt+B"), optionN, "mac")).toBe(false);
    // French AZERTY and a Persian layout.
    for (const typed of ["&", "۱"])
      expect(
        matchesShortcut(
          parseShortcut("Mod+1"),
          key({ key: typed, code: "Digit1", ctrlKey: true }),
          "linux",
        ),
      ).toBe(true);
  });

  it("requires exact Shift for letters and digits but not punctuation", () => {
    expect(matchesShortcut(parseShortcut("1"), key({ key: "1", code: "Digit1" }), "mac")).toBe(
      true,
    );
    const shifted = key({ key: "!", code: "Digit1", shiftKey: true });
    expect(matchesShortcut(parseShortcut("1"), shifted, "mac")).toBe(false);
    expect(matchesShortcut(parseShortcut("!"), shifted, "mac")).toBe(true);
    expect(matchesShortcut(parseShortcut("Space"), key({ key: " ", code: "Space" }), "win")).toBe(
      true,
    );
  });
});

describe("the action table", () => {
  it("parses on every platform and never collides", () => {
    for (const platform of ["mac", "win", "linux"] as const) {
      const seen = new Map<string, string>();
      for (const action of MENU_ACTIONS) {
        const label = actionShortcutLabel(action, platform);
        if (!label) continue;
        expect(seen.get(label), `${action} vs ${seen.get(label) ?? ""} on ${platform}`).toBe(
          undefined,
        );
        seen.set(label, action);
      }
    }
  });

  it("never uses a key the system takes first (GAP-SCREENS G14)", () => {
    // macOS: the Dock, Hide Others, Hide, Minimise, Log Out, Lock Screen, screenshots.
    const mac = ["⌥⌘D", "⌥⌘H", "⌘H", "⌘M", "⇧⌘Q", "⌃⌘Q", "⇧⌘3", "⇧⌘4", "⇧⌘5"];
    // GNOME on Ubuntu: show the desktop, a terminal, lock, log out; IBus: Unicode, emoji.
    const linux = ["D", "T", "L", "Delete"].map((k) => `Ctrl+Alt+${k}`);
    linux.push("Ctrl+Shift+U", "Ctrl+Shift+E");
    for (const action of MENU_ACTIONS) {
      expect(mac, action).not.toContain(actionShortcutLabel(action, "mac"));
      expect(linux, action).not.toContain(actionShortcutLabel(action, "linux"));
    }
  });

  it("titles expand the app name", () => {
    expect(actionTitle("about")).toBe(`About ${APP_NAME}`);
    expect(windowTitle("main")).toBe(APP_NAME);
    expect(windowTitle("noteTypes")).toBe("Note Types");
  });

  it("uses the non-mac override", () => {
    expect(actionShortcutLabel("toggleSidebar", "mac")).toBe("⌃⌘S");
    expect(actionShortcutLabel("toggleSidebar", "win")).toBe("Ctrl+Alt+S");
    expect(actionShortcut("customStudy", "mac")).toBeNull();
  });
});
