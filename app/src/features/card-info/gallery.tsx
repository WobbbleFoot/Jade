/**
 * Gallery entries for Card Info (P11.18). Registration in `dev-gallery/registry.ts` and
 * `section-ids.ts` is master-owned: add `...CARD_INFO_SECTIONS` there.
 */
import type { CardStats, RevlogEntry } from "../../ipc/bindings";
import { commands } from "../../ipc/bindings";
import type { GallerySection } from "../dev-gallery/layout";
import { CardInfo, type CardInfoApi } from "./CardInfo";
import { CardInfoSheet } from "./CardInfoSheet";

/** A review card from the typical dataset (see `ipc/mock/fixtures.ts`). */
const REVIEW_CARD = 1_790_000_001_001;
const NEW_CARD = 1_790_000_000_001;
const NOW = 1_795_000_000;

const ok = (data: CardStats) => Promise.resolve({ status: "ok" as const, data });

/** Five years of daily-ish reviews, a long deck path and an SM-2 card. */
const worst: CardStats = {
  cardId: 1_790_000_999_999,
  noteId: 1_790_000_999_998,
  deck: "Medical school::Step 1::Pharmacology::Antibiotics and antimicrobial resistance mechanisms",
  notetype: "Cloze with extra fields, images and an unusually long note type name",
  template: "Cloze 12",
  added: NOW - 5 * 365 * 86_400,
  firstReview: NOW - 5 * 365 * 86_400,
  latestReview: NOW - 86_400,
  dueDate: NOW + 900 * 86_400,
  duePosition: null,
  intervalDays: 900,
  ease: 1300,
  reviews: 400,
  lapses: 37,
  averageMillis: 48_000,
  totalMillis: 400 * 48_000,
  memoryState: null,
  retrievability: null,
  desiredRetention: null,
  customData: "",
  revlog: Array.from({ length: 400 }, (_, i): RevlogEntry => ({
    id: (NOW - i * 4 * 86_400) * 1000,
    cardId: 1,
    usn: 0,
    buttonChosen: i % 11 === 0 ? 1 : 3,
    interval: i % 11 === 0 ? -600 : Math.max(1, 900 - i * 2),
    lastInterval: 0,
    easeFactor: 1300 + (i % 5) * 50,
    takenMillis: 48_000,
    reviewKind: i % 11 === 0 ? "relearning" : "review",
  })),
};

const worstApi: CardInfoApi = { statsCard: () => ok(worst) };
const failingApi: CardInfoApi = {
  statsCard: () => Promise.resolve({ status: "error", error: { kind: "Db", message: "gallery" } }),
};
const loadingApi: CardInfoApi = { statsCard: () => new Promise(() => undefined) };

// Every real host passes onBrowse and onEdit (CardInfoSheet; EDITNOTE-OUTSIDE-STUDY, CARDINFO-BROWSE), so the gallery shows the
// buttons the user sees; a Card Info without a handler hides its button (card-info.test.tsx covers that).
const galleryEdit = () => undefined;
const galleryBrowse = () => undefined;

const frame = (node: React.ReactNode) => (
  <div className="flex h-[44rem] w-full max-w-4xl overflow-hidden rounded-lg border border-separator">
    {node}
  </div>
);

export const CARD_INFO_SECTIONS: GallerySection[] = [
  {
    id: "card-info",
    title: "Card Info",
    group: "Frame",
    covers: [],
    render: () =>
      frame(
        <CardInfo
          cardId={REVIEW_CARD}
          api={commands}
          onBrowse={galleryBrowse}
          onEdit={galleryEdit}
        />,
      ),
  },
  {
    id: "card-info-new",
    title: "Card Info — new card",
    group: "Frame",
    covers: [],
    render: () =>
      frame(<CardInfo cardId={NEW_CARD} onBrowse={galleryBrowse} onEdit={galleryEdit} />),
  },
  {
    id: "card-info-worst",
    title: "Card Info — worst case (SM-2)",
    group: "Frame",
    covers: [],
    render: () =>
      frame(<CardInfo cardId={1} api={worstApi} onBrowse={galleryBrowse} onEdit={galleryEdit} />),
  },
  {
    id: "card-info-empty",
    title: "Card Info — no card",
    group: "Frame",
    covers: [],
    render: () => frame(<CardInfo cardId={null} />),
  },
  {
    id: "card-info-loading",
    title: "Card Info — loading",
    group: "Frame",
    covers: [],
    render: () => frame(<CardInfo cardId={1} api={loadingApi} />),
  },
  {
    id: "card-info-error",
    title: "Card Info — error",
    group: "Frame",
    covers: [],
    render: () => frame(<CardInfo cardId={1} api={failingApi} />),
  },
  // The other host (AW-READ-b1): Card Info in a sheet over the current screen, where the sheet's
  // own title is its one heading. Isolated: an open modal would cover the whole gallery page.
  {
    id: "card-info-sheet",
    title: "Card Info — sheet",
    group: "Overlays",
    covers: [],
    isolated: true,
    render: () => (
      <CardInfoSheet
        open
        onOpenChange={() => undefined}
        cardId={REVIEW_CARD}
        onBrowse={galleryBrowse}
      />
    ),
  },
];
