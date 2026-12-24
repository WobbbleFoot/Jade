/** OPTIONS-WINDOW c: closing the Deck Options window, opening it for another deck, and its day. */
import { emit } from "@tauri-apps/api/event";
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { renderThemed } from "../../design/testing";
import { type AppError, commands, type DayLimit, type DeckId } from "../../ipc/bindings";
import type { MockStore } from "../../ipc/mock/base";
import { installMockIpc } from "../../ipc/mock/install";
import { createCommandBus, installCommandBus } from "../../platform";
import { type FakeWindow, fakeWindow } from "../../platform/test-window";
import { DeckOptionsWindow } from "./DeckOptionsWindow";
import { normalOf, withNormal } from "./logic";

let win: FakeWindow;
vi.mock("@tauri-apps/api/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tauri-apps/api/core")>()),
  isTauri: () => true,
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win.api }));

const A = 1004; // Spanish
const B = 1005; // Biology
const C = 1001; // Japanese
const ERR: AppError = { kind: "Db", message: "boom" };
const failed = { status: "error" as const, error: ERR };
const ok = <T,>(data: T) => ({ status: "ok" as const, data });

let store: MockStore;
beforeEach(() => {
  store = installMockIpc("?dataset=typical");
  store.currentDeckId = A;
  win = fakeWindow();
});
afterEach(() => {
  clearMocks();
});

const heading = (deck: string) =>
  screen.findByRole("heading", { level: 1, name: `Options for ${deck}` });
const steps = () => screen.findByRole("textbox", { name: "Steps for new cards" });
const timer = () => screen.findByRole("switch", { name: /Show answer timer/ });
const TITLE = "Save changes to these options?";
const question = () => screen.findByRole("dialog", { name: TITLE });
const asking = () => screen.queryByRole("dialog", { name: TITLE });
const answer = async (name: string) => {
  await userEvent.click(within(await question()).getByRole("button", { name }));
};
const settle = () =>
  act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 20));
  });
const close = async () => {
  await waitFor(() => {
    expect(win.listeners).toBe(1);
  });
  act(() => {
    win.requestClose();
  });
  await settle();
};
const closed = () =>
  waitFor(() => {
    expect(win.closed).toBe(true);
  });
/** What `windowsTarget` answers for a window opened for `deck`. */
const named = (deck: DeckId | null) => ok(deck === null ? null : { deck, suggested: false });
/** The window is asked for again, for `deck`. */
const openFor = async (deck: DeckId | null) => {
  vi.spyOn(commands, "windowsTarget").mockResolvedValue(named(deck));
  act(() => {
    win.emit("window_target_changed");
  });
  await settle();
};
async function openWindow(deck = "Spanish") {
  renderThemed(<DeckOptionsWindow />);
  await heading(deck);
}

describe("closing the Deck Options window", { timeout: 30_000 }, () => {
  it("nothing changed: closes at once, and the save bar has no Cancel button", async () => {
    await openWindow();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    await close();
    await closed();
    expect(asking()).toBeNull();
  });

  it("unsaved edits: asks; Cancel stays and drops a quit; Don't Save closes, nothing saved", async () => {
    const cancelQuit = vi.spyOn(commands, "windowsCancelQuit");
    const update = vi.spyOn(commands, "decksConfigUpdate");
    await openWindow();
    const before = (await timer()).getAttribute("aria-checked");
    await userEvent.click(await timer());
    await close();
    await answer("Cancel");
    await waitFor(() => {
      expect(asking()).toBeNull();
    });
    expect(cancelQuit).toHaveBeenCalledOnce();
    expect(win.closed).toBe(false);
    expect((await timer()).getAttribute("aria-checked")).not.toBe(before);
    await close();
    await answer("Don’t Save");
    await closed();
    expect(cancelQuit).toHaveBeenCalledOnce();
    expect(update).not.toHaveBeenCalled();
  });

  it("Escape is Cancel", async () => {
    const cancelQuit = vi.spyOn(commands, "windowsCancelQuit");
    await openWindow();
    await userEvent.click(await timer());
    await close();
    await question();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => {
      expect(asking()).toBeNull();
    });
    expect(cancelQuit).toHaveBeenCalledOnce();
    expect(win.closed).toBe(false);
  });

  it("Save writes the edits, then closes", async () => {
    const cancelQuit = vi.spyOn(commands, "windowsCancelQuit");
    const update = vi.spyOn(commands, "decksConfigUpdate");
    await openWindow();
    await userEvent.click(await timer());
    await close();
    await answer("Save");
    await closed();
    expect(update).toHaveBeenCalledOnce();
    expect(cancelQuit).not.toHaveBeenCalled();
  });

  it("a failed Save stays, keeps the edits, says so and drops a quit", async () => {
    const cancelQuit = vi.spyOn(commands, "windowsCancelQuit");
    vi.spyOn(commands, "decksConfigUpdate").mockResolvedValue(failed);
    await openWindow();
    await userEvent.click(await timer());
    await close();
    await answer("Save");
    expect(await screen.findByText(/couldn’t be saved/)).toBeInTheDocument();
    await settle();
    expect(asking()).toBeNull();
    expect(win.closed).toBe(false);
    expect(cancelQuit).toHaveBeenCalledOnce();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  it("a close during a running Save waits for it", async () => {
    let finish: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const real = commands.decksConfigUpdate;
    vi.spyOn(commands, "decksConfigUpdate").mockImplementation(async (...args) => {
      await gate;
      return real(...args);
    });
    await openWindow();
    await userEvent.click(await timer());
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await close();
    expect(win.closed).toBe(false);
    expect(asking()).toBeNull();
    act(finish);
    await closed();
    expect(asking()).toBeNull();
  });

  it("Escape while the question's own Save runs does nothing: the window closes in sight", async () => {
    let finish: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const real = commands.decksConfigUpdate;
    vi.spyOn(commands, "decksConfigUpdate").mockImplementation(async (...args) => {
      await gate;
      return real(...args);
    });
    const cancelQuit = vi.spyOn(commands, "windowsCancelQuit");
    await openWindow();
    await userEvent.click(await timer());
    await close();
    await answer("Save");
    await userEvent.keyboard("{Escape}");
    await settle();
    expect(within(await question()).getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(win.closed).toBe(false);
    act(finish);
    await closed();
    expect(cancelQuit).not.toHaveBeenCalled();
  });

  it("asks on the error screen too, for edits kept behind it", async () => {
    await openWindow();
    await userEvent.click(await timer());
    await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Add Preset…" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Preset" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Preset" })).not.toHaveTextContent("Default");
    });
    // The preset goes, but the options can't be read again.
    vi.spyOn(commands, "decksGetAll").mockResolvedValue(failed);
    await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete Preset…" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete Preset" }));
    await screen.findByRole("button", { name: "Try Again" });
    await close();
    expect(within(await question()).getByRole("button", { name: "Save" })).toBeDisabled();
    await answer("Cancel");
    await waitFor(() => {
      expect(asking()).toBeNull();
    });
    expect(win.closed).toBe(false);
    await close();
    await answer("Don’t Save");
    await closed();
  });

  // These fields commit when they lose focus, which closing doesn't do by itself.
  it("steps typed but not left yet count: asks, and Save writes them", async () => {
    const update = vi.spyOn(commands, "decksConfigUpdate");
    await openWindow();
    await userEvent.clear(await steps());
    await userEvent.type(await steps(), "7m");
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    await close();
    await answer("Cancel");
    await waitFor(() => {
      expect(asking()).toBeNull();
    });
    expect(await steps()).toHaveValue("7m");
    await waitFor(async () => {
      expect(await steps()).toHaveFocus();
    });
    await close();
    await answer("Save");
    await closed();
    expect(update.mock.calls[0]?.[0].inner.learnSteps).toEqual([7]);
  });

  // Core stores 32-bit numbers, which the fields show rounded: only typing may change them.
  it.each([
    ["steps", "Steps for new cards"],
    ["FSRS parameters", "Memory settings (FSRS parameters)"],
  ])("%s clicked but not changed: closes at once", async (_, name) => {
    store.deckConfigs = store.deckConfigs.map((p) => ({
      ...p,
      inner: {
        ...p.inner,
        learnSteps: [0.33333334],
        fsrsParams6: Array.from({ length: 21 }, () => 0.12345678),
      },
    }));
    await openWindow();
    await userEvent.click(await screen.findByRole("textbox", { name }));
    await close();
    await closed();
  });

  it("FSRS parameters typed but not left yet count too", async () => {
    await openWindow();
    const params = await screen.findByRole("textbox", {
      name: "Memory settings (FSRS parameters)",
    });
    await userEvent.clear(params);
    await userEvent.type(params, Array.from({ length: 21 }, () => "0.5").join(" "));
    await close();
    expect(await question()).toBeInTheDocument();
    expect(win.closed).toBe(false);
  });
});

describe("a Save whose due dates fail", { timeout: 30_000 }, () => {
  /** Rescheduling is on and the retention changed; the reschedule fails until `works` is set. */
  async function retentionChanged() {
    const state = { works: false };
    const real = commands.schedulerFsrsReschedule;
    const reschedule = vi
      .spyOn(commands, "schedulerFsrsReschedule")
      .mockImplementation((...args) => (state.works ? real(...args) : Promise.resolve(failed)));
    await openWindow();
    const read = await commands.schedulerFsrsInputs();
    await userEvent.click(await screen.findByRole("switch", { name: "Update due dates to match" }));
    (await screen.findByRole("slider", { name: "How much you want to remember" })).focus();
    await userEvent.keyboard("{ArrowRight}");
    return { state, reschedule, before: read.status === "ok" ? read.data : [] };
  }
  const message = () => screen.findByText(/the due dates couldn’t be updated to match/);

  it("from the question: stays and says so; the next Save tries again, then it closes", async () => {
    const { state, reschedule, before } = await retentionChanged();
    const update = vi.spyOn(commands, "decksConfigUpdate");
    await close();
    await answer("Save");
    expect(await message()).toBeInTheDocument();
    await settle();
    expect(asking()).toBeNull();
    expect(win.closed).toBe(false);
    // The options are saved; only the due dates are left.
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    state.works = true;
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(reschedule).toHaveBeenCalledTimes(2);
    });
    expect(reschedule.mock.calls.map(([inputs]) => inputs)).toEqual([before, before]);
    expect(update).toHaveBeenCalledOnce();
    await close();
    await closed();
  });

  it("a close that waited for the Save doesn't go on", async () => {
    let finish: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const { reschedule } = await retentionChanged();
    reschedule.mockImplementation(async () => {
      await gate;
      return failed;
    });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(reschedule).toHaveBeenCalled();
    });
    await close();
    act(finish);
    expect(await message()).toBeInTheDocument();
    expect(await question()).toBeInTheDocument();
    expect(win.closed).toBe(false);
  });

  it("turning the update off again leaves nothing to save", async () => {
    await retentionChanged();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await message();
    await userEvent.click(screen.getByRole("switch", { name: "Update due dates to match" }));
    await close();
    await closed();
  });
});

describe("text that can't be read", { timeout: 30_000 }, () => {
  it("steps: closing asks; Save stays and says why; Don't Save closes", async () => {
    const update = vi.spyOn(commands, "decksConfigUpdate");
    await openWindow();
    await userEvent.clear(await steps());
    await userEvent.type(await steps(), "1m 15m 1 h");
    await close();
    await answer("Save");
    expect(await screen.findByText(/A field below has text that can’t be read/)).toBeVisible();
    await settle();
    expect(asking()).toBeNull();
    expect(win.closed).toBe(false);
    expect(update).not.toHaveBeenCalled();
    expect(await steps()).toHaveValue("1m 15m 1 h");
    await close();
    await answer("Don’t Save");
    await closed();
  });

  it("another edit is saved, the text stays and still counts", async () => {
    const update = vi.spyOn(commands, "decksConfigUpdate");
    await openWindow();
    await userEvent.type(await steps(), " h");
    await userEvent.click(await timer());
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/A field below has text that can’t be read/)).toBeVisible();
    expect(update).toHaveBeenCalledOnce();
    expect(await steps()).toHaveValue("1m 10m h");
    // Only the text is left: Save has nothing to write, but closing still asks.
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    });
    await close();
    expect(await question()).toBeInTheDocument();
  });

  it("FSRS parameters: opening another deck asks", async () => {
    await openWindow();
    const name = "Memory settings (FSRS parameters)";
    await userEvent.type(await screen.findByRole("textbox", { name }), "0.4, 0.9");
    await openFor(B);
    expect(await question()).toBeInTheDocument();
  });
});

describe("leaving a number field", { timeout: 30_000 }, () => {
  const modifier = () => screen.findByRole("textbox", { name: "Interval modifier" });
  beforeEach(() => {
    store.deckConfigs = store.deckConfigs.map((p) => ({
      ...p,
      inner: { ...p.inner, intervalMultiplier: 1.125 },
    }));
  });

  it("doesn't round a number nobody typed", async () => {
    await openWindow();
    await userEvent.click(await modifier());
    await close();
    await closed();
  });

  it("rounds a typed one", async () => {
    const update = vi.spyOn(commands, "decksConfigUpdate");
    await openWindow();
    await userEvent.clear(await modifier());
    await userEvent.type(await modifier(), "1.238");
    await close();
    await answer("Save");
    await closed();
    expect(update.mock.calls[0]?.[0].inner.intervalMultiplier).toBe(1.24);
  });
});

describe("Ctrl+S with the caret still in the field", { timeout: 30_000 }, () => {
  it("saves the steps just typed, and the caret stays", async () => {
    const update = vi.spyOn(commands, "decksConfigUpdate");
    await openWindow();
    await userEvent.type(await steps(), " 2d");
    await userEvent.keyboard("{Control>}s{/Control}");
    await waitFor(() => {
      expect(update).toHaveBeenCalledOnce();
    });
    expect(update.mock.calls[0]?.[0].inner.learnSteps).toEqual([1, 10, 2880]);
    expect(await steps()).toHaveFocus();
  });
});

describe("opening Deck Options for another deck", { timeout: 30_000 }, () => {
  const overrideDeck = async () => {
    await userEvent.click(await screen.findByRole("radio", { name: "This deck" }));
    await userEvent.click(screen.getByRole("switch", { name: "Override: This deck" }));
  };

  it("shows the deck it was opened for, else the current deck", async () => {
    vi.spyOn(commands, "windowsTarget").mockResolvedValue(named(B));
    await openWindow("Biology");
  });

  it.each([
    ["is gone", () => vi.spyOn(commands, "windowsTarget").mockResolvedValue(named(999))],
    ["can't be asked for", () => vi.spyOn(commands, "windowsTarget").mockResolvedValue(failed)],
    [
      "can't be asked for (thrown)",
      () => vi.spyOn(commands, "windowsTarget").mockRejectedValue(new Error("no")),
    ],
    [
      "can't be read",
      () => {
        vi.spyOn(commands, "windowsTarget").mockResolvedValue(named(B));
        const real = commands.decksGet;
        vi.spyOn(commands, "decksGet").mockImplementation((id) =>
          id === B ? Promise.resolve(failed) : real(id),
        );
      },
    ],
  ])("a deck that %s: shows the current deck", async (_, arrange) => {
    arrange();
    await openWindow("Spanish");
  });

  it("nothing changed: switches, and Save then writes the new deck only", async () => {
    const update = vi.spyOn(commands, "decksUpdate");
    await openWindow();
    await openFor(B);
    await heading("Biology");
    expect(asking()).toBeNull();
    await overrideDeck();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalled();
    });
    expect(update.mock.calls.map(([deck]) => deck.id)).toEqual([B]);
  });

  it("no deck named: the current deck", async () => {
    await openWindow();
    store.currentDeckId = C;
    await openFor(null);
    await heading("Japanese");
  });

  it("unsaved edits: Cancel stays, Don't Save switches and writes nothing", async () => {
    const update = vi.spyOn(commands, "decksUpdate");
    await openWindow();
    await overrideDeck();
    await openFor(B);
    await answer("Cancel");
    await waitFor(() => {
      expect(asking()).toBeNull();
    });
    await heading("Spanish");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    await openFor(B);
    await answer("Don’t Save");
    await heading("Biology");
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    expect(update).not.toHaveBeenCalled();
    // The window still guards the deck it switched to.
    await overrideDeck();
    await openFor(A);
    expect(await question()).toBeInTheDocument();
  });

  it("unsaved edits: Save writes the old deck, then switches", async () => {
    const update = vi.spyOn(commands, "decksUpdate");
    await openWindow();
    await overrideDeck();
    await openFor(B);
    await answer("Save");
    await heading("Biology");
    expect(update.mock.calls.map(([deck]) => deck.id)).toEqual([A]);
    await overrideDeck();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update.mock.calls.map(([deck]) => deck.id)).toEqual([A, B]);
    });
  });

  it("a failed Save stays on the old deck", async () => {
    vi.spyOn(commands, "decksUpdate").mockResolvedValue(failed);
    await openWindow();
    await overrideDeck();
    await openFor(B);
    await answer("Save");
    expect(await screen.findByText(/couldn’t be saved/)).toBeInTheDocument();
    await settle();
    expect(asking()).toBeNull();
    await heading("Spanish");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  it("steps typed but not left yet ask as well", async () => {
    await openWindow();
    await userEvent.type(await steps(), " 7m");
    await openFor(B);
    expect(await question()).toBeInTheDocument();
  });

  it("the deck on screen: no question, edits kept", async () => {
    await openWindow();
    await overrideDeck();
    await openFor(A);
    expect(asking()).toBeNull();
    await heading("Spanish");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  });

  // The shell tells one window; a listener for any window would hear Add's too.
  it("another window opened again changes nothing here", async () => {
    await openWindow();
    const target = vi.spyOn(commands, "windowsTarget");
    store.currentDeckId = C;
    await act(() => emit("window_target_changed", null));
    await settle();
    expect(target).not.toHaveBeenCalled();
    await heading("Spanish");
  });

  it("the deck on screen, changed meanwhile: read again when nothing is unsaved", async () => {
    await openWindow();
    store.deckConfigs = store.deckConfigs.map((p) => ({
      ...p,
      inner: { ...p.inner, learnSteps: [3, 30] },
    }));
    await openFor(A);
    await waitFor(async () => {
      expect(await steps()).toHaveValue("3m 30m");
    });
  });

  it("asked for a third deck while the question is open: goes to the last one", async () => {
    await openWindow();
    await overrideDeck();
    await openFor(B);
    await question();
    await openFor(C);
    await answer("Don’t Save");
    await heading("Japanese");
  });

  it("a deck asked for before the page listens isn't lost", async () => {
    let listening: () => void = () => undefined;
    const real = win.api.listen;
    win.api.listen = async (event, handler) => {
      await new Promise<void>((resolve) => {
        listening = resolve;
      });
      return real(event, handler);
    };
    const target = vi.spyOn(commands, "windowsTarget").mockResolvedValue(named(A));
    renderThemed(<DeckOptionsWindow />);
    await settle();
    target.mockResolvedValue(named(B));
    act(() => {
      listening();
    });
    await heading("Biology");
  });

  it("a deck asked for during the first load isn't lost", async () => {
    let first: () => void = () => undefined;
    const target = vi.spyOn(commands, "windowsTarget").mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        first = resolve;
      });
      return named(A);
    });
    renderThemed(<DeckOptionsWindow />);
    await settle();
    expect(target).toHaveBeenCalledOnce();
    await openFor(B);
    act(() => {
      first();
    });
    await settle();
    await heading("Biology");
  });
});

describe("today-only limits in the window", { timeout: 30_000 }, () => {
  /** Gives Spanish the limits, as if saved earlier. */
  const saved = (patch: { newLimitToday?: DayLimit; reviewLimitToday?: DayLimit }) => {
    store.decks = store.decks.map((d) => (d.id === A ? withNormal(d, patch) : d));
  };
  const spanish = () => {
    const deck = store.decks.find((d) => d.id === A);
    return deck ? normalOf(deck) : null;
  };
  const today = (day: number) => vi.spyOn(commands, "schedulerToday").mockResolvedValue(ok(day));
  const tab = async (name: string) => {
    await userEvent.click(await screen.findByRole("radio", { name }));
  };
  const override = () => screen.getByRole("switch", { name: "Override: Today only" });
  const save = async () => {
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
  };
  const landed = () =>
    waitFor(() => {
      expect(screen.queryByText("Unsaved changes")).toBeNull();
    });
  const rollOver = async (day: number) => {
    today(day);
    await act(() => emit("day_rolled_over", { daysElapsed: day }));
    await settle();
  };

  it("the tab works, and a limit is saved for today", async () => {
    await openWindow();
    await tab("Today only");
    await userEvent.click(override());
    await userEvent.click(screen.getByRole("button", { name: "Increase New cards/day" }));
    await save();
    await landed();
    expect(spanish()?.newLimitToday).toEqual({ limit: 21, today: 400 });
  });

  it("a limit set on day 400 and saved on day 401 is for day 401", async () => {
    await openWindow();
    await tab("Today only");
    await userEvent.click(override());
    today(401);
    await save();
    await landed();
    expect(spanish()?.newLimitToday?.today).toBe(401);
    expect(spanish()?.reviewLimitToday?.today).toBe(401);
  });

  it("the day can't be read: nothing is saved and the edits stay", async () => {
    const update = vi.spyOn(commands, "decksUpdate");
    await openWindow();
    await tab("Today only");
    await userEvent.click(override());
    vi.spyOn(commands, "schedulerToday").mockResolvedValue(failed);
    await save();
    expect(await screen.findByText(/couldn’t be saved/)).toBeInTheDocument();
    expect(update).not.toHaveBeenCalled();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    expect(override()).toBeChecked();
  });

  it("an expired limit isn't brought back by a save", async () => {
    saved({ newLimitToday: { limit: 5, today: 399 } });
    await openWindow();
    await tab("This deck");
    await userEvent.click(screen.getByRole("switch", { name: "Override: This deck" }));
    today(401);
    await save();
    await landed();
    expect(spanish()?.newLimit).not.toBeNull();
    expect(spanish()?.newLimitToday).toEqual({ limit: 5, today: 399 });
  });

  it("a new day while the window is open ends yesterday's limit on screen", async () => {
    saved({ newLimitToday: { limit: 5, today: 400 } });
    await openWindow();
    await tab("Today only");
    expect(override()).toBeChecked();
    await rollOver(401);
    expect(override()).not.toBeChecked();
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    // An unrelated edit saved now leaves it in the past.
    await tab("This deck");
    await userEvent.click(screen.getByRole("switch", { name: "Override: This deck" }));
    await save();
    await landed();
    expect(spanish()?.newLimitToday).toEqual({ limit: 5, today: 400 });
  });

  it("a new day keeps a limit that isn't saved yet, for the new day", async () => {
    saved({ reviewLimitToday: { limit: 9, today: 400 } });
    await openWindow();
    await tab("Today only");
    await userEvent.click(screen.getByRole("button", { name: "Increase New cards/day" }));
    await rollOver(401);
    expect(override()).toBeChecked();
    await save();
    await landed();
    expect(spanish()?.newLimitToday?.today).toBe(401);
    // The one saved yesterday was yesterday's.
    expect(spanish()?.reviewLimitToday).toEqual({ limit: 9, today: 400 });
  });
});

// GAP-STUDY G12: chosen from a window other than main, no deck is named: the current deck, which
// may be a filtered one. It has no options here, only its own sheet in the main window.
describe(
  "Deck Options for a filtered deck, and from this window itself",
  { timeout: 30_000 },
  () => {
    const cram = async () => {
      const made = await commands.schedulerFilteredGet(0);
      if (made.status !== "ok") throw new Error("no filtered defaults");
      const saved = await commands.schedulerFilteredSave({ ...made.data, name: "Cram" });
      if (saved.status !== "ok") throw new Error("filtered deck not saved");
      return saved.data.output;
    };

    it.each(["the current deck", "the deck it was opened for"])(
      "%s is filtered: says where its options are, and goes there",
      async (which) => {
        const id = await cram();
        if (which === "the current deck") store.currentDeckId = id;
        else vi.spyOn(commands, "windowsTarget").mockResolvedValue(named(id));
        const opened = vi.spyOn(commands, "windowsOpen");
        const bus = createCommandBus();
        const off = installCommandBus(bus, { platform: "linux", tauri: false });
        renderThemed(
          <CommandBusContext value={bus}>
            <DeckOptionsWindow />
          </CommandBusContext>,
        );
        expect(
          await screen.findByRole("heading", { name: "“Cram” is a filtered deck" }),
        ).toBeInTheDocument();
        expect(screen.queryByText("Options couldn’t be loaded")).toBeNull();
        expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
        await userEvent.click(screen.getByRole("button", { name: "Show Main Window" }));
        expect(opened.mock.calls).toEqual([["main", null, false]]);
        off();
      },
    );

    // The collection's "::" is never shown (DESIGN_SYSTEM §5.3), here as in Study's bar.
    it("a deck inside another is named by its path, filtered or not", async () => {
      const id = await cram();
      for (const [deck, name] of [
        [id, "Languages::Spanish::Cram"],
        [B, "Science::Biology"],
      ] as const) {
        const found = store.decks.find((d) => d.id === deck);
        if (!found) throw new Error("no deck");
        found.name = name;
      }
      store.currentDeckId = id;
      renderThemed(<DeckOptionsWindow />);
      await screen.findByRole("heading", {
        name: "“Languages › Spanish › Cram” is a filtered deck",
      });
      await openFor(B);
      await heading("Science › Biology");
    });

    it("opened again for a normal deck, it shows that deck's options", async () => {
      store.currentDeckId = await cram();
      renderThemed(<DeckOptionsWindow />);
      await screen.findByRole("heading", { name: "“Cram” is a filtered deck" });
      await openFor(B);
      await heading("Biology");
    });

    it("O and the menu item in this window keep the deck it shows", async () => {
      vi.spyOn(commands, "windowsTarget").mockResolvedValue(named(B));
      const bus = createCommandBus();
      const off = installCommandBus(bus, { platform: "linux", tauri: false });
      renderThemed(
        <CommandBusContext value={bus}>
          <DeckOptionsWindow />
        </CommandBusContext>,
      );
      await heading("Biology");
      const opened = vi.spyOn(commands, "windowsOpen");
      act(() => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", { key: "o", code: "KeyO", bubbles: true }),
        );
        expect(bus.dispatch("openDeckOptions", "menu")).toBe(true);
      });
      await settle();
      expect(opened).not.toHaveBeenCalled();
      await heading("Biology");
      off();
    });
  },
);
