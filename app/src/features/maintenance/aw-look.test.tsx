/**
 * The Apple-web look of the maintenance tools (AW-WORK-e3, DESIGN_SYSTEM §5.11: "Maintenance and
 * profiles follow the grouped form"; §3 Tile, grouped form; §2.2 type map). Structure only: what
 * each tool does is pinned in maintenance.test.tsx.
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { installMockIpc } from "../../ipc/mock/install";
import { CheckDatabasePanel } from "./CheckDatabasePanel";
import { CheckMediaPanel } from "./CheckMediaPanel";
import { EmptyCardsPanel } from "./EmptyCardsPanel";
import { FindDuplicatesPanel } from "./FindDuplicatesPanel";
import { MaintenanceWindow } from "./MaintenanceWindow";
import { ListBox } from "./shared";
import { TagManagerPanel } from "./TagManagerPanel";

const OLD_TOKEN =
  /(^|\s)(text-body|text-callout|text-footnote|text-headline|text-subheadline|text-title-\d|text-large-title|shadow-raised)(\s|$)/;

/** Every element in the rendered tree whose class list holds an old type or shadow token. */
function oldTokens(root: ParentNode = document.body): string[] {
  return Array.from(root.querySelectorAll("[class]"))
    .map((el) => el.getAttribute("class") ?? "")
    .filter((c) => OLD_TOKEN.test(c));
}

/** Filled primary pills in the panel (dialogs and alerts are closed in these states). */
const primaries = () => document.body.querySelectorAll('[data-variant="primary"]').length;

/** No tile holds another tile, and no outlined box (`border` on all sides) is left. */
function expectFlatTiles() {
  for (const tile of document.body.querySelectorAll("[data-tile]")) {
    expect(tile.querySelector("[data-tile]")).toBeNull();
  }
  for (const el of document.body.querySelectorAll("[class]")) {
    expect(el.getAttribute("class")?.split(/\s+/)).not.toContain("border");
  }
}

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

describe("maintenance look (AW-WORK-e3)", () => {
  it("the shared list is a tile with inset hairlines, not an outlined box", () => {
    renderThemed(
      <ListBox label="Rows">
        <li>one</li>
      </ListBox>,
    );
    const list = screen.getByRole("list", { name: "Rows" });
    expect(list).toHaveAttribute("data-tile");
    expect(list).toHaveClass("divide-y", "divide-separator");
    expect(list.getAttribute("class")?.split(/\s+/)).not.toContain("border");
  });

  it("Check Database: new type, flat tiles, one primary in each state", async () => {
    renderThemed(<CheckDatabasePanel />);
    expect(primaries()).toBe(1);
    expect(oldTokens()).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Check Database" }));
    const heading = await screen.findByText("Fixed 4 problems");
    expect(heading).toHaveClass("text-reading", "font-semibold");
    expect(screen.getByText("Fixed 3 cards with an invalid due date.")).toHaveClass("text-reading");
    expect(screen.getByRole("list", { name: "Fixed 4 problems" })).toHaveAttribute("data-tile");
    expect(primaries()).toBeLessThanOrEqual(1);
    expect(oldTokens()).toEqual([]);
    expectFlatTiles();
  });

  it("Empty Cards: result rows in a tile, counts in fine type", async () => {
    renderThemed(<EmptyCardsPanel />);
    await screen.findByRole("button", { name: /^Delete \d+ Cards?$/ });
    expect(screen.getByRole("list")).toHaveAttribute("data-tile");
    expect(primaries()).toBeLessThanOrEqual(1);
    expect(oldTokens()).toEqual([]);
    expectFlatTiles();
  });

  it("Check Media: file lists are tiles, one primary", async () => {
    renderThemed(<CheckMediaPanel />);
    expect(await screen.findByText("1 unused file")).toBeInTheDocument();
    expect(screen.getByText("old-diagram.png")).toHaveClass("text-reading");
    expect(screen.getByText("old-diagram.png").closest("ul")).toHaveAttribute("data-tile");
    expect(primaries()).toBe(1);
    expect(oldTokens()).toEqual([]);
    expectFlatTiles();
  });

  it("Find Duplicates: the fields are a grouped form, one primary before and after", async () => {
    renderThemed(<FindDuplicatesPanel />);
    const find = await screen.findByRole("button", { name: "Find" });
    const group = screen.getByLabelText("Note type").closest("[data-tile]");
    expect(group).not.toBeNull();
    expect(group).toHaveClass("divide-y");
    expect(primaries()).toBe(1);
    expect(oldTokens()).toEqual([]);
    await userEvent.click(find);
    expect((await screen.findByText("la casa")).closest("li")).toHaveClass("text-reading");
    expect(primaries()).toBe(1);
    expect(oldTokens()).toEqual([]);
    expectFlatTiles();
  });

  it("Tag Manager: the tree is a tile, rows in reading type", async () => {
    renderThemed(<TagManagerPanel />);
    const tree = await screen.findByRole("tree", { name: "Tags" });
    expect(tree).toHaveAttribute("data-tile");
    expect(within(tree).getAllByRole("treeitem")[0]).toHaveClass("text-reading");
    expect(primaries()).toBe(0);
    expect(oldTokens()).toEqual([]);
    expectFlatTiles();
  });

  it("the window: intro in reading, the tab bar keeps its layout hairline", async () => {
    renderThemed(<MaintenanceWindow initialTool="tags" />);
    await screen.findByRole("tree", { name: "Tags" });
    expect(screen.getByRole("tablist").parentElement).toHaveClass("border-b", "border-separator");
    expect(oldTokens()).toEqual([]);
    expectFlatTiles();
  });
});
