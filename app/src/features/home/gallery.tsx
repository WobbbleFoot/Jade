/**
 * Gallery entries for the Today screen (P11.01). Registration in `dev-gallery/registry.ts` and
 * `section-ids.ts` is master-owned: add `...HOME_SECTIONS` there.
 * Uses the mock backend; the empty / error / loading / worst-case variants inject a custom api.
 */
import type { DeckTreeNodeWithCounts } from "../../ipc/bindings";
import { commands } from "../../ipc/bindings";
import type { GallerySection } from "../dev-gallery/layout";
import type { HomeApi } from "./api";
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

/** Long names, five-digit counts, deep nesting and 60 top-level decks. */
const worstRoot: DeckTreeNodeWithCounts = {
  ...deck(
    0,
    "",
    [9999, 312, 18_204],
    [
      deck(
        10,
        "Medical school — Step 1 comprehensive review with every First Aid chapter",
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
        ],
      ),
      deck(20, "Filtered: overdue leeches", [0, 0, 57], [], true),
      ...Array.from({ length: 60 }, (_, i) =>
        deck(100 + i, `Language ${String(i + 1).padStart(2, "0")}`, [
          i % 3 ? 20 : 0,
          i % 5,
          i * 37,
        ]),
      ),
    ],
  ),
  estimatedSecs: 54_720,
  totalCards: 0,
};

const emptyApi: HomeApi = { ...commands, studyDeckTree: () => ok(emptyRoot) };
const worstApi: HomeApi = { ...commands, studyDeckTree: () => ok(worstRoot) };
const doneApi: HomeApi = {
  ...commands,
  studyDeckTree: () =>
    ok(
      deck(0, "", [0, 0, 0], [deck(1001, "Japanese", [0, 0, 0]), deck(1004, "Spanish", [0, 0, 0])]),
    ),
};
const failingApi: HomeApi = {
  ...commands,
  studyDeckTree: () =>
    Promise.resolve({ status: "error", error: { kind: "Db", message: "gallery" } }),
};
const loadingApi: HomeApi = { ...commands, studyDeckTree: () => new Promise(() => undefined) };

const morning = () => new Date(2026, 10, 25, 9, 0);

const frame = (node: React.ReactNode) => (
  <div className="flex h-[40rem] w-full max-w-4xl overflow-hidden rounded-lg border border-separator">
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
];
