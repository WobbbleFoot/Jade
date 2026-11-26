import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { type CellValue, commands } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import type { BrowserApi } from "./api";
import { Browser } from "./Browser";
import { commandBus } from "../../platform";
import { formatCell, formatCellValue } from "./cells";

afterEach(() => {
  clearMocks();
});

describe("formatCellValue (A-P06.03: UI formats typed cells, never core text)", () => {
  const cases: [string, CellValue, string, { dim?: boolean; hidden?: boolean }][] = [
    ["empty", { kind: "empty" }, "", {}],
    ["text", { kind: "text", value: "el perro" }, "el perro", {}],
    ["number", { kind: "number", value: 1234 }, "1,234", {}],
    ["date", { kind: "date", value: "2026-03-09" }, "Mar 9, 2026", {}],
    ["new", { kind: "new", value: { position: 12 } }, "New #12", { dim: true }],
    ["notStudied", { kind: "notStudied" }, "New", { dim: true }],
    ["learning", { kind: "learning" }, "Learning", { dim: true }],
    ["filtered", { kind: "filtered" }, "Filtered", { dim: true }],
    ["due", { kind: "due", value: { date: "2026-12-01", hidden: false } }, "Dec 1, 2026", {}],
    [
      "due hidden",
      { kind: "due", value: { date: "2026-12-01", hidden: true } },
      "(Dec 1, 2026)",
      { dim: true, hidden: true },
    ],
    ["interval 1", { kind: "interval", value: { days: 1 } }, "1 day", {}],
    ["interval", { kind: "interval", value: { days: 3 } }, "3 days", {}],
    ["stability", { kind: "stability", value: { days: 40 } }, "40 days", {}],
    ["ease", { kind: "ease", value: { percent: 250 } }, "250%", {}],
    ["difficulty", { kind: "difficulty", value: { percent: 35 } }, "35%", {}],
    ["retrievability", { kind: "retrievability", value: { percent: 90 } }, "90%", {}],
    ["flag", { kind: "flag", value: "red" }, "Red", {}],
    ["flag none", { kind: "flag", value: "none" }, "", {}],
    ["decks", { kind: "decks", value: { count: 3 } }, "3 decks", {}],
  ];
  it.each(cases)("%s", (_name, value, text, flags) => {
    expect(formatCellValue(value)).toEqual({
      text,
      dim: flags.dim ?? false,
      hidden: flags.hidden ?? false,
    });
  });

  it("a missing cell is empty", () => {
    expect(formatCell(undefined).text).toBe("");
  });

  it("an unparsable date is shown as given", () => {
    expect(formatCellValue({ kind: "date", value: "soon" }).text).toBe("soon");
  });
});

describe("Browser cells and Open in New Window", { timeout: 30_000 }, () => {
  beforeEach(() => {
    installMockIpc("?dataset=typical");
  });

  it("dims marker cells and formats values through strings", async () => {
    const api: BrowserApi = {
      ...commands,
      browserRows: (ids, _m, cols) =>
        Promise.resolve({
          status: "ok",
          data: ids.map((id) => ({
            id,
            cells: cols.map((c) => ({
              value:
                c === "due"
                  ? ({ kind: "new", value: { position: 7 } } as const)
                  : c === "interval"
                    ? ({ kind: "interval", value: { days: 5 } } as const)
                    : ({ kind: "text", value: `${c}-${String(id)}` } as const),
              isRtl: false,
            })),
            state: "default" as const,
          })),
        }),
    };
    renderThemed(<Browser api={api} />);
    const grid = await screen.findByRole("grid", { name: "Cards" });
    const dueCell = await within(grid).findAllByText("New #7");
    expect(dueCell[0]).toHaveClass("text-label-2");
    expect((await within(grid).findAllByText("5 days"))[0]).not.toHaveClass("text-label-2");
  });

  it("View menu offers Open in New Window, which runs the handler", async () => {
    const onOpenNewWindow = vi.fn();
    renderThemed(<Browser onOpenNewWindow={onOpenNewWindow} />);
    await userEvent.click(await screen.findByRole("button", { name: "View" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Open in New Window" }));
    await waitFor(() => {
      expect(onOpenNewWindow).toHaveBeenCalledTimes(1);
    });
  });

  it("the default Open in New Window item dispatches openBrowse through the command bus", async () => {
    const seen = vi.fn();
    const off = commandBus.register("openBrowse", seen);
    renderThemed(<Browser />);
    await userEvent.click(await screen.findByRole("button", { name: "View" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Open in New Window" }));
    await waitFor(() => {
      expect(seen).toHaveBeenCalledTimes(1);
    });
    off();
  });
});
