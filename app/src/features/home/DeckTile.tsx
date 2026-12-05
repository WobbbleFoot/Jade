/**
 * A deck tile on Today (DESIGN_SYSTEM §3 "Deck tile", §5.1): the name as the tile's title (it
 * opens the deck; two lines at most, the whole name in a tooltip), a thin bar split into new,
 * learning and to review, the counts as dot, number and label, the subdecks on one line, and a
 * Study pill that is always there. Flat at rest; on hover it lifts (`lift`).
 *
 * Counts come from core (`study_deck_tree`); this only lays them out.
 */
import { ChevronRight, Filter } from "lucide-react";
import { useRef } from "react";
import { withSharedTitle } from "../../app-frame/screen-transition";
import { Button } from "../../design/primitives/Button";
import { Tile } from "../../design/primitives/Tile";
import { Tooltip } from "../../design/primitives/Tooltip";
import { revealBelowFold } from "../../design/reveal";
import type { DeckId, DeckTreeNodeWithCounts } from "../../ipc/bindings";
import { subdeckNames } from "./model";
import { STRINGS } from "./strings";

export interface DeckTileProps {
  deck: DeckTreeNodeWithCounts;
  onOpen: (id: DeckId) => void;
  onStudy: (id: DeckId) => void;
}

const KINDS = [
  { key: "newCount", dot: "bg-count-new", label: STRINGS.summary.new },
  { key: "learnCount", dot: "bg-count-learn", label: STRINGS.summary.learning },
  { key: "reviewCount", dot: "bg-count-review", label: STRINGS.summary.toReview },
] as const;

export function DeckTile({ deck, onOpen, onStudy }: DeckTileProps) {
  const subdecks = STRINGS.decks.subdecks(subdeckNames(deck));
  // The name glides into the deck page's title (§2.5 "Shared element").
  const name = useRef<HTMLSpanElement>(null);
  return (
    <li className="flex min-w-0">
      <Tile
        as="article"
        aria-label={deck.name}
        data-deck-tile=""
        // Fades and rises as it first scrolls into view, when drawn below the fold (§2.5 Scroll).
        ref={revealBelowFold}
        className="lift flex min-w-0 flex-1 flex-col gap-3"
      >
        <h3 className="min-w-0 text-tile-title text-label">
          <Tooltip content={deck.name}>
            <button
              type="button"
              data-screen-intent="deck"
              onClick={() => {
                withSharedTitle(name.current, () => {
                  onOpen(deck.deckId);
                });
              }}
              className="flex w-full min-w-0 items-start gap-2 rounded-sm text-start"
            >
              {deck.filtered && (
                <Filter
                  aria-label={STRINGS.decks.filtered}
                  className="mt-1 size-5 shrink-0 text-label-2"
                />
              )}
              <span ref={name} className="line-clamp-2 min-w-0 flex-1 break-words">
                {deck.name}
              </span>
              <ChevronRight
                aria-hidden="true"
                className="mt-1 size-5 shrink-0 text-label-3 rtl:-scale-x-100"
              />
            </button>
          </Tooltip>
        </h3>

        {/* The day's cards split by kind; drawn for the eye, the counts below speak for it. */}
        <div aria-hidden="true" className="flex h-1.5 gap-0.5 overflow-hidden rounded-full">
          {KINDS.map(({ key, dot }) =>
            deck[key] > 0 ? (
              <span key={key} className={`${dot} rounded-full`} style={{ flexGrow: deck[key] }} />
            ) : null,
          )}
        </div>

        <p className="text-ui text-label-2">
          <span className="sr-only">
            {STRINGS.decks.counts(deck.newCount, deck.learnCount, deck.reviewCount)}
          </span>
          <span aria-hidden="true" className="flex flex-wrap gap-x-3 gap-y-1">
            {KINDS.map(({ key, dot, label }) =>
              deck[key] > 0 ? (
                <bdi key={key} className="inline-flex items-center gap-1.5">
                  <span className={`size-2 shrink-0 rounded-full ${dot}`} />
                  <span className="font-semibold text-label tabular-nums">
                    {STRINGS.count(deck[key])}
                  </span>
                  {label}
                </bdi>
              ) : null,
            )}
          </span>
        </p>

        <div className="mt-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2">
          {subdecks && (
            <p className="min-w-0 flex-1 truncate text-ui text-label-2" title={subdecks}>
              {subdecks}
            </p>
          )}
          <Button
            aria-label={STRINGS.decks.study(deck.name)}
            data-screen-intent="study"
            onClick={() => {
              onStudy(deck.deckId);
            }}
          >
            {STRINGS.menu.study}
          </Button>
        </div>
      </Tile>
    </li>
  );
}
