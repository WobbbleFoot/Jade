/**
 * The detail tabs in the Apple-web look (DESIGN_SYSTEM §5.7, §3, §2.2; AW-WORK-d2): no old type
 * token in Fields, Cards or Options, boxes are tiles (no outline, no shadow at rest), and the
 * template editor keeps its mono face. The card list (ItemList) is styled elsewhere and skipped.
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { commands } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import type { NotetypesApi } from "./api";
import { NotetypesManager } from "./NotetypesManager";

const OLD =
  /^(text-(body|callout|footnote|headline|subheadline|title-[123]|large-title)|shadow-raised)$/;
/** An outline at rest (a control's own outline, inside a primitive, isn't a box and isn't checked). */
const OUTLINE = /^(border|ring-1|border-separator|ring-separator|border-warning|shadow-raised)$/;
const outlined = (el: Element) =>
  (el.getAttribute("class") ?? "").split(/\s+/).filter((c) => OUTLINE.test(c));

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

/** Every class in the tab's tree that is an old token, outside the shared card/field list. */
function oldClasses(tab: string): string[] {
  const root = document.querySelector(`[data-screen-scroller="${tab}"]`);
  if (!root) throw new Error(`no ${tab} tab`);
  return [root, ...root.querySelectorAll("*")]
    .filter((el) => !el.closest("ul[aria-label]"))
    .flatMap((el) => (el.getAttribute("class") ?? "").split(/\s+/))
    .filter((c) => OLD.test(c));
}

const lintApi: NotetypesApi = {
  ...commands,
  notetypesCheckDraft: async (o, d) => {
    const r = await commands.notetypesCheckDraft(o, d);
    return r.status === "ok"
      ? {
          status: "ok",
          data: {
            ...r.data,
            templateIssues: d.templates.map(() => ({
              front: [{ kind: "unknownField" as const, name: "Nope" }],
              back: [],
            })),
          },
        }
      : r;
  },
};

describe("detail tabs look (AW-WORK-d2)", () => {
  it("Fields uses the new type only", async () => {
    renderThemed(<NotetypesManager />);
    const heading = await screen.findByRole("heading", { level: 3 });
    expect(heading).toHaveClass("text-reading", "font-semibold");
    expect(oldClasses("fields")).toEqual([]);
  });

  it("Fields: the six toggles are rows of one grouped list with hairlines, no tile in a tile (AW-CLEAN-b3)", async () => {
    renderThemed(<NotetypesManager />);
    const options = await screen.findByRole("region", { name: /^Options for / });
    const switches = within(options).getAllByRole("switch");
    expect(switches).toHaveLength(6);
    const groups = new Set(switches.map((s) => s.closest("[data-tile]")));
    expect(groups.size).toBe(1);
    const [group] = [...groups];
    if (!group) throw new Error("the toggles aren't in a grouped list");
    expect(group).toHaveClass("divide-y", "divide-separator");
    // Each toggle is its own row: a direct child of the list, so a hairline sits between rows.
    const rows = switches.map((s) => [...group.children].find((row) => row.contains(s)));
    expect(new Set(rows).size).toBe(6);
    expect(
      document.querySelector("[data-screen-scroller='fields'] [data-tile] [data-tile]"),
    ).toBeNull();
  });

  it("Fields: only the selected row carries the hook forced colours draw its edge on (P15.06)", async () => {
    renderThemed(<NotetypesManager />);
    const list = await screen.findByRole("list", { name: "Fields" });
    const marked = () =>
      within(list)
        .getAllByRole("listitem")
        .map((row) => row.hasAttribute("data-selected"));
    expect(marked().slice(0, 2)).toEqual([true, false]);
    const [, second] = within(list).getAllByRole("textbox");
    if (!second) throw new Error("no second field");
    await userEvent.click(second);
    await waitFor(() => {
      expect(marked().slice(0, 2)).toEqual([false, true]);
    });
  });

  it("Fields: the row's grip and buttons are icons, not typed characters (§2.6, P15.06)", async () => {
    renderThemed(<NotetypesManager />);
    const list = await screen.findByRole("list", { name: "Fields" });
    expect(list.textContent).not.toMatch(/[⠿↑↓✕]/);
    for (const button of within(list).getAllByRole("button"))
      expect(button.querySelector("svg")).not.toBeNull();
  });

  it("Options uses the new type only", async () => {
    renderThemed(<NotetypesManager />);
    await userEvent.click(await screen.findByRole("tab", { name: "Options" }));
    expect(screen.getByRole("heading", { level: 3 })).toHaveClass("text-reading", "font-semibold");
    expect(oldClasses("options")).toEqual([]);
  });

  it("Cards: banner, editor and preview are tiles, type is new, editor stays mono", async () => {
    renderThemed(<NotetypesManager api={lintApi} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Cards" }));
    await screen.findByRole("textbox", { name: /Front Template of Card 1/ }, { timeout: 5000 });
    const banner = await screen.findByRole("status", { name: "Template problems" });
    expect(banner).toHaveAttribute("data-tile");
    expect(banner).toHaveClass("text-ui");
    expect(outlined(banner)).toEqual([]);

    const host = screen.getByTestId("template-source");
    expect(host).toHaveAttribute("data-tile");
    expect(host).toHaveClass("font-mono");
    expect(outlined(host)).toEqual([]);
    expect(host.querySelector(".cm-editor")).not.toBeNull();

    const preview = screen.getByRole("complementary", { name: "Preview" });
    expect(within(preview).getByRole("heading", { level: 3 })).toHaveClass(
      "text-reading",
      "font-semibold",
    );
    const frameTile = await waitFor(() => {
      const tile = within(preview).getByTitle("Preview").closest("[data-tile]");
      if (!tile) throw new Error("the preview frame isn't in a tile");
      return tile;
    });
    expect(outlined(frameTile)).toEqual([]);
    // No tile inside a tile.
    for (const tile of document.querySelectorAll("[data-screen-scroller='cards'] [data-tile]")) {
      expect(tile.parentElement?.closest("[data-tile]")).toBeNull();
    }
    expect(oldClasses("cards")).toEqual([]);
  });
});
