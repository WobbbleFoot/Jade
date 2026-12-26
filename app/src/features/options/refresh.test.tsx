/**
 * Saving, adding and removing a preset re-read the options in the background: the form must stay
 * mounted (caret, undo, focus) and only swap its data when the new read lands (USEASYNC-STALE).
 */
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { type AppError, commands, type Deck } from "../../ipc/bindings";
import { nextCollection } from "../../ipc/collection-epoch";
import { installMockIpc } from "../../ipc/mock/install";
import { type OptionsApi, UNKNOWN_TODAY, useDeckOptions } from "./api";
import { DeckOptions } from "./DeckOptions";
import { normalOf } from "./logic";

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
    const update = vi.fn(commands.decksSaveOptions);
    const deck = await firstDeck();
    const field = await editedSteps(
      withApi({ decksConfigAll: g.decksConfigAll, decksSaveOptions: update }),
      deck,
    );
    g.arm();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(g.waiting).toBe(true);
    });
    expect(update).toHaveBeenCalled();
    expect(screen.queryByRole("progressbar", { name: "Loading options…" })).not.toBeInTheDocument();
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
    const update = vi.fn(commands.decksSaveOptions);
    const deck = await firstDeck();
    const field = await editedSteps(
      withApi({ decksConfigAll: g.decksConfigAll, decksSaveOptions: update }),
      deck,
    );
    g.arm();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(g.waiting).toBe(true);
    });
    await g.release("fail");
    // Review round 1, finding 4: own copy; what was written is not dirty and not resendable.
    expect(await screen.findByRole("alert")).toHaveTextContent(RELOAD_FAILED);
    expect(update).toHaveBeenCalledOnce();
    expect(document.querySelector("[data-error-kind]")).toBeNull();
    expect(screen.getByRole("textbox", { name: STEPS })).toBe(field);
    expect(field).toHaveValue("2m 1h");
    expect(unsaved()).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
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
    // CUSTOM-SCRIPT-UI (Q6): the options were saved, so the bar says only the reschedule failed.
    const bar = await screen.findByRole("alert");
    expect(bar).toHaveTextContent(RESCHEDULE_FAILED);
    expect(bar).not.toHaveTextContent("couldn’t be saved");
    expect(reschedule).toHaveBeenCalledOnce();
    // The options themselves were saved and reloaded: edits are cleared, the form never left.
    await waitFor(() => {
      expect(unsaved()).toHaveLength(0);
    });
    expect(screen.getByRole("textbox", { name: STEPS })).toBe(steps);
    expect(screen.queryByRole("progressbar", { name: "Loading options…" })).not.toBeInTheDocument();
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
    expect(screen.queryByRole("progressbar", { name: "Loading options…" })).not.toBeInTheDocument();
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
    // Review round 1, finding 4: the Add landed, so the copy says saved but not reloaded.
    expect(await screen.findByRole("alert")).toHaveTextContent(RELOAD_FAILED);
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

  it("Delete drops the preset's edits; the Save after it keeps the form mounted", async () => {
    const g = gate();
    const deck = await firstDeck();
    await addExam(withApi({ decksConfigAll: g.decksConfigAll }), deck);
    await deleteExam();
    await waitFor(() => {
      expect(presetName()).not.toContain("Exam");
    });
    const field = screen.getByRole("textbox", { name: STEPS });
    expect(field).toHaveValue("1m 10m");
    // The delete itself isn't saved yet.
    expect(unsaved()).toHaveLength(1);
    g.arm();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(g.waiting).toBe(true);
    });
    expect(screen.queryByRole("progressbar", { name: "Loading options…" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: STEPS })).toBe(field);
    await g.release();
    await waitFor(() => {
      expect(unsaved()).toHaveLength(0);
    });
    expect(presetName()).not.toContain("Exam");
    expect(screen.getByRole("textbox", { name: STEPS })).toBe(field);
  });

  it("a deleted preset stays away when the reload after the Save fails, and after a re-read", async () => {
    const g = gate();
    const deck = await firstDeck();
    await addExam(withApi({ decksConfigAll: g.decksConfigAll }), deck);
    await deleteExam();
    g.arm();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(g.waiting).toBe(true);
    });
    await g.release("fail");
    // Review round 1, finding 3: the removed preset is never left on screen or in the list.
    expect(await screen.findByRole("alert")).toHaveTextContent(RELOAD_FAILED);
    const gone = async () => {
      expect(presetName()).not.toContain("Exam");
      await userEvent.click(screen.getByRole("combobox", { name: "Preset" }));
      await screen.findByRole("option", { name: "Default" });
      expect(screen.queryByRole("option", { name: "Exam" })).toBeNull();
      await userEvent.keyboard("{Escape}");
    };
    await gone();
    expect(unsaved()).toHaveLength(0);
    await userEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
    await gone();
    expect(unsaved()).toHaveLength(0);
  });

  // Its decks have the same ids: the closed one's options would give its cards new due dates.
  describe("another collection was opened during a Save", () => {
    const save = async (over: Partial<OptionsApi>) => {
      const reschedule = vi.fn(commands.schedulerFsrsReschedule);
      const deck = await firstDeck();
      renderThemed(
        <DeckOptions
          deckId={deck.id}
          today={() => Promise.resolve(400)}
          api={withApi({ ...over, schedulerFsrsReschedule: reschedule })}
        />,
      );
      await userEvent.click(
        await screen.findByRole("switch", { name: "Update due dates to match" }),
      );
      const slider = await screen.findByRole("slider", { name: "How much you want to remember" });
      slider.focus();
      await userEvent.keyboard("{ArrowRight}");
      await userEvent.click(screen.getByRole("radio", { name: "This deck" }));
      await userEvent.click(screen.getByRole("switch", { name: "Override: This deck" }));
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      return reschedule;
    };
    const settled = () =>
      act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });

    it("does not reschedule after a write that was refused for it", async () => {
      const error: AppError = {
        kind: "Conflict",
        message: "x",
        details: { reason: "anotherCollection" },
      };
      const refused = vi.fn(() => Promise.resolve({ status: "error" as const, error }));
      const reschedule = await save({ decksSaveOptions: refused });
      await waitFor(() => {
        expect(refused).toHaveBeenCalledOnce();
      });
      await settled();
      expect(reschedule).not.toHaveBeenCalled();
    });

    it("does not reschedule when the window hears of it just before", async () => {
      let written = false;
      let heard = false;
      const reschedule = await save({
        decksSaveOptions: (...args) => {
          written = true;
          return commands.decksSaveOptions(...args);
        },
        // The first job after the write is the reschedule.
        jobsNewId: () => {
          if (written && !heard) {
            heard = true;
            nextCollection();
          }
          return commands.jobsNewId();
        },
      });
      await waitFor(() => {
        expect(heard).toBe(true);
      });
      await settled();
      expect(reschedule).not.toHaveBeenCalled();
    });
  });

  describe("review round 1", () => {
    it("keeps an edit made while the saved options reload (finding 1)", async () => {
      const g = gate();
      const deck = await firstDeck();
      await editedSteps(withApi({ decksConfigAll: g.decksConfigAll }), deck);
      g.arm();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(g.waiting).toBe(true);
      });
      const relearn = screen.getByRole("textbox", { name: RELEARN });
      await userEvent.clear(relearn);
      await userEvent.type(relearn, "5m{Enter}");
      await g.release();
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
      });
      expect(screen.getByRole("textbox", { name: RELEARN })).toHaveValue("5m");
      expect(screen.getByRole("textbox", { name: STEPS })).toHaveValue("2m 1h");
      expect(unsaved()).toHaveLength(1);
    });

    it("disables Add, Clone and Save to All Subdecks while a save runs (finding 2)", async () => {
      const g = gate();
      const update = vi.fn(commands.decksSaveOptions);
      const deck = await firstDeck();
      await editedSteps(
        withApi({ decksConfigAll: g.decksConfigAll, decksSaveOptions: update }),
        deck,
      );
      g.arm();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(g.waiting).toBe(true);
      });
      await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
      for (const name of ["Add Preset…", "Clone Preset…", "Save to All Subdecks"]) {
        expect(await screen.findByRole("menuitem", { name })).toHaveAttribute(
          "aria-disabled",
          "true",
        );
      }
      expect(screen.getByRole("menuitem", { name: "Rename Preset…" })).not.toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await userEvent.click(screen.getByRole("menuitem", { name: "Save to All Subdecks" }));
      expect(update).toHaveBeenCalledOnce();
      await g.release();
      await waitFor(() => {
        expect(unsaved()).toHaveLength(0);
      });
      expect(update).toHaveBeenCalledOnce();
    });

    it("refuses a second action while one runs: Enter twice adds one preset (finding 2)", async () => {
      const add = holdable(commands.decksConfigAdd, { status: "error", error: ERR });
      const deck = await firstDeck();
      renderThemed(<DeckOptions deckId={deck.id} api={withApi({ decksConfigAdd: add.fn })} />);
      await screen.findByRole("textbox", { name: STEPS });
      await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
      await userEvent.click(await screen.findByRole("menuitem", { name: "Add Preset…" }));
      const dialog = await screen.findByRole("dialog", { name: "Add Preset" });
      const name = within(dialog).getByRole("textbox", { name: "Preset name" });
      add.arm();
      await userEvent.type(name, "{Enter}");
      await waitFor(() => {
        expect(add.waiting).toBe(true);
      });
      await userEvent.type(name, "{Enter}");
      expect(add.fn).toHaveBeenCalledOnce();
      await add.release();
      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: "Add Preset" })).not.toBeInTheDocument();
      });
      expect(add.fn).toHaveBeenCalledOnce();
    });

    it("keeps the guard's Save from resending while a save runs", async () => {
      const g = gate();
      const update = vi.fn(commands.decksSaveOptions);
      const deck = await firstDeck();
      renderThemed(
        <DeckOptions
          deckId={deck.id}
          api={withApi({ decksConfigAll: g.decksConfigAll, decksSaveOptions: update })}
          onClose={() => undefined}
        />,
      );
      const field = await screen.findByRole("textbox", { name: STEPS });
      await userEvent.clear(field);
      await userEvent.type(field, "2m 1h{Enter}");
      g.arm();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(g.waiting).toBe(true);
      });
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      const guard = await screen.findByRole("dialog", { name: "Save changes to these options?" });
      expect(within(guard).getByRole("button", { name: "Save" })).toBeDisabled();
      await userEvent.click(within(guard).getByRole("button", { name: "Save" }));
      expect(update).toHaveBeenCalledOnce();
      await g.release();
      await waitFor(() => {
        expect(unsaved()).toHaveLength(0);
      });
      expect(update).toHaveBeenCalledOnce();
    });

    it("says the options were saved but not reloaded, and Reload recovers (finding 4)", async () => {
      const g = gate();
      const update = vi.fn(commands.decksSaveOptions);
      const deck = await firstDeck();
      const field = await editedSteps(
        withApi({ decksConfigAll: g.decksConfigAll, decksSaveOptions: update }),
        deck,
      );
      g.arm();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(g.waiting).toBe(true);
      });
      await g.release("fail");
      expect(await screen.findByRole("alert")).toHaveTextContent(RELOAD_FAILED);
      // What was written shows as saved: the value stays, nothing is dirty, Save has nothing to send.
      expect(field).toHaveValue("2m 1h");
      expect(unsaved()).toHaveLength(0);
      field.focus();
      await userEvent.keyboard("{Control>}s{/Control}");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(update).toHaveBeenCalledOnce();
      await userEvent.click(screen.getByRole("button", { name: "Reload" }));
      await waitFor(() => {
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      });
      expect(screen.getByRole("textbox", { name: STEPS })).toBe(field);
      expect(field).toHaveValue("2m 1h");
    });

    it("a Save after a failed reload neither rewrites nor reschedules (finding 4)", async () => {
      const g = gate();
      const update = vi.fn(commands.decksSaveOptions);
      const reschedule = vi.fn(commands.schedulerFsrsReschedule);
      const deck = await firstDeck();
      renderThemed(
        <DeckOptions
          deckId={deck.id}
          today={() => Promise.resolve(400)}
          api={withApi({
            decksConfigAll: g.decksConfigAll,
            decksSaveOptions: update,
            schedulerFsrsReschedule: reschedule,
          })}
        />,
      );
      await userEvent.click(
        await screen.findByRole("switch", { name: "Update due dates to match" }),
      );
      const slider = await screen.findByRole("slider", { name: "How much you want to remember" });
      slider.focus();
      await userEvent.keyboard("{ArrowRight}");
      const moved = slider.getAttribute("aria-valuenow");
      g.arm();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(g.waiting).toBe(true);
      });
      await g.release("fail");
      expect(await screen.findByRole("alert")).toHaveTextContent(RELOAD_FAILED);
      expect(slider).toHaveAttribute("aria-valuenow", moved);
      slider.focus();
      await userEvent.keyboard("{Control>}s{/Control}");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(update).toHaveBeenCalledOnce();
      expect(reschedule).toHaveBeenCalledOnce();
    });

    it("an edit after a failed reload saves on top of what was written", async () => {
      const g = gate();
      const update = vi.fn(commands.decksSaveOptions);
      const deck = await firstDeck();
      await editedSteps(
        withApi({ decksConfigAll: g.decksConfigAll, decksSaveOptions: update }),
        deck,
      );
      g.arm();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(g.waiting).toBe(true);
      });
      await g.release("fail");
      await screen.findByRole("alert");
      const relearn = screen.getByRole("textbox", { name: RELEARN });
      await userEvent.clear(relearn);
      await userEvent.type(relearn, "5m{Enter}");
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(update).toHaveBeenCalledTimes(2);
      });
      expect(update.mock.calls[1]?.[0].presets[0]?.config.inner.learnSteps).toEqual([2, 60]);
      expect(update.mock.calls[1]?.[0].presets[0]?.config.inner.relearnSteps).toEqual([5]);
    });

    it("after a landed Add with a failed reload, no second Add until Reload (finding 4)", async () => {
      const g = gate();
      const deck = await firstDeck();
      renderThemed(
        <DeckOptions deckId={deck.id} api={withApi({ decksConfigAll: g.decksConfigAll })} />,
      );
      await screen.findByRole("textbox", { name: STEPS });
      await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
      await userEvent.click(await screen.findByRole("menuitem", { name: "Add Preset…" }));
      const dialog = await screen.findByRole("dialog", { name: "Add Preset" });
      g.arm();
      await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
      await waitFor(() => {
        expect(g.waiting).toBe(true);
      });
      await g.release("fail");
      expect(await screen.findByRole("alert")).toHaveTextContent(RELOAD_FAILED);
      await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
      expect(await screen.findByRole("menuitem", { name: "Add Preset…" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await userEvent.keyboard("{Escape}");
      await userEvent.click(screen.getByRole("button", { name: "Reload" }));
      await waitFor(() => {
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      });
      await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
      expect(await screen.findByRole("menuitem", { name: "Add Preset…" })).not.toHaveAttribute(
        "aria-disabled",
        "true",
      );
    });

    it("shows the reschedule error, not the reload one, when both fail (finding 8)", async () => {
      const g = gate();
      const deck = await firstDeck();
      renderThemed(
        <DeckOptions
          deckId={deck.id}
          today={() => Promise.resolve(400)}
          api={withApi({ decksConfigAll: g.decksConfigAll, schedulerFsrsReschedule: fail })}
        />,
      );
      await userEvent.click(
        await screen.findByRole("switch", { name: "Update due dates to match" }),
      );
      const slider = await screen.findByRole("slider", { name: "How much you want to remember" });
      slider.focus();
      await userEvent.keyboard("{ArrowRight}");
      g.arm();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(g.waiting).toBe(true);
      });
      await g.release("fail");
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
      });
      const alert = screen.getByRole("alert");
      expect(alert).toHaveTextContent(RESCHEDULE_FAILED);
      expect(alert).not.toHaveTextContent("couldn’t be saved");
      expect(alert).not.toHaveTextContent(RELOAD_FAILED);
    });

    /** The controller alone, loaded, with `decksConfigAll` behind a gate. */
    async function controller() {
      const g = gate();
      const deck = await firstDeck();
      const h = renderHook(() =>
        useDeckOptions(withApi({ decksConfigAll: g.decksConfigAll }), deck.id, UNKNOWN_TODAY),
      );
      await waitFor(() => {
        expect(h.result.current.loaded).not.toBeNull();
      });
      return { g, h };
    }
    const descriptionOf = (d: Deck | null) => (d ? normalOf(d)?.description : undefined);

    it("Save keeps a deck edit made while it ran (finding 1)", async () => {
      const { g, h } = await controller();
      act(() => {
        h.result.current.editDeck({ description: "sent" });
      });
      g.arm();
      let p!: Promise<boolean>;
      act(() => {
        p = h.result.current.save();
      });
      await waitFor(() => {
        expect(g.waiting).toBe(true);
      });
      act(() => {
        h.result.current.editDeck({ description: "typed meanwhile" });
      });
      await act(async () => {
        await g.release();
        await p;
      });
      expect(descriptionOf(h.result.current.deck)).toBe("typed meanwhile");
      expect(h.result.current.dirty).toBe(true);
    });

    it("edits and a delete behind the error screen still count as unsaved", async () => {
      const { g, h } = await controller();
      await act(() => h.result.current.add("Exam"));
      act(() => {
        h.result.current.remove();
      });
      g.arm();
      let p!: Promise<void>;
      act(() => {
        p = h.result.current.reload();
      });
      await waitFor(() => {
        expect(g.waiting).toBe(true);
      });
      await act(async () => {
        await g.release("fail");
        await p;
      });
      expect(h.result.current.state.state).toBe("error");
      expect(h.result.current.unsaved).toBe(true);
      act(() => {
        h.result.current.discard();
      });
      expect(h.result.current.unsaved).toBe(false);
    });

    it("Delete keeps the deck's own unsaved limits (GAP-SCREENS G18)", async () => {
      const { h } = await controller();
      const own = () => (h.result.current.deck ? normalOf(h.result.current.deck) : null);
      const before = own()?.configId;
      await act(() => h.result.current.add("Exam"));
      expect(h.result.current.preset?.name).toBe("Exam");
      act(() => {
        h.result.current.editDeck({ newLimit: 5, reviewLimit: 50 });
      });
      act(() => {
        h.result.current.remove();
      });
      expect(own()).toMatchObject({ newLimit: 5, reviewLimit: 50, configId: before });
      // Still unsaved, so closing asks.
      expect(h.result.current.unsaved).toBe(true);
    });

    it("Add keeps deck edits made while it ran, and selects the new preset (finding 7)", async () => {
      const { g, h } = await controller();
      g.arm();
      let p!: Promise<boolean>;
      act(() => {
        p = h.result.current.add("Exam");
      });
      await waitFor(() => {
        expect(g.waiting).toBe(true);
      });
      act(() => {
        h.result.current.editDeck({ description: "typed meanwhile" });
      });
      await act(async () => {
        await g.release();
        await p;
      });
      expect(h.result.current.preset?.name).toBe("Exam");
      expect(descriptionOf(h.result.current.deck)).toBe("typed meanwhile");
    });

    it("never flags unsaved changes once the Save of a Delete has landed (finding 6)", async () => {
      const g = gate();
      const deck = await firstDeck();
      await addExam(withApi({ decksConfigAll: g.decksConfigAll }), deck);
      const frames: { preset: string; unsaved: boolean }[] = [];
      const observer = new MutationObserver(() => {
        frames.push({
          preset: presetName(),
          unsaved: [...document.querySelectorAll('[role="status"]')].some(
            (el) => el.textContent === "Unsaved changes",
          ),
        });
      });
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      await deleteExam();
      await waitFor(() => {
        expect(presetName()).not.toContain("Exam");
      });
      g.arm();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(g.waiting).toBe(true);
      });
      await g.release();
      await waitFor(() => {
        expect(unsaved()).toHaveLength(0);
      });
      observer.disconnect();
      // Exam goes and never comes back; "unsaved" goes with the Save and never comes back.
      const afterDelete = frames.slice(frames.findIndex((f) => !f.preset.includes("Exam")));
      expect(afterDelete.filter((f) => f.preset.includes("Exam"))).toEqual([]);
      const landed = afterDelete.findIndex((f) => !f.unsaved);
      expect(landed).toBeGreaterThanOrEqual(0);
      expect(afterDelete.slice(landed).filter((f) => f.unsaved)).toEqual([]);
    });
  });

  describe("review round 2", () => {
    it("Reload keeps a reschedule error: the due dates were never updated (item 1)", async () => {
      const g = gate();
      const deck = await firstDeck();
      renderThemed(
        <DeckOptions
          deckId={deck.id}
          today={() => Promise.resolve(400)}
          api={withApi({ decksConfigAll: g.decksConfigAll, schedulerFsrsReschedule: fail })}
        />,
      );
      await userEvent.click(
        await screen.findByRole("switch", { name: "Update due dates to match" }),
      );
      const slider = await screen.findByRole("slider", { name: "How much you want to remember" });
      slider.focus();
      await userEvent.keyboard("{ArrowRight}");
      g.arm();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(g.waiting).toBe(true);
      });
      await g.release("fail");
      await userEvent.click(await screen.findByRole("button", { name: "Reload" }));
      // The re-read works, so the stale note and its Reload go; the reschedule error stays.
      await waitFor(() => {
        expect(screen.queryByRole("button", { name: "Reload" })).not.toBeInTheDocument();
      });
      expect(screen.getByRole("alert")).toHaveTextContent(RESCHEDULE_FAILED);
    });

    it("disables Don't Save and Cancel in the guard while its save runs (item 2)", async () => {
      const g = gate();
      const onClose = vi.fn();
      const deck = await firstDeck();
      renderThemed(
        <DeckOptions
          deckId={deck.id}
          api={withApi({ decksConfigAll: g.decksConfigAll })}
          onClose={onClose}
        />,
      );
      const field = await screen.findByRole("textbox", { name: STEPS });
      await userEvent.clear(field);
      await userEvent.type(field, "2m 1h{Enter}");
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      const guard = await screen.findByRole("dialog", { name: "Save changes to these options?" });
      g.arm();
      await userEvent.click(within(guard).getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(g.waiting).toBe(true);
      });
      // The running save still lands, so "your changes will be lost" would be false.
      const dontSave = within(guard).getByRole("button", { name: "Don’t Save" });
      const cancel = within(guard).getByRole("button", { name: "Cancel" });
      expect(dontSave).toBeDisabled();
      expect(cancel).toBeDisabled();
      await userEvent.click(dontSave);
      await userEvent.click(cancel);
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog", { name: "Save changes to these options?" })).toBe(guard);
      await g.release();
      await waitFor(() => {
        expect(onClose).toHaveBeenCalledOnce();
      });
    });

    it("a refused second Enter keeps the Add dialog open until the first Add ends (item 3)", async () => {
      const add = holdable(commands.decksConfigAdd, { status: "error", error: ERR });
      const deck = await firstDeck();
      renderThemed(<DeckOptions deckId={deck.id} api={withApi({ decksConfigAdd: add.fn })} />);
      await screen.findByRole("textbox", { name: STEPS });
      await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
      await userEvent.click(await screen.findByRole("menuitem", { name: "Add Preset…" }));
      const dialog = await screen.findByRole("dialog", { name: "Add Preset" });
      const name = within(dialog).getByRole("textbox", { name: "Preset name" });
      add.arm();
      await userEvent.type(name, "{Enter}");
      await waitFor(() => {
        expect(add.waiting).toBe(true);
      });
      await userEvent.type(name, "{Enter}");
      expect(screen.getByRole("dialog", { name: "Add Preset" })).toBe(dialog);
      expect(dialog).not.toHaveAttribute("data-ending-style");
      expect(dialog).not.toHaveAttribute("data-closed");
      await add.release();
      await waitFor(() => {
        expect(screen.queryByRole("dialog", { name: "Add Preset" })).not.toBeInTheDocument();
      });
    });

    it("a failed Add keeps the dialog and the name, and says so inside it (item 3)", async () => {
      const deck = await firstDeck();
      renderThemed(<DeckOptions deckId={deck.id} api={withApi({ decksConfigAdd: fail })} />);
      await screen.findByRole("textbox", { name: STEPS });
      await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
      await userEvent.click(await screen.findByRole("menuitem", { name: "Add Preset…" }));
      const dialog = await screen.findByRole("dialog", { name: "Add Preset" });
      const name = within(dialog).getByRole("textbox", { name: "Preset name" });
      await userEvent.clear(name);
      await userEvent.type(name, "Exam{Enter}");
      // The page behind a modal is inert, so the error has to be in the dialog to be seen.
      expect(await within(dialog).findByRole("alert")).toHaveTextContent("couldn’t be saved");
      expect(screen.getByRole("dialog", { name: "Add Preset" })).toBe(dialog);
      expect(name).toHaveValue("Exam");
    });

    it("never shows the deleted preset, also when the refresh after its Save fails (item 4)", async () => {
      const g = gate();
      const deck = await firstDeck();
      await addExam(withApi({ decksConfigAll: g.decksConfigAll }), deck);
      // Save, so the deck itself uses Exam; then one more edit, so a draft is pending.
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(unsaved()).toHaveLength(0);
      });
      const field = screen.getByRole("textbox", { name: STEPS });
      await userEvent.clear(field);
      await userEvent.type(field, "4m{Enter}");
      expect(unsaved()).toHaveLength(1);
      // Exam shows with its draft until it is deleted; a frame with Exam and no draft is one where
      // the removed preset was back on screen.
      const frames: { preset: string; unsaved: boolean }[] = [];
      const observer = new MutationObserver(() => {
        frames.push({
          preset: presetName(),
          unsaved: [...document.querySelectorAll('[role="status"]')].some(
            (el) => el.textContent === "Unsaved changes",
          ),
        });
      });
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });
      await deleteExam();
      g.arm();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => {
        expect(g.waiting).toBe(true);
      });
      await g.release("fail");
      expect(await screen.findByRole("alert")).toHaveTextContent(RELOAD_FAILED);
      observer.disconnect();
      expect(presetName()).not.toContain("Exam");
      expect(frames.filter((f) => f.preset.includes("Exam") && !f.unsaved)).toEqual([]);
    });
  });
});

/** Holds the next call of any command once armed (like `gate`), and counts every call. */
function holdable<A extends unknown[], R>(real: (...args: A) => Promise<R>, failed: R) {
  let armed = false;
  let held: { args: A; resolve: (r: R) => void } | null = null;
  const fn = vi.fn((...args: A): Promise<R> => {
    if (!armed) return real(...args);
    armed = false;
    return new Promise<R>((resolve) => {
      held = { args, resolve };
    });
  });
  return {
    fn,
    arm() {
      armed = true;
    },
    get waiting() {
      return held !== null;
    },
    async release(how: "real" | "fail" = "real") {
      const h = held;
      held = null;
      if (!h) throw new Error("nothing held");
      h.resolve(how === "fail" ? failed : await real(...h.args));
    },
  };
}

const RELEARN = "Steps after you forget a card";
const RELOAD_FAILED = "Saved, but the options couldn’t be reloaded.";
const RESCHEDULE_FAILED =
  "Your options were saved, but the due dates couldn’t be updated to match.";
const presetName = () =>
  document.querySelector('[aria-labelledby="deck-options-preset"]')?.textContent ?? "";
