/**
 * The import sheet in the Apple-web look (AW-WORK-e1, DESIGN_SYSTEM §3, §5.11): groups are tiles on
 * the sheet surface, result rows read in `reading`, every count carries its label, one primary
 * pill per sheet state and no old type token anywhere in the rendered tree.
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { installMockIpc } from "../../ipc/mock/install";
import type { FileBridge } from "./api";
import { ToggleRow } from "./controls";
import { ImportFlow } from "./ImportSheet";

const files = (): FileBridge => ({
  pickImport: vi.fn(() => Promise.resolve("/in/Spanish.apkg")),
  pickSave: vi.fn(() => Promise.resolve(null)),
  reveal: vi.fn(() => Promise.resolve()),
});

const OLD =
  /(^|\s)(text-(body|callout|footnote|headline|subheadline|title-\d|large-title)|shadow-raised)(\s|$)/;

/** Every tile is on the sheet surface, none sits in another, none has a resting shadow. */
function expectSheetTiles(root: HTMLElement, atLeast: number) {
  const tiles = [...root.querySelectorAll<HTMLElement>("[data-tile]")];
  expect(tiles.length).toBeGreaterThanOrEqual(atLeast);
  for (const t of tiles) {
    expect(t).toHaveClass("bg-fill-3");
    expect(t.parentElement?.closest("[data-tile]")).toBeNull();
    expect(t.className).not.toMatch(/(^|\s)shadow-/);
  }
}

function expectNoOldTokens(root: HTMLElement) {
  const old = [root, ...root.querySelectorAll<HTMLElement>("*")]
    .map((el) => el.getAttribute("class") ?? "")
    .filter((c) => OLD.test(c));
  expect(old).toEqual([]);
}

const primaries = (root: HTMLElement) => root.querySelectorAll('[data-variant="primary"]').length;

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

describe("Import sheet look (AW-WORK-e1)", () => {
  it("pick state: one primary, no old type", () => {
    const { container } = renderThemed(<ImportFlow files={files()} onClose={vi.fn()} />);
    expect(primaries(container)).toBe(1);
    expectNoOldTokens(container);
  });

  it(".apkg options: the group is a sheet tile with reading rows, one primary", async () => {
    const { container } = renderThemed(
      <ImportFlow initialPath="/x/Spanish.apkg" files={files()} onClose={vi.fn()} />,
    );
    const group = await screen.findByRole("group", { name: "Options" });
    expectSheetTiles(container, 1);
    expect(group.querySelector("[data-tile]")).not.toBeNull();
    expect(within(group).getByText("Update notes")).toHaveClass("text-reading");
    expect(primaries(container)).toBe(1);
    expectNoOldTokens(container);
  });

  it("CSV options: groups and the preview table sit on sheet tiles, no old type", async () => {
    const { container } = renderThemed(
      <ImportFlow initialPath="/x/words.csv" files={files()} onClose={vi.fn()} />,
    );
    const preview = await screen.findByRole("table", { name: "Preview" });
    expect(preview.closest("[data-tile]")).not.toBeNull();
    expectSheetTiles(container, 3);
    expect(primaries(container)).toBe(1);
    expectNoOldTokens(container);
  });

  it(".colpkg warning is a sheet tile, no old type", async () => {
    const { container } = renderThemed(
      <ImportFlow initialPath="/x/all.colpkg" files={files()} onClose={vi.fn()} />,
    );
    expect(await screen.findByRole("alert")).toHaveAttribute("data-tile");
    expectSheetTiles(container, 1);
    expect(primaries(container)).toBeLessThanOrEqual(1);
    expectNoOldTokens(container);
  });

  it("results: labelled counts on sheet tiles, rows in reading, one primary", async () => {
    const { container } = renderThemed(
      <ImportFlow initialPath="/x/Spanish.apkg" files={files()} onClose={vi.fn()} />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Import" }));
    await screen.findByText("Import complete");
    await screen.findByText(/Backup made/);
    for (const dd of container.querySelectorAll("dd")) {
      const tile = dd.closest("[data-tile]");
      expect(tile).not.toBeNull();
      expect(tile?.querySelector("dt")?.textContent).not.toBe("");
    }
    await userEvent.click(screen.getByRole("button", { name: /^Added/ }));
    const rows = within(screen.getByRole("list", { name: "Added" })).getAllByRole("listitem");
    for (const r of rows) expect(r).toHaveClass("text-reading");
    expect(screen.getByText("Import complete").closest("h3")).toHaveClass("text-reading");
    expectSheetTiles(container, 5);
    expect(primaries(container)).toBe(1);
    expectNoOldTokens(container);
  });

  it("ToggleRow is a FormRow: named by its label, described by its hint, disable-able", () => {
    const { rerender } = renderThemed(
      <ToggleRow label="Sound" hint="Plays a tone." checked={false} onChange={vi.fn()} />,
    );
    const sw = screen.getByRole("switch", { name: "Sound" });
    expect(sw).toHaveAccessibleDescription("Plays a tone.");
    expect(screen.getByText("Plays a tone.")).toHaveClass("text-fine");
    expect(screen.getByText("Sound")).toHaveClass("text-reading");
    rerender(<ToggleRow label="Sound" checked={false} onChange={vi.fn()} disabled />);
    expect(screen.getByRole("switch", { name: "Sound" })).toHaveAttribute("aria-disabled", "true");
  });
});
