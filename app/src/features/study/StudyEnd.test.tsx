// The end of a session (AW-REF-c2 part A, DESIGN_SYSTEM §5.3): every number comes from the core.
import { clearMocks } from "@tauri-apps/api/mocks";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { renderThemed } from "../../design/testing";
import {
  type CongratsInfo,
  commands,
  type MockCommandHandlers,
  mockCommands,
} from "../../ipc/bindings";
import { buildMockHandlers } from "../../ipc/mock/install";
import {
  SESSION_MARK_MS,
  type StudySummaryCaseName,
  studySummaryHandlers,
} from "../../ipc/mock/scenarios/study-summary";
import { createQueryClient } from "../../ipc/queries";
import { setLocale } from "../../i18n";
import { createCommandBus } from "../../platform";
import { todayKey } from "../home/warm";
import { AppSettingsContext } from "../settings/AppSettings";
import { DEFAULT_UI_PREFS } from "../settings/model";
import { TILE_SURFACE } from "../../design/primitives/Tile";
import { requestStudyScope, type StudyScope } from "./scope";
import type { EndData, StudyEndApi } from "./end-data";
import { StudyEnd } from "./StudyEnd";
import { StudyScreen } from "./StudyScreen";
import { fakeApi } from "./test-fixtures";

const settled = () =>
  act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });

const fail = () => {
  throw new Error("backend down");
};

/** Study opened on a finished deck (or `cards` to answer first) over the mock backend. */
async function mountEnd(
  scenario: StudySummaryCaseName = "default",
  overrides: Partial<MockCommandHandlers> = {},
  {
    cards = 0,
    wrap = (n: ReactNode) => n,
    later = 0,
    due = 0,
  }: {
    cards?: number;
    wrap?: (n: ReactNode) => ReactNode;
    /** Cards only a collection read finds (Keep going's; other decks' cards). */
    later?: number;
    /** Learning cards that come due after the first read (any later read finds them). */
    due?: number;
  } = {},
) {
  const { handlers } = buildMockHandlers("typical");
  const spies = {
    mark: vi.fn(studySummaryHandlers(scenario).studySessionMark),
    summary: vi.fn(studySummaryHandlers(scenario).studySessionSummary),
  };
  mockCommands({
    ...handlers,
    ...studySummaryHandlers(scenario),
    studySessionMark: spies.mark,
    studySessionSummary: spies.summary,
    ...overrides,
  });
  const f = fakeApi(cards + later + due);
  const learning = f.queue.splice(cards + later);
  const kept = f.queue.splice(cards);
  const scopes: (StudyScope | undefined)[] = [];
  const limits: number[] = [];
  const api = {
    ...f.api,
    queuedCards: (limit: number, scope?: StudyScope) => {
      scopes.push(scope);
      limits.push(limit);
      // Other decks' cards: a collection read takes them in.
      if (scope === "collection") f.queue.push(...kept.splice(0));
      if (scopes.length > 1) f.queue.push(...learning.splice(0));
      return f.api.queuedCards(limit, scope);
    },
  };
  const bus = createCommandBus();
  const dispatch = vi.spyOn(bus, "dispatch");
  const onStudyDeck = vi.fn<(deck: Promise<number | null>) => void>();
  const { unmount } = renderThemed(
    <CommandBusContext.Provider value={bus}>
      {wrap(<StudyScreen deckName="Spanish" api={api} onStudyDeck={onStudyDeck} />)}
    </CommandBusContext.Provider>,
  );
  await settled();
  return { ...spies, scopes, limits, dispatch, f, handlers, onStudyDeck, unmount };
}

/** The screen's one heading: "Session complete" (screen readers only) or the visible fallback. */
const heading = () =>
  screen.queryByRole("heading", { level: 2, name: /^Session complete$|^All caught up$/ });
const primaries = () => document.querySelectorAll('[data-variant="primary"]');
const facts = () => screen.queryByRole("list", { name: "This session" });
/** ProgressRing's sweep layer: the turning halves, or Reduce Motion's crossfade layers. */
const sweepLayer = () => document.querySelector("[data-ring-arc], [data-ring-layer]");

afterEach(() => {
  clearMocks();
  requestStudyScope("currentDeck");
});

describe("StudyEnd scenarios", () => {
  it("default: ring, streak, three facts, Keep going with Back to Today", async () => {
    await mountEnd("default");
    const ring = screen.getByRole("progressbar", { name: "Today’s progress" });
    // One number (owner, STUDY-CARD-RESTYLE): the ring's "N studied"; no "N cards done." line.
    expect(within(ring).getByText("studied")).toBeInTheDocument();
    expect(screen.queryByText(/cards? done/)).toBeNull();
    // The screen keeps its one heading, for screen readers only.
    expect(heading()).toHaveTextContent("Session complete");
    expect(heading()).toHaveClass("sr-only");
    // The end screen's section is named by it and holds no other heading.
    const end = screen.getByRole("region", { name: "Session complete" });
    expect(within(end).getAllByRole("heading")).toEqual([heading()]);
    expect(screen.getByText("That makes a 12-day streak.")).toBeInTheDocument();
    const list = facts();
    if (!list) throw new Error("no facts");
    const items = within(list).getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual([
      "6 minStudying",
      "6 of 7answers remembered",
      // Only when the next study day starts: core doesn't say that a card is due then (G32).
      "TomorrowNext study day",
    ]);
    // A Tile at the tall radius, with a section-title numeral over a ui label.
    expect(items[0]).toHaveAttribute("data-tile");
    expect(items[0]).toHaveClass("rounded-tall");
    expect(items[0]).not.toHaveClass("rounded-xl");
    expect(items[0]).toHaveClass(...TILE_SURFACE.split(" "));
    expect(within(list).getByText("6 of 7")).toHaveClass("text-section-title");
    expect(within(list).getByText("answers remembered")).toHaveClass("text-ui");
    // Owner: "Keep button, drop number".
    const keep = screen.getByRole("button", { name: "Keep going" });
    expect(keep).toHaveAttribute("data-variant", "primary");
    expect(screen.getByRole("button", { name: "Back to Today" })).toHaveAttribute(
      "data-variant",
      "plain",
    );
    expect(primaries()).toHaveLength(1);
  });

  it("missed-day: the first day of a new streak", async () => {
    await mountEnd("missed-day");
    expect(screen.getByText("Day 1 of a new streak.")).toBeInTheDocument();
  });

  it("day-one: three cards, two of three remembered", async () => {
    await mountEnd("day-one");
    expect(heading()).toHaveTextContent("Session complete");
    expect(screen.getByText("Day 1 of a new streak.")).toBeInTheDocument();
    expect(screen.getByText("2 of 3")).toBeInTheDocument();
    expect(screen.getByText("2 min")).toBeInTheDocument();
  });

  it("all-again: nothing remembered is said as it is", async () => {
    await mountEnd("all-again");
    expect(heading()).toHaveTextContent("Session complete");
    expect(screen.getByText("0 of 4")).toBeInTheDocument();
    expect(screen.getByText("48 s")).toBeInTheDocument();
  });

  it("empty: nothing answered keeps the old sentence and Back to Today", async () => {
    await mountEnd("empty");
    expect(heading()).toHaveTextContent("All caught up");
    expect(
      screen.getByText("There are no more cards due in this deck right now."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("progressbar", { name: "Today’s progress" })).toBeNull();
    expect(facts()).toBeNull();
    expect(screen.queryByText(/streak/)).toBeNull();
    expect(screen.getByRole("button", { name: "Back to Today" })).toHaveAttribute(
      "data-variant",
      "primary",
    );
    expect(screen.queryByRole("button", { name: /Keep going/ })).toBeNull();
    expect(primaries()).toHaveLength(1);
  });

  it("long: large numbers stay as core gave them, formatted", async () => {
    await mountEnd("long");
    expect(heading()).toHaveTextContent("Session complete");
    expect(screen.getByText("That makes a 1,234-day streak.")).toBeInTheDocument();
    expect(screen.getByText("2 h 5 min")).toBeInTheDocument();
    expect(screen.getByText("140 of 160")).toBeInTheDocument();
  });
});

describe("StudyEnd data", () => {
  it("asks for the mark once at open and the summary since it", async () => {
    const t = await mountEnd("default");
    expect(t.mark).toHaveBeenCalledTimes(1);
    expect(t.summary).toHaveBeenCalledWith({ sinceMs: SESSION_MARK_MS });
  });

  it("does not hold the first card for the mark", async () => {
    let release = (): void => undefined;
    const t = await mountEnd(
      "default",
      {
        studySessionMark: () =>
          new Promise((resolve) => {
            release = () => {
              resolve({ sinceMs: SESSION_MARK_MS });
            };
          }),
      },
      { cards: 2 },
    );
    expect(screen.getByRole("button", { name: /Show Answer/ })).toBeInTheDocument();
    release();
    expect(t.f.calls.render).toBeGreaterThan(0);
  });

  it("a failed mark means no summary: the heading falls back, facts from it are absent", async () => {
    const t = await mountEnd("default", { studySessionMark: fail });
    expect(t.summary).not.toHaveBeenCalled();
    expect(heading()).toHaveTextContent("All caught up");
    expect(heading()).not.toHaveClass("sr-only");
    expect(screen.queryByText("6 of 7")).toBeNull();
    expect(screen.queryByText("Studying")).toBeNull();
    // The rest stays.
    expect(screen.getByText("That makes a 12-day streak.")).toBeInTheDocument();
    expect(screen.getByText("Tomorrow")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a failed summary leaves the same parts absent", async () => {
    await mountEnd("default", { studySessionSummary: fail });
    expect(heading()).toHaveTextContent("All caught up");
    expect(screen.queryByText("Studying")).toBeNull();
    expect(screen.getByText("Tomorrow")).toBeInTheDocument();
  });

  it("a failed streak leaves only the streak sentence absent", async () => {
    await mountEnd("default", { statsStudyStreak: fail });
    expect(screen.queryByText(/streak/)).toBeNull();
    expect(heading()).toHaveTextContent("Session complete");
  });

  it("a congrats error leaves only the next-card fact absent", async () => {
    await mountEnd("default", {
      studyCongratsInfo: () => {
        // A core error (AppError), not a thrown Error.
        throw { kind: "Internal", message: "no" } as unknown as Error;
      },
    });
    expect(screen.queryByText("Next study day")).toBeNull();
    expect(screen.getByText("6 of 7")).toBeInTheDocument();
  });

  it("a failed deck tree leaves the ring absent and offers Back to Today", async () => {
    await mountEnd("default", { studyDeckTree: fail });
    expect(screen.queryByRole("progressbar", { name: "Today’s progress" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Keep going/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Back to Today" })).toHaveAttribute(
      "data-variant",
      "primary",
    );
    // No ring, so no count on screen: the heading says what happened, visibly.
    expect(heading()).toHaveTextContent("Session complete");
    expect(heading()).not.toHaveClass("sr-only");
  });

  it("reads the streak once, with Today's data (r1 #6)", async () => {
    const streak = vi.fn(studySummaryHandlers("default").statsStudyStreak);
    await mountEnd("default", { statsStudyStreak: streak });
    expect(screen.getByText("That makes a 12-day streak.")).toBeInTheDocument();
    expect(streak).toHaveBeenCalledTimes(1);
  });

  it("a failed deck tree leaves the streak absent too (r1 #6)", async () => {
    await mountEnd("default", { studyDeckTree: fail });
    expect(screen.queryByText(/streak/)).toBeNull();
  });

  it("failed stats leave the ring absent, the actions stay", async () => {
    await mountEnd("default", { statsGraphs: fail });
    expect(screen.queryByRole("progressbar", { name: "Today’s progress" })).toBeNull();
    expect(screen.getByRole("button", { name: /Keep going/ })).toBeInTheDocument();
  });

  it("sweeps the ring from Today's last value when the query client has it", async () => {
    const client = createQueryClient();
    const { handlers } = buildMockHandlers("typical");
    mockCommands(handlers);
    const tree = await commands.studyDeckTree();
    const graphs = await commands.statsGraphs("", 84);
    if (tree.status !== "ok" || graphs.status !== "ok") throw new Error("mock");
    const today = { ...graphs.data.today, answerCount: 1 };
    client.setQueryData(todayKey(commands), {
      tree: tree.data,
      graphs: { ...graphs.data, today },
      streak: 12,
    });
    await mountEnd(
      "default",
      {},
      {
        wrap: (n) => <QueryClientProvider client={client}>{n}</QueryClientProvider>,
      },
    );
    expect(screen.getByRole("progressbar", { name: "Today’s progress" })).toBeInTheDocument();
    expect(sweepLayer()).not.toBeNull();
  });

  it("without Today's last value the ring shows the new value with no sweep", async () => {
    await mountEnd("default");
    expect(screen.getByRole("progressbar", { name: "Today’s progress" })).toBeInTheDocument();
    expect(sweepLayer()).toBeNull();
  });
});

/** Core's congrats answer with learning cards waiting `secs` (0: core's clamp, the card is due). */
const waiting = (secs: number) => () => ({
  ...congrats({ learnRemaining: 2, secsUntilNextLearn: secs }),
});

describe("the next card's wait (r1 #2, #4)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("a deck session counts down from the session deck's congrats info", async () => {
    const info = vi.fn(waiting(125));
    await mountEnd("default", { studyCongratsInfo: info });
    // `null` is core's current deck: the deck a current-deck session studies (session.rs `session_deck`).
    expect(info).toHaveBeenCalledWith({ deckId: null });
    expect(screen.getByRole("timer")).toHaveTextContent("3 min");
  });

  it("a collection session shows the next day, no countdown (core has no collection-wide wait)", async () => {
    requestStudyScope("collection");
    await mountEnd("default", { studyCongratsInfo: waiting(125) });
    expect(screen.queryByRole("timer")).toBeNull();
    expect(screen.getByText("Tomorrow")).toBeInTheDocument();
  });

  it("after Keep going the wait follows the collection scope too", async () => {
    await mountEnd("default", { studyCongratsInfo: waiting(125) });
    expect(screen.getByRole("timer")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Keep going/ }));
    await settled();
    expect(screen.queryByRole("timer")).toBeNull();
    expect(screen.getByText("Tomorrow")).toBeInTheDocument();
  });

  it("core's clamped 0 (a learning card due now) restarts the session at once (r1b #1)", async () => {
    const t = await mountEnd("default", { studyCongratsInfo: waiting(0) }, { due: 1 });
    expect(t.scopes).toEqual(["currentDeck", "currentDeck"]);
    expect(screen.getByRole("button", { name: /Show Answer/ })).toBeInTheDocument();
    expect(screen.queryByRole("timer")).toBeNull();
  });

  it("a due-now restart that finds no card is not repeated: the end screen shows (r1b #1)", async () => {
    const t = await mountEnd("default", { studyCongratsInfo: waiting(0) });
    expect(t.scopes).toEqual(["currentDeck", "currentDeck"]);
    expect(heading()).toHaveTextContent("Session complete");
    expect(screen.queryByRole("timer")).toBeNull();
    expect(screen.queryByText("0 s")).toBeNull();
    expect(screen.getByText("Tomorrow")).toBeInTheDocument();
  });

  it("no learning card left: the next day, no restart (r1b #1)", async () => {
    const t = await mountEnd("default", {
      studyCongratsInfo: () => congrats({ learnRemaining: 0, secsUntilNextLearn: 0 }),
    });
    expect(t.scopes).toEqual(["currentDeck"]);
    expect(screen.getByText("Tomorrow")).toBeInTheDocument();
  });

  it("when the wait reaches 0 the session restarts in its own scope", async () => {
    vi.useFakeTimers();
    const t = await mountEnd("default", { studyCongratsInfo: waiting(5) });
    expect(t.scopes).toEqual(["currentDeck"]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    await settled();
    expect(t.scopes).toEqual(["currentDeck", "currentDeck"]);
  });
});

describe("Keep going", () => {
  it("restarts in place with Study All's scope and limit, keeping the mark", async () => {
    const t = await mountEnd("default");
    const region = screen.getByRole("region", { name: "Study" });
    expect(t.scopes).toEqual(["currentDeck"]);
    fireEvent.click(screen.getByRole("button", { name: /Keep going/ }));
    await settled();
    // Study All's call: the session's queue read with the collection scope (deck-actions `all`).
    expect(t.scopes.at(-1)).toBe("collection");
    expect(t.limits.at(-1)).toBe(t.limits[0]);
    expect(t.mark).toHaveBeenCalledTimes(1);
    expect(t.summary).toHaveBeenCalledTimes(2);
    expect(t.summary).toHaveBeenLastCalledWith({ sinceMs: SESSION_MARK_MS });
    // No navigation: the same reviewer, now over every deck.
    expect(screen.getByRole("region", { name: "Study" })).toBe(region);
    expect(screen.getByText("All decks")).toBeInTheDocument();
    expect(t.dispatch).not.toHaveBeenCalled();
  });

  it("a collection session offers no Keep going: it would study the same set (r1 #5)", async () => {
    requestStudyScope("collection");
    await mountEnd("default");
    expect(screen.queryByRole("button", { name: /Keep going/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Back to Today" })).toHaveAttribute(
      "data-variant",
      "primary",
    );
  });

  it("after Keep going, the next end screen offers no Keep going (r1 #5)", async () => {
    await mountEnd("default");
    fireEvent.click(screen.getByRole("button", { name: /Keep going/ }));
    await settled();
    expect(heading()).toHaveTextContent("Session complete");
    expect(screen.queryByRole("button", { name: /Keep going/ })).toBeNull();
  });

  it("keeps the time-limit timer: the limit still falls when it would have (r1 #9)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
      const settings = {
        ui: DEFAULT_UI_PREFS,
        prefs: { timeLimitMins: 2 } as never,
        lastDeckId: null,
        insightsEnabled: false,
        loaded: true,
      };
      await mountEnd(
        "default",
        {},
        {
          cards: 1,
          later: 3,
          wrap: (n) => <AppSettingsContext value={settings}>{n}</AppSettingsContext>,
        },
      );
      const answer = async () => {
        fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
        fireEvent.click(screen.getByRole("button", { name: /^Good\b/ }));
        await settled();
      };
      vi.setSystemTime(new Date("2026-01-01T10:00:30Z"));
      await answer();
      vi.setSystemTime(new Date("2026-01-01T10:01:00Z"));
      fireEvent.click(screen.getByRole("button", { name: /Keep going/ }));
      await settled();
      // 1 min into the 2 min limit: no pause yet.
      expect(screen.queryByRole("dialog")).toBeNull();
      // 2 min 10 s after Study opened (1 min 10 s after Keep going): the limit falls now.
      vi.setSystemTime(new Date("2026-01-01T10:02:10Z"));
      await answer();
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("Back to Today goes through the command bus", async () => {
    const t = await mountEnd("default");
    fireEvent.click(screen.getByRole("button", { name: "Back to Today" }));
    expect(t.dispatch).toHaveBeenCalledWith("goToday", "program");
  });
});

/** Today's deck tree with nothing due anywhere: no Keep going. */
function nothingDue(): Partial<MockCommandHandlers> {
  const { handlers } = buildMockHandlers("typical");
  return {
    studyDeckTree: async () => ({
      ...(await handlers.studyDeckTree()),
      newCount: 0,
      learnCount: 0,
      reviewCount: 0,
    }),
  };
}

describe("Custom Study at the end (AW-REF-c3)", () => {
  const customStudy = () => screen.queryByRole("button", { name: "Custom Study…" });

  it("a deck session with nothing left offers it beside Back to Today, through the bus", async () => {
    const t = await mountEnd("default", nothingDue());
    expect(screen.getByRole("button", { name: "Back to Today" })).toHaveAttribute(
      "data-variant",
      "primary",
    );
    const link = customStudy();
    expect(link).toHaveAttribute("data-variant", "plain");
    expect(primaries()).toHaveLength(1);
    if (!link) throw new Error("no Custom Study link");
    fireEvent.click(link);
    expect(t.dispatch).toHaveBeenCalledWith("customStudy", "program");
  });

  it("'All caught up' on a deck session offers it too, through the bus", async () => {
    const t = await mountEnd("empty");
    expect(heading()).toHaveTextContent("All caught up");
    const link = customStudy();
    expect(link).toHaveAttribute("data-variant", "plain");
    expect(primaries()).toHaveLength(1);
    if (!link) throw new Error("no Custom Study link");
    fireEvent.click(link);
    expect(t.dispatch).toHaveBeenCalledWith("customStudy", "program");
  });

  it("'All caught up' on a collection session has no link", async () => {
    requestStudyScope("collection");
    await mountEnd("empty");
    expect(heading()).toHaveTextContent("All caught up");
    expect(customStudy()).toBeNull();
  });

  it("is absent when the studied deck can't be read: it would only dead-end (c3 r1)", async () => {
    await mountEnd("default", { ...nothingDue(), configGetJson: fail });
    expect(screen.getByRole("button", { name: "Back to Today" })).toBeInTheDocument();
    expect(customStudy()).toBeNull();
  });

  it("is absent in a filtered deck, the session Custom Study built included (as Anki)", async () => {
    await mountEnd("default", {
      ...nothingDue(),
      studyCongratsInfo: () => congrats({ isFilteredDeck: true }),
    });
    expect(screen.getByRole("button", { name: "Back to Today" })).toBeInTheDocument();
    expect(customStudy()).toBeNull();
  });

  it("is absent while Keep going is offered", async () => {
    await mountEnd("default");
    expect(screen.getByRole("button", { name: /Keep going/ })).toBeInTheDocument();
    expect(customStudy()).toBeNull();
  });

  it("is absent on a collection session: there is no deck to apply it to", async () => {
    requestStudyScope("collection");
    await mountEnd("default", nothingDue());
    expect(screen.getByRole("button", { name: "Back to Today" })).toBeInTheDocument();
    expect(customStudy()).toBeNull();
  });
});

describe("focus at the end (r1 #1, WCAG 2.4.3)", () => {
  /** Answers the shown card by clicking (a click does not move focus in jsdom's fireEvent). */
  const answerByClick = async () => {
    fireEvent.click(screen.getByRole("button", { name: /Show Answer/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Good\b/ }));
    await settled();
  };

  it("when the card area leaves, the primary action takes focus once the data is in", async () => {
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    await mountEnd("default", {}, { cards: 1 });
    screen.getByRole("region", { name: "Card area" }).focus();
    await answerByClick();
    const keep = screen.getByRole("button", { name: /Keep going/ });
    expect(keep).toHaveFocus();
    expect(focus.mock.contexts.at(-1)).toBe(keep);
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    focus.mockRestore();
  });

  it("focus still inside the reviewer stays where it is", async () => {
    await mountEnd("default", {}, { cards: 1 });
    const menu = screen.getByRole("button", { name: "More actions" });
    menu.focus();
    await answerByClick();
    expect(heading()).toHaveTextContent("Session complete");
    expect(menu).toHaveFocus();
  });

  it("after Keep going, the card area takes focus once the first card shows", async () => {
    await mountEnd("default", {}, { later: 2 });
    const keep = screen.getByRole("button", { name: /Keep going/ });
    expect(keep).toHaveFocus();
    fireEvent.click(keep);
    await settled();
    expect(screen.getByRole("button", { name: /Show Answer/ })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Card area" })).toHaveFocus();
  });
});

// ─────────────────────────── the screen alone (props) ───────────────────────────

const congrats = (over: Partial<CongratsInfo> = {}): CongratsInfo => ({
  learnRemaining: 0,
  secsUntilNextLearn: 0,
  reviewRemaining: false,
  newRemaining: false,
  haveSchedBuried: false,
  haveUserBuried: false,
  isFilteredDeck: false,
  nextDayAt: 0,
  nextDayWhen: "tomorrow",
  ...over,
});

const data = (over: Partial<EndData> = {}): EndData => ({
  summary: { timeSecs: 372, answered: 7, cards: 6, remembered: 6 },
  streak: 12,
  streakFrom: null,
  congrats: congrats(),
  ring: { done: 7, max: 20 },
  ringFrom: null,
  nextLearnSecs: null,
  due: 0,
  ...over,
});

function renderEnd(d: EndData | null, more: { onWaitOver?: () => boolean } = {}) {
  const actions = { onKeepGoing: vi.fn(), onBackToday: vi.fn() };
  const utils = renderThemed(<StudyEnd data={d} {...actions} {...more} />);
  return { ...actions, ...utils };
}

describe("StudyEnd", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("with nothing left anywhere, Back to Today is the only action", () => {
    const t = renderEnd(data({ due: 0 }));
    const back = screen.getByRole("button", { name: "Back to Today" });
    expect(back).toHaveAttribute("data-variant", "primary");
    fireEvent.click(back);
    expect(t.onBackToday).toHaveBeenCalled();
    // No Custom Study link without a deck to apply it to (no `onCustomStudy`: a collection session).
    expect(screen.queryByRole("button", { name: /Custom Study/ })).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  it("Keep going carries no count, however many are left (owner: drop number)", () => {
    for (const due of [1, 9, 12_345]) {
      const { unmount } = renderEnd(data({ due }));
      const keep = screen.getByRole("button", { name: "Keep going" });
      expect(keep).toHaveTextContent(/^Keep going$/);
      unmount();
    }
  });

  it("counts down to the next learning card, live", () => {
    vi.useFakeTimers();
    const onWaitOver = vi.fn();
    renderEnd(data({ nextLearnSecs: 125 }), { onWaitOver });
    const timer = screen.getByRole("timer");
    expect(timer).toHaveTextContent("3 min");
    expect(screen.getByText("Until the next card")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(66_000);
    });
    expect(timer).toHaveTextContent("59 s");
    expect(onWaitOver).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(59_000);
    });
    expect(onWaitOver).toHaveBeenCalledTimes(1);
  });

  it("a new wait counts down from its own value and fires once (r1 #3)", () => {
    vi.useFakeTimers();
    const onWaitOver = vi.fn();
    const actions = { onKeepGoing: vi.fn(), onBackToday: vi.fn(), onWaitOver };
    // Plain `render`: its `rerender` keeps the same tree (renderThemed's would remount it).
    const { rerender } = render(<StudyEnd data={data({ nextLearnSecs: 10 })} {...actions} />);
    act(() => {
      vi.advanceTimersByTime(40_000);
    });
    expect(onWaitOver).toHaveBeenCalledTimes(1);
    rerender(<StudyEnd data={data({ nextLearnSecs: 30 })} {...actions} />);
    expect(screen.getByRole("timer")).toHaveTextContent("30 s");
    expect(onWaitOver).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(29_000);
    });
    expect(screen.getByRole("timer")).toHaveTextContent("1 s");
    expect(onWaitOver).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onWaitOver).toHaveBeenCalledTimes(2);
  });

  it("shows nothing for 150 ms while loading, then a skeleton in the screen's shape", () => {
    vi.useFakeTimers();
    renderEnd(null);
    const busy = screen.getByRole("status");
    expect(busy).toHaveAttribute("aria-busy", "true");
    expect(busy.querySelector("[data-visible]")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(150);
    });
    // The summary screen's parts, in order: the ring, the streak line, three facts, the pill. No
    // headline bar: the ring carries the number, so nothing jumps when the data comes in.
    const parts = [...busy.querySelectorAll("[data-visible]")].map(
      (part) => part.firstElementChild?.className ?? "",
    );
    expect(parts).toHaveLength(6);
    expect(parts[0]).toMatch(/\brounded-full\b.*\bsize-20\b/);
    expect(parts[1]).toMatch(/\bh-6\b/);
    for (const fact of parts.slice(2, 5)) expect(fact).toMatch(/\bh-20\b.*\brounded-tall\b/);
    expect(parts[5]).toMatch(/\bh-\(--control-lg\).*\brounded-full\b/);
    expect(busy.querySelector(".h-10")).toBeNull();
    expect(primaries()).toHaveLength(0);
  });

  it("with no ring (Today's read failed) the heading is visible: the screen still says what happened", () => {
    renderEnd(data({ ring: null }));
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(heading()).toHaveTextContent("Session complete");
    expect(heading()).not.toHaveClass("sr-only");
    expect(heading()).toHaveClass("text-display");
  });

  it("with the ring the heading is for screen readers only (the ring holds the one number)", () => {
    renderEnd(data());
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    expect(heading()).toHaveTextContent("Session complete");
    expect(heading()).toHaveClass("sr-only");
  });

  it("keeps one filled button in every state", () => {
    for (const d of [data(), data({ due: 9 }), data({ summary: null }), data({ due: null })]) {
      const { unmount } = renderEnd(d);
      expect(primaries()).toHaveLength(1);
      unmount();
    }
  });
});

describe("the streak ticks once when the session extended it (§5.3, AW-MOTION-c-m4)", () => {
  /** The frames asked for, run by hand (no real time). */
  let frames: FrameRequestCallback[] = [];
  beforeEach(() => {
    frames = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.documentElement.classList.remove("reduce-motion");
    setLocale("en");
  });
  const nextFrame = () => {
    act(() => {
      for (const cb of frames.splice(0)) cb(performance.now());
    });
  };
  const line = () => {
    const p = document.querySelector<HTMLElement>("p.text-lead");
    if (!p) throw new Error("no streak line");
    return p;
  };
  const slot = () => document.querySelector("[data-streak-tick]");
  const copy = (which: "old" | "new") => {
    const el = document.querySelector(`[data-tick-copy="${which}"]`);
    if (!el) throw new Error(`no ${which} copy`);
    return el;
  };

  it("stacks the old and new number in one slot; the plain sentence is read once", () => {
    renderEnd(data({ streak: 13, streakFrom: 12 }));
    const p = line();
    const tick = slot();
    expect(tick).not.toBeNull();
    expect(tick).toHaveClass("inline-grid", "overflow-clip", "tabular-nums");
    expect(copy("old")).toHaveTextContent(/^12$/);
    expect(copy("new")).toHaveTextContent(/^13$/);
    expect(copy("old")).toHaveClass("col-start-1", "row-start-1");
    expect(copy("new")).toHaveClass("col-start-1", "row-start-1");
    // One sr-only span with the whole sentence; the visible split copy is hidden from AT.
    const sr = p.querySelector(".sr-only");
    expect(sr).toHaveTextContent(/^That makes a 13-day streak\.$/);
    const visible = tick?.closest('[aria-hidden="true"]');
    expect(visible?.parentElement).toBe(p);
    expect(visible?.textContent).toBe("That makes a 1213-day streak.");
    expect(p.querySelectorAll(":not([aria-hidden='true'] *, [aria-hidden='true'])").length).toBe(1);
    // The old copy shows at rest; the new one waits below, faded out.
    expect(copy("old")).not.toHaveClass("opacity-0");
    expect(copy("new")).toHaveClass("translate-y-(--motion-rise)", "opacity-0");
    nextFrame();
    // The next frame: the old copy rises out, the new one rises into place.
    expect(copy("old")).toHaveClass("-translate-y-(--motion-rise)", "opacity-0");
    expect(copy("new")).not.toHaveClass("translate-y-(--motion-rise)", "opacity-0");
    for (const which of ["old", "new"] as const)
      expect(copy(which)).toHaveClass("transition-[translate,opacity]", "spring-snappy");
  });

  it("starts a stagger after the ring's sweep; at once without one", () => {
    const { unmount } = renderEnd(data({ streak: 13, streakFrom: 12, ringFrom: 0.2 }));
    expect(copy("new")).toHaveClass("delay-(--motion-stagger)");
    expect(copy("old")).toHaveClass("delay-(--motion-stagger)");
    unmount();
    renderEnd(data({ streak: 13, streakFrom: 12, ringFrom: null }));
    expect(copy("new").className).not.toMatch(/\bdelay-/);
  });

  it("without streakFrom the line is today's plain sentence: no slot", () => {
    renderEnd(data({ streak: 13, streakFrom: null }));
    const p = line();
    expect(slot()).toBeNull();
    expect(p.children).toHaveLength(0);
    expect(p.textContent).toBe("That makes a 13-day streak.");
    expect(p).toHaveClass("text-lead", "text-balance", "text-label-2");
  });

  it("finds the number as the locale formats it", () => {
    setLocale("de", { "study.summary.streak": "{days, plural, other {Serie: # Tage.}}" });
    renderEnd(data({ streak: 1234, streakFrom: 1233 }));
    expect(line().querySelector(".sr-only")).toHaveTextContent(/^Serie: 1\.234 Tage\.$/);
    expect(copy("old")).toHaveTextContent(/^1\.233$/);
    expect(copy("new")).toHaveTextContent(/^1\.234$/);
  });

  it.each([
    ["without the number", "{days, plural, other {Eine lange Serie.}}", "Eine lange Serie."],
    ["with it twice", "{days, plural, other {# Tage Serie, # Tage.}}", "13 Tage Serie, 13 Tage."],
  ])("a translation %s gives the plain sentence, no tick", (_, message, plain) => {
    setLocale("de", { "study.summary.streak": message });
    renderEnd(data({ streak: 13, streakFrom: 12 }));
    const p = line();
    expect(slot()).toBeNull();
    expect(p.children).toHaveLength(0);
    expect(p.textContent).toBe(plain);
  });

  it("under .reduce-motion only the final number shows, with nothing moving", () => {
    document.documentElement.classList.add("reduce-motion");
    renderEnd(data({ streak: 13, streakFrom: 12, ringFrom: 0.2 }));
    const p = line();
    expect(p.textContent).toBe("That makes a 13-day streak.");
    expect(slot()).toBeNull();
    expect(document.querySelector('[data-tick-copy="old"]')).toBeNull();
    expect(
      p.querySelector('[class*="transition"], [class*="spring-"], [class*="animate-"]'),
    ).toBeNull();
    expect(p.className).not.toMatch(/transition|spring-|animate-/);
    expect(frames).toHaveLength(1); // the ring's crossfade frame only: the line asks for none
  });

  it("under the Reduce Motion preference, the same", () => {
    renderThemed(
      <StudyEnd
        data={data({ streak: 13, streakFrom: 12 })}
        onKeepGoing={vi.fn()}
        onBackToday={vi.fn()}
      />,
      { preferences: { reduceMotion: "on" } },
    );
    expect(line().textContent).toBe("That makes a 13-day streak.");
    expect(slot()).toBeNull();
  });
});

describe("Study tells the frame which deck it studies (c3 r1; a read since r2)", () => {
  type Reports = Awaited<ReturnType<typeof mountEnd>>["onStudyDeck"];
  /** What the last read Study handed the frame resolves to. */
  const lastReported = (spy: Reports) => spy.mock.lastCall?.[0];
  /** What every read it handed the frame resolves to. */
  const allReported = (spy: Reports) => Promise.all(spy.mock.calls.map(([read]) => read));

  it("a deck session reports core's current deck", async () => {
    const t = await mountEnd("default");
    // The typical mock's current deck (`curDeck`).
    expect(await lastReported(t.onStudyDeck)).toBe(1);
  });

  it("a collection session reports none", async () => {
    requestStudyScope("collection");
    const t = await mountEnd("default");
    expect(t.onStudyDeck).toHaveBeenCalled();
    expect(new Set(await allReported(t.onStudyDeck))).toEqual(new Set([null]));
  });

  it("Keep going (the whole collection) clears it", async () => {
    const t = await mountEnd("default");
    fireEvent.click(screen.getByRole("button", { name: /Keep going/ }));
    await settled();
    expect(await lastReported(t.onStudyDeck)).toBeNull();
  });

  it("a new end API re-reads the deck and hands the frame the new read (c3-EDGES)", async () => {
    const { handlers } = buildMockHandlers("typical");
    mockCommands(handlers);
    const api = fakeApi(0).api;
    const onStudyDeck = vi.fn<(deck: Promise<number | null>) => void>();
    const endApi = (deck: number): StudyEndApi => ({
      ...commands,
      configGetJson: () => Promise.resolve({ status: "ok", data: deck }),
    });
    const bus = createCommandBus();
    const ui = (reads: StudyEndApi) => (
      <CommandBusContext.Provider value={bus}>
        <StudyScreen deckName="Spanish" api={api} endApi={reads} onStudyDeck={onStudyDeck} />
      </CommandBusContext.Provider>
    );
    // Plain `render`: its `rerender` keeps the same tree (renderThemed's would remount it).
    const { rerender } = render(ui(endApi(1)));
    await settled();
    expect(await lastReported(onStudyDeck)).toBe(1);
    rerender(ui(endApi(5)));
    await settled();
    expect(await lastReported(onStudyDeck)).toBe(5);
  });

  it("leaving Study clears it", async () => {
    const t = await mountEnd("default");
    t.unmount();
    expect(await lastReported(t.onStudyDeck)).toBeNull();
  });
});
