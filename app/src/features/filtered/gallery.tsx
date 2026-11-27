/**
 * Gallery entries for the filtered-deck sheet and Custom Study (P12.02). Each entry renders its
 * dialog or sheet already open at full size, so screenshots and axe cover the real UI. They are
 * `isolated`: an open modal can't share a page with other sections.
 */
import { commands } from "../../ipc/bindings";
import type { GallerySection } from "../dev-gallery/layout";
import type { FilteredApi } from "./api";
import { CustomStudyDialog } from "./CustomStudyDialog";
import { FilteredDeckSheet } from "./FilteredDeckSheet";

const ok = <T,>(data: T) => Promise.resolve({ status: "ok" as const, data });
const never = () => new Promise<never>(() => undefined);

const base: FilteredApi = {
  ...commands,
  searchCards: () => ok(Array.from({ length: 214 }, (_, i) => i + 1)),
};

const manyTags = Array.from({ length: 40 }, (_, i) => `vocab::chapter-${String(i + 1)}`);
const customApi: FilteredApi = {
  ...base,
  schedulerCustomStudyDefaults: () =>
    ok({
      extendNew: 10,
      extendReview: 0,
      availableNew: 123,
      availableReview: 4_567,
      tags: manyTags,
    }),
};

const longTags = Array.from(
  { length: 120 },
  (_, i) => `medical-school::block-${String(i + 1)}::an-exceptionally-long-tag-name-for-anatomy`,
);
const customWorst: FilteredApi = {
  ...base,
  schedulerCustomStudyDefaults: () =>
    ok({
      extendNew: 99_999,
      extendReview: 99_999,
      availableNew: 1_234_567,
      availableReview: 987_654,
      tags: longTags,
    }),
};
const customEmpty: FilteredApi = {
  ...base,
  schedulerCustomStudyDefaults: () =>
    ok({ extendNew: 0, extendReview: 0, availableNew: 0, availableReview: 0, tags: [] }),
};

const failing: FilteredApi = {
  ...base,
  schedulerFilteredGet: () =>
    Promise.resolve({
      status: "error",
      error: { kind: "Db", message: "The collection is busy. Try again in a moment." },
    }),
  schedulerCustomStudyDefaults: () =>
    Promise.resolve({
      status: "error",
      error: { kind: "Db", message: "The collection is busy. Try again in a moment." },
    }),
};

const section = (id: string, title: string, render: () => React.ReactNode): GallerySection => ({
  id,
  title,
  group: "Frame",
  covers: [],
  isolated: true,
  render,
});

const noop = () => undefined;

export const FILTERED_SECTIONS: GallerySection[] = [
  section("filtered-create", "Filtered deck — create (empty)", () => (
    <FilteredDeckSheet open onOpenChange={noop} deckId={0} initialSearch="" api={base} />
  )),
  section("filtered-edit-preview", "Filtered deck — edit (filled, preview mode)", () => (
    <FilteredDeckSheet
      open
      onOpenChange={noop}
      deckId={7}
      api={{
        ...base,
        schedulerFilteredGet: (id) =>
          ok({
            id,
            name: "Cram: Japanese verbs",
            config: {
              reschedule: false,
              searchTerms: [
                { search: "deck:Japanese is:review", limit: 200, order: "relativeOverdueness" },
                { search: "tag:leech", limit: 50, order: "lapses" },
              ],
              previewAgainSecs: 60,
              previewHardSecs: 600,
              previewGoodSecs: 0,
            },
          }),
      }}
    />
  )),
  section("filtered-worst", "Filtered deck — worst case", () => (
    <FilteredDeckSheet
      open
      onOpenChange={noop}
      deckId={8}
      api={{
        ...base,
        searchCards: () => ok(Array.from({ length: 99_999 }, (_, i) => i + 1)),
        schedulerFilteredGet: (id) =>
          ok({
            id,
            name: "Cram: an exceptionally long filtered deck name that keeps going and going",
            config: {
              reschedule: true,
              searchTerms: [
                {
                  search:
                    'deck:"Medicine::Anatomy::Upper limb::Brachial plexus" (is:due OR is:learn) -tag:suspended-by-me prop:ease<2.5',
                  limit: 99_999,
                  order: "relativeOverdueness",
                },
                { search: "tag:leech", limit: 50, order: "lapses" },
              ],
              previewAgainSecs: 60,
              previewHardSecs: 600,
              previewGoodSecs: 0,
            },
          }),
      }}
    />
  )),
  section("filtered-loading", "Filtered deck — loading", () => (
    <FilteredDeckSheet
      open
      onOpenChange={noop}
      deckId={0}
      api={{ ...base, schedulerFilteredGet: never }}
    />
  )),
  section("filtered-error", "Filtered deck — load error", () => (
    <FilteredDeckSheet open onOpenChange={noop} deckId={0} api={failing} />
  )),
  section("custom-study-empty", "Custom Study — empty (nothing available)", () => (
    <CustomStudyDialog open onOpenChange={noop} deckId={1} api={customEmpty} />
  )),
  section("custom-study", "Custom Study — filled", () => (
    <CustomStudyDialog open onOpenChange={noop} deckId={1} api={customApi} />
  )),
  section("custom-study-worst", "Custom Study — worst case", () => (
    <CustomStudyDialog open onOpenChange={noop} deckId={1} api={customWorst} />
  )),
  section("custom-study-error", "Custom Study — load error", () => (
    <CustomStudyDialog open onOpenChange={noop} deckId={1} api={failing} />
  )),
];
