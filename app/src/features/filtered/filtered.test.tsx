import { errorSentence } from "../../i18n/errors";
import { clearMocks } from "@tauri-apps/api/mocks";
import core from "../../../../crates/testkit/fixtures/browse/core_answers.json";
import { act, configure, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { ToastViewport } from "../../design/primitives";
import { toast } from "../../design/primitives/toast-store";
import { renderThemed } from "../../design/testing";
import {
  type AppError,
  commands,
  type CustomStudyRequest,
  type FilteredDeckForUpdate,
} from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import type { FilteredApi } from "./api";
import { CustomStudyDialog } from "./CustomStudyDialog";
import { FilteredDeckSheet } from "./FilteredDeckSheet";
import { STRINGS } from "./strings";

configure({ asyncUtilTimeout: 5000 });
const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const op = <T,>(output: T) =>
  ok({ output, changes: {} as never, op: "buildFilteredDeck" as const, undoStep: null });

beforeEach(() => {
  installMockIpc();
});
afterEach(() => {
  clearMocks();
});

describe("FilteredDeckSheet", () => {
  it("validates, counts matches, and saves what core asked for", async () => {
    const saved: FilteredDeckForUpdate[] = [];
    const api: FilteredApi = {
      ...commands,
      searchCards: () => ok([1, 2, 3]),
      schedulerFilteredSave: (deck) => {
        saved.push(deck);
        return op(77);
      },
    };
    const onSaved = vi.fn();
    const user = userEvent.setup();
    renderThemed(
      <>
        <FilteredDeckSheet
          open
          onOpenChange={() => undefined}
          deckId={0}
          api={api}
          onSaved={onSaved}
        />
        <ToastViewport label="Notifications" closeLabel="Close" />
      </>,
    );
    const dialog = await screen.findByRole("dialog", { name: "Create Filtered Deck" });
    const search = within(dialog).getByRole("textbox", { name: /^Search/ });
    await user.clear(search);
    await user.click(within(dialog).getByRole("button", { name: "Build" }));
    expect(await within(dialog).findByText("Enter a search.")).toBeInTheDocument();
    expect(saved).toEqual([]);

    await user.type(search, "is:due");
    expect(await within(dialog).findByText("3 cards match.")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Build" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith(77);
    });
    expect(saved[0]?.config.searchTerms[0]?.search).toBe("is:due");
    expect(saved[0]?.id).toBe(0);
  });

  it("shows the second filter and the preview delays only when asked", async () => {
    const user = userEvent.setup();
    renderThemed(<FilteredDeckSheet open onOpenChange={() => undefined} deckId={0} />);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText("Second search")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("switch", { name: "Add a second search" }));
    expect(within(dialog).getByText("Second search")).toBeInTheDocument();
    expect(within(dialog).queryByText("When cards come back in this deck")).not.toBeInTheDocument();
    await user.click(
      within(dialog).getByRole("switch", { name: /Update the schedule from my answers/ }),
    );
    expect(within(dialog).getByText("When cards come back in this deck")).toBeInTheDocument();
  });

  it("explains an invalid search and a failed load with a retry", async () => {
    const bad: FilteredApi = {
      ...commands,
      searchCards: () =>
        Promise.resolve({ status: "error", error: { kind: "SearchError", message: "x" } }),
    };
    renderThemed(<FilteredDeckSheet open onOpenChange={() => undefined} deckId={0} api={bad} />);
    expect(await screen.findByText("This search isn’t valid.")).toBeInTheDocument();

    const failing: FilteredApi = {
      ...commands,
      schedulerFilteredGet: () =>
        Promise.resolve({ status: "error", error: { kind: "Internal", message: "Busy" } }),
    };
    renderThemed(
      <FilteredDeckSheet open onOpenChange={() => undefined} deckId={5} api={failing} />,
    );
    expect(await screen.findByText("Couldn’t load the filtered deck")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    // CCR-32: the plain sentence is the description; the raw message sits under Details.
    expect(screen.getByText(errorSentence("Internal"))).toBeInTheDocument();
    expect(screen.getByText("Busy").closest("details")).not.toBeNull();
  });
});

// PASS-B A3: Cancel used to be the only control while the form loaded, so it took the focus.
describe("where the keyboard starts (Name, or the selected study type)", () => {
  const cancel = () => screen.getByRole("button", { name: STRINGS.cancel });
  /** Every element that gets the focus from here on. */
  const focusLog = () => {
    const seen: EventTarget[] = [];
    const log = (e: FocusEvent) => {
      if (e.target) seen.push(e.target);
    };
    document.addEventListener("focusin", log);
    onTestFinished(() => {
      document.removeEventListener("focusin", log);
    });
    return seen;
  };
  /** A sheet whose form waits for `arrive()`. */
  const slowSheet = () => {
    let arrive: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const api: FilteredApi = {
      ...commands,
      schedulerFilteredGet: async (id) => {
        await gate;
        return commands.schedulerFilteredGet(id);
      },
    };
    const onOpenChange = vi.fn();
    renderThemed(<FilteredDeckSheet open onOpenChange={onOpenChange} deckId={0} api={api} />);
    return { arrive, onOpenChange, user: userEvent.setup() };
  };
  const name = () => screen.findByRole("textbox", { name: STRINGS.sheet.name });

  it("the filtered deck sheet starts on Name, and Cancel never has the focus", async () => {
    const seen = focusLog();
    renderThemed(<FilteredDeckSheet open onOpenChange={() => undefined} deckId={0} />);
    const field = await name();
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    expect(seen).not.toContain(cancel());
  });

  it("a slow form: the sheet itself has the focus, then Name", async () => {
    const seen = focusLog();
    const { arrive } = slowSheet();
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => {
      expect(dialog).toHaveFocus();
    });
    arrive();
    const field = await name();
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
    expect(seen).not.toContain(cancel());
  });

  it("a slow form leaves the focus where the user moved it", async () => {
    const { arrive, user } = slowSheet();
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => {
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    });
    if (document.activeElement !== cancel()) await user.tab();
    expect(cancel()).toHaveFocus();
    arrive();
    await name();
    expect(cancel()).toHaveFocus();
  });

  it("Escape and Cancel close the sheet while the form loads", async () => {
    const { onOpenChange, user } = slowSheet();
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    await user.click(cancel());
    expect(onOpenChange).toHaveBeenCalledTimes(2);
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  it("Retry after a failed load goes to Name", async () => {
    let fail = true;
    const api: FilteredApi = {
      ...commands,
      schedulerFilteredGet: (id) =>
        fail
          ? Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } })
          : commands.schedulerFilteredGet(id),
    };
    renderThemed(<FilteredDeckSheet open onOpenChange={() => undefined} deckId={0} api={api} />);
    const retry = await screen.findByRole("button", { name: STRINGS.common.retry });
    fail = false;
    await userEvent.click(retry);
    const field = await name();
    await waitFor(() => {
      expect(field).toHaveFocus();
    });
  });

  it("Custom Study starts on the selected study type, and Cancel never has the focus", async () => {
    const seen = focusLog();
    renderThemed(<CustomStudyDialog open onOpenChange={() => undefined} deckId={1} />);
    const radio = await screen.findByRole("radio", { name: STRINGS.custom.kinds.newLimit });
    expect(radio).toBeChecked();
    await waitFor(() => {
      expect(radio).toHaveFocus();
    });
    expect(seen).not.toContain(cancel());
  });
});

describe("FilteredDeckSheet wording", () => {
  // PASS-B A9: "After Good 0 min" read as "straight away".
  it("says what a delay of 0 does, on each of the three fields", async () => {
    const user = userEvent.setup();
    renderThemed(<FilteredDeckSheet open onOpenChange={() => undefined} deckId={0} />);
    await user.click(
      await screen.findByRole("switch", { name: new RegExp(STRINGS.sheet.reschedule) }),
    );
    for (const label of [STRINGS.sheet.again, STRINGS.sheet.hard, STRINGS.sheet.good])
      expect(screen.getByRole("textbox", { name: label })).toHaveAccessibleDescription(
        "0 sends the card back to its own deck.",
      );
    expect(screen.getAllByText("0 sends the card back to its own deck.")).toHaveLength(1);
  });

  // PASS-B A10.
  it("writes the match count and the limit as two sentences", async () => {
    const api: FilteredApi = {
      ...commands,
      searchCards: () => ok(Array.from({ length: 214 }, (_, i) => i + 1)),
    };
    renderThemed(
      <FilteredDeckSheet
        open
        onOpenChange={() => undefined}
        deckId={0}
        initialSearch="is:due"
        api={api}
      />,
    );
    expect(
      await screen.findByText("214 cards match. Only the first 100 will be used."),
    ).toBeInTheDocument();
  });
});

describe("FilteredDeckSheet structure (DESIGN_SYSTEM §3 grouped form, §5.11)", () => {
  const OLD_TYPE =
    /(^|\s)(text-(footnote|subheadline|callout|headline|body|title-[123]|large-title|numeral-xl)|shadow-raised)(\s|$)/;
  const oldTokens = (root: Element) =>
    [root, ...root.querySelectorAll("*")]
      .map((el) => el.getAttribute("class") ?? "")
      .filter((c) => OLD_TYPE.test(c));
  /** Both optional groups open: the second search and the preview delays. */
  const openAll = async () => {
    const user = userEvent.setup();
    const api: FilteredApi = { ...commands, searchCards: () => ok([1, 2, 3]) };
    renderThemed(<FilteredDeckSheet open onOpenChange={() => undefined} deckId={0} api={api} />);
    const dialog = await screen.findByRole("dialog", { name: STRINGS.sheet.createTitle });
    await user.click(within(dialog).getByRole("switch", { name: STRINGS.sheet.second }));
    await user.click(
      within(dialog).getByRole("switch", { name: new RegExp(STRINGS.sheet.reschedule) }),
    );
    return { user, dialog };
  };

  it("sets the second search as a group on the sheet, not an outlined box", async () => {
    const { dialog } = await openAll();
    const group = within(dialog).getByRole("group", { name: STRINGS.sheet.secondTitle });
    expect(group).not.toHaveClass("border");
    expect(group).not.toHaveClass("border-separator");
  });

  it("sets the preview delays as grouped rows with hairlines, not an outlined box", async () => {
    const { dialog } = await openAll();
    const group = within(dialog).getByRole("group", { name: STRINGS.sheet.previewDelays });
    expect(group).not.toHaveClass("border");
    expect(group).not.toHaveClass("border-separator");
    const row = within(group)
      .getByRole("textbox", { name: STRINGS.sheet.again })
      .closest("[class*='min-h-(--row-list)']");
    expect(row?.parentElement?.className).toMatch(/before:bg-separator/);
  });

  it("sets the preview delays on the sheet itself: no tile surface, heading flush", async () => {
    const { dialog } = await openAll();
    const group = within(dialog).getByRole("group", { name: STRINGS.sheet.previewDelays });
    // Only the steppers' own field shells (outlined inputs) may be bg-content; no tile surface.
    const surfaces = [group, ...group.querySelectorAll("*")].filter(
      (el) => el.classList.contains("bg-content") && !el.classList.contains("ring-control-border"),
    );
    expect(surfaces).toEqual([]);
    const heading = within(group).getByText(STRINGS.sheet.previewDelays);
    expect(heading).toHaveClass("text-ui", "text-label-2");
    expect(heading).not.toHaveClass("px-6");
  });

  it("renders no old type token, counting matches included", async () => {
    const { user, dialog } = await openAll();
    const search = within(dialog).getAllByRole("textbox", {
      name: new RegExp(`^${STRINGS.sheet.search}`),
    })[0];
    if (search) await user.type(search, "is:due");
    expect(await within(dialog).findAllByText(STRINGS.sheet.matches(3))).not.toHaveLength(0);
    expect(oldTokens(dialog)).toEqual([]);
  });

  it("sets the sheet's choices in reading", async () => {
    const { dialog } = await openAll();
    expect(within(dialog).getByText(STRINGS.sheet.second)).toHaveClass("text-reading");
    expect(within(dialog).getByText(STRINGS.sheet.reschedule)).toHaveClass("text-reading");
  });

  it("titles the sheet in section-title", async () => {
    const { dialog } = await openAll();
    expect(within(dialog).getByText(STRINGS.sheet.createTitle)).toHaveClass("text-section-title");
  });

  it("has exactly one filled primary pill", async () => {
    const { dialog } = await openAll();
    expect(dialog.querySelectorAll('[data-variant="primary"]')).toHaveLength(1);
  });
});

describe("CustomStudyDialog", () => {
  const setup = (api: Partial<FilteredApi> = {}) => {
    const requests: CustomStudyRequest[] = [];
    const onApplied = vi.fn();
    const full: FilteredApi = {
      ...commands,
      schedulerCustomStudyDefaults: () =>
        ok({
          extendNew: 5,
          extendReview: 0,
          availableNew: 12,
          availableReview: 40,
          tags: ["verbs", "nouns"],
        }),
      schedulerCustomStudy: (_id, r) => {
        requests.push(r);
        return op(null);
      },
      ...api,
    };
    const user = userEvent.setup();
    renderThemed(
      <CustomStudyDialog
        open
        onOpenChange={() => undefined}
        deckId={1}
        api={full}
        onApplied={onApplied}
      />,
    );
    return { user, requests, onApplied };
  };

  it("increases today's new limit with core's default and reports no deck built", async () => {
    const { user, requests, onApplied } = setup();
    const dialog = await screen.findByRole("dialog", { name: "Custom Study" });
    expect(await within(dialog).findByText("12 new cards available")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Change Limit" }));
    await waitFor(() => {
      expect(onApplied).toHaveBeenCalledWith(false);
    });
    expect(requests).toEqual([{ newLimitDelta: 5 }]);
  });

  it("builds a tag-filtered study request and reports a deck was built", async () => {
    const { user, requests, onApplied } = setup();
    const dialog = await screen.findByRole("dialog", { name: "Custom Study" });
    await user.click(
      await within(dialog).findByRole("radio", { name: "Study by card state or tag" }),
    );
    const include = within(dialog).getByRole("group", {
      name: "Include only cards with these tags",
    });
    await user.click(within(include).getByRole("checkbox", { name: "verbs" }));
    await user.click(within(dialog).getByRole("button", { name: "Build and Study" }));
    await waitFor(() => {
      expect(onApplied).toHaveBeenCalledWith(true);
    });
    expect(requests).toEqual([
      { cram: { kind: "due", cardLimit: 100, tagsToInclude: ["verbs"], tagsToExclude: [] } },
    ]);
  });

  it("on a filtered deck it says to open a normal one, with nothing to retry", async () => {
    setup({
      schedulerCustomStudyDefaults: () =>
        Promise.resolve({
          status: "error",
          error: {
            kind: "InvalidInput",
            message: "custom study needs a normal deck",
            details: { reason: "normalDeckRequired" },
          },
        }),
    });
    const dialog = await screen.findByRole("dialog", { name: "Custom Study" });
    expect(
      await within(dialog).findByText("Custom Study doesn’t work in a filtered deck"),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: STRINGS.common.retry })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "OK" })).toBeNull();
  });

  it("keeps the dialog usable when core refuses", async () => {
    const { user, onApplied } = setup({
      schedulerCustomStudy: () =>
        Promise.resolve({ status: "error", error: { kind: "Internal", message: "No." } }),
    });
    const dialog = await screen.findByRole("dialog", { name: "Custom Study" });
    await user.click(await within(dialog).findByRole("button", { name: "Change Limit" }));
    await waitFor(() => {
      expect(within(dialog).getByRole("button", { name: "Change Limit" })).toBeEnabled();
    });
    expect(onApplied).not.toHaveBeenCalled();
  });
  describe("structure (DESIGN_SYSTEM §3 grouped form, §5.11)", () => {
    const OLD_TYPE =
      /(^|\s)(text-(footnote|subheadline|callout|headline|body|title-[123]|large-title|numeral-xl)|shadow-raised)(\s|$)/;
    const oldTokens = (root: Element) =>
      [root, ...root.querySelectorAll("*")]
        .map((el) => el.getAttribute("class") ?? "")
        .filter((c) => OLD_TYPE.test(c));
    const openCram = async (api: Partial<FilteredApi> = {}) => {
      const { user } = setup(api);
      const dialog = await screen.findByRole("dialog", { name: STRINGS.custom.title });
      await user.click(
        await within(dialog).findByRole("radio", { name: STRINGS.custom.kinds.cram }),
      );
      return { user, dialog };
    };

    it("sets the tag picker as a grouped list with hairlines, not an outlined box", async () => {
      const { dialog } = await openCram();
      const include = within(dialog).getByRole("group", { name: STRINGS.custom.include });
      expect(include).not.toHaveClass("border");
      expect(include).not.toHaveClass("border-separator");
      const row = within(include).getByRole("checkbox", { name: "verbs" }).closest("label");
      expect(row?.parentElement).toHaveClass("divide-y", "divide-separator");
    });

    it("sets the tag list as a tile on a sheet (fill-3), not the page tile surface", async () => {
      const { dialog } = await openCram();
      const include = within(dialog).getByRole("group", { name: STRINGS.custom.include });
      const list = within(include).getByRole("checkbox", { name: "verbs" }).closest("[data-tile]");
      expect(list).toHaveClass("bg-fill-3");
      expect(list).not.toHaveClass("bg-content");
    });

    it("renders no old type token, with tags, with no match and with no tags", async () => {
      const { user, dialog } = await openCram();
      expect(oldTokens(dialog)).toEqual([]);
      const include = within(dialog).getByRole("group", { name: STRINGS.custom.include });
      await user.type(within(include).getByRole("textbox"), "zzz");
      expect(within(include).getByText(STRINGS.custom.noTagMatch)).toBeInTheDocument();
      expect(oldTokens(dialog)).toEqual([]);
    });

    it("renders no old type token when the collection has no tags", async () => {
      const { dialog } = await openCram({
        schedulerCustomStudyDefaults: () =>
          ok({ extendNew: 5, extendReview: 0, availableNew: 12, availableReview: 40, tags: [] }),
      });
      expect(within(dialog).getAllByText(STRINGS.custom.noTags)).toHaveLength(2);
      expect(oldTokens(dialog)).toEqual([]);
    });

    it("sets the study choices in reading", async () => {
      const { dialog } = await openCram();
      for (const label of Object.values(STRINGS.custom.kinds)) {
        expect(within(dialog).getByText(label)).toHaveClass("text-reading");
      }
    });

    it("names the tag filter's clear button from the strings module, not a literal", async () => {
      const clear: unknown = STRINGS.custom.tagFilterClear;
      expect(clear).toEqual(expect.any(String));
      const { user, dialog } = await openCram();
      const include = within(dialog).getByRole("group", { name: STRINGS.custom.include });
      await user.type(within(include).getByRole("textbox"), "v");
      expect(
        within(include).getByRole("button", { name: STRINGS.custom.tagFilterClear }),
      ).toBeInTheDocument();
    });

    it("titles the sheet in section-title", async () => {
      const { dialog } = await openCram();
      expect(within(dialog).getByText(STRINGS.custom.title)).toHaveClass("text-section-title");
    });

    it("has exactly one filled primary pill", async () => {
      const { dialog } = await openCram();
      expect(dialog.querySelectorAll('[data-variant="primary"]')).toHaveLength(1);
    });
  });
});

// BROWSE-WIRE #80. Core's replies, recorded from a real collection by
// crates/core/tests/it/browse_core_answers.rs.
describe("a filtered deck that would be empty", () => {
  // Toasts live outside React, so one test's message would still show in the next.
  afterEach(() => {
    act(() => {
      toast.dismiss();
    });
  });
  const refuse = (error: unknown) => () =>
    Promise.resolve({ status: "error" as const, error: error as AppError });
  const viewport = <ToastViewport label="Notifications" closeLabel="Close" />;
  const NO_DECK = "No cards matched, so no deck was built.";
  const NOT_SAVED = "No cards matched, so nothing was saved.";

  const customStudy = async (error: unknown) => {
    const onOpenChange = vi.fn();
    const api: FilteredApi = { ...commands, schedulerCustomStudy: refuse(error) };
    renderThemed(
      <>
        <CustomStudyDialog open onOpenChange={onOpenChange} deckId={1} api={api} />
        {viewport}
      </>,
    );
    const user = userEvent.setup();
    const forgot = await screen.findByRole("radio", { name: STRINGS.custom.kinds.forgot });
    await user.click(forgot);
    await user.click(screen.getByRole("button", { name: STRINGS.custom.applyBuild }));
    return { onOpenChange, forgot };
  };
  const save = async (deckId: number, error: unknown) => {
    const onOpenChange = vi.fn();
    const got = await commands.schedulerFilteredGet(0);
    if (got.status !== "ok") throw new Error("no filtered deck defaults in the mock");
    const deck = { ...got.data, id: deckId };
    const first = deck.config.searchTerms[0];
    if (first) first.search = "is:suspended";
    const api: FilteredApi = {
      ...commands,
      schedulerFilteredGet: () => ok(deck),
      schedulerFilteredSave: refuse(error),
    };
    renderThemed(
      <>
        <FilteredDeckSheet open onOpenChange={onOpenChange} deckId={deckId} api={api} />
        {viewport}
      </>,
    );
    const label = deckId === 0 ? STRINGS.sheet.save : STRINGS.sheet.saveEdit;
    await userEvent.click(await screen.findByRole("button", { name: label }));
    return { onOpenChange };
  };

  it("Custom Study says no card matched and keeps the user's choice", async () => {
    const { onOpenChange, forgot } = await customStudy(core.emptyCustomStudy.error);
    expect((await screen.findAllByText(NO_DECK)).length).toBeGreaterThan(0);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(forgot).toBeChecked();
  });

  it("Custom Study keeps the general sentence for another refusal", async () => {
    await customStudy(core.customStudyNameTaken.error);
    expect((await screen.findAllByText(errorSentence("InvalidInput"))).length).toBeGreaterThan(0);
    expect(screen.queryByText(NO_DECK)).toBeNull();
  });

  it("a new filtered deck: no deck was built", async () => {
    const { onOpenChange } = await save(0, core.emptyFilteredSave.error);
    expect((await screen.findAllByText(NO_DECK)).length).toBeGreaterThan(0);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("an existing filtered deck: nothing was saved", async () => {
    await save(5, core.emptyFilteredSave.error);
    expect((await screen.findAllByText(NOT_SAVED)).length).toBeGreaterThan(0);
    expect(screen.queryByText(NO_DECK)).toBeNull();
  });
});
