/**
 * BROWSE-WIRE: Browse against what core really answers. The replies come from
 * `crates/testkit/fixtures/browse/core_answers.json`, which a Rust test writes from a real
 * collection and checks on every run (`crates/core/tests/it/browse_core_answers.rs`).
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import core from "../../../../crates/testkit/fixtures/browse/core_answers.json";
import { ToastViewport } from "../../design/primitives";
import { toast } from "../../design/primitives/toast-store";
import { renderThemed } from "../../design/testing";
import {
  type AppError,
  type BrowserMode,
  type BrowserRow,
  commands,
  type DeckTreeNode,
  type Notetype,
  type RowState,
} from "../../ipc/bindings";
import { changes } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import type { BrowserApi } from "./api";
import { Browser } from "./Browser";
import { DeckDialog, NotetypeDialog } from "./BulkDialogs";

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const refused = (error: unknown) =>
  Promise.resolve({ status: "error" as const, error: error as AppError });
const op = (output: number) =>
  ok({ output, changes: changes("cards"), op: "suspend" as const, undoStep: 7 });
const noop = () => undefined;

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  act(() => {
    toast.dismiss();
  });
  clearMocks();
});

describe("Toggle Suspend asks core whether the active row is suspended (#70)", () => {
  /** Core's recorded answers to the two questions about the active row. */
  const answers =
    (a: { notSuspended: number; suspended: number }): BrowserApi["searchCards"] =>
    (text) =>
      ok(
        Array.from(
          { length: text.endsWith(" -is:suspended") ? a.notSuspended : a.suspended },
          (_, i) => i + 1,
        ),
      );

  /** Browse with every row in `state`; `searchCards` answers for the active row's cards. */
  async function press(mode: BrowserMode, state: RowState, searchCards: BrowserApi["searchCards"]) {
    const s = {
      searchCards: vi.fn(searchCards),
      schedulerUnsuspend: vi.fn((ids: number[]) => op(ids.length)),
      schedulerBuryOrSuspend: vi.fn((ids: number[]) => op(ids.length)),
    };
    const api: BrowserApi = {
      ...commands,
      ...s,
      browserRows: async (...args) => {
        const r = await commands.browserRows(...args);
        return r.status === "ok"
          ? { ...r, data: r.data.map((row): BrowserRow => ({ ...row, state })) }
          : r;
      },
    };
    renderThemed(
      <>
        <Browser api={api} initialMode={mode} storage={null} />
        <ToastViewport label="Notifications" closeLabel="Dismiss" />
      </>,
    );
    const grid = await screen.findByRole("grid", { name: mode === "cards" ? "Cards" : "Notes" });
    await waitFor(() => {
      expect(within(grid).getAllByRole("row").length).toBeGreaterThan(2);
    });
    const row = within(grid).getAllByRole("row")[1];
    if (!row) throw new Error("no row");
    await userEvent.click(row);
    await waitFor(() => {
      expect(row).toHaveAttribute("aria-selected", "true");
    });
    fireEvent.keyDown(grid, { key: "j", code: "KeyJ", ctrlKey: true });
    return s;
  }

  const cases = core.suspendRows.flatMap((r) =>
    (["cards", "notes"] as const).map((mode) => ({
      mode,
      looks: `${r.flagged ? "flagged" : "marked"}, ${r.suspended ? "suspended" : "active"}`,
      suspended: r.suspended,
      answer: mode === "cards" ? r.card : r.note,
    })),
  );

  it.each(cases)("$mode mode: a $looks row", async ({ mode, suspended, answer }) => {
    const s = await press(mode, answer.rowState as RowState, answers(answer));
    const [right, wrong] = suspended
      ? [s.schedulerUnsuspend, s.schedulerBuryOrSuspend]
      : [s.schedulerBuryOrSuspend, s.schedulerUnsuspend];
    await waitFor(() => {
      expect(right).toHaveBeenCalledTimes(1);
    });
    expect(wrong).not.toHaveBeenCalled();
    expect(s.searchCards).toHaveBeenCalledWith(
      expect.stringMatching(
        mode === "cards" ? /^cid:\d+ -is:suspended$/ : /^nid:\d+ -is:suspended$/,
      ),
      "none",
    );
    const said = suspended ? /^Unsuspended/ : /^Suspended/;
    expect((await screen.findAllByText(said)).length).toBeGreaterThan(0);
  });

  it.each([
    { mode: "cards" as const, answer: core.goneRow.card },
    { mode: "notes" as const, answer: core.goneRow.note },
  ])("$mode mode: a deleted row changes nothing and says so", async ({ mode, answer }) => {
    const s = await press(mode, "default", answers(answer));
    expect((await screen.findAllByText(/^The results changed/)).length).toBeGreaterThan(0);
    expect(s.schedulerUnsuspend).not.toHaveBeenCalled();
    expect(s.schedulerBuryOrSuspend).not.toHaveBeenCalled();
  });

  it("changes nothing when core can't say whether the row still exists", async () => {
    const s = await press("cards", "default", (text) =>
      text.endsWith(" -is:suspended") ? ok([]) : refused({ kind: "Db", message: "x" }),
    );
    expect((await screen.findAllByText(/couldn’t be made/)).length).toBeGreaterThan(0);
    expect(s.schedulerUnsuspend).not.toHaveBeenCalled();
    expect(s.schedulerBuryOrSuspend).not.toHaveBeenCalled();
  });

  it("changes nothing and says so when core can't answer", async () => {
    const s = await press("cards", "default", () => refused({ kind: "Db", message: "x" }));
    expect((await screen.findAllByText(/couldn’t be made/)).length).toBeGreaterThan(0);
    expect(s.schedulerUnsuspend).not.toHaveBeenCalled();
    expect(s.schedulerBuryOrSuspend).not.toHaveBeenCalled();
  });
});

describe("a search core can't read (#71)", () => {
  it.each(core.badSearches)("explains $search and offers Show All", async ({ search, reply }) => {
    const api: BrowserApi = {
      ...commands,
      browserSearchPage: (text, ...rest) =>
        text === search ? refused(reply.error) : commands.browserSearchPage(text, ...rest),
    };
    renderThemed(<Browser api={api} initialSearch={search} storage={null} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be understood");
    expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Show All" }));
    expect(await screen.findByRole("grid", { name: "Cards" })).toBeInTheDocument();
  });

  it.each(core.badSearches)("the mock refuses $search as core does", async ({ search, reply }) => {
    for (const r of [
      await commands.browserSearchPage(search, "cards", "sortField", false, 0, 100),
      await commands.searchCards(search, "none"),
      await commands.searchNotes(search, "none"),
    ]) {
      expect(r).toMatchObject({ status: "error", error: { kind: reply.error.kind } });
    }
  });

  it("a database error still offers Try Again", async () => {
    const api: BrowserApi = {
      ...commands,
      browserSearchPage: () => refused({ kind: "Db", message: "x" }),
    };
    renderThemed(<Browser api={api} storage={null} />);
    expect(await screen.findByRole("button", { name: "Try Again" })).toBeInTheDocument();
    expect(screen.queryByText(/couldn’t be understood/)).toBeNull();
  });
});

describe("Change Deck lists the decks core accepts (#81)", () => {
  async function options(tree: DeckTreeNode) {
    const api: BrowserApi = { ...commands, decksTree: () => ok(tree) };
    renderThemed(<DeckDialog api={api} open onClose={noop} busy={false} onConfirm={noop} />);
    await userEvent.click(await screen.findByRole("combobox", { name: "Move to deck" }));
    return (await screen.findAllByRole("option")).map((o) => o.textContent);
  }

  it("leaves out the filtered deck of a real collection", async () => {
    expect(core.setFilteredDeck.error.kind).toBe("InvalidInput");
    expect(core.decksTree.children.find((d) => d.name === "Cram")?.filtered).toBe(true);
    expect(await options(core.decksTree)).toEqual(["Custom Study Session", "Default"]);
  });

  it("keeps a normal deck that sits under a filtered one", async () => {
    const node = (deckId: number, name: string, filtered: boolean, children: DeckTreeNode[]) => ({
      deckId,
      name,
      level: 1,
      collapsed: false,
      filtered,
      children,
    });
    const tree = node(0, "", false, [node(5, "Cram", true, [node(6, "Inner", false, [])])]);
    expect(await options(tree)).toEqual(["Cram::Inner"]);
  });
});

describe("Change Note Type with cloze (#21)", () => {
  const NAMES = {
    basic: "Basic",
    basicAndReversed: "Basic (and reversed card)",
    cloze: "Cloze",
  } as const;
  type Kind = keyof typeof NAMES;

  /** Picks `to` for a note of type `from`, confirms, and gives core's recorded answer to it. */
  async function change(from: Kind, to: Kind, before?: (dialog: HTMLElement) => void) {
    const names = await commands.notetypesNames();
    if (names.status !== "ok") throw new Error("no note types");
    const got = await commands.notetypesGet(
      names.data.find((n) => n.name === NAMES[from])?.id ?? 0,
    );
    const source: Notetype | null = got.status === "ok" ? got.data : null;
    if (!source) throw new Error(`no ${from} note type in the mock`);
    const onConfirm = vi.fn();
    renderThemed(
      <NotetypeDialog
        api={commands}
        open
        onClose={noop}
        busy={false}
        from={source}
        onConfirm={onConfirm}
      />,
    );
    const dialog = await screen.findByRole("dialog", { name: "Change Note Type" });
    await userEvent.click(within(dialog).getByRole("combobox", { name: "New note type" }));
    await userEvent.click(await screen.findByRole("option", { name: NAMES[to] }));
    await within(dialog).findByRole("heading", { name: "Fields" });
    before?.(dialog);
    await userEvent.click(within(dialog).getByRole("button", { name: "Change Note Type" }));
    const newTemplates = (onConfirm.mock.calls[0] as unknown[])[2];
    return core.notetypeChanges.find(
      (c) =>
        c.from === from &&
        c.to === to &&
        JSON.stringify(c.newTemplates) === JSON.stringify(newTemplates),
    );
  }

  it.each([
    ["basic", "cloze", "No cards will be deleted."],
    ["cloze", "basic", "Cards for cloze numbers above 1 will be deleted."],
    ["cloze", "basicAndReversed", "Cards for cloze numbers above 2 will be deleted."],
  ] as const)("%s to %s: core takes it, no card types to map", async (from, to, said) => {
    const answer = await change(from, to, (dialog) => {
      expect(within(dialog).queryByRole("heading", { name: "Card types" })).toBeNull();
      expect(within(dialog).getByText(said)).toBeInTheDocument();
    });
    expect(answer?.reply).toEqual({ ok: null });
  });

  it("between two card types the map is still sent", async () => {
    const answer = await change("basic", "basicAndReversed", (dialog) => {
      expect(within(dialog).getByRole("heading", { name: "Card types" })).toBeInTheDocument();
    });
    expect(answer?.newTemplates).toEqual([0, null]);
    expect(answer?.reply).toEqual({ ok: null });
  });
});
