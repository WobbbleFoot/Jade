import { clearMocks } from "@tauri-apps/api/mocks";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { renderThemed } from "../../design/testing";
import { commands, type GraphsData, type MenuAction } from "../../ipc/bindings";
import { installMockIpc } from "../../ipc/mock/install";
import { createCommandBus } from "../../platform";
import { type StatsApi, StatsScreen } from "./StatsScreen";

const TODAY = () => new Date(2026, 10, 26);

/** Records the arguments of every stats_graphs call. */
function recording() {
  const calls: [string, number][] = [];
  const api: StatsApi = {
    statsGraphs: (search, days) => {
      calls.push([search, days]);
      return commands.statsGraphs(search, days);
    },
  };
  return { api, calls };
}

function setup(props: Partial<Parameters<typeof StatsScreen>[0]> = {}) {
  const bus = createCommandBus();
  const dispatched: MenuAction[] = [];
  bus.subscribe((c) => dispatched.push(c.action));
  renderThemed(
    <CommandBusContext.Provider value={bus}>
      <StatsScreen now={TODAY} locale="en" {...props} />
    </CommandBusContext.Provider>,
  );
  return { dispatched, user: userEvent.setup() };
}

const heading = (name: string) => screen.findByRole("heading", { level: 2, name });

beforeEach(() => {
  installMockIpc("?dataset=typical");
});
afterEach(() => {
  clearMocks();
});

describe("Statistics screen", () => {
  it("shows a card for every graph in GraphsData (FSRS)", async () => {
    setup();
    for (const name of [
      "Today",
      "Coming up",
      "Calendar",
      "Reviews",
      "Card counts",
      "Time between reviews",
      "Difficulty",
      "How long memories last",
      "Chance you remember it",
      "Time of day",
      "Answer buttons",
      "Added",
      "How often you remember",
    ])
      expect(await heading(name)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Ease" })).not.toBeInTheDocument();
  });

  it("says when a card or review lies beyond the days shown (SCREENS-HARDEN)", async () => {
    const far = (day: number): StatsApi => ({
      statsGraphs: async (...args) => {
        const r = await commands.statsGraphs(...args);
        if (r.status === "error") return r;
        const g = r.data;
        const [review] = g.reviews;
        if (!review) throw new Error("the mock has no reviews");
        return {
          ...r,
          data: {
            ...g,
            futureDue: [...g.futureDue, { day, count: 1 }],
            reviews: [{ ...review, day: -day }, ...g.reviews],
            added: [{ day: -day, count: 1 }, ...g.added],
          },
        };
      },
    });
    const notes = [
      "The last bar also counts cards due later.",
      "The first bar also counts older reviews.",
      "The first bar also counts cards added earlier.",
    ];
    setup({ api: far(1_000_000), defaultRange: "all" });
    await heading("Coming up");
    for (const note of notes) expect(screen.getByText(note)).toBeInTheDocument();
    cleanup();
    setup({ api: far(400), defaultRange: "all" });
    await heading("Coming up");
    for (const note of notes) expect(screen.queryByText(note)).not.toBeInTheDocument();
  });

  it("renders the Ease and Difficulty charts without duplicate React keys", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const api: StatsApi = {
        statsGraphs: async (s, d) => {
          const r = await commands.statsGraphs(s, d);
          if (r.status !== "ok") return r;
          const data: GraphsData = { ...r.data, fsrs: false, eases: [{ start: 130, count: 4 }] };
          return { status: "ok", data };
        },
      };
      setup({ api });
      expect(await heading("Ease")).toBeInTheDocument();
      const dup = errors.mock.calls.filter((c) => String(c[0]).includes("same key"));
      expect(dup).toEqual([]);
    } finally {
      errors.mockRestore();
    }
  });

  it("shows Difficulty with a plain-language subtitle under FSRS", async () => {
    setup();
    expect(await heading("Difficulty")).toBeInTheDocument();
    expect(screen.getByText("Cards further right are harder for you.")).toBeInTheDocument();
  });

  it("shows Ease instead of the FSRS graphs under SM-2", async () => {
    const api: StatsApi = {
      statsGraphs: async (s, d) => {
        const r = await commands.statsGraphs(s, d);
        if (r.status !== "ok") return r;
        const data: GraphsData = { ...r.data, fsrs: false, eases: [{ start: 130, count: 4 }] };
        return { status: "ok", data };
      },
    };
    setup({ api });
    expect(await heading("Ease")).toBeInTheDocument();
    expect(screen.getByText("Cards further right are easier for you.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Difficulty" })).not.toBeInTheDocument();
  });

  it("asks the backend for the chosen scope and period", { timeout: 30_000 }, async () => {
    const { api, calls } = recording();
    const { user } = setup({ api });
    await heading("Reviews");
    expect(calls.at(-1)).toEqual(["", 30]);
    await user.click(screen.getByRole("radio", { name: "1 Year" }));
    await waitFor(() => {
      expect(calls.at(-1)).toEqual(["", 365]);
    });
    await user.click(screen.getByRole("radio", { name: "All" }));
    await waitFor(() => {
      expect(calls.at(-1)).toEqual(["", 0]);
    });
    await user.click(screen.getByRole("combobox", { name: "Scope" }));
    await user.click(await screen.findByRole("option", { name: "Current deck" }));
    await waitFor(() => {
      expect(calls.at(-1)).toEqual(["deck:current", 0]);
    });
  });

  it("opens on the deck it is given, asks for that deck, and the picker still switches", async () => {
    const { api, calls } = recording();
    const { user } = setup({ api, deckSearch: 'deck:"Spanish::Verbs"' });
    await heading("Reviews");
    expect(calls.at(-1)).toEqual(['deck:"Spanish::Verbs"', 30]);
    expect(screen.getByRole("combobox", { name: "Scope" })).toHaveTextContent("Spanish::Verbs");
    await user.click(screen.getByRole("combobox", { name: "Scope" }));
    await user.click(await screen.findByRole("option", { name: "Whole collection" }));
    await waitFor(() => {
      expect(calls.at(-1)).toEqual(["", 30]);
    });
  });

  it("browses the given deck's due cards", async () => {
    const onBrowse = vi.fn();
    const { user } = setup({ onBrowse, deckSearch: 'deck:"Spanish"' });
    await user.click(await screen.findByRole("button", { name: "Browse Cards Due Today" }));
    expect(onBrowse).toHaveBeenCalledWith('deck:"Spanish" prop:due<=0');
  });

  it("gives every chart a data table fallback with the backend's numbers", async () => {
    setup();
    const section = (await heading("Answer buttons")).closest("section");
    if (!section) throw new Error("no section");
    const table = within(section).getByRole("table", { hidden: true });
    // Mock buttons: mature = [8, 10, 340, 25].
    expect(within(table).getByText("340")).toBeInTheDocument();
  });

  it("clicks through from Future Due to the browser with a prop:due search", async () => {
    const onBrowse = vi.fn();
    const { user } = setup({ onBrowse });
    await user.click(await screen.findByRole("button", { name: "Browse Cards Due Tomorrow" }));
    expect(onBrowse).toHaveBeenCalledWith("prop:due=1");
  });

  it("counts overdue cards in Today's bar, as the note under Coming up says", async () => {
    const api: StatsApi = {
      statsGraphs: async (s, d) => {
        const r = await commands.statsGraphs(s, d);
        if (r.status !== "ok") return r;
        const futureDue = [
          { day: -3, count: 500 },
          { day: -1, count: 20 },
          { day: 0, count: 1 },
          { day: 1, count: 4 },
        ];
        return { status: "ok", data: { ...r.data, futureDue, futureDueHasBacklog: true } };
      },
    };
    setup({ api });
    const section = (await heading("Coming up")).closest("section");
    if (!section) throw new Error("no section");
    expect(within(section).getByText("Includes overdue cards in “Today”.")).toBeInTheDocument();
    const row = (name: string) =>
      within(section).getByRole("rowheader", { name, hidden: true }).closest("tr");
    expect(row("Today")).toHaveTextContent(/521$/);
    expect(row("+1d")).toHaveTextContent(/4$/);
  });

  it("dispatches openBrowse without a handler", async () => {
    const { user, dispatched } = setup();
    await user.click(await screen.findByRole("button", { name: "Browse Cards Due Today" }));
    expect(dispatched).toEqual(["openBrowse"]);
  });

  it("shows 31 days of Reviews for a month, like the reference app", async () => {
    // ts/routes/graphs/reviews.ts:97-110: the month range starts at day −30.
    setup();
    const section = (await heading("Reviews")).closest("section");
    if (!section) throw new Error("no section");
    const table = within(section).getByRole("table", { hidden: true });
    expect(within(table).getAllByRole("rowheader", { hidden: true })).toHaveLength(31);
    expect(within(table).getByRole("rowheader", { name: "−30d", hidden: true })).toBeTruthy();
  });

  it("explains the range-limited retention rows in a tooltip, labels unchanged", async () => {
    const { user } = setup();
    const table = await screen.findByRole("table", { name: "How often you remember" });
    const hint = "Counts reviews in the selected range.";
    for (const name of ["Last year", "All time"]) {
      const header = within(table).getByRole("rowheader", { name });
      const trigger = within(header).getByText(name);
      expect(trigger).toHaveAttribute("tabindex", "0");
      expect(trigger).toHaveAccessibleDescription(hint);
    }
    for (const name of ["Today", "Yesterday", "Last week", "Last month"])
      expect(
        within(within(table).getByRole("rowheader", { name })).getByText(name),
      ).not.toHaveAttribute("tabindex");
    // Keyboard focus opens the tooltip; Escape closes it (WCAG 1.4.13). The hidden description
    // span is not the tooltip, so it is ignored here.
    const shown = { ignore: "script, style, [hidden]" };
    act(() => {
      within(within(table).getByRole("rowheader", { name: "Last year" }))
        .getByText("Last year")
        .focus();
    });
    expect(await screen.findByText(hint, shown)).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByText(hint, shown)).toBeNull();
    });
  });

  it.each([
    // The backend reads the revlog from `days + 1` days back (graphs.rs:360-363): a month cuts
    // Last year and All time short, a year only All time, "all" nothing.
    ["month", ["Last year", "All time"]],
    ["year", ["All time"]],
    ["all", []],
  ] as const)("hints only the retention rows the %s range cuts short", async (range, hinted) => {
    setup({ defaultRange: range });
    const table = await screen.findByRole("table", { name: "How often you remember" });
    for (const name of ["Today", "Yesterday", "Last week", "Last month", "Last year", "All time"]) {
      const label = within(within(table).getByRole("rowheader", { name })).getByText(name);
      if ((hinted as readonly string[]).includes(name))
        expect(label).toHaveAccessibleDescription("Counts reviews in the selected range.");
      else expect(label).not.toHaveAttribute("tabindex");
    }
  });

  it("lays out Today as a full-width band and Future Due wide (§5.8 order kept)", async () => {
    setup();
    const today = (await heading("Today")).closest("section");
    const future = (await heading("Coming up")).closest("section");
    expect(today).toHaveClass("col-span-full");
    expect(future).toHaveClass("col-span-full");
    // §5.8: 12 px between tiles.
    expect(today?.parentElement).toHaveClass("gap-3");
  });

  it("is drawn in the new look: screen title, page column, flat tiles, entrance steps", async () => {
    setup();
    // The entrance marks are there from the first render (§2.5, NAV-JITTER): never gained later.
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.closest('[data-enter="1"]')).not.toBeNull();
    expect(
      screen.getByRole("combobox", { name: "Scope" }).closest('[data-enter="2"]'),
    ).not.toBeNull();
    const steps = document.querySelector('[data-enter="3"]');
    expect(steps).not.toBeNull();
    await heading("Reviews");
    // The same elements after the data landed: nothing gained a mark.
    expect(document.querySelector('[data-enter="3"]')).toBe(steps);
    expect(h1).toHaveClass("text-screen-title", "text-label");
    // §2.3: the screen paints no fill of its own; one column at most 980 px wide.
    const root = document.querySelector("[data-screen-scroller]");
    expect(root).not.toHaveClass("bg-window");
    expect(root?.firstElementChild).toHaveClass("max-w-page", "px-8", "py-8");
    // §3: every chart sits in a flat tile, never a tile in a tile; tiles are the third step.
    const tiles = [...document.querySelectorAll("[data-tile]")];
    expect(tiles.length).toBeGreaterThanOrEqual(13);
    for (const t of tiles) {
      expect(t).not.toHaveClass("shadow-raised");
      expect(t.parentElement?.closest("[data-tile]")).toBeNull();
      expect(t.closest('[data-enter="3"]')).not.toBeNull();
    }
    for (const h of screen.getAllByRole("heading", { level: 2 }))
      expect(h.closest("[data-tile]")).not.toBeNull();
    // §2.2: captions are `ui` in label-2; no old type token is left in the tree.
    expect(screen.getByText("Cards further right are harder for you.")).toHaveClass(
      "text-ui",
      "text-label-2",
    );
    const old =
      /(^|\s)(text-(footnote|subheadline|callout|headline|body|title-[123]|large-title|numeral-xl)|shadow-raised)(\s|$)/;
    const stale = [...document.body.querySelectorAll("[class]")].filter((e) =>
      old.test(e.getAttribute("class") ?? ""),
    );
    expect(stale.map((e) => e.getAttribute("class"))).toEqual([]);
  });

  it("switches reviews between count and time", async () => {
    const { user } = setup();
    await heading("Reviews");
    const metric = screen.getByRole("radiogroup", { name: "Show" });
    await user.click(within(metric).getByRole("radio", { name: "Time" }));
    expect(within(metric).getByRole("radio", { name: "Time" })).toBeChecked();
  });

  it("puts the Count/Time switch on the Reviews title's row, wrapping when narrow (R4-11)", async () => {
    setup();
    const title = await heading("Reviews");
    const row = title.parentElement;
    if (!row) throw new Error("no title row");
    expect(within(row).getByRole("radiogroup", { name: "Show" })).toBeInTheDocument();
    expect(within(row).queryByRole("table", { hidden: true })).toBeNull();
    // In the flow and allowed to wrap: the title can't run under the switch.
    expect(row).toHaveClass("flex", "flex-wrap");
  });

  it("shows the empty state for a collection with no data", async () => {
    clearMocks();
    installMockIpc("?dataset=empty");
    setup();
    expect(await screen.findByText("No statistics yet")).toBeInTheDocument();
  });

  it("shows an error with retry", async () => {
    let fail = true;
    const api: StatsApi = {
      statsGraphs: (s, d) =>
        fail
          ? Promise.resolve({ status: "error", error: { kind: "Db", message: "x" } })
          : commands.statsGraphs(s, d),
    };
    const { user } = setup({ api });
    const retry = await screen.findByRole("button", { name: "Try Again" });
    fail = false;
    await user.click(retry);
    expect(await heading("Reviews")).toBeInTheDocument();
  });
});
