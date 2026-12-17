/**
 * Overlays (P10.04): Menu, ContextMenu, Popover, Dialog, Sheet, Alert. Interaction tests for the
 * a11y contract: roles and names, focus moves in and is trapped, Escape closes, focus returns to
 * the trigger, keyboard shortcuts.
 */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { renderThemed } from "../testing";
import {
  Alert,
  ALERT_POPUP,
  Button,
  ContextMenu,
  Dialog,
  DialogClose,
  Menu,
  MENU_GROUP_LABEL,
  MENU_ITEM,
  MENU_POPUP,
  MenuCheckboxItem,
  MenuGroup,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MODAL_DESCRIPTION,
  MODAL_FOOTER,
  MODAL_POPUP,
  MODAL_TITLE,
  Popover,
  POPOVER_POPUP,
  POPOVER_TITLE,
  Sheet,
  Submenu,
  TOAST,
  TOOLTIP_POPUP,
} from ".";

describe("Menu", () => {
  function Example({ onAdd = () => undefined, onDelete = () => undefined }) {
    const [hidden, setHidden] = useState(false);
    const [sort, setSort] = useState("due");
    return (
      <Menu trigger={<Button>Actions</Button>}>
        <MenuItem shortcut="Mod+N" onSelect={onAdd}>
          Add
        </MenuItem>
        <MenuItem disabled>Unavailable</MenuItem>
        <MenuCheckboxItem checked={hidden} onCheckedChange={setHidden}>
          Show hidden
        </MenuCheckboxItem>
        <MenuSeparator />
        <MenuRadioGroup label="Sort by" value={sort} onValueChange={setSort}>
          <MenuRadioItem value="due">Due</MenuRadioItem>
          <MenuRadioItem value="name">Name</MenuRadioItem>
        </MenuRadioGroup>
        <MenuGroup label="More">
          <Submenu label="Move to">
            <MenuItem>Spanish</MenuItem>
          </Submenu>
        </MenuGroup>
        <MenuItem destructive onSelect={onDelete}>
          Delete
        </MenuItem>
      </Menu>
    );
  }

  it("opens from the trigger, runs an item and restores focus", async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();
    renderThemed(<Example onAdd={onAdd} />, { platform: "mac" });
    const trigger = screen.getByRole("button", { name: "Actions" });
    await user.click(trigger);
    const menu = await screen.findByRole("menu");
    const add = within(menu).getByRole("menuitem", { name: /Add/ });
    // Shortcut column in the platform's glyphs.
    expect(add).toHaveTextContent("⌘N");
    await user.click(add);
    expect(onAdd).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });
    expect(trigger).toHaveFocus();
  });

  it("shows shortcuts as Ctrl+N off macOS", async () => {
    const user = userEvent.setup();
    renderThemed(<Example />, { platform: "linux" });
    await user.click(screen.getByRole("button", { name: "Actions" }));
    expect(await screen.findByRole("menuitem", { name: /Add/ })).toHaveTextContent("Ctrl+N");
  });

  it("is keyboard operable: arrows, Enter, Escape", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    renderThemed(<Example onDelete={onDelete} />);
    const trigger = screen.getByRole("button", { name: "Actions" });
    act(() => {
      trigger.focus();
    });
    await user.keyboard("{Enter}");
    const menu = await screen.findByRole("menu");
    await waitFor(() => {
      expect(within(menu).getByRole("menuitem", { name: /Add/ })).toHaveFocus();
    });
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });
    expect(trigger).toHaveFocus();

    await user.keyboard("{Enter}");
    await screen.findByRole("menu");
    await user.keyboard("{End}{Enter}");
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it("checkbox and radio items show checkmarks", async () => {
    const user = userEvent.setup();
    renderThemed(<Example />);
    await user.click(screen.getByRole("button", { name: "Actions" }));
    const box = await screen.findByRole("menuitemcheckbox", { name: "Show hidden" });
    expect(box).toHaveAttribute("aria-checked", "false");
    await user.click(box);
    expect(box).toHaveAttribute("aria-checked", "true");
    // Checkbox items keep the menu open.
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(box.querySelector("svg")).not.toBeNull();

    const due = screen.getByRole("menuitemradio", { name: "Due" });
    const name = screen.getByRole("menuitemradio", { name: "Name" });
    expect(due).toHaveAttribute("aria-checked", "true");
    await user.click(name);
    expect(name).toHaveAttribute("aria-checked", "true");
    expect(due).toHaveAttribute("aria-checked", "false");
  });

  it("disabled items are announced and inert", async () => {
    const user = userEvent.setup();
    renderThemed(<Example />);
    await user.click(screen.getByRole("button", { name: "Actions" }));
    const item = await screen.findByRole("menuitem", { name: "Unavailable" });
    expect(item).toHaveAttribute("aria-disabled", "true");
  });

  it("opens a submenu", async () => {
    const user = userEvent.setup();
    renderThemed(<Example />);
    await user.click(screen.getByRole("button", { name: "Actions" }));
    const sub = await screen.findByRole("menuitem", { name: /Move to/ });
    act(() => {
      sub.focus();
    });
    await user.keyboard("{ArrowRight}");
    expect(await screen.findByRole("menuitem", { name: "Spanish" })).toBeInTheDocument();
  });

  it("passes aria-describedby through to the item", async () => {
    const user = userEvent.setup();
    renderThemed(
      <>
        <p id="why-not">Keep at least one.</p>
        <Menu trigger={<Button>Actions</Button>}>
          <MenuItem disabled aria-describedby="why-not">
            Delete
          </MenuItem>
        </Menu>
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Actions" }));
    const item = await screen.findByRole("menuitem", { name: "Delete" });
    expect(item).toHaveAttribute("aria-describedby", "why-not");
    expect(item).toHaveAccessibleDescription("Keep at least one.");
  });

  it("adds no aria-describedby attribute when the prop is absent", async () => {
    const user = userEvent.setup();
    renderThemed(
      <Menu trigger={<Button>Actions</Button>}>
        <MenuItem disabled>Delete</MenuItem>
        <MenuItem>Add</MenuItem>
      </Menu>,
    );
    await user.click(screen.getByRole("button", { name: "Actions" }));
    const menu = await screen.findByRole("menu");
    const disabled = within(menu).getByRole("menuitem", { name: "Delete" });
    const enabled = within(menu).getByRole("menuitem", { name: "Add" });
    for (const item of [disabled, enabled]) {
      expect(item).not.toHaveAttribute("aria-describedby");
    }
    // The attribute set is the one the item rendered before the prop existed.
    expect(disabled.getAttributeNames().sort()).toEqual(
      ["aria-disabled", "class", "data-disabled", "id", "role", "tabindex"].sort(),
    );
  });
});

describe("ContextMenu", () => {
  it("opens on right-click with the shared items", async () => {
    const onRename = vi.fn();
    renderThemed(
      <ContextMenu
        label="Deck actions"
        content={
          <MenuItem shortcut="Mod+R" onSelect={onRename}>
            Rename
          </MenuItem>
        }
      >
        <div>Spanish</div>
      </ContextMenu>,
    );
    fireEvent.contextMenu(screen.getByText("Spanish"));
    const menu = await screen.findByRole("menu", { name: "Deck actions" });
    const user = userEvent.setup();
    await user.click(within(menu).getByRole("menuitem", { name: /Rename/ }));
    expect(onRename).toHaveBeenCalledOnce();
  });
});

describe("Popover", () => {
  it("opens, names itself with the title, closes on Escape and restores focus", async () => {
    const user = userEvent.setup();
    renderThemed(
      <Popover trigger={<Button>Info</Button>} title="Deck info">
        <button type="button">Inside</button>
      </Popover>,
    );
    const trigger = screen.getByRole("button", { name: "Info" });
    await user.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Deck info" });
    expect(within(dialog).getByRole("button", { name: "Inside" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(trigger).toHaveFocus();
  });
});

describe("Dialog and Sheet", () => {
  function SheetExample({ placement }: { placement?: "attached" | "centered" }) {
    return (
      <Sheet
        trigger={<Button>Rename</Button>}
        title="Rename deck"
        description="Names can contain ::"
        placement={placement}
        footer={
          <>
            <DialogClose>
              <Button>Cancel</Button>
            </DialogClose>
            <Button variant="primary">Save</Button>
          </>
        }
      >
        <input aria-label="Name" />
      </Sheet>
    );
  }

  it("is a labelled, described modal dialog", async () => {
    const user = userEvent.setup();
    renderThemed(<SheetExample />);
    await user.click(screen.getByRole("button", { name: "Rename" }));
    const dialog = await screen.findByRole("dialog", { name: "Rename deck" });
    expect(dialog).toHaveAccessibleDescription("Names can contain ::");
  });

  it("moves focus in, traps Tab, closes on Escape and restores focus", async () => {
    const user = userEvent.setup();
    renderThemed(<SheetExample />);
    const trigger = screen.getByRole("button", { name: "Rename" });
    await user.click(trigger);
    const dialog = await screen.findByRole("dialog");
    const name = within(dialog).getByRole("textbox", { name: "Name" });
    await waitFor(() => {
      expect(name).toHaveFocus();
    });
    // Tab cycles inside the dialog (Base UI's focus guards redirect focus that leaves it).
    const visited = new Set<Element | null>();
    for (let i = 0; i < 5; i += 1) {
      await user.tab();
      await waitFor(() => {
        expect(dialog.contains(document.activeElement)).toBe(true);
      });
      visited.add(document.activeElement);
    }
    expect(visited.size).toBe(3); // name, Cancel, Save — and round again
    await user.tab({ shift: true });
    await waitFor(() => {
      expect(dialog.contains(document.activeElement)).toBe(true);
    });

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(trigger).toHaveFocus();
  });

  it("DialogClose closes it", async () => {
    const user = userEvent.setup();
    renderThemed(<SheetExample />);
    await user.click(screen.getByRole("button", { name: "Rename" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  it("is attached to the window top on macOS and centred elsewhere", async () => {
    const user = userEvent.setup();
    const mac = renderThemed(<SheetExample />, { platform: "mac" });
    await user.click(screen.getByRole("button", { name: "Rename" }));
    expect(await screen.findByRole("dialog")).toHaveAttribute("data-placement", "attached");
    mac.unmount();

    renderThemed(<SheetExample />, { platform: "win" });
    await user.click(screen.getByRole("button", { name: "Rename" }));
    expect(await screen.findByRole("dialog")).toHaveAttribute("data-placement", "centered");
  });

  it("Dialog is centred and controlled", async () => {
    const onOpenChange = vi.fn();
    renderThemed(
      <Dialog open onOpenChange={onOpenChange} title="About">
        <p>Version 1</p>
      </Dialog>,
    );
    const dialog = await screen.findByRole("dialog", { name: "About" });
    expect(dialog).toHaveAttribute("data-placement", "centered");
    const user = userEvent.setup();
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

describe("Alert", () => {
  function AlertExample(props: {
    destructive?: boolean;
    onConfirm?: () => void | Promise<void>;
    onCancel?: () => void;
  }) {
    return (
      <Alert
        trigger={<Button>Delete</Button>}
        title="Delete “Spanish”?"
        message="Its 1,204 cards will be deleted too."
        confirmLabel="Delete deck"
        cancelLabel="Cancel"
        destructive={props.destructive}
        onConfirm={props.onConfirm ?? (() => undefined)}
        onCancel={props.onCancel}
      />
    );
  }

  it("is an alertdialog; destructive focuses Cancel, action on the right", async () => {
    const user = userEvent.setup();
    renderThemed(<AlertExample destructive />);
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const alert = await screen.findByRole("alertdialog", { name: "Delete “Spanish”?" });
    expect(alert).toHaveAccessibleDescription("Its 1,204 cards will be deleted too.");
    const buttons = within(alert).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Cancel", "Delete deck"]);
    await waitFor(() => {
      expect(buttons[0]).toHaveFocus();
    });
    expect(buttons[1]).toHaveAttribute("aria-keyshortcuts", "Control+Backspace");
  });

  it("non-destructive focuses the action", async () => {
    const user = userEvent.setup();
    renderThemed(<AlertExample />);
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const alert = await screen.findByRole("alertdialog");
    await waitFor(() => {
      expect(within(alert).getByRole("button", { name: "Delete deck" })).toHaveFocus();
    });
  });

  it("⌘⌫ confirms a destructive alert (Mod = ⌘ on macOS)", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    renderThemed(<AlertExample destructive onConfirm={onConfirm} />, { platform: "mac" });
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await screen.findByRole("alertdialog");
    await user.keyboard("{Control>}{Backspace}{/Control}");
    expect(onConfirm).not.toHaveBeenCalled();
    await user.keyboard("{Meta>}{Backspace}{/Meta}");
    expect(onConfirm).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
  });

  it("Escape cancels and restores focus", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    renderThemed(<AlertExample destructive onCancel={onCancel} onConfirm={onConfirm} />);
    const trigger = screen.getByRole("button", { name: "Delete" });
    await user.click(trigger);
    await screen.findByRole("alertdialog");
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(trigger).toHaveFocus();
  });

  it("shows progress while an async action runs and stays open if it fails", async () => {
    const user = userEvent.setup();
    let reject: (error: Error) => void = () => undefined;
    const onConfirm = vi.fn(
      () =>
        new Promise<void>((_resolve, rej) => {
          reject = rej;
        }),
    );
    renderThemed(<AlertExample destructive onConfirm={onConfirm} />);
    await user.click(screen.getByRole("button", { name: "Delete" }));
    const alert = await screen.findByRole("alertdialog");
    await user.click(within(alert).getByRole("button", { name: "Delete deck" }));
    expect(within(alert).getByRole("button", { name: "Delete deck" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
    await act(async () => {
      reject(new Error("disk full"));
      await Promise.resolve();
    });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
    expect(within(alert).getByRole("button", { name: "Delete deck" })).not.toHaveAttribute(
      "aria-busy",
    );
  });
});

describe("motion invariants", () => {
  it("overlay surfaces animate transform/opacity only and drop movement under Reduce Motion", () => {
    const surfaces = [
      MENU_POPUP,
      POPOVER_POPUP,
      MODAL_POPUP.centered,
      MODAL_POPUP.attached,
      ALERT_POPUP,
    ];
    for (const classes of surfaces) {
      const transitions = /transition-\[([^\]]+)\]/.exec(classes)?.[1]?.split(",") ?? [];
      expect(transitions.length).toBeGreaterThan(0);
      expect(transitions.every((p) => ["opacity", "scale", "translate"].includes(p))).toBe(true);
      // Transforms are either motion-safe only, or reset under motion-reduce.
      const movesAlways = /(^|\s)data-(starting|ending)-style:(scale|-?translate)/.test(classes);
      if (movesAlways) expect(classes).toContain("motion-reduce:scale-100");
    }
  });
});

describe("visual language (DESIGN_SYSTEM §3)", () => {
  const tokens = (classes: string) => classes.split(/\s+/);
  const OLD_TYPE =
    /(^|\s)text-(large-title|title-[123]|headline|body|callout|subheadline|footnote|numeral-xl)(\s|$)/;

  it.each(
    Object.entries({
      MENU_POPUP,
      MENU_ITEM,
      MENU_GROUP_LABEL,
      POPOVER_POPUP,
      POPOVER_TITLE,
      "MODAL_POPUP.centered": MODAL_POPUP.centered,
      "MODAL_POPUP.attached": MODAL_POPUP.attached,
      ALERT_POPUP,
      MODAL_TITLE,
      MODAL_DESCRIPTION,
      TOOLTIP_POPUP,
      TOAST,
    }),
  )("%s uses the new type scale only and no resting shadow", (_, classes) => {
    expect(classes).not.toMatch(OLD_TYPE);
    expect(tokens(classes)).not.toContain("shadow-raised");
  });

  it("menus: rows take their height from the token; items sit inside the popup's radius", () => {
    expect(tokens(MENU_ITEM)).toEqual(
      expect.arrayContaining(["min-h-(--row-chrome)", "rounded-md"]),
    );
    expect(tokens(MENU_POPUP)).toEqual(
      expect.arrayContaining(["rounded-lg", "shadow-popover", "text-ui"]),
    );
    expect(tokens(MENU_GROUP_LABEL)).toEqual(
      expect.arrayContaining(["text-fine", "font-semibold"]),
    );
  });

  it("popovers and tooltips are set in ui type and keep the popover shadow", () => {
    expect(tokens(POPOVER_POPUP)).toEqual(
      expect.arrayContaining(["rounded-lg", "shadow-popover", "text-ui"]),
    );
    expect(tokens(POPOVER_TITLE)).toEqual(expect.arrayContaining(["text-ui", "font-semibold"]));
    expect(tokens(TOOLTIP_POPUP)).toEqual(expect.arrayContaining(["shadow-popover", "text-ui"]));
  });

  it("dialogs, sheets and alerts: section title, reading text, the sheet shadow, buttons that wrap", () => {
    for (const classes of [MODAL_POPUP.centered, ALERT_POPUP]) {
      expect(tokens(classes)).toEqual(
        expect.arrayContaining(["rounded-lg", "shadow-sheet", "text-reading"]),
      );
    }
    expect(tokens(MODAL_POPUP.attached)).toEqual(
      expect.arrayContaining(["rounded-b-lg", "shadow-sheet", "text-reading"]),
    );
    expect(tokens(MODAL_TITLE)).toContain("text-section-title");
    expect(tokens(MODAL_DESCRIPTION)).toContain("text-reading");
    expect(tokens(MODAL_FOOTER)).toContain("flex-wrap");
  });
});
