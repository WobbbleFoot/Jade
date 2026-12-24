import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { connectKeyPort } from "../../card-frame/test-key-port";
import { renderThemed } from "../../design/testing";
import { createCommandBus } from "../../platform";
import { errorSentence } from "../../i18n/errors";
import {
  type CardInsights,
  type CardStats,
  type DeckMap,
  mockCommands,
  type RenderedCard,
} from "../../ipc/bindings";
import { fail } from "../../ipc/mock/base";
import {
  SAMPLE_DECK_ID,
  sampleDeckInsights,
  sampleInsightsTree,
  sampleTroubleSpots,
} from "../../ipc/mock/scenarios/stats";
import { createQueryClient, IpcQueryProvider } from "../../ipc/queries";
import { CardDetail, type CardDetailProps } from "./CardDetail";
import { InsightsScreen } from "./InsightsScreen";

afterEach(() => {
  clearMocks();
});

const NOW = Date.UTC(2026, 11, 1, 12);
const DAY_MS = 86_400_000;
const IDS = [10, 11, 12];
const SECRET = "SECRET-QUESTION-HTML";

const rendered = (): RenderedCard => ({
  questionHtml: `<p>${SECRET}</p>`,
  answerHtml: "<p>SECRET-ANSWER-HTML</p>",
  css: "",
  questionAvTags: [],
  answerAvTags: [],
  notetypeKind: "normal",
  ord: 0,
  templateName: "Card 1",
  latexMissing: false,
});

const insights = (over: Partial<CardInsights> = {}): CardInsights => ({
  cardId: 11,
  right: 12,
  wrong: 3,
  lastResult: "right",
  lastAnsweredMs: NOW - 3 * DAY_MS,
  rightStreak: 4,
  lapses: 2,
  avgMs: 6200,
  ...over,
});

const stats = (over: Partial<CardStats> = {}): CardStats =>
  ({
    cardId: 11,
    memoryState: { stability: 24, difficulty: 5.5 },
    retrievability: 0.87,
    ...over,
  }) as CardStats;

interface Handlers {
  insights?: (cardId: number) => CardInsights;
  render?: (cardId: number) => RenderedCard;
  stats?: (cardId: number) => CardStats;
}
function install(h: Handlers = {}, extra: Parameters<typeof mockCommands>[0] = {}) {
  const calls = { stats: [] as number[] };
  mockCommands({
    statsCardInsights: ({ cardId }) => (h.insights ?? ((id) => insights({ cardId: id })))(cardId),
    renderCard: ({ cardId }) => (h.render ?? rendered)(cardId),
    statsCard: ({ cardId }) => {
      calls.stats.push(cardId);
      return (h.stats ?? ((id) => stats({ cardId: id })))(cardId);
    },
    ...extra,
  });
  return calls;
}

function renderDetail(props: Partial<CardDetailProps> = {}, dir?: "rtl", bus = createCommandBus()) {
  const onNavigate = vi.fn();
  const onBack = vi.fn();
  const onOpenCardInfo = vi.fn();
  const view = renderThemed(
    <CommandBusContext value={bus}>
      <IpcQueryProvider client={createQueryClient()}>
        <div dir={dir}>
          <CardDetail
            cardId={11}
            orderedIds={IDS}
            fsrs
            now={() => NOW}
            onNavigate={onNavigate}
            onBack={onBack}
            onOpenCardInfo={onOpenCardInfo}
            {...props}
          />
        </div>
      </IpcQueryProvider>
    </CommandBusContext>,
  );
  return { onNavigate, onBack, onOpenCardInfo, ...view };
}

// STUDY-WIRE B
it("a link the user opens on the card goes to the browser", async () => {
  install();
  const { container } = renderDetail();
  await waitFor(() => {
    expect(container.querySelector("iframe")).not.toBeNull();
  });
  const opened: unknown[] = [];
  mockIPC((cmd, args) => {
    opened.push([cmd, (args as { url?: string }).url]);
  });
  connectKeyPort(container.querySelector("iframe")).link("https://example.org/x");
  await waitFor(() => {
    expect(opened).toEqual([["plugin:opener|open_url", "https://example.org/x"]]);
  });
});

const termsIn = () =>
  [...screen.getByRole("group", { name: "Card statistics" }).querySelectorAll("dt, h2")].map(
    (n) => n.textContent,
  );

describe("Card Detail: the card and the answer toggle", () => {
  it("Ctrl+B and Ctrl+F work with the card focused; the arrows still walk (KEYS-FOLLOWUP)", async () => {
    install();
    const bus = createCommandBus();
    const ran: string[] = [];
    for (const action of ["openBrowse", "find", "flagRed", "deleteNote", "undo"] as const)
      bus.register(action, () => void ran.push(action));
    const { onNavigate } = renderDetail({}, undefined, bus);
    const send = connectKeyPort(await screen.findByTitle<HTMLIFrameElement>("Card, question"));
    send("1", { ctrlKey: true, code: "Digit1" });
    send("Backspace", { ctrlKey: true, code: "Backspace" });
    send("z", { ctrlKey: true, code: "KeyZ" });
    expect(ran).toEqual([]);
    send("b", { ctrlKey: true, code: "KeyB" });
    send("f", { ctrlKey: true, code: "KeyF" });
    expect(ran).toEqual(["openBrowse", "find"]);
    expect(onNavigate).not.toHaveBeenCalled();
    send("ArrowRight");
    expect(onNavigate).toHaveBeenCalledExactlyOnceWith(12);
  });

  it("draws the question in the sandboxed frame; no card HTML in the app page", async () => {
    install();
    const { container } = renderDetail();
    const frame = await screen.findByTitle("Card, question");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame).toHaveAttribute("sandbox", "allow-scripts");
    expect(container.textContent).not.toContain(SECRET);
    expect(container.innerHTML).not.toContain(SECRET);
  });

  it("Show answer swaps the frame to the answer and back", async () => {
    install();
    const user = userEvent.setup();
    renderDetail();
    await screen.findByTitle("Card, question");
    await user.click(screen.getByRole("button", { name: "Show Answer" }));
    expect(screen.getByTitle("Card, answer")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show Question" }));
    expect(screen.getByTitle("Card, question")).toBeInTheDocument();
  });

  it("never grades: no answer buttons and no grading keys", async () => {
    const answered = vi.fn();
    mockCommands({ schedulerAnswerCard: answered });
    install();
    const user = userEvent.setup();
    renderDetail();
    await screen.findByTitle("Card, question");
    await user.keyboard("1234 ");
    expect(answered).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /again|hard|good|easy/i })).toBeNull();
  });
});

describe("Card Detail: statistics", () => {
  it("shows the tally first, then the default rows in order (average time hidden)", async () => {
    install();
    renderDetail();
    await screen.findByText("Last reviewed");
    await screen.findByRole("heading", { name: "How well you know it" });
    expect(termsIn()).toEqual([
      "Right",
      "Wrong",
      "Last reviewed",
      "How well you know it",
      "Chance you remember it now",
      "Memory lasts about",
      "Difficulty",
      "Right in a row",
      "Times forgotten",
    ]);
    const group = screen.getByRole("group", { name: "Card statistics" });
    expect(within(group).getByText("12")).toBeInTheDocument();
    expect(within(group).getByText("3 days ago")).toBeInTheDocument();
    expect(within(group).getByText("4")).toBeInTheDocument();
  });

  it("follows cardStatRows: order and visibility; the tally stays first", async () => {
    const calls = install();
    renderDetail({
      cardStatRows: [
        { id: "avgTime", visible: true },
        { id: "lapses", visible: false },
        { id: "fsrsState", visible: false },
        { id: "rightStreak", visible: true },
        { id: "lastReviewed", visible: false },
      ],
    });
    await screen.findByText("Average time");
    expect(termsIn()).toEqual(["Right", "Wrong", "Average time", "Right in a row"]);
    expect(screen.getByText("6.2 s")).toBeInTheDocument();
    // A hidden memory row is not even fetched.
    expect(calls.stats).toEqual([]);
  });

  it("gives plain words for memory and keeps the raw figures under Technical details", async () => {
    install();
    const user = userEvent.setup();
    renderDetail();
    await screen.findByRole("heading", { name: "How well you know it" });
    expect(screen.getByText("87%")).toBeInTheDocument();
    expect(screen.getByText("Medium")).toBeInTheDocument();
    expect(screen.queryByText("Difficulty (FSRS)")).toBeNull();
    expect(screen.queryByText("Retrievability (FSRS)")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Technical details" }));
    expect(await screen.findByText("Difficulty (FSRS)")).toBeInTheDocument();
    expect(screen.getByText("Stability (FSRS)")).toBeInTheDocument();
    expect(screen.getByText("Retrievability (FSRS)")).toBeInTheDocument();
  });

  it("hides the memory row when FSRS is off or the card has no memory state", async () => {
    const calls = install();
    const first = renderDetail({ fsrs: false });
    await screen.findByText("Last reviewed");
    expect(screen.queryByRole("heading", { name: "How well you know it" })).toBeNull();
    expect(calls.stats).toEqual([]);
    first.unmount();

    install({ stats: () => stats({ memoryState: null, retrievability: null }) });
    renderDetail();
    await screen.findByText("Last reviewed");
    await waitFor(() => {
      expect(screen.queryByRole("heading", { name: "How well you know it" })).toBeNull();
    });
  });

  it("says so for a card never answered, and for no average time", async () => {
    install({
      insights: () => insights({ right: 0, wrong: 0, lastAnsweredMs: null, avgMs: null }),
    });
    renderDetail({
      cardStatRows: [
        { id: "lastReviewed", visible: true },
        { id: "avgTime", visible: true },
      ],
    });
    expect(await screen.findByText("Not reviewed yet")).toBeInTheDocument();
    expect(screen.getByText("No data")).toBeInTheDocument();
  });

  it("formats huge counts with separators", async () => {
    install({ insights: () => insights({ right: 1_234_567, wrong: 0 }) });
    renderDetail();
    expect(await screen.findByText(new Intl.NumberFormat().format(1_234_567))).toBeInTheDocument();
  });
});

describe("Card Detail: previous and next", () => {
  it("buttons walk the list and report the new card", async () => {
    install();
    const user = userEvent.setup();
    const { onNavigate } = renderDetail();
    await screen.findByTitle("Card, question");
    expect(screen.getByText("Card 2 of 3")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next Card" }));
    expect(onNavigate).toHaveBeenLastCalledWith(12);
    await user.click(screen.getByRole("button", { name: "Previous Card" }));
    expect(onNavigate).toHaveBeenLastCalledWith(10);
  });

  it("stops at both ends and keeps focus on the button", async () => {
    install();
    const user = userEvent.setup();
    const { onNavigate } = renderDetail({ cardId: 12 });
    await screen.findByTitle("Card, question");
    const next = screen.getByRole("button", { name: "Next Card" });
    expect(next).toHaveAttribute("aria-disabled", "true");
    next.focus();
    await user.keyboard("{Enter}");
    await user.keyboard("{ArrowRight}");
    expect(onNavigate).not.toHaveBeenCalled();
    expect(next).toHaveFocus();
  });

  // FRAME-PER-CARD: a card's script lives as long as its page, and both cards may be loaded already.
  it("a card never gets the frame page of another, also when it was seen before", async () => {
    install();
    const [first = 0, second = 0] = IDS;
    let go: (id: number) => void = () => undefined;
    function Walk() {
      const [cardId, setCardId] = useState(first);
      go = setCardId;
      return (
        <CardDetail
          cardId={cardId}
          orderedIds={IDS}
          fsrs
          now={() => NOW}
          onNavigate={vi.fn()}
          onBack={vi.fn()}
        />
      );
    }
    const seen = new Set<Element>();
    const frame = async () => {
      await waitFor(() => {
        expect(document.querySelector("iframe")).not.toBeNull();
      });
      return document.querySelector("iframe");
    };
    renderThemed(
      <IpcQueryProvider client={createQueryClient()}>
        <Walk />
      </IpcQueryProvider>,
    );
    // Back to the first: both are loaded by then, so nothing takes the frame away in between.
    for (const id of [first, second, first]) {
      act(() => {
        go(id);
      });
      const page = await frame();
      expect(page && seen.has(page)).toBe(false);
      if (page) seen.add(page);
    }
  });

  it("Left and Right arrow keys walk it too", async () => {
    install();
    const user = userEvent.setup();
    const { onNavigate } = renderDetail();
    await screen.findByTitle("Card, question");
    screen.getByRole("button", { name: "Show Answer" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(onNavigate).toHaveBeenLastCalledWith(12);
    await user.keyboard("{ArrowLeft}");
    expect(onNavigate).toHaveBeenLastCalledWith(10);
  });

  it("mirrors the arrows in a right-to-left layout", async () => {
    install();
    const user = userEvent.setup();
    const { onNavigate } = renderDetail({}, "rtl");
    await screen.findByTitle("Card, question");
    screen.getByRole("button", { name: "Show Answer" }).focus();
    await user.keyboard("{ArrowLeft}");
    expect(onNavigate).toHaveBeenLastCalledWith(12);
    await user.keyboard("{ArrowRight}");
    expect(onNavigate).toHaveBeenLastCalledWith(10);
  });

  it("does not hijack Shift+Arrow", async () => {
    install();
    const user = userEvent.setup();
    const { onNavigate } = renderDetail();
    await screen.findByTitle("Card, question");
    screen.getByRole("button", { name: "Show Answer" }).focus();
    await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it("a card that is not in the list has no position and no neighbours", async () => {
    install();
    renderDetail({ cardId: 99 });
    await screen.findByTitle("Card, question");
    expect(screen.queryByText(/Card \d+ of/)).toBeNull();
    expect(screen.getByRole("button", { name: "Next Card" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });
});

describe("Card Detail: Full card info and states", () => {
  it("Full card info hands over the card id", async () => {
    install();
    const user = userEvent.setup();
    const { onOpenCardInfo } = renderDetail();
    await user.click(await screen.findByRole("link", { name: "Full card info" }));
    expect(onOpenCardInfo).toHaveBeenCalledWith(11);
  });

  it("shows a labelled loading state", () => {
    mockCommands({
      statsCardInsights: () => new Promise<never>(() => undefined),
      renderCard: () => new Promise<never>(() => undefined),
    });
    renderDetail();
    expect(screen.getByRole("status", { name: "Loading card…" })).toBeInTheDocument();
  });

  it("says the card no longer exists, with a working Back", async () => {
    install({
      insights: () => fail("NotFound", "card 11 not found"),
      render: () => fail("NotFound", "card 11 not found"),
    });
    const user = userEvent.setup();
    const { onBack } = renderDetail();
    expect(await screen.findByText("This card no longer exists.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("shows a plain sentence, Details and a Try again that recovers", async () => {
    let failing = true;
    install({
      insights: (id) => {
        if (failing) return fail("Db", "database is locked");
        return insights({ cardId: id });
      },
    });
    const user = userEvent.setup();
    renderDetail();
    expect(await screen.findByText(errorSentence("Db"))).toBeInTheDocument();
    expect(screen.getByText("Details")).toBeInTheDocument();
    failing = false;
    await user.click(screen.getByRole("button", { name: "Try Again" }));
    expect(await screen.findByRole("group", { name: "Card statistics" })).toBeInTheDocument();
  });
});

describe("Card Detail inside Insights", () => {
  const MAP: DeckMap = {
    deckId: SAMPLE_DECK_ID,
    cardIds: [10, 11, 12, 13],
    right: [5, 0, 9, 1],
    wrong: [5, 0, 1, 3],
    lastResult: ["wrong", "none", "right", "wrong"],
    state: ["active", "active", "active", "active"],
    dueDay: [3, 1, 0, 2],
  };

  function installAll() {
    install(
      {},
      {
        statsInsightsTree: ({ period }) => ({ ...sampleInsightsTree(period), fsrsEnabled: true }),
        statsInsightsDeck: ({ period, includeStreak }) => sampleDeckInsights(period, includeStreak),
        statsTroubleSpots: () => sampleTroubleSpots(),
        statsDeckMap: () => MAP,
      },
    );
  }

  it("opens a card from the map, walks it, and Back restores the map and its focus", async () => {
    installAll();
    const onOpenCardInfo = vi.fn();
    const user = userEvent.setup();
    renderThemed(
      <IpcQueryProvider client={createQueryClient()}>
        <InsightsScreen onOpenCardInfo={onOpenCardInfo} />
      </IpcQueryProvider>,
    );
    await user.click(await screen.findByRole("button", { name: "Expand Languages" }));
    await user.click(screen.getByRole("button", { name: "Open Insights for Spanish" }));
    await screen.findByRole("grid", { name: "Card map" });

    // Sort by Most wrong and filter, so Back has something to restore.
    await user.click(screen.getByRole("radio", { name: "Most wrong" }));
    await user.click(screen.getByRole("button", { name: "Hide inactive" }));
    const tiles = screen.getAllByRole("gridcell");
    expect(tiles.length).toBe(4);
    tiles[0]?.focus();
    await user.keyboard("{ArrowRight}");
    const second = document.activeElement;
    expect(second).toBe(screen.getAllByRole("gridcell")[1]);
    await user.keyboard("{Enter}");

    await screen.findByTitle("Card, question");
    expect(screen.queryByRole("grid", { name: "Card map" })).toBeNull();
    // The shell shows no title of its own in the card view: Card Detail's is the one h1.
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([
      "Card",
    ]);
    expect(screen.getByText(/^Card \d of 4$/)).toHaveTextContent("Card 2 of 4");
    await user.click(screen.getByRole("button", { name: "Next Card" }));
    expect(screen.getByText(/^Card \d of 4$/)).toHaveTextContent("Card 3 of 4");
    await user.click(screen.getByRole("link", { name: "Full card info" }));
    expect(onOpenCardInfo).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("grid", { name: "Card map" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Most wrong" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Hide inactive" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(second).toHaveFocus();
    // And one more Back returns to the Dashboard.
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("treegrid")).toBeInTheDocument();
  });

  it("a held Enter stays on the level it opened, and the arrows walk the cards at once (P15.04f)", async () => {
    installAll();
    const user = userEvent.setup();
    renderThemed(
      <IpcQueryProvider client={createQueryClient()}>
        <InsightsScreen />
      </IpcQueryProvider>,
    );
    await user.click(await screen.findByRole("button", { name: "Expand Languages" }));
    screen.getByRole("button", { name: "Open Insights for Spanish" }).focus();
    await user.keyboard("{Enter>4/}");
    expect(screen.getByRole("heading", { level: 1, name: "Spanish" })).toHaveFocus();
    await screen.findByRole("grid", { name: "Card map" });

    screen.getAllByRole("gridcell")[0]?.focus();
    await user.keyboard("{Enter>4/}");
    expect(screen.getByRole("heading", { level: 1, name: "Card" })).toHaveFocus();
    expect(screen.getByText(/^Card \d of 4$/)).toHaveTextContent("Card 1 of 4");
    await user.keyboard("{ArrowRight}");
    expect(screen.getByText(/^Card \d of 4$/)).toHaveTextContent("Card 2 of 4");
  });
});

/** Type tokens retired by the new look (DESIGN_SYSTEM §2.2 "Old tokens") and the resting shadow. */
const OLD_LOOK =
  /(^|\s)(text-(footnote|subheadline|callout|headline|body|title-[123]|large-title|numeral-xl)|shadow-raised)(\s|$)/;
const oldLookIn = (root: Element) =>
  [root, ...root.querySelectorAll("*")]
    .map((el) => el.getAttribute("class") ?? "")
    .filter((c) => OLD_LOOK.test(c));
/** An outlined or filled box: a border on every side, or the old inner fill (§2.3: hairlines, not boxes). */
const BOX = /(^|\s)(border|bg-fill-3|shadow-[\w-]+)(\s|$)/;

describe("Card Detail in the new look (AW-READ-a5, DESIGN_SYSTEM §2.2, §2.3, §3 Tile, §5.8a)", () => {
  async function loaded() {
    install();
    const user = userEvent.setup();
    const view = renderDetail();
    await screen.findByRole("heading", { name: "How well you know it" });
    await user.click(screen.getByRole("button", { name: "Technical details" }));
    await screen.findByText("Difficulty (FSRS)");
    return view;
  }

  it("the tally counts are display numerals, tabular, in the label colour", async () => {
    await loaded();
    const group = screen.getByRole("group", { name: "Card statistics" });
    for (const n of ["12", "3"]) {
      expect(within(group).getByText(n)).toHaveClass("text-display", "tabular-nums", "text-label");
    }
  });

  it("the card sits on a flat tile, and its HTML stays in the frame", async () => {
    const { container } = await loaded();
    const tile = screen.getByTitle("Card, question").closest("[data-tile]");
    expect(tile).not.toBeNull();
    expect(tile?.className).not.toMatch(BOX);
    expect(container.innerHTML).not.toContain(SECRET);
  });

  it("the statistics sit on a flat tile, grouped by hairlines; no tile inside a tile", async () => {
    const { container } = await loaded();
    const tile = screen.getByRole("group", { name: "Card statistics" }).closest("[data-tile]");
    expect(tile).not.toBeNull();
    expect(tile?.className).not.toMatch(BOX);
    const memory = screen.getByRole("heading", { name: "How well you know it" }).closest("section");
    expect(memory?.className).not.toMatch(BOX);
    expect(container.querySelector("[data-tile] [data-tile]")).toBeNull();
    for (const el of container.querySelectorAll("[data-tile] *")) {
      expect(el.getAttribute("class") ?? "").not.toMatch(BOX);
    }
  });

  it("no old type token anywhere in the loaded view", async () => {
    const { container } = await loaded();
    expect(oldLookIn(container)).toEqual([]);
  });

  it("terms are ui label-2, values reading; the memory heading is a tile title", async () => {
    await loaded();
    const group = screen.getByRole("group", { name: "Card statistics" });
    const term = within(group).getByText("Last reviewed");
    expect(term).toHaveClass("text-ui", "text-label-2");
    expect(term.nextElementSibling).toHaveClass("text-reading");
    expect(screen.getByRole("heading", { name: "How well you know it" })).toHaveClass(
      "text-tile-title",
      "text-label",
    );
  });

  it("the title keeps its level and is the screen title; position and link are ui", async () => {
    await loaded();
    expect(screen.getByRole("heading", { level: 1, name: "Card" })).toHaveClass(
      "text-screen-title",
      "text-label",
    );
    expect(screen.getByRole("heading", { level: 2, name: "How well you know it" })).toBeVisible();
    expect(screen.getByText("Card 2 of 3")).toHaveClass("text-ui", "text-label-2");
    expect(screen.getByRole("link", { name: "Full card info" })).toHaveClass("text-ui");
  });

  it("a nested heading level moves the whole outline down by one", async () => {
    install();
    renderDetail({ headingLevel: 2 });
    expect(await screen.findByRole("heading", { level: 2, name: "Card" })).toHaveClass(
      "text-screen-title",
    );
    expect(
      await screen.findByRole("heading", { level: 3, name: "How well you know it" }),
    ).toBeInTheDocument();
  });

  it("lines up with the shell's px-8 inset, tiles 12 px apart", async () => {
    const { container } = await loaded();
    const column = container.querySelector("[data-card-detail] > div");
    expect(column).toHaveClass("px-8", "gap-3");
    expect(column).not.toHaveClass("mx-auto");
  });
});
