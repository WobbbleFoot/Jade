/**
 * The popup gates before their code has loaded (SIZE-2): what a window shows in its first moments.
 * test/setup.ts preloads the popup chunks for every other test, so each test here takes a fresh
 * copy of the modules (and of React and the testing library, which must match them).
 */
import type { ReactElement } from "react";

async function fresh() {
  vi.resetModules();
  const rtl = await import("@testing-library/react");
  const { default: userEvent } = await import("@testing-library/user-event");
  const menu = await import("./Menu");
  const tooltip = await import("./Tooltip");
  const dialog = await import("./Dialog");
  const react = await import("react");
  const sidebar = await import("./Sidebar");
  const { Button } = await import("./Button");
  const { ThemeProvider } = await import("../theme/ThemeProvider");
  /**
   * Renders with the gates' own "load after first paint" held back (their frame callback never
   * fires), so a test decides when the code arrives: by interacting, or with `arrived()`.
   */
  const themed = (ui: ReactElement) => {
    vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame"] });
    try {
      return rtl.render(<ThemeProvider root={null}>{ui}</ThemeProvider>);
    } finally {
      vi.useRealTimers();
    }
  };
  return { ...rtl, userEvent, menu, tooltip, dialog, react, sidebar, Button, themed };
}

/**
 * A press and release with no pointer movement before it (a tap, or a pointer already resting on
 * the control), so the press itself is the first thing the gate hears of the user. A click that
 * follows a pointer movement finds the real component already swapped in.
 */
function press(t: Awaited<ReturnType<typeof fresh>>, element: HTMLElement): void {
  t.fireEvent.pointerDown(element);
  t.fireEvent.mouseDown(element);
  t.fireEvent.pointerUp(element);
  t.fireEvent.mouseUp(element);
  t.fireEvent.click(element);
}

/** Waits for a popup chunk the test has asked for (a cold load here; no timeout to race). */
async function arrived(
  t: Awaited<ReturnType<typeof fresh>>,
  module: { load: () => Promise<unknown> },
): Promise<void> {
  await t.act(async () => {
    await module.load();
  });
}

let cleanup: () => void = () => undefined;
afterEach(() => {
  cleanup();
});

describe("Menu before its code has loaded", () => {
  it("the trigger is a closed menu button; a click loads the code and opens the menu", async () => {
    const t = await fresh();
    cleanup = t.cleanup;
    const { Menu, MenuItem, menuPopup } = t.menu;
    const onSelect = vi.fn();
    t.themed(
      <Menu trigger={<t.Button>Sort</t.Button>}>
        <MenuItem onSelect={onSelect}>By name</MenuItem>
      </Menu>,
    );
    expect(menuPopup.get()).toBeNull();
    const trigger = t.screen.getByRole("button", { name: "Sort" });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(t.screen.queryByRole("menu")).not.toBeInTheDocument();

    const user = t.userEvent.setup();
    press(t, trigger);
    await arrived(t, menuPopup);
    await user.click(await t.screen.findByRole("menuitem", { name: "By name" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    // Closed again, and focus is back on the (rebuilt) trigger.
    await t.waitFor(() => {
      expect(t.screen.queryByRole("menu")).not.toBeInTheDocument();
    });
    expect(t.screen.getByRole("button", { name: "Sort" })).toHaveFocus();
  });

  it("ArrowDown on the trigger opens it too", async () => {
    const t = await fresh();
    cleanup = t.cleanup;
    const { Menu, MenuItem, menuPopup } = t.menu;
    t.themed(
      <Menu trigger={<t.Button>Sort</t.Button>}>
        <MenuItem>By name</MenuItem>
      </Menu>,
    );
    const user = t.userEvent.setup();
    t.screen.getByRole("button", { name: "Sort" }).focus();
    await user.keyboard("{ArrowDown}");
    await arrived(t, menuPopup);
    expect(await t.screen.findByRole("menuitem", { name: "By name" })).toBeInTheDocument();
  });

  it("left alone, it becomes the real menu button, closed, and keeps focus", async () => {
    const t = await fresh();
    cleanup = t.cleanup;
    const { Menu, MenuItem, menuPopup } = t.menu;
    t.themed(
      <Menu trigger={<t.Button>Sort</t.Button>}>
        <MenuItem>By name</MenuItem>
      </Menu>,
    );
    t.screen.getByRole("button", { name: "Sort" }).focus();
    await arrived(t, menuPopup);
    const trigger = t.screen.getByRole("button", { name: "Sort" });
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(t.screen.queryByRole("menu")).not.toBeInTheDocument();
    await t.userEvent.setup().click(trigger);
    expect(await t.screen.findByRole("menuitem", { name: "By name" })).toBeInTheDocument();
  });

  it("a disabled menu's stand-in trigger is disabled", async () => {
    const t = await fresh();
    cleanup = t.cleanup;
    const { Menu, MenuItem } = t.menu;
    t.themed(
      <Menu disabled trigger={<t.Button>Sort</t.Button>}>
        <MenuItem>By name</MenuItem>
      </Menu>,
    );
    expect(t.screen.getByRole("button", { name: "Sort" })).toBeDisabled();
  });
});

describe("ContextMenu before its code has loaded", () => {
  it("a right-click loads the code and opens the menu", async () => {
    const t = await fresh();
    cleanup = t.cleanup;
    const { ContextMenu, MenuItem, menuPopup } = t.menu;
    t.themed(
      <ContextMenu label="Deck" content={<MenuItem>Rename</MenuItem>}>
        <div>Biology</div>
      </ContextMenu>,
    );
    expect(menuPopup.get()).toBeNull();
    const user = t.userEvent.setup();
    await user.pointer({ keys: "[MouseRight]", target: t.screen.getByText("Biology") });
    await arrived(t, menuPopup);
    expect(await t.screen.findByRole("menuitem", { name: "Rename" })).toBeInTheDocument();
    expect(t.screen.getByRole("menu", { name: "Deck" })).toBeInTheDocument();
  });

  it("the sidebar opens the menu for the row that was right-clicked", async () => {
    const t = await fresh();
    cleanup = t.cleanup;
    const { Sidebar } = t.sidebar;
    const { MenuItem, menuPopup } = t.menu;
    t.themed(
      <Sidebar
        label="Decks"
        nodes={[
          { id: "bio", label: "Biology" },
          { id: "chem", label: "Chemistry" },
        ]}
        contextMenuLabel="Deck"
        contextMenu={(node) => node && <MenuItem>{`Rename ${node.label}`}</MenuItem>}
      />,
    );
    const user = t.userEvent.setup();
    await user.pointer({ keys: "[MouseRight]", target: t.screen.getByText("Chemistry") });
    await arrived(t, menuPopup);
    expect(await t.screen.findByRole("menuitem", { name: "Rename Chemistry" })).toBeInTheDocument();
    // The tree was rebuilt under the (modal) menu: both rows are still there, once.
    expect(t.screen.getAllByRole("treeitem", { hidden: true })).toHaveLength(2);
  });
});

describe("Tooltip before its code has loaded", () => {
  it("the child renders alone, named; the tooltip works once the code is in", async () => {
    const t = await fresh();
    cleanup = t.cleanup;
    const { Tooltip, tooltipPopup } = t.tooltip;
    t.themed(
      <Tooltip content="Add a deck">
        <t.Button aria-label="Add">+</t.Button>
      </Tooltip>,
    );
    expect(tooltipPopup.get()).toBeNull();
    const before = t.screen.getByRole("button", { name: "Add" });
    before.focus();
    await arrived(t, tooltipPopup);
    const after = t.screen.getByRole("button", { name: "Add" });
    expect(after).toHaveFocus();
    // Keyboard focus opens a tooltip: the restored focus shows it.
    expect(await t.screen.findByText("Add a deck")).toBeInTheDocument();
  });

  it("a tooltip asked to be open loads its code at once", async () => {
    const t = await fresh();
    cleanup = t.cleanup;
    const { Tooltip } = t.tooltip;
    t.themed(
      <Tooltip content="Add a deck" defaultOpen>
        <t.Button aria-label="Add">+</t.Button>
      </Tooltip>,
    );
    expect(await t.screen.findByText("Add a deck")).toBeInTheDocument();
  });
});

describe("Dialog before its code has loaded", () => {
  it("a closed dialog renders nothing; opening it loads the code, and focus returns on close", async () => {
    const t = await fresh();
    cleanup = t.cleanup;
    const { Dialog, DialogClose, dialogPopup } = t.dialog;
    function Example() {
      const [open, setOpen] = t.react.useState(false);
      return (
        <>
          <t.Button
            onClick={() => {
              setOpen(true);
            }}
          >
            New deck
          </t.Button>
          <Dialog
            open={open}
            onOpenChange={setOpen}
            title="New deck"
            footer={
              <DialogClose>
                <t.Button>Cancel</t.Button>
              </DialogClose>
            }
          />
        </>
      );
    }
    t.themed(<Example />);
    expect(dialogPopup.get()).toBeNull();
    expect(t.screen.queryByRole("dialog")).not.toBeInTheDocument();

    const user = t.userEvent.setup();
    await user.click(t.screen.getByRole("button", { name: "New deck" }));
    await arrived(t, dialogPopup);
    expect(await t.screen.findByRole("dialog", { name: "New deck" })).toBeInTheDocument();
    await user.click(t.screen.getByRole("button", { name: "Cancel" }));
    await t.waitFor(() => {
      expect(t.screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(t.screen.getByRole("button", { name: "New deck" })).toHaveFocus();
  });

  it("a dialog with a trigger shows the trigger; a click loads the code and opens it", async () => {
    const t = await fresh();
    cleanup = t.cleanup;
    const { Sheet, dialogPopup } = t.dialog;
    t.themed(<Sheet title="Rename deck" trigger={<t.Button>Rename</t.Button>} />);
    const trigger = t.screen.getByRole("button", { name: "Rename" });
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog");
    press(t, trigger);
    await arrived(t, dialogPopup);
    expect(await t.screen.findByRole("dialog", { name: "Rename deck" })).toBeInTheDocument();
  });

  it("an alert asked to be open loads its code at once", async () => {
    const t = await fresh();
    cleanup = t.cleanup;
    const { Alert } = t.dialog;
    t.themed(
      <Alert
        defaultOpen
        destructive
        title="Delete deck?"
        confirmLabel="Delete deck"
        cancelLabel="Cancel"
        onConfirm={() => undefined}
      />,
    );
    expect(await t.screen.findByRole("alertdialog", { name: "Delete deck?" })).toBeInTheDocument();
    // A destructive action is never the default: focus starts on Cancel.
    await t.waitFor(() => {
      expect(t.screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    });
  });
});
