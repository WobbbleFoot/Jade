import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { errorSentence } from "../../i18n/errors";
import {
  type DeckInsights,
  type InsightsPeriod,
  mockCommands,
  type OpChanges,
  type TroubleSpots,
} from "../../ipc/bindings";
import {
  deckInsightsFor,
  emptyDeckInsights,
  emptyTroubleSpots,
  SAMPLE_DECK_ID,
  sampleInsightsTree,
  sampleTroubleSpots,
  worstCaseDeckInsights,
  worstCaseTroubleSpots,
} from "../../ipc/mock/scenarios/stats";
import { fail } from "../../ipc/mock/base";
import { applyChanges, createQueryClient, IpcQueryProvider } from "../../ipc/queries";
import { DeckScreen } from "./DeckScreen";
import { InsightsScreen } from "./InsightsScreen";
import { STRINGS } from "./strings";

const NO_CHANGES: OpChanges = {
  cards: false,
  notes: false,
  decks: false,
  tags: false,
  notetypes: false,
  config: false,
  deckConfig: false,
  studyQueues: false,
  browserTable: false,
  noteText: false,
  mtime: false,
};

afterEach(() => {
  clearMocks();
});

interface Calls {
  deck: [number, InsightsPeriod, boolean][];
  trouble: number[];
}

function install(
  opts: {
    deck?: (period: InsightsPeriod, streak: boolean) => DeckInsights;
    trouble?: () => TroubleSpots;
    fsrs?: boolean;
  } = {},
): Calls {
  const calls: Calls = { deck: [], trouble: [] };
  mockCommands({
    statsInsightsTree: ({ period }) => ({
      ...sampleInsightsTree(period),
      fsrsEnabled: opts.fsrs === true,
      masteryMethod: opts.fsrs === true ? "fsrs" : "maturity",
    }),
    statsInsightsDeck: ({ deckId, period, includeStreak }) => {
      calls.deck.push([deckId, period, includeStreak]);
      return opts.deck?.(period, includeStreak) ?? deckInsightsFor(sample(period), period);
    },
    statsTroubleSpots: ({ deckId }) => {
      calls.trouble.push(deckId);
      return opts.trouble?.() ?? sampleTroubleSpots();
    },
  });
  return calls;
}

const sample = (period: InsightsPeriod) => {
  const node = sampleInsightsTree(period).nodes.find((n) => n.deckId === SAMPLE_DECK_ID);
  if (!node) throw new Error("sample deck missing");
  return node;
};

function renderDeck(props: Partial<React.ComponentProps<typeof DeckScreen>> = {}) {
  const client = createQueryClient();
  const onOpenBrowser = vi.fn();
  const onOpenCharts = vi.fn();
  const view = renderThemed(
    <IpcQueryProvider client={client}>
      <DeckScreen
        deckId={SAMPLE_DECK_ID}
        period="week"
        onOpenBrowser={onOpenBrowser}
        onOpenCharts={onOpenCharts}
        {...props}
      />
    </IpcQueryProvider>,
  );
  return { client, onOpenBrowser, onOpenCharts, ...view };
}

const tile = (name: string) => screen.getByRole("group", { name });

describe("Insights Deck screen: header", () => {
  it("shows the full deck path, the period control and the two links", async () => {
    install();
    const onOpenBrowser = vi.fn();
    const onOpenCharts = vi.fn();
    const client = createQueryClient();
    renderThemed(
      <IpcQueryProvider client={client}>
        <InsightsScreen onOpenBrowser={onOpenBrowser} onOpenCharts={onOpenCharts} />
      </IpcQueryProvider>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Expand Languages" }));
    await user.click(screen.getByRole("button", { name: "Open Insights for Spanish" }));

    const path = await screen.findByRole("list", { name: "Deck path" });
    expect(
      within(path)
        .getAllByRole("listitem", { hidden: false })
        .map((i) => i.textContent),
    ).toEqual(["Languages", "Spanish"]);
    expect(within(path).getByText("Spanish")).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("heading", { level: 1, name: "Spanish" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "This week" })).toBeChecked();

    await user.click(screen.getByRole("link", { name: "Detailed charts" }));
    expect(onOpenCharts).toHaveBeenCalledWith(SAMPLE_DECK_ID);
    await user.click(screen.getByRole("link", { name: "Open in Browser" }));
    expect(onOpenBrowser).toHaveBeenCalledWith('deck:"Languages::Spanish"');
  });

  it("changing the period reloads the deck, and the Dashboard shows it after Back", async () => {
    const calls = install();
    renderThemed(
      <IpcQueryProvider client={createQueryClient()}>
        <InsightsScreen />
      </IpcQueryProvider>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Open Insights for Languages" }));
    await screen.findByRole("group", { name: "How often you remember" });
    await user.click(screen.getByRole("radio", { name: "This month" }));
    await waitFor(() => {
      expect(calls.deck.map((c) => c[1])).toContain("month");
    });
    await screen.findByRole("group", { name: "How often you remember" });
    await user.click(screen.getByRole("button", { name: "Back" }));
    await screen.findByRole("treegrid");
    expect(screen.getByRole("radio", { name: "This month" })).toBeChecked();
  });
});

describe("Insights Deck screen: tiles", () => {
  it("shows one tile per KPI in plan order", async () => {
    install();
    renderDeck();
    await screen.findByRole("group", { name: "How often you remember" });
    const names = screen
      .getAllByRole("group")
      .map((g) => g.getAttribute("aria-labelledby"))
      .map((id) => (id === null ? "" : (document.getElementById(id)?.textContent ?? "")))
      .filter(Boolean);
    expect(names).toEqual([
      "How often you remember",
      "Well-known cards",
      "Workload",
      "Average time per card",
      "Time spent studying",
      "Active days",
    ]);
  });

  it("names the mastery tile after the method core reports", async () => {
    install({ fsrs: true });
    renderDeck({ masteryMethod: "fsrs" });
    expect(await screen.findByRole("group", { name: "Remembered now" })).toBeInTheDocument();
  });

  it("fills each tile with the fields the plan lists", async () => {
    install();
    const node = sample("week");
    renderDeck();
    const retention = await screen.findByRole("group", { name: "How often you remember" });
    const r = within(retention);
    expect(r.getByText(/^\d+%$/)).toBeInTheDocument();
    expect(r.getByText("Target 90%")).toBeInTheDocument();
    expect(r.getByText(/^(Above|Below) target$/)).toBeInTheDocument();
    expect(retention.querySelector("[data-verdict]")).not.toBeNull();
    expect(r.getByRole("img", { name: /How often you remember, last 7 days/ })).toBeInTheDocument();

    const workload = within(tile("Workload"));
    expect(workload.getByText(String(node.dueToday))).toBeInTheDocument();
    expect(
      workload.getByRole("img", { name: /^Next 7 days, one bar per day: / }),
    ).toBeInTheDocument();
    // The same words and number as the Dashboard's "Due today" cell.
    expect(workload.getByText(STRINGS.nextSeven(node.forecast7))).toBeInTheDocument();

    const speed = within(tile("Average time per card"));
    expect(speed.getByText(/^\d+\.\d s$/)).toBeInTheDocument();
    expect(speed.getByText(/^Median: /)).toBeInTheDocument();
    expect(speed.getByRole("img")).toBeInTheDocument();

    const time = within(tile("Time spent studying"));
    for (const label of ["Last 7 days", "Last 30 days", "All time"]) {
      expect(time.getByText(label)).toBeInTheDocument();
    }
    expect(time.getByRole("img")).toBeInTheDocument();

    const days = within(tile("Active days"));
    expect(days.getByText(/ of 7 days$/)).toBeInTheDocument();
    expect(days.getByText(/^Reviews per active day: \d+$/)).toBeInTheDocument();
    expect(days.getByRole("img")).toBeInTheDocument();
  });

  it("shows the streak only when showDeckStreak is true", async () => {
    install({ deck: (p, streak) => deckInsightsFor(sample(p), p, streak) });
    const off = renderDeck();
    await screen.findByRole("group", { name: "Active days" });
    expect(screen.queryByText(/Current streak/)).not.toBeInTheDocument();
    off.unmount();
    renderDeck({ showDeckStreak: true });
    expect(
      await screen.findByText(/Current streak: 12 days \(longest 31 days\)/),
    ).toBeInTheDocument();
  });

  it("shows No data, never 0 or NaN, for a missing figure", async () => {
    const base = sample("week");
    install({
      deck: (p) => ({
        ...deckInsightsFor(
          {
            ...base,
            mastery: null,
            avgSecs: null,
            retention: { ...base.retention, current: null, deltaPp: null, target: null },
          },
          p,
        ),
        medianSecs: null,
        reviewsPerActiveDay: null,
      }),
    });
    renderDeck();
    const retention = await screen.findByRole("group", { name: "How often you remember" });
    expect(within(retention).getByText("No data")).toBeInTheDocument();
    expect(within(retention).queryByText(/Target/)).not.toBeInTheDocument();
    expect(within(tile("Well-known cards")).getByText("No data")).toBeInTheDocument();
    expect(within(tile("Average time per card")).getByText("No data")).toBeInTheDocument();
    expect(within(tile("Average time per card")).getByText("Median: No data")).toBeInTheDocument();
    expect(
      within(tile("Active days")).getByText("Reviews per active day: No data"),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/NaN|undefined/);
  });
});

describe("Insights Deck screen: Workload estimate (A-P05.05)", () => {
  it.each([
    [null, null],
    [0.4, "< 1 min"],
    [12, "About 12 min"],
  ] as const)("estMinutesToday %s shows %s", async (minutes, text) => {
    const base = sample("week");
    install({ deck: (p) => deckInsightsFor({ ...base, estMinutesToday: minutes }, p) });
    renderDeck();
    const workload = within(await screen.findByRole("group", { name: "Workload" }));
    if (text === null) {
      expect(workload.queryByText(/min$/)).not.toBeInTheDocument();
      expect(workload.queryByText(/About/)).not.toBeInTheDocument();
    } else {
      expect(workload.getByText(text)).toBeInTheDocument();
    }
  });
});

describe("Insights Deck screen: Trouble spots", () => {
  it("lists three titled lists whose items open the Browser with their own search", async () => {
    install();
    const { onOpenBrowser } = renderDeck();
    const user = userEvent.setup();
    for (const title of ["Cards you keep forgetting", "Hardest cards", "Hardest tags"]) {
      expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
    }
    const first = sampleTroubleSpots().leeches[0];
    if (!first) throw new Error("fixture");
    await user.click(screen.getByRole("link", { name: first.label }));
    expect(onOpenBrowser).toHaveBeenCalledWith(first.search);
    await user.click(screen.getByRole("link", { name: "grammar::subjunctive" }));
    expect(onOpenBrowser).toHaveBeenLastCalledWith('tag:"grammar::subjunctive"');
    expect(screen.getByText("Wrong 62% · Forgotten 11 times")).toBeInTheDocument();
  });

  it("says Nothing here. Nice. for an empty list", async () => {
    install({
      trouble: () => ({ ...emptyTroubleSpots(), hardestCards: sampleTroubleSpots().hardestCards }),
    });
    renderDeck();
    await screen.findByRole("link", { name: "por vs para" });
    expect(screen.getAllByText("Nothing here. Nice.")).toHaveLength(2);
  });

  it("is keyboard reachable with a visible focus style", async () => {
    install();
    renderDeck();
    const user = userEvent.setup();
    await screen.findByRole("link", { name: "ser vs estar" });
    await user.tab();
    expect(screen.getByRole("link", { name: "Detailed charts" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("link", { name: "Open in Browser" })).toHaveFocus();
    expect(screen.getByRole("link", { name: "Open in Browser" }).className).toContain(
      "focus-visible:outline",
    );
  });
});

describe("Insights Deck screen: states", () => {
  it("loading: skeleton tiles in a busy status", () => {
    mockCommands({
      statsInsightsDeck: () => new Promise(() => undefined),
      statsTroubleSpots: () => new Promise(() => undefined),
    });
    renderDeck();
    expect(screen.getByRole("status", { name: "Loading this deck…" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
  });

  it("empty: This deck has no cards.", async () => {
    install({ deck: (p) => emptyDeckInsights(p) });
    renderDeck();
    expect(await screen.findByText("This deck has no cards.")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "How often you remember" })).not.toBeInTheDocument();
  });

  it("error: plain sentence, raw message in Details, and a Try again that works", async () => {
    let failing = true;
    mockCommands({
      statsInsightsDeck: ({ period }) => {
        if (failing) fail("Db", "SQLITE_BUSY");
        return deckInsightsFor(sample(period), period);
      },
      statsTroubleSpots: () => sampleTroubleSpots(),
    });
    renderDeck();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(errorSentence("Db"));
    expect(within(alert).getByText("Details")).toBeInTheDocument();
    expect(alert).toHaveTextContent("SQLITE_BUSY");
    failing = false;
    await userEvent.setup().click(screen.getByRole("button", { name: "Try Again" }));
    expect(
      await screen.findByRole("group", { name: "How often you remember" }),
    ).toBeInTheDocument();
  });

  it("worst case: long path, long tags, 0 and huge counts are all shown in full", async () => {
    install({
      deck: (p, streak) => worstCaseDeckInsights(p, streak),
      trouble: worstCaseTroubleSpots,
    });
    renderDeck({ deckId: 999_999, showDeckStreak: true });
    const path = await screen.findByRole("list", { name: "Deck path" });
    expect(within(path).getAllByRole("listitem")).toHaveLength(6);
    const workload = within(tile("Workload"));
    expect(workload.getByText("9,876,543")).toBeInTheDocument();
    expect(workload.getByText("1,234,567 overdue")).toBeInTheDocument();
    expect(within(tile("How often you remember")).getByText("0%")).toBeInTheDocument();
    expect(within(tile("Active days")).getByText("0 of 7 days")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/NaN|undefined/);
    // Long labels wrap rather than truncate: no ellipsis class on any link.
    for (const link of screen.getAllByRole("link"))
      expect(link.className).not.toContain("truncate");
  });
});

describe("Insights read hooks", () => {
  it("a card change refetches the deck and trouble spots", async () => {
    const calls = install();
    const { client } = renderDeck();
    await screen.findByRole("group", { name: "How often you remember" });
    await screen.findByRole("link", { name: "ser vs estar" });
    expect(calls.deck).toHaveLength(1);
    expect(calls.trouble).toHaveLength(1);
    await act(async () => {
      await applyChanges(client, { ...NO_CHANGES, cards: true });
    });
    await waitFor(() => {
      expect(calls.deck).toHaveLength(2);
      expect(calls.trouble).toHaveLength(2);
    });
  });
});

// The new look (DESIGN_SYSTEM §2.2, §2.3, §3, §5.8a; AW-READ-a3).
const OLD_TYPE =
  /(?:^|\s)(?:text-(?:footnote|subheadline|callout|headline|body|title-[123]|large-title|numeral-xl)|shadow-raised|border-separator)(?:\s|$)/;

/** Elements of the deck view, the Card Map's own section left out (another step restyles it). */
function deckViewElements(root: HTMLElement): Element[] {
  const map = screen.queryByRole("heading", { name: STRINGS.map.title })?.closest("section");
  return [root, ...root.querySelectorAll("*")].filter((el) => !map?.contains(el));
}

describe("Insights Deck screen: new look", () => {
  it("sets the leaf title as the screen title in the label colour", async () => {
    install();
    renderDeck();
    const h1 = await screen.findByRole("heading", { level: 1, name: "Spanish" });
    expect(h1).toHaveClass("text-screen-title", "text-label");
  });

  it("lines the content up with the shell inset, tiles 12 px apart", async () => {
    install();
    renderDeck();
    const h1 = await screen.findByRole("heading", { level: 1, name: "Spanish" });
    const column = h1.closest("header")?.parentElement;
    expect(column).toHaveClass("px-8", "gap-3");
    expect(column).not.toHaveClass("p-4");
  });

  it("KPI tiles are tiles: data-tile, the tile radius, no shadow", async () => {
    install();
    renderDeck();
    await screen.findByRole("group", { name: "How often you remember" });
    const tiles = screen.getAllByRole("group").filter((g) => g.hasAttribute("data-tile"));
    expect(tiles).toHaveLength(6);
    for (const t of tiles) {
      expect(t).toHaveClass("rounded-xl");
      expect(t.className).not.toMatch(/shadow/);
    }
  });

  it("loading: the skeleton tiles are tiles with the real tiles' radius and padding", () => {
    mockCommands({
      statsInsightsDeck: () => new Promise(() => undefined),
      statsTroubleSpots: () => new Promise(() => undefined),
    });
    renderDeck();
    const status = screen.getByRole("status", { name: "Loading this deck…" });
    const tiles = status.querySelectorAll("[data-tile]");
    expect(tiles).toHaveLength(6);
    for (const t of tiles) expect(t).toHaveClass("rounded-xl", "p-6");
  });

  it("Trouble spots is one tile, not an outlined box", async () => {
    install();
    renderDeck();
    const heading = await screen.findByRole("heading", { name: STRINGS.trouble.title });
    const panel = heading.closest("section");
    expect(panel).toHaveAttribute("data-tile");
    expect(panel?.className).not.toMatch(/(?:^|\s)border(?:-|\s|$)/);
  });

  it("no tile sits inside another tile", async () => {
    install();
    const { container } = renderDeck();
    await screen.findByRole("link", { name: "ser vs estar" });
    for (const t of container.querySelectorAll("[data-tile]")) {
      expect(t.parentElement?.closest("[data-tile]") ?? null).toBeNull();
    }
  });

  it("uses no old type token, raised shadow or outline in the deck view", async () => {
    install();
    const { container } = renderDeck();
    await screen.findByRole("link", { name: "ser vs estar" });
    const old = deckViewElements(container)
      .map((el) => el.getAttribute("class") ?? "")
      .filter((c) => OLD_TYPE.test(c));
    expect(old).toEqual([]);
  });
});

describe("Insights Deck screen: retention help text (INSIGHTS-RETENTION-TOOLTIP)", () => {
  it("the retention tile's help states the counted answers, not the old wording", async () => {
    install();
    renderDeck();
    const retention = await screen.findByRole("group", { name: "How often you remember" });
    const help = within(retention).getByRole("button", {
      name: /Answers inside a short learning step aren’t counted/,
    });
    expect(help.getAttribute("aria-label")).toBe(STRINGS.retentionHelp);
    expect(STRINGS.retentionHelp).not.toMatch(/Learning steps are excluded/);
  });
});

describe("Insights Deck screen: retention delta threshold (INSIGHTS-DELTA-THRESHOLD)", () => {
  it.each([
    [0.4, "same"],
    [0.5, "better"],
    [-0.4, "same"],
    [-0.5, "worse"],
  ])("retention change %d points is %s; Active days still counts one day", async (pp, verdict) => {
    install({
      deck: (period) => {
        const node = sample(period);
        return deckInsightsFor(
          {
            ...node,
            retention: { ...node.retention, deltaPp: pp },
            activeDays: 3,
            activeDaysPrevious: 2,
          },
          period,
        );
      },
    });
    renderDeck();
    const retention = await screen.findByRole("group", { name: "How often you remember" });
    expect(retention.querySelector("[data-verdict]")).toHaveAttribute("data-verdict", verdict);
    const days = tile("Active days");
    expect(days.querySelector("[data-verdict]")).toHaveAttribute("data-verdict", "better");
  });
});

describe("Insights Deck screen: low-sample retention (INSIGHTS-LOW-SAMPLE-DIM)", () => {
  const withReviews = (n: number | null) =>
    install({
      deck: (period) => {
        const node = sample(period);
        const retention =
          n === null
            ? { ...node.retention, current: null, deltaPp: null, reviewsCurrent: 0 }
            : { ...node.retention, reviewsCurrent: n };
        return deckInsightsFor({ ...node, retention }, period);
      },
    });

  it("19 reviews: the value is dimmed and says 'Based on 19 reviews.'", async () => {
    withReviews(19);
    renderDeck();
    const retention = await screen.findByRole("group", { name: "How often you remember" });
    const dimmed = retention.querySelector("[data-low-sample]");
    expect(dimmed).not.toBeNull();
    expect(dimmed).toHaveAccessibleDescription("Based on 19 reviews.");
  });

  it("20 reviews and no data: not dimmed", async () => {
    withReviews(20);
    const first = renderDeck();
    const retention = await screen.findByRole("group", { name: "How often you remember" });
    expect(retention.querySelector("[data-low-sample]")).toBeNull();
    first.unmount();
    withReviews(null);
    renderDeck();
    const empty = await screen.findByRole("group", { name: "How often you remember" });
    expect(within(empty).getByText("No data")).toBeInTheDocument();
    expect(empty.querySelector("[data-low-sample]")).toBeNull();
  });
});
