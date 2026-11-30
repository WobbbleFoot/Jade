/**
 * The palette's type-ahead hand-over (PREACT-FOCUS): keys buffered between the shortcut and the
 * input taking focus are drained when the palette mounts. The real buffer and the real palette;
 * no timers. The buffered Escape matters because type-ahead.ts stops that key in the capture phase,
 * so Base UI never sees it and only `takeTypeAhead` can close the palette again.
 */
import { screen } from "@testing-library/react";
import { renderThemed } from "../design/testing";
import { CommandPalette } from "./CommandPalette";
import type { PaletteItem } from "./palette-model";
import { armTypeAhead, disarmTypeAhead } from "./type-ahead";

const ITEMS: readonly PaletteItem[] = [
  { id: "action:sync", title: "Sync…", group: "actions", run: () => undefined },
  { id: "go:decks", title: "Go to Decks", group: "navigation", run: () => undefined },
  { id: "go:stats", title: "Go to Statistics", group: "navigation", run: () => undefined },
];

function press(key: string): void {
  document.body.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
}

function renderOpen(onOpenChange: (open: boolean) => void) {
  return renderThemed(
    <CommandPalette
      open
      onOpenChange={onOpenChange}
      getItems={() => ITEMS}
      recentsStorage={null}
    />,
  );
}

afterEach(() => {
  disarmTypeAhead();
});

describe("CommandPalette type-ahead hand-over", () => {
  it("closes once when Escape was pressed before the palette mounted", () => {
    const onOpenChange = vi.fn();
    armTypeAhead();
    press("Escape");
    renderOpen(onOpenChange);
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("takes the typed text into the query and filters, without closing", () => {
    const onOpenChange = vi.fn();
    armTypeAhead();
    for (const key of ["s", "y", "x", "Backspace", "n"]) press(key);
    renderOpen(onOpenChange);
    const input = screen.getByRole("combobox");
    expect(input).toHaveValue("syn");
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent("Sync…");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(input).toHaveAttribute("aria-activedescendant", options[0]?.id);
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});
