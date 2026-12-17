import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, within } from "@testing-library/react";
import { renderThemed } from "../../design/testing";
import { installMockIpc } from "../../ipc/mock/install";
import { NotetypesManager } from "./NotetypesManager";

// The Apple-web look of the master list and detail shell (DESIGN_SYSTEM §5.7, §3, §2.2; AW-WORK-d1).
const OLD =
  /\b(text-body|text-callout|text-footnote|text-headline|text-subheadline|text-title-\S+|text-large-title|shadow-raised)\b/;

/** Every class on `root` and its descendants that is an old type or shadow token. */
function oldTokens(root: Element): string[] {
  return [root, ...root.querySelectorAll("*")]
    .flatMap((el) => (el.getAttribute("class") ?? "").split(/\s+/))
    .filter((c) => OLD.test(c));
}

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

describe("note types manager look (AW-WORK-d1)", () => {
  it("lists note types in 44 px reading rows with no old type", async () => {
    renderThemed(<NotetypesManager />);
    const ul = await screen.findByRole("list", { name: "Note types" });
    const rows = within(ul).getAllByRole("listitem");
    expect(rows.length).toBeGreaterThan(1);
    for (const li of rows) {
      expect(li.className).toContain("min-h-(--row-list)");
      const name = li.querySelector("[title]");
      expect(name?.className).toContain("text-reading");
    }
    const nav = screen.getByRole("navigation", { name: "Note types" });
    expect(oldTokens(nav)).toEqual([]);
  });

  it("heads the detail with a tile title and keeps old type out of its header", async () => {
    renderThemed(<NotetypesManager />);
    const h2 = await screen.findByRole("heading", { level: 2, name: "Basic" });
    expect(h2.className).toContain("text-tile-title");
    const header = h2.closest("header");
    expect(header).not.toBeNull();
    if (header) expect(oldTokens(header)).toEqual([]);
  });

  it("groups the fields list in a tile with inset hairlines, not an outlined box", async () => {
    renderThemed(<NotetypesManager />);
    const fields = await screen.findByRole("list", { name: /fields/i });
    expect(fields.hasAttribute("data-tile")).toBe(true);
    expect(fields.className).not.toMatch(/\bborder\b/);
    expect(fields.className).toContain("divide-y");
    // No tile inside a tile.
    expect(fields.parentElement?.closest("[data-tile]")).toBeNull();
    expect(fields.querySelector("[data-tile]")).toBeNull();
    expect(oldTokens(fields)).toEqual([]);
  });
});
