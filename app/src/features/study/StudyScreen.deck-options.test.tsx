// OPTIONS-FROM-STUDY: Options opens the deck the card on screen belongs to, never whatever deck
// happens to be current, and never makes a deck current (the queue follows the current deck).
import { clearMocks } from "@tauri-apps/api/mocks";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CommandBusContext } from "../../app-frame/useActionHandlers";
import { toast, ToastViewport } from "../../design/primitives";
import { renderThemed } from "../../design/testing";
import { type Deck, mockCommands } from "../../ipc/bindings";
import { buildMockHandlers } from "../../ipc/mock/install";
import { createCommandBus, installCommandBus } from "../../platform";
import { requestStudyScope, type StudyScope } from "./scope";
import { StudyScreen } from "./StudyScreen";
import { fakeApi } from "./test-fixtures";

const STUDIED = 100;
const SUBDECK = 101;
const OTHER = 200;
const FILTERED = 300;
const NO_DECK = "Open a deck to see its options.";
const FAILED = "Couldn’t open that window. Try again.";

interface Setup {
  /** The cards in the queue, by deck (`home`: the original deck of a card in a filtered deck). */
  cards: { deck: number; home?: number }[];
  scope?: StudyScope;
  /** Core's current deck. */
  current?: number | null;
  windowsOpen?: () => null;
}

let off: () => void = () => undefined;

const settled = () =>
  act(async () => {
    for (let i = 0; i < 30; i += 1) await Promise.resolve();
  });

async function mount({ cards, scope, current = STUDIED, windowsOpen = () => null }: Setup) {
  const { handlers } = buildMockHandlers("typical");
  const template = await handlers.decksGet({ id: 1 });
  if (!template) throw new Error("no deck in the mock collection");
  const open = vi.fn(windowsOpen);
  const setCurrent = vi.fn(handlers.decksSetCurrent);
  mockCommands({
    ...handlers,
    windowsOpen: open,
    decksSetCurrent: setCurrent,
    configGetJson: (args) => (args.key === "curDeck" ? current : handlers.configGetJson(args)),
    decksGet: ({ id }): Deck =>
      id === FILTERED ? { ...template, id, kind: { filtered: {} as never } } : { ...template, id },
  });
  const f = fakeApi(cards.length);
  cards.forEach(({ deck, home = 0 }, i) => {
    const queued = f.queue[i];
    if (queued) Object.assign(queued.card, { deckId: deck, originalDeckId: home });
  });
  if (scope) requestStudyScope(scope);
  const bus = createCommandBus();
  off = installCommandBus(bus, { platform: "linux", tauri: false });
  renderThemed(
    <CommandBusContext.Provider value={bus}>
      <StudyScreen deckName="Spanish" api={f.api} />
      <ToastViewport label="Notifications" closeLabel="Close" />
    </CommandBusContext.Provider>,
  );
  await settled();
  const user = userEvent.setup();
  return {
    open,
    user,
    /** Answers the card shown with Good. */
    answer: async () => {
      await user.keyboard(" ");
      await user.keyboard("3");
      await settled();
    },
    options: async () => {
      act(() => {
        bus.dispatch("openDeckOptions", "menu");
      });
      await settled();
    },
    /** The one window opened is Deck Options for `deck`, and no deck was made current. */
    expectOpened: async (deck: number) => {
      await waitFor(() => {
        expect(open).toHaveBeenCalled();
      });
      expect(open.mock.calls).toEqual([[{ window: "deckOptions", deck, suggested: false }]]);
      expect(setCurrent).not.toHaveBeenCalled();
    },
    expectNoneOpened: () => {
      expect(open).not.toHaveBeenCalled();
      expect(setCurrent).not.toHaveBeenCalled();
    },
  };
}

afterEach(() => {
  off();
  act(() => {
    toast.dismiss();
  });
  clearMocks();
  requestStudyScope("currentDeck");
});

describe("Options with a card on screen", () => {
  it("opens the studied deck for a card in it", async () => {
    const t = await mount({ cards: [{ deck: STUDIED }] });
    await t.options();
    await t.expectOpened(STUDIED);
  });

  it("opens the subdeck for a card in a subdeck", async () => {
    const t = await mount({ cards: [{ deck: SUBDECK }] });
    await t.options();
    await t.expectOpened(SUBDECK);
  });

  it("opens the card's deck in Study All, not the current deck", async () => {
    const t = await mount({ cards: [{ deck: OTHER }], scope: "collection" });
    await t.options();
    await t.expectOpened(OTHER);
  });

  it("opens the home deck for a card in a filtered deck", async () => {
    const t = await mount({ cards: [{ deck: FILTERED, home: OTHER }], current: FILTERED });
    await t.options();
    await t.expectOpened(OTHER);
  });

  it("follows the card: the next card's deck after an answer", async () => {
    const t = await mount({ cards: [{ deck: STUDIED }, { deck: SUBDECK }] });
    await t.answer();
    await t.options();
    await t.expectOpened(SUBDECK);
  });

  it("does the same from the O key", async () => {
    const t = await mount({ cards: [{ deck: SUBDECK }] });
    await t.user.keyboard("o");
    await t.expectOpened(SUBDECK);
  });

  it("does the same from the ••• menu", async () => {
    const t = await mount({ cards: [{ deck: SUBDECK }] });
    await t.user.click(screen.getByRole("button", { name: "More actions" }));
    const menu = await screen.findByRole("menu", { name: "More actions" });
    await t.user.click(within(menu).getByRole("menuitem", { name: /Deck Options/ }));
    await t.expectOpened(SUBDECK);
  });

  it("shows the toast when the window can't be opened", async () => {
    const t = await mount({
      cards: [{ deck: SUBDECK }],
      windowsOpen: () => {
        throw new Error("no window");
      },
    });
    await t.options();
    expect((await screen.findAllByText(FAILED)).length).toBeGreaterThan(0);
    await t.expectOpened(SUBDECK);
  });
});

describe("Options on the end screen", () => {
  it("opens the studied deck, not the last card's subdeck", async () => {
    const t = await mount({ cards: [{ deck: SUBDECK }] });
    await t.answer();
    await t.options();
    await t.expectOpened(STUDIED);
  });

  it("opens the studied deck when nothing was due", async () => {
    const t = await mount({ cards: [] });
    await t.options();
    await t.expectOpened(STUDIED);
  });

  it("opens the last answered card's deck after Study All", async () => {
    const t = await mount({ cards: [{ deck: STUDIED }, { deck: OTHER }], scope: "collection" });
    await t.answer();
    await t.answer();
    await t.options();
    await t.expectOpened(OTHER);
  });

  it("opens the last answered card's home deck after a filtered session", async () => {
    const t = await mount({ cards: [{ deck: FILTERED, home: OTHER }], current: FILTERED });
    await t.answer();
    await t.options();
    await t.expectOpened(OTHER);
  });

  it.each([
    ["Study All", { cards: [], scope: "collection" }],
    ["a filtered deck", { cards: [], current: FILTERED }],
    ["a deck that can't be read", { cards: [], current: null }],
  ] satisfies [string, Setup][])(
    "with nothing answered in %s, says to open a deck and opens no window",
    async (_name, setup) => {
      const t = await mount(setup);
      await t.options();
      expect((await screen.findAllByText(NO_DECK)).length).toBeGreaterThan(0);
      t.expectNoneOpened();
    },
  );
});
