/**
 * The palette in the Apple-web type (AW-REST-r1, DESIGN_SYSTEM §3 "Menus, popovers, tooltips,
 * command palette": items `ui`, shortcut hints `fine`; §2.2 map). Structure only: the popover
 * surface, focus handling and ranking have their own tests.
 */
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../design/testing";
import { CommandPalette } from "./CommandPalette";
import type { PaletteItem } from "./palette-model";

const OLD_TOKEN =
  /\btext-(?:body|callout|footnote|headline|subheadline|title-\d|large-title)\b|\bshadow-raised\b/;

const ITEMS: readonly PaletteItem[] = [
  {
    id: "action:openAdd",
    title: "Add Notes",
    group: "actions",
    shortcut: "Mod+E",
    run: () => undefined,
  },
  { id: "go:decks", title: "Go to Decks", group: "navigation", run: () => undefined },
];

function renderOpen() {
  return renderThemed(
    <CommandPalette
      open
      onOpenChange={() => undefined}
      getItems={() => ITEMS}
      recentsStorage={null}
    />,
  );
}

/** Every element of the open palette whose class names an old type or shadow token. */
function oldTokenClasses(root: Element): string[] {
  return [root, ...root.querySelectorAll("*")]
    .map((el) => el.getAttribute("class") ?? "")
    .filter((cls) => OLD_TOKEN.test(cls));
}

describe("command palette type (AW-REST-r1)", () => {
  it("uses no old type token: items ui, group headers ui semibold, hints fine", async () => {
    renderOpen();
    const dialog = await screen.findByRole("dialog", { name: "Command Palette" });
    expect(oldTokenClasses(dialog)).toEqual([]);
    const option = within(dialog).getByRole("option", { name: /Add Notes/ });
    expect(option).toHaveClass("text-ui");
    const group = within(dialog).getAllByRole("group")[0];
    const header = group?.querySelector("[role=presentation]");
    expect(header).toHaveClass("text-ui", "font-semibold");
    const hint = option.querySelector(":scope > kbd");
    expect(hint).toHaveClass("text-fine");
  });

  it("the empty state uses no old type token", async () => {
    renderOpen();
    const dialog = await screen.findByRole("dialog", { name: "Command Palette" });
    await userEvent.type(screen.getByRole("combobox"), "zzzzqqq");
    expect(within(dialog).getByRole("status")).toBeInTheDocument();
    expect(oldTokenClasses(dialog)).toEqual([]);
  });
});
