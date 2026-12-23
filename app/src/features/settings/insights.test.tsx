import { QueryClientProvider } from "@tanstack/react-query";
import { clearMocks } from "@tauri-apps/api/mocks";
import { render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { renderThemed } from "../../design/testing";
import { commands } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { createQueryClient } from "../../ipc/queries";
import {
  DEFAULT_CARD_STAT_ROWS,
  DEFAULT_INSIGHTS_SETTINGS,
  INSIGHTS_KEYS,
  moveRow,
  normaliseCardStatRows,
} from "./insightsModel";
import { type InsightsApi, InsightsSection } from "./InsightsSection";
import { SettingsWindow } from "./SettingsWindow";
import { useInsightsSettings } from "./useInsightsSettings";

const fail = () =>
  Promise.resolve({ status: "error" as const, error: { kind: "Db" as const, message: "boom" } });

beforeEach(async () => {
  installMockIpc("?dataset=typical");
  // The controls below the switch only work once the feature is on; the switch has its own tests.
  await commands.configSetJson(INSIGHTS_KEYS.enabled, true, true);
});
afterEach(() => {
  clearMocks();
});

const ids = (rows: readonly { id: string }[]) => rows.map((r) => r.id);
const DEFAULT_ORDER = ["lastReviewed", "fsrsState", "rightStreak", "lapses", "avgTime"];

describe("normalisation", () => {
  it("returns the defaults for nothing stored", () => {
    expect(normaliseCardStatRows(null)).toEqual(DEFAULT_CARD_STAT_ROWS);
    expect(normaliseCardStatRows("nope")).toEqual(DEFAULT_CARD_STAT_ROWS);
  });

  it("drops unknown ids and repeats", () => {
    const rows = normaliseCardStatRows([
      { id: "lapses", visible: false },
      { id: "bogus", visible: true },
      { id: "lapses", visible: true },
      7,
      { id: "lastReviewed", visible: true },
    ]);
    expect(ids(rows)).toEqual(["lapses", "lastReviewed", "fsrsState", "rightStreak", "avgTime"]);
    expect(rows[0]).toEqual({ id: "lapses", visible: false });
  });

  it("appends missing ids with their default visibility", () => {
    const rows = normaliseCardStatRows([{ id: "avgTime", visible: true }]);
    expect(rows).toEqual([
      { id: "avgTime", visible: true },
      { id: "lastReviewed", visible: true },
      { id: "fsrsState", visible: true },
      { id: "rightStreak", visible: true },
      { id: "lapses", visible: true },
    ]);
    expect(normaliseCardStatRows([]).at(-1)).toEqual({ id: "avgTime", visible: false });
  });

  it("moves a row and refuses to move past the ends", () => {
    expect(ids(moveRow(DEFAULT_CARD_STAT_ROWS, 1, -1)).slice(0, 2)).toEqual([
      "fsrsState",
      "lastReviewed",
    ]);
    expect(moveRow(DEFAULT_CARD_STAT_ROWS, 0, -1)).toBe(DEFAULT_CARD_STAT_ROWS);
    expect(moveRow(DEFAULT_CARD_STAT_ROWS, 4, 1)).toBe(DEFAULT_CARD_STAT_ROWS);
  });
});

describe("InsightsSection", () => {
  it("is off on a fresh profile: the switch is off and the three controls are disabled with a reason", async () => {
    installMockIpc("?dataset=typical");
    renderThemed(<InsightsSection api={commands} />);
    const show = await screen.findByRole("switch", { name: "Show Insights" });
    expect(show).not.toBeChecked();
    // The explanation lives behind the ⓘ and is the switch's description (AW-SETTINGS).
    expect(show).toHaveAccessibleDescription(
      "Adds an Insights screen to the sidebar with study statistics for each deck.",
    );
    expect(screen.getByRole("button", { name: "About Show Insights" })).toBeInTheDocument();
    // The stat rows' ⓘ is also the list's description (review round 1, Must 2).
    expect(screen.getByRole("list", { name: "Card statistics" })).toHaveAccessibleDescription(
      "Choose which rows the card details show, and in what order.",
    );
    expect(screen.getByText("Turn on Show Insights to change these.")).toBeVisible();
    expect(screen.getByRole("radio", { name: "Ratio" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("checkbox", { name: "Average time" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("button", { name: "Move down, Last reviewed" })).toBeDisabled();
    expect(
      screen.getByRole("switch", { name: "Show study streak on deck screens" }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("the switch saves through the undoable path, enables the controls and survives a reload", async () => {
    installMockIpc("?dataset=typical");
    const user = userEvent.setup();
    const view = renderThemed(<InsightsSection api={commands} />);
    await user.click(await screen.findByRole("switch", { name: "Show Insights" }));
    expect(screen.getByRole("switch", { name: "Show Insights" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Ratio" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.queryByText("Turn on Show Insights to change these.")).not.toBeInTheDocument();
    await waitFor(async () => {
      expect(await commands.configGetJson(INSIGHTS_KEYS.enabled)).toEqual({
        status: "ok",
        data: true,
      });
    });
    const status = await commands.collectionUndoStatus();
    expect(status.status === "ok" && status.data.undo).toBe("updateConfig");
    expect((await commands.collectionUndo(null, null)).status).toBe("ok");
    // Undo took the saved value back; Redo saves it again for the reload below.
    expect(await commands.configGetJson(INSIGHTS_KEYS.enabled)).toEqual({
      status: "ok",
      data: null,
    });
    expect((await commands.collectionRedo(null)).status).toBe("ok");

    view.unmount();
    renderThemed(<InsightsSection api={commands} />);
    expect(await screen.findByRole("switch", { name: "Show Insights" })).toBeChecked();
  });

  it("puts the switch back and says so when saving fails", async () => {
    installMockIpc("?dataset=typical");
    const user = userEvent.setup();
    renderThemed(<InsightsSection api={{ ...commands, configSetJson: fail }} />);
    await user.click(await screen.findByRole("switch", { name: "Show Insights" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be saved");
    expect(screen.getByRole("switch", { name: "Show Insights" })).not.toBeChecked();
  });

  it("renders the three controls with the defaults", async () => {
    renderThemed(<InsightsSection api={commands} />);
    const group = await screen.findByRole("radiogroup", { name: "Card map colours" });
    expect(within(group).getByRole("radio", { name: "Last answer" })).toBeChecked();
    expect(within(group).getByRole("radio", { name: "Ratio" })).not.toBeChecked();
    const list = screen.getByRole("list", { name: "Card statistics" });
    const boxes = within(list).getAllByRole("checkbox");
    expect(boxes.map((b) => b.getAttribute("aria-checked"))).toEqual([
      "true",
      "true",
      "true",
      "true",
      "false",
    ]);
    expect(within(list).getByRole("checkbox", { name: "How well you know it" })).toBeVisible();
    expect(within(list).getByRole("checkbox", { name: "Times forgotten" })).toBeVisible();
    expect(
      screen.getByRole("switch", { name: "Show study streak on deck screens" }),
    ).not.toBeChecked();
  });

  it("shows loading first, then a plain error with a retry", async () => {
    const api: InsightsApi = { ...commands, configGetJson: fail };
    renderThemed(<InsightsSection api={api} />);
    expect(screen.getByRole("progressbar", { name: "Loading settings…" })).toBeVisible();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Insights settings couldn’t be loaded.",
    );
    expect(screen.getByRole("button", { name: "Try Again" })).toBeVisible();
  });

  it("saves each change as an undoable config write that survives a reload", async () => {
    const user = userEvent.setup();
    const view = renderThemed(<InsightsSection api={commands} />);
    await user.click(await screen.findByRole("radio", { name: "Ratio" }));
    await user.click(screen.getByRole("switch", { name: "Show study streak on deck screens" }));
    await user.click(screen.getByRole("checkbox", { name: "Average time" }));

    await waitFor(async () => {
      const r = await commands.configGetJson(INSIGHTS_KEYS.showDeckStreak);
      expect(r).toEqual({ status: "ok", data: true });
    });
    expect(await commands.configGetJson(INSIGHTS_KEYS.mapTheme)).toEqual({
      status: "ok",
      data: "ratio",
    });

    // The write is an undoable op, not a cleared history.
    const status = await commands.collectionUndoStatus();
    expect(status.status === "ok" && status.data.undo).toBe("updateConfig");
    const undone = await commands.collectionUndo(null, null);
    expect(undone.status).toBe("ok");
    // Undo took the last change (Average time) back; Redo saves it again for the reload below.
    expect((await commands.collectionRedo(null)).status).toBe("ok");

    // A fresh store of the section reads the saved values.
    view.unmount();
    renderThemed(<InsightsSection api={commands} />);
    expect(await screen.findByRole("radio", { name: "Ratio" })).toBeChecked();
    expect(screen.getByRole("switch", { name: "Show study streak on deck screens" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Average time" })).toBeChecked();
  });

  it("reads stored rows with an unknown and a missing id", async () => {
    await commands.configSetJson(
      INSIGHTS_KEYS.cardStatRows,
      [
        { id: "lapses", visible: true },
        { id: "mystery", visible: true },
        { id: "lastReviewed", visible: false },
      ],
      true,
    );
    renderThemed(<InsightsSection api={commands} />);
    const list = await screen.findByRole("list", { name: "Card statistics" });
    const names = within(list)
      .getAllByRole("checkbox")
      .map((b) => b.getAttribute("aria-label") ?? b.closest("label")?.textContent);
    expect(names).toEqual([
      "Times forgotten",
      "Last reviewed",
      "How well you know it",
      "Right in a row",
      "Average time",
    ]);
  });

  it("moves rows by keyboard, keeps focus, disables the ends and announces the position", async () => {
    const user = userEvent.setup();
    renderThemed(<InsightsSection api={commands} />);
    const up = async (name: string) => screen.findByRole("button", { name: `Move up, ${name}` });
    const down = (name: string) => screen.getByRole("button", { name: `Move down, ${name}` });

    expect(await up("Last reviewed")).toBeDisabled();
    expect(down("Average time")).toBeDisabled();

    // Tab to a Move down button and press Enter.
    down("Last reviewed").focus();
    await user.keyboard("{Enter}");
    expect(down("Last reviewed")).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Last reviewed moved to position 2 of 5");
    const list = screen.getByRole("list", { name: "Card statistics" });
    expect(within(list).getAllByRole("listitem")[1]).toHaveTextContent("Last reviewed");

    // Space on Move up: back to the top. The button is now disabled, so focus goes to its partner.
    (await up("Last reviewed")).focus();
    await user.keyboard(" ");
    expect(screen.getByRole("status")).toHaveTextContent("Last reviewed moved to position 1 of 5");
    expect(await up("Last reviewed")).toBeDisabled();
    await waitFor(() => {
      expect(down("Last reviewed")).toHaveFocus();
    });

    // Saved order survives.
    await waitFor(async () => {
      const r = await commands.configGetJson(INSIGHTS_KEYS.cardStatRows);
      expect(r.status === "ok" && ids(r.data as { id: string }[])).toEqual(DEFAULT_ORDER);
    });
  });

  it("puts a control back and says so when saving fails", async () => {
    const user = userEvent.setup();
    const api: InsightsApi = { ...commands, configSetJson: fail };
    renderThemed(<InsightsSection api={api} />);
    await user.click(await screen.findByRole("radio", { name: "Ratio" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That change couldn’t be saved, so it was undone.",
    );
    expect(screen.getByRole("radio", { name: "Last answer" })).toBeChecked();
  });

  it("copes with every row hidden", async () => {
    const user = userEvent.setup();
    renderThemed(<InsightsSection api={commands} />);
    for (const name of [
      "Last reviewed",
      "How well you know it",
      "Right in a row",
      "Times forgotten",
    ]) {
      await user.click(await screen.findByRole("checkbox", { name }));
    }
    expect(screen.getByText(/No rows are shown/)).toBeVisible();
  });

  it("is the Insights section of Settings → Appearance", async () => {
    renderThemed(<SettingsWindow initialTab="appearance" />);
    expect(await screen.findByRole("group", { name: "Insights" })).toBeVisible();
  });
});

describe("useInsightsSettings", () => {
  const wrapper = (client = createQueryClient()) =>
    function Wrapper({ children }: { children: ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    };

  it("returns the defaults, then normalised stored values", async () => {
    await commands.configSetJson(INSIGHTS_KEYS.mapTheme, "sideways", true);
    await commands.configSetJson(
      INSIGHTS_KEYS.cardStatRows,
      [{ id: "avgTime", visible: true }],
      true,
    );
    const { result } = renderHook(() => useInsightsSettings(), { wrapper: wrapper() });
    expect(result.current).toEqual(DEFAULT_INSIGHTS_SETTINGS);
    await waitFor(() => {
      expect(result.current.cardStatRows[0]).toEqual({ id: "avgTime", visible: true });
    });
    expect(result.current.mapTheme).toBe("lastAnswer");
    expect(result.current.cardStatRows).toHaveLength(5);
    expect(result.current.showDeckStreak).toBe(false);
    expect(result.current.enabled).toBe(true);
  });

  it("updates when a control changes", async () => {
    const user = userEvent.setup();
    const client = createQueryClient();
    const Both = wrapper(client);
    const { result } = renderHook(() => useInsightsSettings(), { wrapper: Both });
    render(
      <Both>
        <InsightsSection api={commands} />
      </Both>,
    );
    await user.click(await screen.findByRole("radio", { name: "Ratio" }));
    await user.click(screen.getByRole("switch", { name: "Show study streak on deck screens" }));
    await waitFor(() => {
      expect(result.current.mapTheme).toBe("ratio");
      expect(result.current.showDeckStreak).toBe(true);
    });
  });
});
