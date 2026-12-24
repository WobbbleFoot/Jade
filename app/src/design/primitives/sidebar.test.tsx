/**
 * Sidebar (P10.05): WAI-ARIA tree semantics, keyboard navigation, typeahead, inline rename,
 * pointer drag & drop with drop validation, and the row context menu.
 */
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Folder } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { CountPill, MenuItem, Sidebar, SidebarButton, type SidebarProps, type TreeNode } from ".";
import { renderThemed } from "../testing";

const NODES: TreeNode[] = [
  { id: "today", label: "Today", icon: <Folder /> },
  {
    id: "decks",
    label: "Decks",
    section: true,
    children: [
      {
        id: "lang",
        label: "Languages",
        icon: <Folder />,
        badge: <CountPill kind="review" count={12} />,
        renamable: true,
        draggable: true,
        droppable: true,
        children: [
          { id: "es", label: "Spanish", draggable: true, droppable: true, renamable: true },
          { id: "ja", label: "Japanese", draggable: true, droppable: true },
        ],
      },
      { id: "bio", label: "Biology", draggable: true, droppable: true },
      { id: "chem", label: "Chemistry", disabled: true },
    ],
  },
];

function Example(props: Partial<SidebarProps>) {
  const [selected, setSelected] = useState<string | null>("today");
  return (
    <Sidebar
      label="Library"
      nodes={NODES}
      selectedId={selected}
      onSelect={setSelected}
      defaultExpanded={["decks"]}
      {...props}
    />
  );
}

const item = (name: string) => screen.getByRole("treeitem", { name: new RegExp(`^${name}`) });

describe("Sidebar", () => {
  // The app sets `<html lang>` on start; the language tests below must hand it back unchanged.
  beforeEach(() => {
    document.documentElement.setAttribute("lang", "en");
  });
  afterEach(() => {
    expect(document.documentElement.getAttribute("lang"), "<html lang> as found").toBe("en");
  });

  it("gives a row's whole name as a tooltip, for a name cut to fit", () => {
    renderThemed(<Example />);
    expect(screen.getByTitle("Biology")).toHaveTextContent("Biology");
    // The tooltip is not a second name for the row.
    expect(item("Biology")).toHaveAccessibleName("Biology");
  });

  it("exposes a tree with levels, positions, expansion and selection", () => {
    renderThemed(<Example />);
    expect(screen.getByRole("tree", { name: "Library" })).toBeInTheDocument();
    const lang = item("Languages");
    expect(lang).toHaveAttribute("aria-level", "2");
    expect(lang).toHaveAttribute("aria-posinset", "1");
    expect(lang).toHaveAttribute("aria-setsize", "3");
    expect(lang).toHaveAttribute("aria-expanded", "false");
    expect(item("Today")).toHaveAttribute("aria-selected", "true");
    expect(item("Decks")).toHaveAttribute("aria-expanded", "true");
    expect(item("Chemistry")).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryByRole("treeitem", { name: "Spanish" })).toBeNull();
    // One tab stop: the selected row.
    expect(item("Today")).toHaveAttribute("tabindex", "0");
    expect(item("Languages")).toHaveAttribute("tabindex", "-1");
    // Badge content is part of the row.
    expect(lang).toHaveTextContent("12");
  });

  it("navigates with arrows (selection follows focus), expands and collapses", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderThemed(<Example onSelect={onSelect} selectedId={undefined} defaultSelectedId="today" />);
    await user.tab();
    expect(item("Today")).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(item("Decks")).toHaveFocus();
    // Sections never become selected.
    expect(onSelect).not.toHaveBeenCalled();
    await user.keyboard("{ArrowDown}");
    expect(item("Languages")).toHaveFocus();
    expect(onSelect).toHaveBeenLastCalledWith("lang");
    expect(item("Languages")).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{ArrowRight}");
    expect(item("Languages")).toHaveAttribute("aria-expanded", "true");
    expect(item("Spanish")).toBeInTheDocument();
    await user.keyboard("{ArrowRight}");
    expect(item("Spanish")).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(item("Languages")).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(item("Languages")).toHaveAttribute("aria-expanded", "false");
    await user.keyboard("{ArrowLeft}");
    expect(item("Decks")).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(item("Decks")).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("treeitem", { name: /^Languages/ })).toBeNull();
    await user.keyboard("{Home}");
    expect(item("Today")).toHaveFocus();
    await user.keyboard("{End}");
    expect(item("Decks")).toHaveFocus();
  });

  it("type-ahead lowercases with the document language (Turkish dotless i)", async () => {
    const nodes: TreeNode[] = [
      { id: "z", label: "Zeta" },
      { id: "i", label: "I\u0307ris" },
      { id: "dotless", label: "Ilık" },
    ];
    const previousLang = document.documentElement.getAttribute("lang");
    try {
      document.documentElement.lang = "tr";
      const user = userEvent.setup();
      renderThemed(<Example nodes={nodes} selectedId={undefined} />);
      await user.tab();
      // Shift+I is "I", which Turkish lowercases to the dotless "ı": it finds "Ilık" ("ılık").
      await user.keyboard("I");
      expect(item("Ilık")).toHaveFocus();
    } finally {
      // Back to what it was (the app sets `lang` on import), not removed.
      if (previousLang === null) document.documentElement.removeAttribute("lang");
      else document.documentElement.setAttribute("lang", previousLang);
    }
  });

  it("type-ahead survives a malformed document language", async () => {
    const previousLang = document.documentElement.getAttribute("lang");
    try {
      document.documentElement.lang = "not a locale!!";
      const user = userEvent.setup();
      const onSelect = vi.fn();
      renderThemed(<Example onSelect={onSelect} selectedId={undefined} />);
      await user.tab();
      await user.keyboard("bi");
      expect(item("Biology")).toHaveFocus();
    } finally {
      if (previousLang === null) document.documentElement.removeAttribute("lang");
      else document.documentElement.setAttribute("lang", previousLang);
    }
  });

  it("jumps by typeahead and toggles via the chevron without selecting", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderThemed(<Example onSelect={onSelect} selectedId={undefined} />);
    await user.tab();
    await user.keyboard("bi");
    expect(item("Biology")).toHaveFocus();
    expect(onSelect).toHaveBeenLastCalledWith("bio");
    onSelect.mockClear();

    const chevron = item("Languages").querySelector("[data-chevron]");
    expect(chevron).not.toBeNull();
    if (!chevron) throw new Error("no chevron");
    await user.click(chevron);
    expect(item("Languages")).toHaveAttribute("aria-expanded", "true");
    expect(onSelect).not.toHaveBeenCalled();
    await user.click(item("Spanish"));
    expect(onSelect).toHaveBeenLastCalledWith("es");
    // Disabled rows can't be selected.
    await user.click(item("Chemistry"));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("renames inline with F2: Enter commits trimmed text, Escape cancels", async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    renderThemed(<Example onRename={onRename} renameLabel="Deck name" />);
    await user.click(item("Languages"));
    await user.keyboard("{F2}");
    const field = screen.getByRole("textbox", { name: "Deck name" });
    expect(field).toHaveFocus();
    expect(field).toHaveValue("Languages");
    await user.clear(field);
    await user.type(field, "  Langues  {Enter}");
    expect(onRename).toHaveBeenCalledWith("lang", "Langues");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(item("Languages")).toHaveFocus();

    await user.keyboard("{F2}");
    await user.type(screen.getByRole("textbox", { name: "Deck name" }), "x{Escape}");
    expect(onRename).toHaveBeenCalledTimes(1);
    expect(item("Languages")).toHaveFocus();

    // Not renamable: F2 does nothing.
    await user.click(item("Biology"));
    await user.keyboard("{F2}");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("supports a controlled rename started from a menu command", async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    function Controlled() {
      const [renaming, setRenaming] = useState<string | null>(null);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setRenaming("lang");
            }}
          >
            Rename
          </button>
          <Example renamingId={renaming} onRenamingIdChange={setRenaming} onRename={onRename} />
        </>
      );
    }
    renderThemed(<Controlled />);
    await user.click(screen.getByRole("button", { name: "Rename" }));
    const field = screen.getByRole("textbox", { name: "Languages" });
    await user.type(field, "!");
    act(() => {
      field.blur();
    });
    expect(onRename).toHaveBeenCalledWith("lang", "Languages!");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  describe("drag & drop", () => {
    function setup(canDrop?: SidebarProps["canDrop"]) {
      const onMove = vi.fn();
      renderThemed(
        <Example onMove={onMove} canDrop={canDrop} defaultExpanded={["decks", "lang"]} />,
      );
      // jsdom has no layout: every row is 0…28 px tall and elementFromPoint returns our target.
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
        top: 0,
        height: 28,
        left: 0,
        width: 200,
      } as DOMRect);
      let target: Element | null = null;
      document.elementFromPoint = () => target;
      const dragTo = (from: string, to: string, y: number) => {
        target = item(to);
        fireEvent.pointerDown(item(from), { button: 0, clientX: 0, clientY: 14 });
        fireEvent.pointerMove(window, { clientX: 0, clientY: 14 + 1 });
        fireEvent.pointerMove(window, { clientX: 10, clientY: y });
      };
      return { onMove, dragTo };
    }

    it("shows a drop indicator and reports a valid reparent", () => {
      const { onMove, dragTo } = setup();
      dragTo("Biology", "Spanish", 14);
      expect(item("Biology")).toHaveAttribute("data-dragging");
      expect(item("Spanish")).toHaveAttribute("data-drop", "inside");
      fireEvent.pointerMove(window, { clientX: 10, clientY: 2 });
      expect(item("Spanish")).toHaveAttribute("data-drop", "before");
      fireEvent.pointerMove(window, { clientX: 10, clientY: 26 });
      expect(item("Spanish")).toHaveAttribute("data-drop", "after");
      fireEvent.pointerUp(window);
      expect(onMove).toHaveBeenCalledWith({ id: "bio", targetId: "es", position: "after" });
      expect(item("Spanish")).not.toHaveAttribute("data-drop");
    });

    it("refuses drops into the dragged row's own subtree and honours canDrop", () => {
      const { onMove, dragTo } = setup((move) => move.targetId !== "bio");
      dragTo("Languages", "Spanish", 14);
      expect(item("Spanish")).not.toHaveAttribute("data-drop");
      fireEvent.pointerUp(window);
      dragTo("Japanese", "Biology", 14);
      expect(item("Biology")).not.toHaveAttribute("data-drop");
      fireEvent.pointerUp(window);
      expect(onMove).not.toHaveBeenCalled();
    });

    it("the first click after a drop on another row counts (LIST-CLICKS, finding 64)", async () => {
      const onSelect = vi.fn();
      renderThemed(<Example onMove={vi.fn()} onSelect={onSelect} selectedId={undefined} />);
      document.elementFromPoint = () => item("Today");
      fireEvent.pointerDown(item("Biology"), { button: 0, clientX: 0, clientY: 0 });
      fireEvent.pointerMove(window, { clientX: 0, clientY: 20 });
      // Released over another row: the browser sends no click to either row.
      fireEvent.pointerUp(window);
      await userEvent.click(item("Biology"));
      expect(onSelect).toHaveBeenCalledExactlyOnceWith("bio");
    });

    it("cancels with Escape and doesn't select on the drop click", async () => {
      const onSelect = vi.fn();
      const onMove = vi.fn();
      renderThemed(<Example onMove={onMove} onSelect={onSelect} selectedId={undefined} />);
      document.elementFromPoint = () => item("Today");
      fireEvent.pointerDown(item("Biology"), { button: 0, clientX: 0, clientY: 0 });
      fireEvent.pointerMove(window, { clientX: 0, clientY: 20 });
      await waitFor(() => {
        expect(item("Biology")).toHaveAttribute("data-dragging");
      });
      fireEvent.keyDown(window, { key: "Escape" });
      expect(item("Biology")).not.toHaveAttribute("data-dragging");
      fireEvent.click(item("Biology"));
      expect(onSelect).not.toHaveBeenCalled();
      expect(onMove).not.toHaveBeenCalled();
    });
  });

  it("opens the context menu for the right-clicked row", async () => {
    const user = userEvent.setup();
    const onRename = vi.fn();
    renderThemed(
      <Example
        contextMenu={(node) =>
          node && (
            <MenuItem
              onSelect={() => {
                onRename(node.id);
              }}
            >
              {`Rename ${node.label}`}
            </MenuItem>
          )
        }
      />,
    );
    await user.pointer({ keys: "[MouseRight]", target: item("Biology") });
    await user.click(await screen.findByRole("menuitem", { name: "Rename Biology" }));
    expect(onRename).toHaveBeenCalledWith("bio");
  });

  it("ignores clicks and keys from a row's portalled child, like a ••• menu (ROW-MENU-BUBBLE)", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const nodes: TreeNode[] = [
      {
        id: "bio",
        label: "Biology",
        badge: createPortal(<button type="button">Portalled</button>, document.body),
      },
    ];
    renderThemed(<Sidebar label="Library" nodes={nodes} selectedId={null} onSelect={onSelect} />);
    const portalled = screen.getByRole("button", { name: "Portalled" });
    expect(item("Biology")).not.toContainElement(portalled);
    await user.click(portalled);
    await user.keyboard("{Enter}");
    expect(onSelect).not.toHaveBeenCalled();
    // The row itself still answers.
    await user.click(item("Biology"));
    expect(onSelect).toHaveBeenCalledWith("bio");
  });
});

describe("Sidebar look (DESIGN_SYSTEM §3)", () => {
  const OLD =
    /\b(text-(body|callout|subheadline|footnote|headline)|shadow-raised|text-accent-text)\b/;

  it("as app chrome (default): 32 px rows in `ui`, icons in the secondary label colour", () => {
    renderThemed(<Example />);
    const tree = screen.getByRole("tree", { name: "Library" });
    expect(tree).toHaveClass("text-ui");
    expect(item("Today")).toHaveClass("min-h-(--row-chrome)");
    const icon = item("Today").querySelector("[aria-hidden] > svg")?.parentElement;
    expect(icon).toHaveClass("text-label-2");
    // Group headers: `fine` semibold in the secondary label colour.
    expect(item("Decks")).toHaveClass("text-fine", "font-semibold", "text-label-2");
    for (const el of tree.querySelectorAll("[class]")) {
      expect(el.getAttribute("class") ?? "").not.toMatch(OLD);
    }
  });

  it("as a content list: 44 px rows with `reading` names", () => {
    renderThemed(<Example size="list" />);
    expect(screen.getByRole("tree", { name: "Library" })).toHaveClass("text-reading");
    expect(item("Today")).toHaveClass("min-h-(--row-list)");
    expect(item("Today")).not.toHaveClass("min-h-(--row-chrome)");
  });
});

describe("Sidebar screen intent", () => {
  it("marks a row that leads to a screen with data-screen-intent (preload on intent, §2.5)", () => {
    renderThemed(
      <Sidebar
        label="Library"
        nodes={[
          { id: "today", label: "Today", screenIntent: "today" },
          { id: "other", label: "Other" },
        ]}
      />,
    );
    expect(screen.getByRole("treeitem", { name: "Today" })).toHaveAttribute(
      "data-screen-intent",
      "today",
    );
    expect(screen.getByRole("treeitem", { name: "Other" })).not.toHaveAttribute(
      "data-screen-intent",
    );
  });
});

describe("Sidebar row label", () => {
  /** Every node of the fixture, by id. */
  const labels = new Map<string, string>();
  const walk = (nodes: readonly TreeNode[]) => {
    for (const n of nodes) {
      labels.set(n.id, n.label);
      walk(n.children ?? []);
    }
  };
  walk(NODES);

  it("marks each row's name, and only it, with data-tree-label (the shared title's start, §2.5)", () => {
    renderThemed(<Example defaultExpanded={["decks", "lang"]} />);
    const rows = screen.getAllByRole("treeitem");
    expect(rows).toHaveLength(labels.size);
    for (const row of rows) {
      const marked = row.querySelectorAll("[data-tree-label]");
      expect(marked, row.dataset["treeId"]).toHaveLength(1);
      // The name alone: no icon, chevron or badge inside it.
      expect(marked[0]?.textContent).toBe(labels.get(row.dataset["treeId"] ?? ""));
    }
  });
});

describe("SidebarButton (SIDEBAR-SETTINGS, DESIGN_SYSTEM §3)", () => {
  function Pinned(props: { current?: boolean; onClick?: () => void }) {
    return (
      <>
        <Sidebar label="Library" nodes={[{ id: "today", label: "Today", icon: <Folder /> }]} />
        <SidebarButton
          label="Settings"
          icon={<Folder data-testid="gear" />}
          current={props.current}
          screenIntent="settings"
          onClick={props.onClick ?? (() => undefined)}
        />
      </>
    );
  }

  it("is a button named by its visible label, with the icon hidden, outside the tree", () => {
    renderThemed(<Pinned />);
    const button = screen.getByRole("button", { name: "Settings" });
    expect(button).toHaveAttribute("type", "button");
    expect(screen.getByTestId("gear").closest("[aria-hidden]")).not.toBeNull();
    expect(screen.queryByRole("treeitem", { name: "Settings" })).not.toBeInTheDocument();
    expect(button.querySelector("bdi")).toHaveTextContent("Settings");
  });

  it("looks like a chrome tree row: 32 px, the row's inset, the quiet icon", () => {
    renderThemed(<Pinned />);
    const button = screen.getByRole("button", { name: "Settings" });
    const row = screen.getByRole("treeitem", { name: "Today" });
    expect(button).toHaveClass("min-h-(--row-chrome)", "text-ui");
    // The same inset as a top-level tree row, and the chevron's room before the icon.
    expect(button.style.getPropertyValue("--tree-indent")).toBe(
      row.style.getPropertyValue("--tree-indent"),
    );
    expect(button.firstElementChild).toHaveClass("size-4", "shrink-0");
    expect(screen.getByTestId("gear").parentElement).toHaveClass("text-label-2");
    // The hover and pressed wash of every pressable control (§3).
    expect(button).toHaveClass("press");
  });

  it("says it is the current page only when current, with the selected fill", () => {
    const { unmount } = renderThemed(<Pinned />);
    expect(screen.getByRole("button", { name: "Settings" })).not.toHaveAttribute("aria-current");
    unmount();
    renderThemed(<Pinned current />);
    const button = screen.getByRole("button", { name: "Settings" });
    expect(button).toHaveAttribute("aria-current", "page");
    expect(button).toHaveClass("aria-[current=page]:bg-fill-2");
  });

  it("runs onClick from a click, Enter and Space", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    renderThemed(<Pinned onClick={onClick} />);
    const button = screen.getByRole("button", { name: "Settings" });
    await user.click(button);
    button.focus();
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(onClick).toHaveBeenCalledTimes(3);
  });

  it("marks its screen for preload on intent (§2.5)", () => {
    renderThemed(<Pinned />);
    expect(screen.getByRole("button", { name: "Settings" })).toHaveAttribute(
      "data-screen-intent",
      "settings",
    );
  });
});
