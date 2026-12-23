/**
 * Kbd / shortcut formatting (DESIGN_SYSTEM §6), Badge and CountPill (§3, §7).
 */
import { render, screen } from "@testing-library/react";
import { setLocale } from "../../i18n";
import { renderThemed } from "../testing";
import { Badge, CountPill, formatCount, formatShortcut, Kbd, parseShortcut, shortcutText } from ".";

describe("formatShortcut (§6 Mod abstraction)", () => {
  it("renders Mod as ⌘ on macOS, in Apple's ⌃⌥⇧⌘ order", () => {
    expect(formatShortcut("Mod+Shift+K", "mac")).toEqual(["⇧", "⌘", "K"]);
    expect(formatShortcut("Shift+Alt+Ctrl+Mod+Z", "mac")).toEqual(["⌃", "⌥", "⇧", "⌘", "Z"]);
    expect(formatShortcut("Mod+Backspace", "mac")).toEqual(["⌘", "⌫"]);
    expect(formatShortcut("Mod+Enter", "mac")).toEqual(["⌘", "↩"]);
  });

  it("renders Ctrl Alt Shift names elsewhere", () => {
    expect(formatShortcut("Mod+Shift+K", "win")).toEqual(["Ctrl", "Shift", "K"]);
    expect(formatShortcut("Shift+Alt+Mod+z", "linux")).toEqual(["Ctrl", "Alt", "Shift", "Z"]);
    expect(formatShortcut("Escape", "win")).toEqual(["Esc"]);
  });

  it("handles the plus key and translated names", () => {
    expect(parseShortcut("Mod++")).toEqual(["Mod", "+"]);
    expect(formatShortcut("Mod++", "mac")).toEqual(["⌘", "+"]);
    expect(formatShortcut("Mod+Shift+K", "win", { Mod: "Strg", Shift: "Umschalt" })).toEqual([
      "Strg",
      "Umschalt",
      "K",
    ]);
  });

  it("joins into one string: glyphs run together on macOS, names with + elsewhere", () => {
    expect(shortcutText("Mod+Shift+K", "mac")).toBe("⇧⌘K");
    expect(shortcutText("Mod+Shift+K", "linux")).toBe("Ctrl+Shift+K");
    expect(shortcutText("Mod+Backspace", "win")).toBe("Ctrl+Backspace");
  });
});

describe("Kbd", () => {
  it("renders nested <kbd> chips in the provider's platform glyphs", () => {
    const { container } = renderThemed(<Kbd shortcut="Mod+Shift+K" />, { platform: "mac" });
    const outer = container.querySelector("kbd");
    expect(outer?.querySelectorAll("kbd")).toHaveLength(3);
    expect(outer).toHaveTextContent("⇧⌘K");
  });

  it("accepts literal keys and an explicit platform", () => {
    const { container, rerender } = render(<Kbd keys={["1"]} />);
    expect(container).toHaveTextContent("1");
    rerender(<Kbd shortcut="Mod+Z" platform="win" />);
    expect(container).toHaveTextContent("CtrlZ");
  });

  // Study's two key hints (§5.3): one flat <kbd>, no chip wrapper, so the reviewer's picture holds.
  it("onButton: one <kbd> ring hint in the label's colour, inside a filled pill", () => {
    const { container } = render(<Kbd keys={["Space"]} variant="onButton" aria-hidden="true" />);
    const kbds = container.querySelectorAll("kbd");
    expect(kbds).toHaveLength(1);
    expect(kbds[0]?.getAttribute("class")).toBe(
      "rounded-xs px-1 font-sans text-fine font-normal text-current ring-1 ring-current ring-inset",
    );
    expect(kbds[0]).toHaveAttribute("aria-hidden", "true");
    expect(kbds[0]).toHaveTextContent("Space");
  });

  it("plain: one bare <kbd> digit that takes its type from the line around it", () => {
    const { container } = render(<Kbd keys={["3"]} variant="plain" />);
    const kbds = container.querySelectorAll("kbd");
    expect(kbds).toHaveLength(1);
    expect(kbds[0]?.getAttribute("class")).toBe("font-sans tabular-nums");
    expect(kbds[0]).not.toHaveAttribute("aria-hidden");
    expect(kbds[0]).toHaveTextContent("3");
  });
});

describe("Badge", () => {
  it("renders its text with tone classes from contrast-tested pairs", () => {
    render(<Badge tone="accent">New</Badge>);
    const badge = screen.getByText("New");
    expect(badge).toHaveAttribute("data-tone", "accent");
    expect(badge.className).toContain("bg-accent text-accent-fg");
  });
});

describe("CountPill", () => {
  it("caps large counts and gives screen readers the label instead of the number", () => {
    render(<CountPill count={12345} kind="review" label="12,345 to review" />);
    expect(screen.getByText("9,999+")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("12,345 to review")).toHaveClass("sr-only");
  });

  it("dims zero counts", () => {
    render(<CountPill count={0} kind="new" />);
    const pill = screen.getByText("0").parentElement;
    expect(pill).toHaveAttribute("data-zero");
    expect(pill?.className).toContain("text-label-3");
    expect(pill?.className).not.toContain("text-count-new");
  });

  it("formatCount truncates, floors at zero and caps", () => {
    expect(formatCount(3.7)).toBe("3");
    expect(formatCount(-2)).toBe("0");
    expect(formatCount(1000, 999)).toBe("999+");
  });

  it("formatCount groups by the app's locale, with one number format for all rows", () => {
    expect(formatCount(9999)).toBe("9,999");
    expect(formatCount(18_204)).toBe("9,999+");
    expect(formatCount(188_204, Infinity)).toBe("188,204");
    setLocale("de");
    try {
      expect(formatCount(18_204)).toBe("9.999+");
      // The Decks list formats three counts for every row: no new format per call.
      const built = vi.spyOn(Intl, "NumberFormat");
      expect(formatCount(1234)).toBe("1.234");
      expect(built).not.toHaveBeenCalled();
      built.mockRestore();
    } finally {
      setLocale("en");
    }
  });
});
