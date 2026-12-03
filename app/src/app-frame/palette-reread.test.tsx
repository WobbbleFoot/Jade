/**
 * The open palette re-reads its items when the bus's handlers change (AW-MOTION-a fix-forward,
 * review round 2). The real palette and the real bus, no timers:
 * - a re-read that inserts an item above the highlighted option keeps the highlight (and Enter)
 *   on the item the user chose, not on whatever now sits at the same position;
 * - an action registered after the palette's first read but before its passive effect subscribed
 *   (here: a component mounted in the same commit, registering in its layout effect) still shows.
 */
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { type CommandBus, createCommandBus } from "../platform";
import { CommandPalette } from "./CommandPalette";
import type { PaletteItem } from "./palette-model";

let bus: CommandBus;
let ran: string[];

function action(id: "sync" | "undo" | "find", title: string): PaletteItem {
  return {
    id: `action:${id}`,
    title,
    group: "actions",
    run: () => void ran.push(id),
  };
}

/** Sync is listed first, but only while its handler is registered (like AppFrame's list). */
const getItems = (): PaletteItem[] => [
  ...(bus.handles("sync") ? [action("sync", "Sync")] : []),
  action("undo", "Undo"),
  action("find", "Find"),
];

function Palette({ open = true }: { open?: boolean }) {
  const watchItems = useCallback((onChange: () => void) => bus.onHandlersChange(onChange), []);
  return (
    <CommandPalette
      open={open}
      onOpenChange={() => undefined}
      getItems={getItems}
      watchItems={watchItems}
      recentsStorage={null}
    />
  );
}

const options = () => within(screen.getByRole("listbox")).getAllByRole("option");
const selectedTitle = () =>
  options().find((option) => option.getAttribute("aria-selected") === "true")?.textContent;

beforeEach(() => {
  bus = createCommandBus();
  ran = [];
});

describe("command palette: re-reading its items while open", () => {
  it("reveals bug: an item inserted above the highlighted option leaves the highlight on the chosen item", async () => {
    const user = userEvent.setup();
    render(<Palette />);
    const input = screen.getByRole("combobox");
    input.focus();
    await user.keyboard("{ArrowDown}");
    expect(selectedTitle()).toBe("Find");

    // The sync button's code arrives: Sync is listed above the highlighted Find.
    act(() => {
      bus.register("sync", () => undefined);
    });
    expect(options().map((option) => option.textContent)).toEqual(["Sync", "Undo", "Find"]);
    expect(selectedTitle()).toBe("Find");
    expect(input.getAttribute("aria-activedescendant")).toBe(
      options().find((option) => option.textContent === "Find")?.id,
    );

    await user.keyboard("{Enter}");
    expect(ran).toEqual(["find"]);
  });

  it("reveals bug: an item inserted above the default first option leaves the highlight where it was", async () => {
    const user = userEvent.setup();
    render(<Palette />);
    const input = screen.getByRole("combobox");
    input.focus();
    expect(selectedTitle()).toBe("Undo");

    act(() => {
      bus.register("sync", () => undefined);
    });
    expect(selectedTitle()).toBe("Undo");

    await user.keyboard("{Enter}");
    expect(ran).toEqual(["undo"]);
  });

  it("still starts at the first option when a query is typed", async () => {
    const user = userEvent.setup();
    bus.register("sync", () => undefined);
    render(<Palette />);
    const input = screen.getByRole("combobox");
    input.focus();
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(selectedTitle()).toBe("Find");
    await user.type(input, "n");
    expect(selectedTitle()).toBe(options()[0]?.textContent);
  });

  it("reveals bug: an action registered between the first read and the subscription is listed", () => {
    /**
     * The late chunk: registers in a layout effect of the commit that mounts the palette's body
     * (the body's passive effects, its subscription among them, run after that commit). The
     * dialog portals its body a commit or two after `open`, so this re-renders once per commit
     * until the listbox is in the DOM.
     */
    function LateChunk() {
      const [commits, rerender] = useState(0);
      const registered = useRef(false);
      // Runs after every commit on purpose (no deps), and re-renders itself to reach the next one.
      // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
      useLayoutEffect(() => {
        if (registered.current || commits > 10) return;
        if (document.querySelector('[role="listbox"]')) {
          registered.current = true;
          bus.register("sync", () => undefined);
          return;
        }
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the test needs one commit after another
        rerender((n) => n + 1);
      });
      return null;
    }
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setOpen(true);
            }}
          >
            open
          </button>
          <Palette open={open} />
          {open && <LateChunk />}
        </>
      );
    }
    render(<Harness />);
    act(() => {
      screen.getByRole("button", { name: "open" }).click();
    });
    expect(bus.handles("sync")).toBe(true);
    expect(options().map((option) => option.textContent)).toEqual(["Sync", "Undo", "Find"]);
  });
});
