/**
 * Gallery entries for Today and the Decks page (P11.01, AW-REF-a). Their ids are listed in
 * `dev-gallery/section-ids.ts` (`FEATURE_GALLERIES`, dir "home"), in this order.
 * Uses the mock backend; the empty / error / loading / worst-case variants inject a custom api.
 */
import type { DeckTreeNodeWithCounts } from "../../ipc/bindings";
import { commands } from "../../ipc/bindings";
import type { GallerySection } from "../dev-gallery/layout";
import type { HomeApi } from "./api";
import { DecksScreen } from "./DecksScreen";
import { TodayScreen } from "./TodayScreen";

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });

const deck = (
  deckId: number,
  name: string,
  counts: [number, number, number],
  children: DeckTreeNodeWithCounts[] = [],
  filtered = false,
): DeckTreeNodeWithCounts => ({
  deckId,
  name,
  level: 1,
  collapsed: false,
  filtered,
  newCount: counts[0],
  learnCount: counts[1],
  reviewCount: counts[2],
  estimatedSecs: null,
  totalCards: 0,
  children,
});

const emptyRoot = deck(0, "", [0, 0, 0], [deck(1, "Default", [0, 0, 0])]);

/**
 * The worst case (DESIGN_SYSTEM §5.1): 200 top-level decks; long, unbreakable, CJK and
 * right-to-left names; a dozen subdecks; counts of 1 and in the thousands; a filtered deck.
 * Names are invented (never a real deck, book or product).
 */
const worstRoot: DeckTreeNodeWithCounts = {
  ...deck(
    0,
    "",
    [9999, 312, 18_204],
    [
      deck(
        10,
        "Medical school — Part 1 comprehensive review with every chapter of the core text",
        [9999, 312, 18_204],
        [
          deck(
            11,
            "Pharmacology",
            [120, 40, 2048],
            [
              deck(
                12,
                "Antibiotics and antimicrobial resistance mechanisms",
                [0, 3, 410],
                [deck(13, "Beta-lactams", [0, 0, 0])],
              ),
            ],
          ),
          ...[
            "Anatomy",
            "Biochemistry",
            "Cardiology",
            "Dermatology",
            "Embryology",
            "Genetics",
            "Immunology",
            "Microbiology",
            "Neurology",
            "Pathology",
            "Physiology",
          ].map((name, i) => deck(40 + i, name, [i, 0, i * 3])),
        ],
      ),
      deck(20, "Filtered: overdue leeches", [0, 0, 57], [], true),
      deck(30, "日本語能力試験の文法と語彙のまとめ・上級編", [1, 0, 0]),
      deck(31, "مفردات اللغة العربية للمبتدئين والمتوسطين", [0, 1, 0]),
      deck(32, "Pneumonoultramicroscopicsilicovolcanoconiosisandfriends", [0, 0, 1]),
      ...Array.from({ length: 195 }, (_, i) =>
        deck(100 + i, `Language ${String(i + 1).padStart(3, "0")}`, [
          i % 3 ? 20 : 0,
          i % 5,
          i % 4 ? i * 37 : 0,
        ]),
      ),
    ],
  ),
  estimatedSecs: 54_720,
  totalCards: 0,
};

const emptyApi: HomeApi = { ...commands, studyDeckTree: () => ok(emptyRoot) };
/** The mock's stats with today's answer count set (the ring's "N studied"). */
const answeredToday =
  (answerCount: number): HomeApi["statsGraphs"] =>
  async (search, days) => {
    const r = await commands.statsGraphs(search, days);
    return r.status === "ok"
      ? { status: "ok", data: { ...r.data, today: { ...r.data.today, answerCount } } }
      : r;
  };
const nothingDue = () =>
  ok(deck(0, "", [0, 0, 0], [deck(1001, "Japanese", [0, 0, 0]), deck(1004, "Spanish", [0, 0, 0])]));
/** The worst case also answers thousands of cards a day: the ring's number must still fit. */
const worstApi: HomeApi = {
  ...commands,
  studyDeckTree: () => ok(worstRoot),
  statsGraphs: answeredToday(12_345),
};
/** Everything due was studied today. */
const doneApi: HomeApi = { ...commands, studyDeckTree: nothingDue, statsGraphs: answeredToday(42) };
/** Nothing was due and nothing was studied. */
const noneApi: HomeApi = { ...commands, studyDeckTree: nothingDue, statsGraphs: answeredToday(0) };
const failingApi: HomeApi = {
  ...commands,
  studyDeckTree: () =>
    Promise.resolve({ status: "error", error: { kind: "Db", message: "gallery" } }),
};
const loadingApi: HomeApi = { ...commands, studyDeckTree: () => new Promise(() => undefined) };

const morning = () => new Date(2026, 10, 25, 9, 0);

/**
 * The screen in a window-sized box. The box paints the page colour, as the app window does
 * (§2.1): the screens have no fill of their own, and their tiles only read on the page.
 */
const frame = (node: React.ReactNode) => (
  <div className="flex h-[40rem] w-full max-w-4xl overflow-hidden rounded-lg border border-separator bg-window">
    {node}
  </div>
);

export const HOME_SECTIONS: GallerySection[] = [
  {
    id: "today",
    title: "Today",
    group: "Frame",
    covers: [],
    render: () => frame(<TodayScreen now={morning} />),
  },
  {
    id: "today-done",
    title: "Today — all done",
    group: "Frame",
    covers: [],
    render: () => frame(<TodayScreen api={doneApi} now={morning} />),
  },
  {
    id: "today-empty",
    title: "Today — empty collection",
    group: "Frame",
    covers: [],
    render: () => frame(<TodayScreen api={emptyApi} now={morning} />),
  },
  {
    id: "today-worst",
    title: "Today — worst case",
    group: "Frame",
    covers: [],
    render: () => frame(<TodayScreen api={worstApi} now={morning} />),
  },
  {
    id: "today-loading",
    title: "Today — loading",
    group: "Frame",
    covers: [],
    render: () => frame(<TodayScreen api={loadingApi} now={morning} />),
  },
  {
    id: "today-error",
    title: "Today — error",
    group: "Frame",
    covers: [],
    render: () => frame(<TodayScreen api={failingApi} now={morning} />),
  },
  {
    id: "today-none",
    title: "Today — nothing due, nothing studied",
    group: "Frame",
    covers: [],
    render: () => frame(<TodayScreen api={noneApi} now={morning} />),
  },
  {
    id: "decks",
    title: "Decks",
    group: "Frame",
    covers: [],
    render: () => frame(<DecksScreen />),
  },
  {
    id: "decks-worst",
    title: "Decks — worst case",
    group: "Frame",
    covers: [],
    render: () => frame(<DecksScreen api={worstApi} />),
  },
  {
    id: "decks-loading",
    title: "Decks — loading",
    group: "Frame",
    covers: [],
    render: () => frame(<DecksScreen api={loadingApi} />),
  },
  {
    id: "decks-error",
    title: "Decks — error",
    group: "Frame",
    covers: [],
    render: () => frame(<DecksScreen api={failingApi} />),
  },
  {
    id: "decks-empty",
    title: "Decks — empty collection",
    group: "Frame",
    covers: [],
    render: () => frame(<DecksScreen api={emptyApi} />),
  },
];
