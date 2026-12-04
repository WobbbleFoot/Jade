/**
 * Gallery entries for the deck overview and completion states (P11.02). Registration in
 * `dev-gallery/registry.ts` and `section-ids.ts` is master-owned: add `...DECK_SECTIONS`.
 */
import { commands, type CongratsInfo } from "../../ipc/bindings";
import type { GallerySection } from "../dev-gallery/layout";
import type { DeckApi } from "./api";
import { ComingUp, DeckOverview } from "./DeckOverview";

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const now = () => new Date(2026, 10, 25, 22, 0);

const info = (over: Partial<CongratsInfo> = {}): CongratsInfo => ({
  learnRemaining: 0,
  secsUntilNextLearn: 0,
  reviewRemaining: false,
  newRemaining: false,
  haveSchedBuried: false,
  haveUserBuried: false,
  isFilteredDeck: false,
  nextDayAt: Math.floor(new Date(2026, 10, 26, 4, 0).getTime() / 1000),
  nextDayWhen: "tomorrow",
  ...over,
});

const describe_ = (api: DeckApi): DeckApi => ({
  ...api,
  decksGet: async (id) => {
    const r = await commands.decksGet(id);
    if (r.status === "ok" && r.data?.kind.normal) {
      r.data.kind.normal.markdownDescription = true;
      r.data.kind.normal.description =
        "# Vocabulary\n\nThe **N4** list from the textbook, plus anything I meet in *the wild*.\n\n- Review daily\n- Add new words on Sundays";
    }
    return r;
  },
});

const doneApi = (congrats: CongratsInfo): DeckApi => ({
  ...commands,
  studyDeckTree: async () => {
    const r = await commands.studyDeckTree();
    if (r.status === "error") return r;
    const zero = (n: typeof r.data): typeof r.data => ({
      ...n,
      newCount: 0,
      learnCount: 0,
      reviewCount: 0,
      // Done means the deck has cards, none due (the mock counts only due cards).
      totalCards: Math.max(n.totalCards, 1),
      children: n.children.map(zero),
    });
    return { status: "ok", data: zero(r.data) };
  },
  studyCongratsInfo: () => ok(congrats),
});

/** Japanese as a filtered deck with cards due: Rebuild, Empty and Edit in place of the links. */
const filteredApi: DeckApi = {
  ...commands,
  studyDeckTree: async () => {
    const r = await commands.studyDeckTree();
    if (r.status === "error") return r;
    const mark = (n: typeof r.data): typeof r.data => ({
      ...n,
      filtered: n.deckId === JAPANESE ? true : n.filtered,
      children: n.children.map(mark),
    });
    return { status: "ok", data: mark(r.data) };
  },
};

/** A deck with no cards at all, in any queue: the "Add cards" empty state. */
const emptyApi: DeckApi = {
  ...commands,
  studyDeckTree: async () => {
    const r = await commands.studyDeckTree();
    if (r.status === "error") return r;
    const none = (n: typeof r.data): typeof r.data => ({
      ...n,
      newCount: 0,
      learnCount: 0,
      reviewCount: 0,
      estimatedSecs: null,
      totalCards: 0,
      children: n.children.map(none),
    });
    return { status: "ok", data: none(r.data) };
  },
};

const worstApi: DeckApi = {
  ...commands,
  studyDeckTree: async () => {
    const r = await commands.studyDeckTree();
    if (r.status === "error") return r;
    const big = (n: typeof r.data): typeof r.data => ({
      ...n,
      name:
        n.deckId === 0 ? n.name : `${n.name} — an exceptionally long deck name that keeps going`,
      newCount: 99_999,
      learnCount: 12_345,
      reviewCount: 188_204,
      estimatedSecs: 54_720,
      children: n.children.map(big),
    });
    return { status: "ok", data: big(r.data) };
  },
};

const loadingApi: DeckApi = { ...commands, studyDeckTree: () => new Promise(() => undefined) };
const failingApi: DeckApi = {
  ...commands,
  studyDeckTree: () =>
    Promise.resolve({
      status: "error",
      error: { kind: "Internal", message: "The collection is busy. Try again in a moment." },
    }),
};

const JAPANESE = 1001;
const frame = (node: React.ReactNode) => (
  <div className="flex h-[40rem] w-full max-w-4xl overflow-hidden rounded-lg border border-separator">
    {node}
  </div>
);

const entry = (id: string, title: string, api: DeckApi, deckId = JAPANESE): GallerySection => ({
  id,
  title,
  group: "Frame",
  covers: [],
  render: () => frame(<DeckOverview deckId={deckId} api={api} now={now} />),
});

export const DECK_SECTIONS: GallerySection[] = [
  entry("deck-overview", "Deck overview", describe_(commands)),
  entry("deck-filtered", "Deck overview — filtered deck", filteredApi),
  entry("deck-done", "Deck overview — done (next day)", doneApi(info())),
  entry(
    "deck-done-learning",
    "Deck overview — done (learning wait)",
    doneApi(info({ learnRemaining: 3, secsUntilNextLearn: 540, haveUserBuried: true })),
  ),
  entry(
    "deck-done-limits",
    "Deck overview — done (limits reached)",
    doneApi(info({ reviewRemaining: true, newRemaining: true, isFilteredDeck: true })),
  ),
  entry("deck-empty", "Deck overview — empty (no cards)", emptyApi),
  entry("deck-worst", "Deck overview — worst case", worstApi),
  entry("deck-loading", "Deck overview — loading", loadingApi),
  entry("deck-error", "Deck overview — error", failingApi),
  {
    // The page's frame cuts Coming up off below the hero; here it is whole, with a zero day.
    id: "deck-coming-up",
    title: "Deck overview — Coming up",
    group: "Frame",
    covers: [],
    render: () => (
      <div className="w-full max-w-4xl">
        <ComingUp counts={[0, 14, 3, 0, 27, 9, 1]} from={now()} />
      </div>
    ),
  },
];
