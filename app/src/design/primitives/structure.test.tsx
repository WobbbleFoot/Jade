/**
 * Structure components (P10.05): Tabs, Disclosure, EmptyState, Toolbar, SplitView. Interaction
 * and keyboard tests for the a11y contract.
 */
import { useState } from "react";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Plus, Trash2 } from "lucide-react";
import {
  Button,
  Disclosure,
  DisclosureGroup,
  EmptyState,
  SplitView,
  type SplitViewStorage,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Toolbar,
} from ".";
import { renderThemed } from "../testing";

describe("Tabs", () => {
  function Example({ onChange }: { onChange?: (value: string) => void }) {
    return (
      <Tabs defaultValue="editor" onValueChange={onChange}>
        <TabList label="Inspector">
          <Tab value="editor">Editor</Tab>
          <Tab value="preview">Preview</Tab>
          <Tab value="info" disabled>
            Info
          </Tab>
        </TabList>
        <TabPanel value="editor">Editor panel</TabPanel>
        <TabPanel value="preview">Preview panel</TabPanel>
        <TabPanel value="info">Info panel</TabPanel>
      </Tabs>
    );
  }

  it("exposes tablist/tab/tabpanel and switches with click and keyboard", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderThemed(<Example onChange={onChange} />);
    expect(screen.getByRole("tablist", { name: "Inspector" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Editor" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Editor panel");

    await user.click(screen.getByRole("tab", { name: "Preview" }));
    expect(onChange).toHaveBeenLastCalledWith("preview");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Preview panel");
    expect(
      screen.getByRole("tab", { name: "Preview" }).querySelector("[data-indicator]"),
    ).not.toBeNull();

    // Arrow keys move focus; Enter activates (activateOnFocus is off).
    await user.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "Editor" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Editor panel");
  });

  it("picks the first tab without a default and keeps one indicator", () => {
    renderThemed(
      <Tabs>
        <TabList label="Sections">
          <Tab value="a">A</Tab>
          <Tab value="b">B</Tab>
        </TabList>
        <TabPanel value="a">Panel A</TabPanel>
        <TabPanel value="b">Panel B</TabPanel>
      </Tabs>,
    );
    expect(screen.getByRole("tab", { name: "A" })).toHaveAttribute("aria-selected", "true");
    expect(document.querySelectorAll("[data-indicator]")).toHaveLength(1);
  });

  it("crossfades the indicator under Reduce Motion", async () => {
    const user = userEvent.setup();
    renderThemed(<Example />, { preferences: { reduceMotion: "on" } });
    await user.click(screen.getByRole("tab", { name: "Preview" }));
    expect(
      screen.getByRole("tab", { name: "Preview" }).querySelector("[data-indicator]"),
    ).not.toBeNull();
  });
});

describe("Disclosure", () => {
  it("toggles its region with the button and reports aria-expanded", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderThemed(
      <DisclosureGroup>
        <Disclosure title="Advanced" onOpenChange={onOpenChange}>
          Hidden options
        </Disclosure>
        <Disclosure title="Burying" defaultOpen accessory={<span>3</span>}>
          Burying options
        </Disclosure>
      </DisclosureGroup>,
    );
    const advanced = screen.getByRole("button", { name: "Advanced" });
    expect(advanced).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Hidden options")).toBeNull();
    expect(screen.getByText("Burying options")).toBeVisible();

    advanced.focus();
    await user.keyboard("{Enter}");
    expect(advanced).toHaveAttribute("aria-expanded", "true");
    expect(onOpenChange).toHaveBeenLastCalledWith(true);
    expect(screen.getByText("Hidden options")).toBeInTheDocument();
    await user.keyboard(" ");
    expect(advanced).toHaveAttribute("aria-expanded", "false");
  });
});

describe("EmptyState", () => {
  it("renders a heading, one sentence and the actions", () => {
    renderThemed(
      <EmptyState
        icon={<Plus />}
        title="No cards yet"
        description="Add your first note to start studying."
        action={<Button variant="primary">Add note</Button>}
        secondaryAction={<Button variant="plain">Import</Button>}
        headingLevel={3}
      />,
    );
    expect(screen.getByRole("heading", { level: 3, name: "No cards yet" })).toBeInTheDocument();
    expect(screen.getByText("Add your first note to start studying.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add note" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import" })).toBeInTheDocument();
  });
});

describe("Toolbar", () => {
  const actions = (onAdd = vi.fn(), onDelete = vi.fn(), onMark = vi.fn()) => [
    { id: "add", label: "Add", icon: <Plus />, shortcut: "Mod+N", onSelect: onAdd },
    { id: "mark", label: "Mark", pressed: true, onSelect: onMark },
    { id: "delete", label: "Delete", icon: <Trash2 />, destructive: true, onSelect: onDelete },
  ];

  it("is a labelled toolbar with one tab stop and arrow-key navigation", async () => {
    const user = userEvent.setup();
    const onAdd = vi.fn();
    renderThemed(
      <Toolbar
        label="Browse"
        overflowLabel="More"
        title="Browse"
        actions={actions(onAdd)}
        trailing={<input aria-label="Search" />}
      />,
    );
    const toolbar = screen.getByRole("toolbar", { name: "Browse" });
    // The material (blur, saturation) is on the layer that fades, never on the bar itself
    // (TOOLBAR-MATERIAL-UNSCROLLED).
    expect(toolbar).not.toHaveClass("material-bar");
    expect(toolbar.querySelector("[data-toolbar-backdrop]")).toHaveClass("material-bar");
    const add = screen.getByRole("button", { name: "Add" });
    const mark = screen.getByRole("button", { name: "Mark" });
    expect(mark).toHaveAttribute("aria-pressed", "true");
    // Measuring copies are hidden from AT and focus.
    expect(screen.getAllByRole("button")).toHaveLength(3);

    await user.tab();
    expect(add).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(mark).toHaveFocus();
    await user.keyboard("{ArrowLeft}{Enter}");
    expect(onAdd).toHaveBeenCalledTimes(1);
    await user.tab();
    expect(screen.getByRole("textbox", { name: "Search" })).toHaveFocus();
  });

  it("shows its hairline and material by default and hides them with scrolled={false} (§2.5)", () => {
    const { unmount } = renderThemed(<Toolbar label="Browse" overflowLabel="More" />);
    const toolbar = screen.getByRole("toolbar", { name: "Browse" });
    // The hairline and the bar colour live on one layer that fades, so the bar itself has none.
    expect(toolbar).not.toHaveClass("border-separator", "bg-material-bar");
    const backdrop = toolbar.querySelector("[data-toolbar-backdrop]");
    expect(backdrop).toHaveClass("border-b", "border-separator", "bg-material-bar");
    expect(backdrop).toHaveAttribute("aria-hidden", "true");
    expect(backdrop).toHaveClass("opacity-100");
    expect(backdrop).toHaveClass(
      "transition-opacity",
      "duration-(--motion-dur-micro)",
      "ease-fade",
    );

    unmount();

    renderThemed(<Toolbar label="Browse" overflowLabel="More" scrolled={false} />);
    const hidden = screen
      .getByRole("toolbar", { name: "Browse" })
      .querySelector("[data-toolbar-backdrop]");
    expect(hidden).toHaveClass("opacity-0");
    expect(hidden).not.toHaveClass("opacity-100");
  });

  it("drawn while it fades out, then hidden once the fade has ended", () => {
    // One mounted bar whose `scrolled` changes (the frame's case), not a remount.
    let setScrolled: (next: boolean) => void = () => undefined;
    function Bar() {
      const [scrolled, set] = useState(true);
      setScrolled = set;
      return <Toolbar label="Browse" overflowLabel="More" scrolled={scrolled} />;
    }
    renderThemed(<Bar />);
    const backdrop = () =>
      screen.getByRole("toolbar", { name: "Browse" }).querySelector("[data-toolbar-backdrop]");
    expect(backdrop()).toHaveClass("opacity-100");
    expect(backdrop()).not.toHaveClass("invisible");
    act(() => {
      setScrolled(false);
    });
    expect(backdrop()).toHaveClass("opacity-0");
    expect(backdrop()).not.toHaveClass("invisible");
    const end = new Event("transitionend", { bubbles: true });
    Object.assign(end, { propertyName: "opacity" });
    act(() => {
      backdrop()?.dispatchEvent(end);
    });
    expect(backdrop()).toHaveClass("invisible", "opacity-0");
    act(() => {
      setScrolled(true);
    });
    expect(backdrop()).toHaveClass("opacity-100");
    expect(backdrop()).not.toHaveClass("invisible");
  });

  it("filters nothing behind the bar at rest: the material fades in with its backdrop (§2.4, §2.5)", () => {
    renderThemed(<Toolbar label="Browse" overflowLabel="More" scrolled={false} />);
    const toolbar = screen.getByRole("toolbar", { name: "Browse" });
    // A backdrop filter on the bar would saturate the tinted page under it while the bar is clear.
    expect(toolbar).not.toHaveClass("material-bar", "material");
    const backdrop = toolbar.querySelector("[data-toolbar-backdrop]");
    // Not drawn at all at rest (a filter layer would still shift the page under it).
    expect(backdrop).toHaveClass("material-bar", "invisible", "opacity-0", "transition-opacity");
  });

  it("moves actions that don't fit into the More menu", async () => {
    // jsdom has no layout: fake the zone (100 px) and every item (40 px).
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(private callback: (entries: unknown[]) => void) {
          // Called once per observe(), like the real one.
        }
        observe() {
          queueMicrotask(() => {
            this.callback([]);
          });
        }
        disconnect() {
          // Nothing to release.
        }
      },
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(100);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      width: 40,
      height: 32,
    } as DOMRect);
    const user = userEvent.setup();
    const onDelete = vi.fn();
    renderThemed(
      <Toolbar label="Browse" overflowLabel="More" actions={actions(vi.fn(), onDelete)} />,
    );
    const more = await screen.findByRole("button", { name: "More" });
    expect(screen.getByRole("button", { name: "Add" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();

    await user.click(more);
    expect(await screen.findByRole("menuitemcheckbox", { name: "Mark" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});

describe("SplitView", () => {
  function memoryStorage(initial: Record<string, string> = {}): SplitViewStorage & {
    data: Record<string, string>;
  } {
    const data = { ...initial };
    return {
      data,
      getItem: (key) => data[key] ?? null,
      setItem: (key, value) => {
        data[key] = value;
      },
    };
  }

  it("is a keyboard window splitter that clamps, collapses and persists", async () => {
    const user = userEvent.setup();
    const storage = memoryStorage();
    const onSizeChange = vi.fn();
    renderThemed(
      <SplitView
        separatorLabel="Resize sidebar"
        start={<nav>Sidebar</nav>}
        end={<main>Content</main>}
        defaultSize={200}
        minSize={180}
        maxSize={320}
        collapsible
        persistKey="main"
        storage={storage}
        onSizeChange={onSizeChange}
      />,
    );
    const separator = screen.getByRole("separator", { name: "Resize sidebar" });
    expect(separator).toHaveAttribute("aria-orientation", "vertical");
    expect(separator).toHaveAttribute("aria-valuenow", "200");
    const pane = document.getElementById(separator.getAttribute("aria-controls") ?? "");
    expect(pane).toHaveTextContent("Sidebar");
    expect(pane).toHaveStyle({ width: "200px" });

    await user.tab();
    expect(separator).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(separator).toHaveAttribute("aria-valuenow", "208");
    await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
    expect(separator).toHaveAttribute("aria-valuenow", "248");
    await user.keyboard("{End}");
    expect(separator).toHaveAttribute("aria-valuenow", "320");
    await user.keyboard("{Home}{ArrowLeft}");
    expect(separator).toHaveAttribute("aria-valuenow", "180");
    expect(onSizeChange).toHaveBeenLastCalledWith(180);

    await user.keyboard("{Enter}");
    expect(pane).not.toBeVisible();
    expect(separator).toHaveAttribute("aria-valuenow", "0");
    expect(JSON.parse(storage.data["athena.split.main"] ?? "{}")).toEqual({
      size: 180,
      collapsed: true,
    });
    await user.keyboard("{Enter}");
    expect(pane).toBeVisible();
  });

  it("restores persisted state and resizes by dragging", () => {
    const storage = memoryStorage({ "athena.split.inspector": '{"size":300}' });
    renderThemed(
      <SplitView
        separatorLabel="Resize inspector"
        fixed="end"
        start={<div>Table</div>}
        end={<div>Inspector</div>}
        minSize={200}
        maxSize={400}
        persistKey="inspector"
        storage={storage}
      />,
    );
    const separator = screen.getByRole("separator", { name: "Resize inspector" });
    expect(separator).toHaveAttribute("aria-valuenow", "300");
    // jsdom lacks pointer capture.
    separator.setPointerCapture = () => undefined;
    // The end pane grows when the divider moves towards the start.
    fireEvent.pointerDown(separator, { button: 0, pointerId: 1, clientX: 500 });
    fireEvent.pointerMove(separator, { pointerId: 1, clientX: 450 });
    expect(separator).toHaveAttribute("aria-valuenow", "350");
    fireEvent.pointerMove(separator, { pointerId: 1, clientX: 100 });
    expect(separator).toHaveAttribute("aria-valuenow", "400");
    fireEvent.pointerUp(separator, { pointerId: 1 });
    expect(JSON.parse(storage.data["athena.split.inspector"] ?? "{}")).toEqual({ size: 400 });
    // Double-click resets to the default size (clamped to the minimum).
    act(() => {
      fireEvent.doubleClick(separator);
    });
    expect(separator).toHaveAttribute("aria-valuenow", "240");
  });

  // SIDEBAR-FOLD: with `fold`, where the pane shows is the stylesheet's call at the `fold`
  // breakpoint (no wait for a change event); `collapsed` still drives ARIA and the divider.
  it("folds by breakpoint when given `fold`, and only then", () => {
    const pane = (container: HTMLElement) => container.querySelector("[data-pane=fixed]");
    const view = (fold?: { showWide: boolean; showNarrow: boolean }, collapsed = false) => (
      <SplitView
        separatorLabel="Resize"
        start={<div>A</div>}
        end={<div>B</div>}
        collapsible
        collapsed={collapsed}
        fold={fold}
      />
    );
    const { container, rerender } = renderThemed(view({ showWide: true, showNarrow: false }, true));
    // Shown wide, folded narrow: no `hidden`, whatever `collapsed` says this instant.
    expect(pane(container)).not.toHaveAttribute("hidden");
    expect(pane(container)).toHaveClass("max-fold:hidden");
    expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "0");
    rerender(view({ showWide: false, showNarrow: true }, false));
    expect(pane(container)).not.toHaveAttribute("hidden");
    expect(pane(container)).toHaveClass("fold:hidden");
    rerender(view({ showWide: false, showNarrow: false }, false));
    expect(pane(container)).toHaveAttribute("hidden");
    rerender(view({ showWide: true, showNarrow: true }, true));
    expect(pane(container)).not.toHaveAttribute("hidden");
    expect(pane(container)).not.toHaveClass("max-fold:hidden");
    expect(pane(container)).not.toHaveClass("fold:hidden");
    // Without `fold`: as before, `collapsed` alone.
    rerender(view(undefined, true));
    expect(pane(container)).toHaveAttribute("hidden");
    expect(pane(container)).not.toHaveClass("max-fold:hidden");
  });

  it("ignores corrupt persisted data", async () => {
    const storage = memoryStorage({ "athena.split.x": "{not json" });
    renderThemed(
      <SplitView
        separatorLabel="Resize"
        start={<div>A</div>}
        end={<div>B</div>}
        persistKey="x"
        storage={storage}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole("separator")).toHaveAttribute("aria-valuenow", "240");
    });
  });
});

describe("chrome and empty state look (DESIGN_SYSTEM §3)", () => {
  const OLD =
    /\b(text-(body|callout|subheadline|footnote|headline|title-[123]|large-title)|shadow-raised)\b/;
  const classesIn = (root: Element) =>
    [root, ...root.querySelectorAll("[class]")].map((el) => el.getAttribute("class") ?? "");

  it("the toolbar is 48 px, its title `ui` semibold, its buttons 32 px pills", () => {
    renderThemed(
      <Toolbar
        label="Browse"
        overflowLabel="More"
        title="Browse"
        showLabels
        actions={[{ id: "add", label: "Add", icon: <Plus />, onSelect: vi.fn() }]}
      />,
    );
    const toolbar = screen.getByRole("toolbar", { name: "Browse" });
    expect(toolbar).toHaveClass("min-h-12");
    expect(screen.getByText("Browse", { selector: "div,span,h1,h2,p" })).toHaveClass(
      "text-ui",
      "font-semibold",
    );
    expect(screen.getByRole("button", { name: "Add" })).toHaveClass(
      "h-(--control-md)",
      "rounded-full",
      "text-ui",
    );
    expect(classesIn(toolbar).filter((c) => OLD.test(c))).toEqual([]);
  });

  it("an empty state has a `section-title` heading and a `reading` sentence; inline is smaller", () => {
    const { unmount } = renderThemed(
      <EmptyState title="No decks yet" description="Create a deck to start." />,
    );
    expect(screen.getByRole("heading", { name: "No decks yet" })).toHaveClass("text-section-title");
    expect(screen.getByText("Create a deck to start.")).toHaveClass("text-reading", "text-label-2");
    unmount();
    renderThemed(<EmptyState size="inline" title="No matching cards" />);
    const inline = screen.getByRole("heading", { name: "No matching cards" });
    expect(inline).toHaveClass("text-reading", "font-semibold");
    expect(classesIn(inline.parentElement ?? inline).filter((c) => OLD.test(c))).toEqual([]);
  });
});
