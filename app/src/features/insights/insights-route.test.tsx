import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { type DeckMap, mockCommands, type OpChanges } from "../../ipc/bindings";
import {
  deckInsightsFor,
  sampleInsightsTree,
  sampleTroubleSpots,
  SAMPLE_DECK_ID,
} from "../../ipc/mock/scenarios/stats";
import { applyChanges, createQueryClient, IpcQueryProvider } from "../../ipc/queries";
import { InsightsRoute } from "./InsightsRoute";

afterEach(() => {
  clearMocks();
});

const CONFIG_CHANGED: OpChanges = {
  cards: false,
  notes: false,
  decks: false,
  tags: false,
  notetypes: false,
  config: true,
  deckConfig: false,
  studyQueues: false,
  browserTable: false,
  noteText: false,
  mtime: false,
};

const MAP: DeckMap = {
  deckId: SAMPLE_DECK_ID,
  cardIds: [10, 11],
  right: [3, 0],
  wrong: [1, 0],
  lastResult: ["right", "none"],
  state: ["active", "active"],
  dueDay: [1, 2_147_483_647],
};

/** The Insights screen as the frame mounts it, with a settings store the test can change. */
function setup() {
  const config = new Map<string, unknown>();
  const client = createQueryClient();
  mockCommands({
    configGetJson: ({ key }) => (config.get(key) ?? null) as never,
    statsInsightsTree: ({ period }) => sampleInsightsTree(period),
    statsInsightsDeck: ({ period, includeStreak }) => {
      const node = sampleInsightsTree(period).nodes.find((n) => n.deckId === SAMPLE_DECK_ID);
      if (!node) throw new Error("sample deck missing");
      return deckInsightsFor(node, period, includeStreak);
    },
    statsTroubleSpots: () => sampleTroubleSpots(),
    statsDeckMap: () => MAP,
    statsCardInsights: ({ cardId }) => ({
      cardId,
      right: 3,
      wrong: 1,
      lastResult: "right",
      lastAnsweredMs: Date.now() - 86_400_000,
      rightStreak: 2,
      lapses: 1,
      avgMs: 6200,
    }),
    statsCard: ({ cardId }) => ({ cardId }) as never,
    renderCard: () => ({
      questionHtml: "<p>q</p>",
      answerHtml: "<p>a</p>",
      css: "",
      questionAvTags: [],
      answerAvTags: [],
      notetypeKind: "normal",
      ord: 0,
      templateName: "Card 1",
      latexMissing: false,
    }),
  });
  renderThemed(
    <IpcQueryProvider client={client}>
      <InsightsRoute />
    </IpcQueryProvider>,
  );
  /** What Settings does: save, then the query cache hears about the change. */
  const change = async (key: string, value: unknown) => {
    config.set(key, value);
    await act(async () => {
      await applyChanges(client, CONFIG_CHANGED);
    });
  };
  const user = userEvent.setup();
  const openDeck = async () => {
    await user.click(await screen.findByRole("button", { name: "Expand Languages" }));
    await user.click(screen.getByRole("button", { name: "Open Insights for Spanish" }));
    await screen.findByRole("grid", { name: "Card map" });
  };
  return { change, openDeck, user };
}

describe("Insights screen follows the Insights settings, with no reload", () => {
  it("map colours: the legend changes when the setting does", async () => {
    const { change, openDeck } = setup();
    await openDeck();
    expect(screen.getByRole("radio", { name: "Last answer" })).toBeChecked();
    await change("insights.mapTheme", "ratio");
    expect(await screen.findByText("Mostly right")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Ratio" })).toBeChecked();
  });

  it("deck streak: the streak line appears and disappears", async () => {
    const { change, openDeck } = setup();
    await openDeck();
    await screen.findByRole("group", { name: "Active days" });
    expect(screen.queryByText(/Current streak/)).not.toBeInTheDocument();
    await change("insights.showDeckStreak", true);
    expect(await screen.findByText(/Current streak/)).toBeInTheDocument();
    await change("insights.showDeckStreak", false);
    await screen.findByRole("group", { name: "Active days" });
    expect(screen.queryByText(/Current streak/)).not.toBeInTheDocument();
  });

  it("card statistics: rows follow the saved list on Card Detail", async () => {
    const { change, openDeck, user } = setup();
    await openDeck();
    const [first] = await screen.findAllByRole("gridcell");
    if (!first) throw new Error("no tiles");
    await user.click(first);
    const group = await screen.findByRole("group", { name: "Card statistics" });
    expect(within(group).queryByText("Average time")).not.toBeInTheDocument();
    await change("insights.cardStatRows", [
      { id: "avgTime", visible: true },
      { id: "lapses", visible: false },
    ]);
    expect(await within(group).findByText("Average time")).toBeInTheDocument();
    expect(within(group).queryByText("Times forgotten")).not.toBeInTheDocument();
  });
});
