/**
 * Gallery entries for the filtered-deck sheet and Custom Study (P12.02). Registration in
 * `dev-gallery/registry.ts` and `section-ids.ts` is master-owned: add `...FILTERED_SECTIONS`.
 */
import { useState } from "react";
import { Button } from "../../design/primitives";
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

/** Sheets are modal overlays, so each entry is a button that opens its sheet. */
function Launcher({
  label,
  render,
}: {
  label: string;
  render: (open: boolean, set: (o: boolean) => void) => React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        onClick={() => {
          setOpen(true);
        }}
      >
        {label}
      </Button>
      {render(open, setOpen)}
    </>
  );
}

const section = (
  id: string,
  title: string,
  render: (open: boolean, set: (o: boolean) => void) => React.ReactNode,
): GallerySection => ({
  id,
  title,
  group: "Frame",
  covers: [],
  render: () => <Launcher label={`Open: ${title}`} render={render} />,
});

export const FILTERED_SECTIONS: GallerySection[] = [
  section("filtered-create", "Filtered deck — create", (open, set) => (
    <FilteredDeckSheet
      open={open}
      onOpenChange={set}
      deckId={0}
      initialSearch="is:due tag:ve"
      api={base}
    />
  )),
  section("filtered-edit-preview", "Filtered deck — edit (preview mode)", (open, set) => (
    <FilteredDeckSheet
      open={open}
      onOpenChange={set}
      deckId={7}
      api={{
        ...base,
        schedulerFilteredGet: (id) =>
          ok({
            id,
            name: "Cram: an exceptionally long filtered deck name that keeps going and going",
            config: {
              reschedule: false,
              searchTerms: [
                { search: "deck:Japanese is:review", limit: 99_999, order: "relativeOverdueness" },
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
  section("filtered-loading", "Filtered deck — loading", (open, set) => (
    <FilteredDeckSheet
      open={open}
      onOpenChange={set}
      deckId={0}
      api={{ ...base, schedulerFilteredGet: never }}
    />
  )),
  section("filtered-error", "Filtered deck — load error", (open, set) => (
    <FilteredDeckSheet open={open} onOpenChange={set} deckId={0} api={failing} />
  )),
  section("custom-study", "Custom Study", (open, set) => (
    <CustomStudyDialog open={open} onOpenChange={set} deckId={1} api={customApi} />
  )),
  section("custom-study-error", "Custom Study — load error", (open, set) => (
    <CustomStudyDialog open={open} onOpenChange={set} deckId={1} api={failing} />
  )),
];
