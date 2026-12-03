/**
 * What a screen shows while its code loads (DESIGN_SYSTEM §2.5 "Hold, then swap"): nothing for
 * the first 150 ms, so a fast load never flashes, then a skeleton shaped like the screen. A title
 * screen gets the shared page column with a title, a lead line and two tiles (as Today, Decks and
 * the deck page show while their data loads); a tool screen one block filling its area.
 *
 * The shapes are hidden from assistive tech; the container is `aria-busy` and carries the
 * visually hidden "Loading…" text. The pulse is opacity only, so it stays under Reduce Motion.
 */
import { SKELETON_BASE, SKELETON_SHAPES, useDelayedFlag } from "../design/primitives/Skeleton";
import { cx } from "../design/primitives/cx";
import { COLUMN, SCREEN } from "../features/home/layout";
import { STRINGS } from "./strings";

type Part = "title" | "lead" | "tile" | "area";

function Block({ part, className }: { part: Part; className: string }) {
  return (
    <span
      data-skeleton-part={part}
      className={cx(SKELETON_BASE, SKELETON_SHAPES.block, className)}
    />
  );
}

export function ScreenSkeleton({ kind }: { kind: "title" | "tool" }) {
  const visible = useDelayedFlag(true);
  const status = <p className="sr-only">{STRINGS.loading}</p>;
  if (kind === "tool")
    return (
      <div aria-busy="true" className="flex min-h-0 w-full min-w-0 flex-1 flex-col p-8">
        {status}
        {visible && (
          <div data-skeleton-shape="tool" aria-hidden="true" className="flex flex-1 flex-col">
            <Block part="area" className="min-h-48 flex-1 rounded-xl" />
          </div>
        )}
      </div>
    );
  return (
    <div aria-busy="true" className={SCREEN}>
      {status}
      {visible && (
        <div data-skeleton-shape="title" aria-hidden="true" className={COLUMN}>
          <div className="flex flex-col gap-4">
            <Block part="title" className="h-10 w-72 max-w-full" />
            <Block part="lead" className="h-5 w-96 max-w-full" />
          </div>
          <div className="@container">
            <div className="grid grid-cols-1 gap-3 @xl:grid-cols-2">
              <Block part="tile" className="h-44 rounded-xl" />
              <Block part="tile" className="h-44 rounded-xl" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
