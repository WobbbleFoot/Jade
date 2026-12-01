/**
 * Saving, adding and removing a preset re-read the options in the background: the form must stay
 * mounted (caret, undo, focus) and only swap its data when the new read lands (USEASYNC-STALE).
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { type AppError, commands, type Deck } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import type { OptionsApi } from "./api";
import { DeckOptions } from "./DeckOptions";

const ERR: AppError = { kind: "Db", message: "boom" };
const fail = () => Promise.resolve({ status: "error" as const, error: ERR });
const STEPS = "Steps for new cards";

type All = ReturnType<typeof commands.decksConfigAll>;

/**
 * `decksConfigAll` passes through until `arm()`; then the next call waits for `release()`
 * (the real answer) or `release("fail")`.
 */
function gate() {
  let armed = false;
  let held: { resolve: (r: Awaited<All>) => void } | null = null;
  const calls = { armed: 0 };
  const decksConfigAll = (): All => {
    if (!armed) return commands.decksConfigAll();
    armed = false;
    calls.armed++;
    return new Promise((resolve) => {
      held = { resolve };
    });
  };
  return {
    decksConfigAll,
    calls,
    arm() {
      armed = true;
    },
    /** True once the held call is waiting. */
    get waiting() {
      return held !== null;
    },
    async release(how: "real" | "fail" = "real") {
      const h = held;
      held = null;
      if (!h) throw new Error("nothing held");
      h.resolve(how === "fail" ? await fail() : await commands.decksConfigAll());
    },
  };
}

const withApi = (over: Partial<OptionsApi>): OptionsApi => ({ ...commands, ...over });

async function firstDeck(): Promise<Deck> {
  const r = await commands.decksGetAll();
  if (r.status !== "ok") throw new Error("mock");
  const deck = r.data.find((d) => "normal" in d.kind);
  if (!deck) throw new Error("no deck");
  return deck;
}

const unsaved = () =>
  screen.queryAllByRole("status").filter((el) => el.textContent === "Unsaved changes");

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

/** Renders the form, edits the learning steps and returns the textbox. */
async function editedSteps(api: OptionsApi, deck: Deck) {
  renderThemed(<DeckOptions deckId={deck.id} api={api} />);
  const field = await screen.findByRole("textbox", { name: STEPS });
  await userEvent.clear(field);
  await userEvent.type(field, "2m 1h{Enter}");
  return field;
}

describe("Deck options refresh", { timeout: 20_000 }, () => {
  it("Save keeps the form mounted while the options reload", async () => {
    const g = gate();
    const update = vi.fn(commands.decksConfigUpdate);
    const deck = await firstDeck();
    const field = await editedSteps(
      withApi({ decksConfigAll: g.decksConfigAll, decksConfigUpdate: update }),
      deck,
    );
    g.arm();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(g.waiting).toBe(true);
    });
    expect(update).toHaveBeenCalled();
    expect(screen.queryByText("Loading options…")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: STEPS })).toBe(field);
    // Busy: the button is inert (aria-disabled) but keeps focus.
    expect(screen.getByRole("button", { name: "Save" })).toHaveAttribute("aria-disabled", "true");
    await g.release();
    await waitFor(() => {
      expect(unsaved()).toHaveLength(0);
    });
    expect(screen.getByRole("textbox", { name: STEPS })).toBe(field);
  });

  it("shows the edited value until the new data lands, then matches the server", async () => {
    const g = gate();
    const deck = await firstDeck();
    const field = await editedSteps(withApi({ decksConfigAll: g.decksConfigAll }), deck);
    g.arm();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(g.waiting).toBe(true);
    });
    // Still the edit, still flagged: nothing was reset ahead of the new data.
    expect(field).toHaveValue("2m 1h");
    expect(unsaved()).toHaveLength(1);
    await g.release();
    await waitFor(() => {
      expect(unsaved()).toHaveLength(0);
    });
    expect(field).toHaveValue("2m 1h");
  });

  it("keeps the form, the edit and an error when the reload fails after a saved write", async () => {
    const g = gate();
    const update = vi.fn(commands.decksConfigUpdate);
    const deck = await firstDeck();
    const field = await editedSteps(
      withApi({ decksConfigAll: g.decksConfigAll, decksConfigUpdate: update }),
      deck,
    );
    g.arm();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(g.waiting).toBe(true);
    });
    await g.release("fail");
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be saved");
    expect(update).toHaveBeenCalledOnce();
    expect(document.querySelector("[data-error-kind]")).toBeNull();
    expect(screen.getByRole("textbox", { name: STEPS })).toBe(field);
    expect(field).toHaveValue("2m 1h");
    expect(unsaved()).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("reports a failed reschedule even though the reload works", async () => {
    const g = gate();
    const reschedule = vi.fn(fail);
    const deck = await firstDeck();
    renderThemed(
      <DeckOptions
        deckId={deck.id}
        today={() => Promise.resolve(400)}
        api={withApi({
          decksConfigAll: g.decksConfigAll,
          schedulerFsrsReschedule: reschedule,
        })}
      />,
    );
    await userEvent.click(await screen.findByRole("switch", { name: "Update due dates to match" }));
    const slider = await screen.findByRole("slider", { name: "How much you want to remember" });
    slider.focus();
    await userEvent.keyboard("{ArrowRight}");
    const steps = screen.getByRole("textbox", { name: STEPS });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be saved");
    expect(reschedule).toHaveBeenCalledOnce();
    // The options themselves were saved and reloaded: edits are cleared, the form never left.
    await waitFor(() => {
      expect(unsaved()).toHaveLength(0);
    });
    expect(screen.getByRole("textbox", { name: STEPS })).toBe(steps);
    expect(screen.queryByText("Loading options…")).not.toBeInTheDocument();
  });

  it("Add keeps the form mounted and selects the new preset once it lands", async () => {
    const g = gate();
    const deck = await firstDeck();
    renderThemed(
      <DeckOptions deckId={deck.id} api={withApi({ decksConfigAll: g.decksConfigAll })} />,
    );
    const field = await screen.findByRole("textbox", { name: STEPS });
    await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Add Preset…" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Preset" });
    const name = within(dialog).getByRole("textbox", { name: "Preset name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Exam");
    g.arm();
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(g.waiting).toBe(true);
    });
    expect(screen.queryByText("Loading options…")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: STEPS, hidden: true })).toBe(field);
    await g.release();
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Preset" })).toHaveTextContent("Exam");
    });
    expect(screen.getByRole("textbox", { name: STEPS, hidden: true })).toBeInTheDocument();
  });

  it("Add keeps the form and selects nothing when the reload fails", async () => {
    const g = gate();
    const deck = await firstDeck();
    renderThemed(
      <DeckOptions deckId={deck.id} api={withApi({ decksConfigAll: g.decksConfigAll })} />,
    );
    const field = await screen.findByRole("textbox", { name: STEPS });
    await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Add Preset…" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Preset" });
    g.arm();
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(g.waiting).toBe(true);
    });
    await g.release("fail");
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be saved");
    expect(document.querySelector("[data-error-kind]")).toBeNull();
    expect(screen.getByRole("textbox", { name: STEPS })).toBe(field);
    expect(unsaved()).toHaveLength(0);
  });

  async function addExam(api: OptionsApi, deck: Deck) {
    renderThemed(<DeckOptions deckId={deck.id} api={api} />);
    await screen.findByRole("textbox", { name: STEPS });
    await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Add Preset…" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Preset" });
    const name = within(dialog).getByRole("textbox", { name: "Preset name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Exam");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Preset" })).toHaveTextContent("Exam");
    });
    // Edit the new preset so there is a draft to drop.
    const field = screen.getByRole("textbox", { name: STEPS });
    await userEvent.clear(field);
    await userEvent.type(field, "3m{Enter}");
    expect(unsaved()).toHaveLength(1);
    return field;
  }

  async function deleteExam() {
    await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete Preset…" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete Preset" }));
  }

  it("Delete keeps the form mounted and drops the removed preset's edits", async () => {
    const g = gate();
    const deck = await firstDeck();
    const field = await addExam(withApi({ decksConfigAll: g.decksConfigAll }), deck);
    g.arm();
    await deleteExam();
    await waitFor(() => {
      expect(g.waiting).toBe(true);
    });
    expect(screen.queryByText("Loading options…")).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: STEPS, hidden: true })).toBe(field);
    await g.release();
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Preset" })).not.toHaveTextContent("Exam");
    });
    expect(unsaved()).toHaveLength(0);
    expect(screen.getByRole("textbox", { name: STEPS, hidden: true })).toHaveValue("1m 10m");
  });

  it("Delete still drops the edits when the reload fails, and says so", async () => {
    const g = gate();
    const deck = await firstDeck();
    await addExam(withApi({ decksConfigAll: g.decksConfigAll }), deck);
    g.arm();
    await deleteExam();
    await waitFor(() => {
      expect(g.waiting).toBe(true);
    });
    await g.release("fail");
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be saved");
    expect(document.querySelector("[data-error-kind]")).toBeNull();
    expect(unsaved()).toHaveLength(0);
  });
});
