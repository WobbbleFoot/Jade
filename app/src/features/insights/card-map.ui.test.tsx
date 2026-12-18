import { clearMocks } from "@tauri-apps/api/mocks";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderThemed } from "../../design/testing";
import { errorSentence } from "../../i18n/errors";
import { type DeckMap, mockCommands } from "../../ipc/bindings";
import { fail } from "../../ipc/mock/base";
import {
  sampleDeckInsights,
  sampleTroubleSpots,
  SAMPLE_DECK_ID,
  WORST_CASE_DECK_ID,
  worstCaseDeckMap,
} from "../../ipc/mock/scenarios/stats";
import { createQueryClient, IpcQueryProvider } from "../../ipc/queries";
import { CardMap, type CardMapProps } from "./CardMap";
import { DeckScreen } from "./DeckScreen";

afterEach(() => {
  clearMocks();
});

const NEW = 2_147_483_647;
/** id, right, wrong, last, state, dueDay (same rows as card-map.test.ts). */
const ROWS = [
  [10, 5, 5, "wrong", "active", 3],
  [11, 0, 0, "none", "active", NEW],
  [12, 9, 1, "right", "suspended", -2],
  [13, 1, 3, "wrong", "buried", 3],
  [14, 0, 0, "none", "active", NEW],
  [15, 2, 2, "right", "active", 0],
  [16, 0, 4, "wrong", "active", 1],
] as const;
const SMALL: DeckMap = {
  deckId: 1,
  cardIds: ROWS.map((r) => r[0]),
  right: ROWS.map((r) => r[1]),
  wrong: ROWS.map((r) => r[2]),
  lastResult: ROWS.map((r) => r[3]),
  state: ROWS.map((r) => r[4]),
  dueDay: ROWS.map((r) => r[5]),
};

function install(map: DeckMap | (() => DeckMap) = SMALL) {
  const calls: number[] = [];
  mockCommands({
    statsDeckMap: ({ deckId }) => {
      calls.push(deckId);
      return typeof map === "function" ? map() : map;
    },
  });
  return calls;
}

function renderMap(props: Partial<CardMapProps> = {}) {
  const onOpenCard = vi.fn();
  const view = renderThemed(
    <IpcQueryProvider client={createQueryClient()}>
      <CardMap deckId={1} onOpenCard={onOpenCard} {...props} />
    </IpcQueryProvider>,
  );
  return { onOpenCard, ...view };
}

const cells = () => screen.getAllByRole("gridcell");
const cellAt = (index: number): HTMLElement => {
  const cell = cells()[index];
  if (!cell) throw new Error(`no tile at ${String(index)}`);
  return cell;
};
const chip = (name: string) => screen.getByRole("button", { name });

describe("Card Map: controls and grid", () => {
  it("shows the legend, three filter chips, sort, theme and the tiles", async () => {
    install();
    renderMap();
    expect(await screen.findByRole("grid", { name: "Card map" })).toBeInTheDocument();
    const legend = screen.getByRole("list", { name: "Legend" });
    expect(
      within(legend)
        .getAllByRole("listitem")
        .map((i) => i.textContent),
    ).toEqual(["Right last time", "Wrong last time", "Not answered", "Suspended or buried"]);
    for (const name of ["Wrong only", "Never answered", "Hide inactive"]) {
      expect(chip(name)).toHaveAttribute("aria-pressed", "false");
    }
    const sort = screen.getByRole("radiogroup", { name: "Sort by" });
    expect(
      within(sort)
        .getAllByRole("radio")
        .map((r) => r.getAttribute("aria-label") ?? r.textContent),
    ).toEqual(expect.arrayContaining(["Added", "Due", "Most wrong"]));
    expect(screen.getByRole("radio", { name: "Added" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Last answer" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Ratio" })).not.toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent("7 of 7 cards");
    expect(cells()).toHaveLength(7);
  });

  it("names each tile with its state, counts and inactivity; no iframe, no card HTML", async () => {
    install();
    const { container } = renderMap();
    await screen.findByRole("grid", { name: "Card map" });
    expect(cells().map((c) => c.getAttribute("aria-label"))).toEqual([
      "Wrong last time, right 5, wrong 5",
      "Not answered, right 0, wrong 0",
      "Right last time, right 9, wrong 1, suspended",
      "Wrong last time, right 1, wrong 3, buried",
      "Not answered, right 0, wrong 0",
      "Right last time, right 2, wrong 2",
      "Wrong last time, right 0, wrong 4",
    ]);
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("filters: each chip narrows the grid and the count; chips combine", async () => {
    install();
    const user = userEvent.setup();
    renderMap();
    await screen.findByRole("grid", { name: "Card map" });
    await user.click(chip("Wrong only"));
    expect(chip("Wrong only")).toHaveAttribute("aria-pressed", "true");
    expect(cells()).toHaveLength(3);
    expect(screen.getByRole("status")).toHaveTextContent("3 of 7 cards");
    await user.click(chip("Hide inactive"));
    expect(cells()).toHaveLength(2);
    await user.click(chip("Wrong only"));
    await user.click(chip("Hide inactive"));
    await user.click(chip("Never answered"));
    expect(cells()).toHaveLength(2);
  });

  it("says so plainly when the filters exclude every card, and recovers", async () => {
    install();
    const user = userEvent.setup();
    renderMap();
    await screen.findByRole("grid", { name: "Card map" });
    await user.click(chip("Wrong only"));
    await user.click(chip("Never answered"));
    expect(screen.getByText("No cards match these filters.")).toBeInTheDocument();
    expect(screen.queryByRole("grid")).toBeNull();
    await user.click(chip("Never answered"));
    expect(cells()).toHaveLength(3);
  });

  it("the theme control switches the legend; the mapTheme prop is the starting value", async () => {
    install();
    const user = userEvent.setup();
    renderMap({ mapTheme: "ratio" });
    await screen.findByRole("grid", { name: "Card map" });
    expect(screen.getByRole("radio", { name: "Ratio" })).toBeChecked();
    expect(screen.getByText("Mostly right")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Last answer" }));
    expect(screen.getByText("Right last time", { selector: "li" })).toBeInTheDocument();
    expect(screen.queryByText("Mostly right")).toBeNull();
  });
});

describe("Card Map: keyboard and opening", () => {
  it("is one tab stop; arrows, Home and End move; Enter opens with the ordered ids", async () => {
    install();
    const user = userEvent.setup();
    const { onOpenCard } = renderMap();
    await screen.findByRole("grid", { name: "Card map" });
    expect(cells().filter((c) => c.tabIndex === 0)).toHaveLength(1);

    await user.tab(); // chips come first
    await user.click(chip("Hide inactive"));
    const first = cells()[0];
    if (!first) throw new Error("no tiles");
    first.focus();
    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(document.activeElement).toBe(cells()[2]);
    await user.keyboard("{Enter}");
    // Hide inactive: 10, 11, 14, 15, 16 -> third is 14
    expect(onOpenCard).toHaveBeenCalledWith(14, [10, 11, 14, 15, 16]);

    await user.keyboard("{End}");
    expect(document.activeElement).toBe(cells()[4]);
    await user.keyboard("{Home}");
    expect(document.activeElement).toBe(cells()[0]);
    // One row only: PageDown and PageUp stay put.
    await user.keyboard("{PageDown}{PageUp}");
    expect(document.activeElement).toBe(cells()[0]);
  });

  it("opens with the current sort order, and on click", async () => {
    install();
    const user = userEvent.setup();
    const { onOpenCard } = renderMap();
    await screen.findByRole("grid", { name: "Card map" });
    await user.click(screen.getByRole("radio", { name: "Most wrong" }));
    expect(cells()[0]).toHaveAccessibleName("Wrong last time, right 0, wrong 4");
    await user.click(cellAt(1));
    expect(onOpenCard).toHaveBeenCalledWith(13, [16, 13, 10, 15, 12, 11, 14]);
    await user.click(screen.getByRole("radio", { name: "Due" }));
    await user.click(cellAt(0));
    expect(onOpenCard).toHaveBeenLastCalledWith(12, [12, 15, 16, 10, 13, 11, 14]);
  });
});

describe("Card Map: Show as table", () => {
  it("shows the same cards in the same order, and keeps filters and sort", async () => {
    install();
    const user = userEvent.setup();
    const { onOpenCard } = renderMap();
    await screen.findByRole("grid", { name: "Card map" });
    await user.click(chip("Hide inactive"));
    await user.click(screen.getByRole("radio", { name: "Most wrong" }));
    await user.click(screen.getByRole("switch", { name: "Show as table" }));

    const table = await screen.findByRole("grid", { name: "Card map as a table" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual(["Card ID", "State", "Right", "Wrong"]);
    const rows = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((r) =>
        within(r)
          .getAllByRole("gridcell")
          .map((c) => c.textContent),
      );
    expect(rows).toEqual([
      ["16", "Wrong last time", "0", "4"],
      ["10", "Wrong last time", "5", "5"],
      ["15", "Right last time", "2", "2"],
      ["11", "Not answered", "0", "0"],
      ["14", "Not answered", "0", "0"],
    ]);
    expect(chip("Hide inactive")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("radio", { name: "Most wrong" })).toBeChecked();
    expect(screen.queryByRole("grid", { name: "Card map" })).toBeNull();

    await user.dblClick(within(table).getByText("10"));
    expect(onOpenCard).toHaveBeenCalledWith(10, [16, 10, 15, 11, 14]);

    await user.click(screen.getByRole("switch", { name: "Show as table" }));
    expect(await screen.findByRole("grid", { name: "Card map" })).toBeInTheDocument();
    expect(chip("Hide inactive")).toHaveAttribute("aria-pressed", "true");
  });

  it("names the inactive state in the table", async () => {
    install();
    const user = userEvent.setup();
    renderMap();
    await screen.findByRole("grid", { name: "Card map" });
    await user.click(screen.getByRole("switch", { name: "Show as table" }));
    const table = await screen.findByRole("grid", { name: "Card map as a table" });
    expect(within(table).getByText("Right last time, suspended")).toBeInTheDocument();
    expect(within(table).getByText("Wrong last time, buried")).toBeInTheDocument();
  });
});

describe("Card Map: states", () => {
  it("loading shows a labelled placeholder", () => {
    mockCommands({ statsDeckMap: () => new Promise<never>(() => undefined) });
    renderMap();
    expect(screen.getByRole("status", { name: "Loading the card map…" })).toHaveAttribute(
      "aria-busy",
      "true",
    );
  });

  it("an empty deck says so", async () => {
    install({ ...SMALL, cardIds: [], right: [], wrong: [], lastResult: [], state: [], dueDay: [] });
    renderMap();
    expect(await screen.findByText("This deck has no cards.")).toBeInTheDocument();
  });

  it("an error shows the plain sentence, Details, and Try again loads the map", async () => {
    let attempt = 0;
    mockCommands({
      statsDeckMap: () => {
        attempt += 1;
        if (attempt === 1) return fail("Db", "database is locked");
        return SMALL;
      },
    });
    const user = userEvent.setup();
    renderMap();
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(errorSentence("Db"))).toBeInTheDocument();
    expect(within(alert).getByText("Details")).toBeInTheDocument();
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    await waitFor(() => {
      expect(screen.getByRole("grid", { name: "Card map" })).toBeInTheDocument();
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("the grid is as tall as its rows up to a maximum, then scrolls (never a fixed box)", async () => {
    install();
    renderMap();
    const grid = await screen.findByRole("grid", { name: "Card map" });
    expect(grid).toHaveClass("max-h-96");
    expect(grid).not.toHaveClass("h-96");
  });

  it("50,000 cards: only a window of tiles is in the DOM", async () => {
    const calls = install(() => worstCaseDeckMap());
    const user = userEvent.setup();
    renderMap({ deckId: WORST_CASE_DECK_ID });
    await screen.findByRole("grid", { name: "Card map" });
    expect(calls).toEqual([WORST_CASE_DECK_ID]);
    expect(screen.getByRole("status")).toHaveTextContent("50,000 of 50,000 cards");
    expect(cells().length).toBeGreaterThan(0);
    expect(cells().length).toBeLessThan(400);
    // PageDown moves a page of rows down in a big deck; the grid keeps one tab stop.
    cellAt(0).focus();
    await user.keyboard("{PageDown}");
    const grid = screen.getByRole("grid", { name: "Card map" });
    const stops = [grid, ...cells()].filter((el) => el.tabIndex === 0);
    expect(stops).toHaveLength(1);
    expect(stops[0]).not.toBe(cells()[0]);
    await user.click(screen.getByRole("switch", { name: "Show as table" }));
    const table = await screen.findByRole("grid", { name: "Card map as a table" });
    expect(within(table).getAllByRole("row").length).toBeLessThan(100);
    expect(table).toHaveAttribute("aria-rowcount", "50001");
  });
});

describe("Card Map on the Deck screen", () => {
  it("sits below Trouble spots and passes onOpenCard through", async () => {
    install();
    mockCommands({
      statsDeckMap: () => SMALL,
      statsInsightsDeck: ({ period, includeStreak }) => sampleDeckInsights(period, includeStreak),
      statsTroubleSpots: () => sampleTroubleSpots(),
    });
    const onOpenCard = vi.fn();
    renderThemed(
      <IpcQueryProvider client={createQueryClient()}>
        <DeckScreen
          deckId={SAMPLE_DECK_ID}
          period="week"
          onOpenBrowser={() => undefined}
          onOpenCharts={() => undefined}
          onOpenCard={onOpenCard}
        />
      </IpcQueryProvider>,
    );
    const trouble = await screen.findByRole("heading", { name: "Trouble spots" });
    const map = await screen.findByRole("heading", { name: "Card map" });
    expect(trouble.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const user = userEvent.setup();
    await screen.findByRole("grid", { name: "Card map" });
    await user.click(cellAt(0));
    expect(onOpenCard).toHaveBeenCalledWith(10, [10, 11, 12, 13, 14, 15, 16]);
  });
});

/** Type tokens retired by the new look (DESIGN_SYSTEM §2.2 "Old tokens") and the resting shadow. */
const OLD_LOOK =
  /(^|\s)(text-(footnote|subheadline|callout|headline|body|title-[123]|large-title|numeral-xl)|shadow-raised)(\s|$)/;
const oldLookIn = (root: Element) =>
  [root, ...root.querySelectorAll("*")]
    .map((el) => el.getAttribute("class") ?? "")
    .filter((c) => OLD_LOOK.test(c));
/** An outlined box: a border on every side, or the old grouped-row fill (§2.3: hairlines, not boxes). */
const BOX = /(^|\s)(border|border-separator|bg-grouped-row)(\s|$)/;

describe("Card Map in the new look (AW-READ-a4, DESIGN_SYSTEM §2.2, §2.3, §3 Tile, §5.8a)", () => {
  const sectionOf = () => {
    const section = screen.getByRole("heading", { name: "Card map" }).closest("section");
    if (!section) throw new Error("no card map section");
    return section;
  };

  it("the section is one flat tile with no tile inside it", async () => {
    install();
    renderMap();
    await screen.findByRole("grid", { name: "Card map" });
    const section = sectionOf();
    expect(section).toHaveAttribute("data-tile");
    expect(section.className).not.toMatch(/(^|\s)shadow-/);
    expect(section.querySelector("[data-tile]")).toBeNull();
    expect(section.className).not.toMatch(BOX);
  });

  it("the title is a tile title; counts, labels and the legend are ui", async () => {
    install();
    renderMap();
    await screen.findByRole("grid", { name: "Card map" });
    expect(screen.getByRole("heading", { name: "Card map" })).toHaveClass("text-tile-title");
    expect(screen.getByRole("status")).toHaveClass("text-ui");
    for (const item of within(screen.getByRole("list", { name: "Legend" })).getAllByRole(
      "listitem",
    )) {
      expect(item).toHaveClass("text-ui");
    }
  });

  it("map view: no old type token and no outlined box around the grid", async () => {
    install();
    renderMap();
    const grid = await screen.findByRole("grid", { name: "Card map" });
    expect(oldLookIn(sectionOf())).toEqual([]);
    expect(grid.className).not.toMatch(BOX);
  });

  it("table view: no old type token, no box; the header row is ui semibold label-2", async () => {
    install();
    const user = userEvent.setup();
    renderMap();
    await screen.findByRole("grid", { name: "Card map" });
    await user.click(screen.getByRole("switch", { name: "Show as table" }));
    const table = await screen.findByRole("grid", { name: "Card map as a table" });
    expect(oldLookIn(sectionOf())).toEqual([]);
    expect(table.className).not.toMatch(BOX);
    const header = within(table).getAllByRole("row")[0];
    expect(header).toHaveClass("text-ui", "font-semibold", "text-label-2");
  });

  it("filter chips are flat pills with ui labels and no outline at rest", async () => {
    install();
    renderMap();
    await screen.findByRole("grid", { name: "Card map" });
    for (const name of ["Wrong only", "Never answered", "Hide inactive"]) {
      const c = chip(name);
      expect(c).toHaveClass("rounded-full", "text-ui");
      expect(c.className).not.toMatch(/(^|\s)shadow-/);
      expect(c.className).not.toMatch(BOX);
    }
  });
});

describe("Card Map: inactive tiles are hatched (P18.09)", () => {
  it("suspended and buried tiles carry the hatch overlay (token insights-hatch); active ones do not", async () => {
    install();
    renderMap();
    await screen.findByRole("grid", { name: "Card map" });
    const hatched = (el: HTMLElement) => el.querySelector("[data-part=hatch]");
    // Rows 12 (suspended) and 13 (buried) are inactive; the rest are active.
    for (const [i, row] of ROWS.entries()) {
      const cell = cellAt(i);
      if (row[4] === "active") {
        expect(hatched(cell), `card ${String(row[0])}`).toBeNull();
        expect(cell).not.toHaveAttribute("data-inactive");
      } else {
        expect(hatched(cell), `card ${String(row[0])}`).toHaveClass("insights-hatch");
        expect(cell).toHaveAttribute("data-inactive", row[4]);
      }
    }
  });
});
