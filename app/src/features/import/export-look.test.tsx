// AW-WORK-e4 round 2: the Export sheet's look (§5.11, §3 dialog rules, §2.2). Structure only.
import { clearMocks } from "@tauri-apps/api/mocks";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { commands } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import type { FileBridge, TransferApi } from "./api";
import { ExportSheet } from "./ExportSheet";

const OLD_TYPE =
  /\b(text-body|text-callout|text-footnote|text-headline|text-subheadline|text-title-\d|text-large-title|shadow-raised)\b/;
const oldTokens = () =>
  [...document.body.querySelectorAll<HTMLElement>("[class]")]
    .map((el) => el.getAttribute("class") ?? "")
    .filter((c) => OLD_TYPE.test(c));
const primaries = () => document.body.querySelectorAll('[data-variant="primary"]').length;

const files = (): FileBridge => ({
  pickImport: vi.fn(() => Promise.resolve(null)),
  pickSave: vi.fn(() => Promise.resolve("/out/Collection.apkg")),
  reveal: vi.fn(() => Promise.resolve()),
});
const withApi = (over: Partial<TransferApi>): TransferApi => ({ ...commands, ...over });
const sheet = (api: TransferApi) =>
  renderThemed(<ExportSheet open onOpenChange={vi.fn()} api={api} files={files()} />);

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

describe("Export look (AW-WORK-e4)", () => {
  it("form: no old type, format hints fine, one primary", async () => {
    sheet(commands);
    await screen.findByRole("button", { name: "Export…" });
    expect(document.querySelectorAll('[role="radiogroup"] .text-fine').length).toBeGreaterThan(0);
    expect(oldTokens()).toEqual([]);
    expect(primaries()).toBe(1);
  });

  // Moved from the removed ExportDeckDialog's tests (DEAD-EXPORT-DECK-DIALOG).
  it("options: every switch sits in one sheet tile, and no tile is nested", async () => {
    sheet(commands);
    await screen.findByRole("button", { name: "Export…" });
    const switches = screen.getAllByRole("switch");
    const tile = switches[0]?.closest<HTMLElement>("[data-tile]");
    expect(tile).not.toBeNull();
    expect(tile).toHaveClass("bg-fill-3");
    for (const s of switches) expect(tile).toContainElement(s);
    expect(document.querySelectorAll("[data-tile] [data-tile]")).toHaveLength(0);
  });

  it("result: reading semibold heading, reading count, fine path in one sheet tile, one primary", async () => {
    sheet(commands);
    await userEvent.click(await screen.findByRole("button", { name: "Export…" }));
    const heading = await screen.findByRole("heading", { name: "Export complete" });
    expect(heading).toHaveClass("text-reading", "font-semibold");
    const path = screen.getByTitle("/out/Collection.apkg");
    expect(path).toHaveClass("text-fine");
    const tile = path.closest("[data-tile]");
    expect(tile).not.toBeNull();
    expect(tile?.className).toContain("bg-fill-3");
    expect(tile?.parentElement?.closest("[data-tile]")).toBeNull();
    expect(tile?.querySelector(".text-reading")).not.toBeNull();
    expect(oldTokens()).toEqual([]);
    expect(primaries()).toBe(1);
  });

  it("error: no old type, one primary", async () => {
    const fail = () =>
      Promise.resolve({ status: "error" as const, error: { kind: "Db" as const, message: "x" } });
    sheet(withApi({ exportApkg: fail }));
    await userEvent.click(await screen.findByRole("button", { name: "Export…" }));
    await screen.findByRole("alert");
    expect(oldTokens()).toEqual([]);
    expect(primaries()).toBe(1);
  });

  it("running: no old type, no primary", async () => {
    sheet(withApi({ exportApkg: () => new Promise<never>(vi.fn()) }));
    await userEvent.click(await screen.findByRole("button", { name: "Export…" }));
    await screen.findByRole("button", { name: /Cancel/ });
    expect(screen.queryByRole("button", { name: "Export…" })).toBeNull();
    expect(oldTokens()).toEqual([]);
    expect(primaries()).toBe(0);
  });

  it("scope and format: each radio group is a row list in a sheet tile under its own header", async () => {
    renderThemed(
      <ExportSheet
        open
        onOpenChange={vi.fn()}
        target={{ kind: "notes", noteIds: [1, 2] }}
        api={commands}
        files={files()}
      />,
    );
    await screen.findByRole("button", { name: "Export…" });
    for (const name of ["Include", "Format"]) {
      const radios = screen.getByRole("radiogroup", { name });
      const tile = radios.closest("[data-tile]");
      expect(tile).not.toBeNull();
      const group = tile?.closest('[role="group"]');
      expect(group).toHaveAccessibleName(name);
      expect(radios.textContent).not.toContain(name);
      const rows = radios.querySelectorAll("label");
      expect(rows.length).toBeGreaterThan(1);
      // Hairline between rows: drawn by the grouped list (AW-CLEAN-b1), was `border-t` on rows 2+.
      expect(rows[0]?.parentElement).toHaveClass("divide-y", "divide-separator");
      rows.forEach((row) => {
        expect(row).toHaveClass("min-h-(--row-list)", "px-3");
        expect(row.querySelector(".text-reading")).not.toBeNull();
      });
    }
    expect(oldTokens()).toEqual([]);
    expect(primaries()).toBe(1);
  });

  it("scope and format radio groups are grouped; nothing reaches into the primitive (AW-CLEAN-b1)", async () => {
    renderThemed(
      <ExportSheet
        open
        onOpenChange={vi.fn()}
        target={{ kind: "notes", noteIds: [1, 2] }}
        api={commands}
        files={files()}
      />,
    );
    await screen.findByRole("button", { name: "Export…" });
    for (const name of ["Include", "Format"]) {
      const list = screen.getByRole("radiogroup", { name }).querySelector("label")?.parentElement;
      expect(list).toHaveClass("divide-y", "divide-separator");
      expect(list?.className.split(" ").filter((c) => /^gap(-|$)/.test(c))).toEqual([]);
    }
    const reaching = [...document.body.querySelectorAll("[class]")].flatMap((el) =>
      (el.getAttribute("class") ?? "").split(/\s+/).filter((c) => c.startsWith("[&>div]")),
    );
    expect(reaching).toEqual([]);
  });
});
