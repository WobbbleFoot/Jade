import { clearMocks } from "@tauri-apps/api/mocks";
import { act, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { commands, type AppError, type Deck, type DeckConfig } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { type OptionsApi, UNKNOWN_TODAY, useDeckOptions } from "./api";
import { DeckOptions } from "./DeckOptions";
import {
  formatStep,
  formatSteps,
  parseSteps,
  stepExceedsGraduating,
  subdecksOf,
  uniquePresetName,
  withNormal,
} from "./logic";

const ERR: AppError = { kind: "Db", message: "boom" };
const fail = () => Promise.resolve({ status: "error" as const, error: ERR });
const withApi = (over: Partial<OptionsApi>): OptionsApi => ({ ...commands, ...over });
/** Matches an accessible name that contains `text` verbatim. */
const containing = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
const TODAY = () => Promise.resolve(400);

/** The mock's first normal deck. */
async function firstDeck(): Promise<Deck> {
  const r = await commands.decksGetAll();
  if (r.status !== "ok") throw new Error("mock");
  const deck = r.data.find((d) => "normal" in d.kind);
  if (!deck) throw new Error("no deck");
  return deck;
}

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

describe("logic", () => {
  it("parses and formats steps", () => {
    expect(parseSteps("1m 10m 1h 1d")).toEqual({ ok: true, minutes: [1, 10, 60, 1440] });
    expect(parseSteps(" 30s  5 ")).toEqual({ ok: true, minutes: [0.5, 5] });
    expect(parseSteps("")).toEqual({ ok: true, minutes: [] });
    expect(parseSteps("1m 0m")).toEqual({ ok: false, bad: "0m" });
    expect(parseSteps("1x")).toEqual({ ok: false, bad: "1x" });
    expect(formatStep(0.5)).toBe("30s");
    expect(formatStep(90)).toBe("90m");
    expect(formatStep(2880)).toBe("2d");
    expect(formatSteps([1, null, 60])).toBe("1m 1h");
  });

  // A-I18N-DIGITS
  it("reads steps typed in Arabic-Indic, Persian and Bengali digits", () => {
    for (const text of ["١m ١٠m ١h", "۱m ۱۰m ۱h", "১m ১০m ১h"])
      expect(parseSteps(text)).toEqual({ ok: true, minutes: [1, 10, 60] });
    for (const text of ["٢.٥m", "٢٫٥m", "۲٫۵m"])
      expect(parseSteps(text)).toEqual({ ok: true, minutes: [2.5] });
    expect(parseSteps("١m ٠m").ok).toBe(false);
  });

  it("warns when a step outlasts the graduating interval", () => {
    expect(stepExceedsGraduating([1, 10], 1)).toBe(false);
    expect(stepExceedsGraduating([1, 1440], 1)).toBe(true);
  });

  it("finds subdecks and unique names", () => {
    const d = (id: number, name: string) =>
      ({ id, name, kind: { normal: { configId: 1 } } }) as unknown as Deck;
    const parent = d(1, "Lang");
    expect(
      subdecksOf(parent, [parent, d(2, "Lang::ES"), d(3, "Language"), d(4, "Lang::ES::A")]).map(
        (x) => x.id,
      ),
    ).toEqual([2, 4]);
    const p = (name: string) => ({ name }) as DeckConfig;
    expect(uniquePresetName("New", [p("new"), p("New 2")])).toBe("New 3");
  });
});

// The full options form is large; under the parallel gate run a render takes several seconds.
describe("Deck options", { timeout: 20_000 }, () => {
  it("loads the deck's preset with its use count and every section", async () => {
    const deck = await firstDeck();
    renderThemed(<DeckOptions deckId={deck.id} />);
    expect(await screen.findByText(/^Used by \d+ decks?$/)).toBeInTheDocument();
    for (const name of [
      "Daily Limits",
      "New Cards",
      "Lapses",
      "Display Order",
      "Smart scheduling (FSRS)",
      "Burying",
      "Audio",
      "Timers",
      "Easy Days",
      "Advanced",
    ]) {
      expect(screen.getByRole("group", { name })).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "About Steps for new cards" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  // STUDY-WIRE C2: the reviewer has no auto advance yet, so v1 offers no options for it. What a
  // preset already says (an imported one, say) is kept through a save.
  it("offers no Auto Advance; saving keeps the preset's values for it", async () => {
    const auto = {
      secondsToShowQuestion: 7.5,
      secondsToShowAnswer: 3,
      questionAction: "showReminder",
      answerAction: "answerHard",
      waitForAudio: false,
    } as const;
    const update = vi.fn(commands.decksSaveOptions);
    const api = withApi({
      decksSaveOptions: update,
      decksConfigAll: async () => {
        const all = await commands.decksConfigAll();
        if (all.status !== "ok") return all;
        return {
          ...all,
          data: all.data.map((p) => ({
            ...p,
            config: { ...p.config, inner: { ...p.config.inner, ...auto } },
          })),
        };
      },
    });
    const deck = await firstDeck();
    renderThemed(<DeckOptions deckId={deck.id} api={api} />);
    await userEvent.click(await screen.findByRole("switch", { name: /^Show answer timer/i }));
    expect(screen.queryByRole("group", { name: "Auto Advance" })).toBeNull();
    expect(screen.queryByText(/auto.advance/i)).toBeNull();
    expect(screen.queryByRole("switch", { name: "Wait for audio" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(update).toHaveBeenCalledOnce();
    });
    expect(update.mock.calls[0]?.[0].presets[0]?.config.inner).toMatchObject({
      ...auto,
      showTimer: true,
    });
  });

  it("shows loading, then an error with retry", async () => {
    let calls = 0;
    const api = withApi({
      decksConfigAll: () => (++calls === 1 ? fail() : commands.decksConfigAll()),
    });
    const deck = await firstDeck();
    renderThemed(<DeckOptions deckId={deck.id} api={api} />);
    // The loading state is there from the first moment: its bar carries the label (the status
    // line's text follows a frame later, so screen readers hear it; AW-SETTINGS-b).
    expect(screen.getByRole("progressbar", { name: "Loading options…" })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Try Again" }));
    expect(await screen.findByRole("group", { name: "New Cards" })).toBeInTheDocument();
  });

  it("edits learning steps with inline validation and saves with ⌘S", async () => {
    const update = vi.fn(commands.decksSaveOptions);
    const deck = await firstDeck();
    renderThemed(<DeckOptions deckId={deck.id} api={withApi({ decksSaveOptions: update })} />);
    const field = await screen.findByRole("textbox", { name: "Steps for new cards" });
    expect(field).toHaveValue("1m 10m");
    expect(screen.getByText("1m 10m → first review 1 day later")).toBeInTheDocument();
    await userEvent.clear(field);
    await userEvent.type(field, "1m 0m");
    expect(screen.getByText(/“0m” isn’t a valid step/)).toBeInTheDocument();
    await userEvent.clear(field);
    await userEvent.type(field, "2m 1h 1d{Enter}");
    expect(
      screen.getByText("A learning step is longer than the graduating interval."),
    ).toBeInTheDocument();
    // The FSRS slider adds its own (empty) live region, so pick the status that carries the text.
    expect(
      screen.getAllByRole("status").filter((el) => el.textContent === "Unsaved changes"),
    ).toHaveLength(1);
    await userEvent.keyboard("{Control>}s{/Control}");
    await waitFor(() => {
      expect(update).toHaveBeenCalledOnce();
    });
    expect(update.mock.calls[0]?.[0].presets).toMatchObject([
      {
        config: { inner: { learnSteps: [2, 60, 1440] } },
        // The preset as it was read: core saves only what differs.
        base: { inner: { learnSteps: [1, 10] } },
      },
    ]);
    await waitFor(() => {
      expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
    });
  });

  it("a held Enter on Save opens nothing: focus goes to the heading (P15.06)", async () => {
    const deck = await firstDeck();
    renderThemed(<DeckOptions deckId={deck.id} />);
    await userEvent.click(
      await screen.findByRole("switch", { name: /Hide other new cards of the same note/ }),
    );
    const save = screen.getByRole("button", { name: "Save" });
    save.focus();
    await userEvent.keyboard("{Enter>4}");
    await waitFor(() => {
      expect(save).toHaveAttribute("disabled");
    });
    // The key is still down when the save has landed.
    await userEvent.keyboard("{Enter>4/}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
  });

  it("Save keeps focus while the due dates update, then hands it on once (P15.06)", async () => {
    let finish: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const reschedule = vi.fn(async (...args: Parameters<OptionsApi["schedulerFsrsReschedule"]>) => {
      await held;
      return commands.schedulerFsrsReschedule(...args);
    });
    const deck = await firstDeck();
    renderThemed(
      <DeckOptions
        deckId={deck.id}
        today={TODAY}
        api={withApi({ schedulerFsrsReschedule: reschedule })}
      />,
    );
    await userEvent.click(await screen.findByRole("switch", { name: "Update due dates to match" }));
    (await screen.findByRole("slider", { name: "How much you want to remember" })).focus();
    await userEvent.keyboard("{ArrowRight}");
    const save = screen.getByRole("button", { name: "Save" });
    save.focus();
    await userEvent.keyboard("{Enter>4}");
    await waitFor(() => {
      expect(reschedule).toHaveBeenCalled();
    });
    expect(save).toHaveFocus();
    // Still focusable: a really disabled button would lose focus in a browser.
    expect(save).not.toHaveAttribute("disabled");
    await userEvent.keyboard("{Enter>4/}");
    finish();
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    });
    expect(reschedule).toHaveBeenCalledTimes(1);
  });

  it("keeps edits and explains a failed save", async () => {
    const deck = await firstDeck();
    renderThemed(<DeckOptions deckId={deck.id} api={withApi({ decksSaveOptions: fail })} />);
    await userEvent.click(
      await screen.findByRole("switch", { name: /Hide other new cards of the same note/ }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be saved");
    // The FSRS slider adds its own (empty) live region, so pick the status that carries the text.
    expect(
      screen.getAllByRole("status").filter((el) => el.textContent === "Unsaved changes"),
    ).toHaveLength(1);
  });

  it("this-deck and today-only limit overrides", async () => {
    const saveOptions = vi.fn(commands.decksSaveOptions);
    const deck = await firstDeck();
    renderThemed(
      <DeckOptions
        deckId={deck.id}
        today={TODAY}
        api={withApi({ decksSaveOptions: saveOptions })}
      />,
    );
    await userEvent.click(await screen.findByRole("radio", { name: "Today only" }));
    const toggle = screen.getByRole("switch", { name: "Override: Today only" });
    await userEvent.click(toggle);
    await userEvent.click(screen.getByRole("button", { name: "Increase New cards/day" }));
    await userEvent.click(screen.getByRole("radio", { name: "This deck" }));
    await userEvent.click(screen.getByRole("switch", { name: "Override: This deck" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(saveOptions).toHaveBeenCalled();
    });
    const saved = saveOptions.mock.calls[0]?.[0].deck;
    const normal = saved && "normal" in saved.kind ? saved.kind.normal : null;
    expect(normal?.newLimitToday).toEqual({ limit: 21, today: 400 });
    expect(normal?.newLimit).toBe(20);
  });

  it("today-only is unavailable without a day number", async () => {
    const deck = await firstDeck();
    renderThemed(<DeckOptions deckId={deck.id} />);
    expect(await screen.findByRole("radio", { name: "Today only" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("adds presets", async () => {
    const add = vi.fn(commands.decksConfigAdd);
    const deck = await firstDeck();
    renderThemed(<DeckOptions deckId={deck.id} api={withApi({ decksConfigAdd: add })} />);
    await userEvent.click(await screen.findByRole("button", { name: "Preset actions" }));
    expect(screen.getByRole("menuitem", { name: "Delete Preset…" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await userEvent.click(screen.getByRole("menuitem", { name: "Add Preset…" }));
    const dialog = await screen.findByRole("dialog", { name: "Add Preset" });
    const name = within(dialog).getByRole("textbox", { name: "Preset name" });
    await userEvent.clear(name);
    await userEvent.type(name, "Exam");
    await userEvent.click(within(dialog).getByRole("button", { name: "Add" }));
    await waitFor(() => {
      expect(add).toHaveBeenCalledWith("Exam");
    });
    expect(await screen.findByRole("combobox", { name: "Preset" })).toHaveTextContent("Exam");
  });

  it("deletes a preset with the next Save", async () => {
    const save = vi.fn(commands.decksSaveOptions);
    const deck = await firstDeck();
    const added = await commands.decksConfigAdd("Exam");
    const id = added.status === "ok" ? added.data.output : 0;
    renderThemed(<DeckOptions deckId={deck.id} api={withApi({ decksSaveOptions: save })} />);
    await userEvent.click(await screen.findByRole("combobox", { name: "Preset" }));
    await userEvent.click(await screen.findByRole("option", { name: "Exam" }));
    await userEvent.click(screen.getByRole("button", { name: "Preset actions" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Delete Preset…" }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete Preset" }));
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "Preset" })).not.toHaveTextContent("Exam");
    });
    // The collection still has it: a delete is part of the next Save.
    const exam = async () => {
      const all = await commands.decksConfigAll();
      return all.status === "ok" ? all.data.find((p) => p.config.name === "Exam") : undefined;
    };
    expect(await exam()).toBeDefined();
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.queryByText("Unsaved changes")).toBeNull();
    });
    expect(save.mock.calls.map(([sent]) => sent.removed)).toEqual([[id]]);
    expect(await exam()).toBeUndefined();
  });

  it("one Save sends the edits, a delete, the new choice and the subdecks as one command", async () => {
    const added = [await commands.decksConfigAdd("Old"), await commands.decksConfigAdd("Third")];
    const [old = 0, third = 0] = added.map((r) => (r.status === "ok" ? r.data.output : 0));
    const first = await firstDeck();
    const linked = withNormal(first, { configId: old });
    await commands.decksUpdate(linked, first);
    const save = vi.fn(commands.decksSaveOptions);
    const api = withApi({ decksSaveOptions: save });
    const { result } = renderHook(() => useDeckOptions(api, first.id, UNKNOWN_TODAY));
    await waitFor(() => {
      expect(result.current.preset?.id).toBe(old);
    });
    const used = result.current.loaded?.presets.find((p) => p.config.id === 1)?.useCount ?? 0;
    // Deleted: its decks count for Default, and its edits are gone with it.
    act(() => {
      result.current.editInner({ newPerDay: 99 });
    });
    act(() => {
      result.current.remove();
    });
    expect(result.current.preset?.id).toBe(1);
    expect(result.current.useCount).toBe(used + 1);
    expect(result.current.unsaved).toBe(true);
    act(() => {
      result.current.editInner({ newPerDay: 7 });
    });
    act(() => {
      result.current.select(third);
    });
    await act(async () => {
      expect(await result.current.save(true)).toBe(true);
    });
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      removed: [old],
      presets: [{ config: { id: 1, inner: { newPerDay: 7 } } }],
      deck: { id: first.id, kind: { normal: { configId: third } } },
      subdecks: true,
    });
    expect(result.current.preset?.id).toBe(third);
    expect(result.current.unsaved).toBe(false);
  });

  it("Don't Save brings a deleted preset back", async () => {
    const added = await commands.decksConfigAdd("Old");
    const old = added.status === "ok" ? added.data.output : 0;
    const deck = await firstDeck();
    const { result } = renderHook(() => useDeckOptions(commands, deck.id, UNKNOWN_TODAY));
    await waitFor(() => {
      expect(result.current.loaded).not.toBeNull();
    });
    act(() => {
      result.current.select(old);
    });
    act(() => {
      result.current.remove();
    });
    const names = () => result.current.loaded?.presets.map((p) => p.config.name);
    expect(names()).not.toContain("Old");
    act(() => {
      result.current.discard();
    });
    expect(names()).toContain("Old");
    expect(result.current.unsaved).toBe(false);
  });

  it("guards unsaved changes on close", async () => {
    const onClose = vi.fn();
    const deck = await firstDeck();
    renderThemed(<DeckOptions deckId={deck.id} onClose={onClose} />);
    await userEvent.click(await screen.findByRole("switch", { name: /Show answer timer/ }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    const dialog = await screen.findByRole("dialog", { name: "Save changes to these options?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Don’t Save" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  // AW-WORK-a1/a2 (DESIGN_SYSTEM §5.6 l.432): the new type scale and one primary pill, over the
  // whole window, the FSRS group included.
  describe("the new look", () => {
    async function renderAll() {
      const deck = await firstDeck();
      const { container } = renderThemed(
        <DeckOptions deckId={deck.id} today={TODAY} onClose={() => undefined} />,
      );
      await screen.findByRole("group", { name: "Advanced" });
      // The FSRS group is part of the check (AW-WORK-a2 restyled it); make sure it rendered.
      screen.getByRole("group", { name: "Smart scheduling (FSRS)" });
      return { deck, container };
    }

    it("shows the window's title once, as a visible section-title heading", async () => {
      const { deck } = await renderAll();
      const title = screen.getByRole("heading", { level: 1 });
      expect(title).toHaveTextContent(`Options for ${deck.name}`);
      expect(title).toHaveClass("text-section-title", "text-label");
      expect(title).not.toHaveClass("sr-only");
      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
      expect(screen.queryAllByText(`Options for ${deck.name}`)).toHaveLength(1);
    });

    it("uses only the new type tokens: fine footnotes, ui previews, reading row labels", async () => {
      const { container } = await renderAll();
      const old = container.querySelectorAll(
        '[class*="text-footnote"],[class*="text-callout"],[class*="text-body"],[class*="text-headline"],[class*="text-subheadline"],[class*="text-title-"],[class*="text-large-title"]',
      );
      expect([...old].map((el) => el.className)).toEqual([]);
      expect(screen.getByText(/^Used by \d+ decks?$/)).toHaveClass("text-fine");
      expect(screen.getByText("1m 10m → first review 1 day later")).toHaveClass("text-ui");
      const scopes = screen.getByRole("radiogroup", { name: "Limit applies to" });
      const label = document.getElementById(scopes.getAttribute("aria-labelledby") ?? "");
      expect(label).toHaveClass("text-reading");
      // The row is at least 44 px (scaled with the text size), like every FormRow.
      expect(label?.parentElement).toHaveClass("min-h-(--row-list)");
    });

    it("has Save as its one primary pill", async () => {
      const { container } = await renderAll();
      const primaries = [...container.querySelectorAll('[data-variant="primary"]')];
      expect(primaries.map((el) => el.textContent)).toEqual(["Save"]);
    });
  });

  it("every accessible name contains the visible text of its control", async () => {
    const deck = await firstDeck();
    renderThemed(<DeckOptions deckId={deck.id} today={TODAY} />);
    await screen.findByRole("group", { name: "Advanced" });
    for (const el of screen.getAllByRole("radio")) {
      const visible = el.textContent.trim();
      if (visible !== "") expect(el).toHaveAccessibleName(containing(visible));
    }
    for (const el of screen.getAllByRole("button")) {
      const visible = el.textContent.trim();
      if (visible !== "") expect(el).toHaveAccessibleName(containing(visible));
    }
  });
});
