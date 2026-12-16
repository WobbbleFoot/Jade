/**
 * Insights Deck screen (P18.05b1, plan §8.3): breadcrumb with the full deck path, the two links,
 * the KPI tiles and Trouble spots. The Period control and Back live in the screen header
 * (`InsightsScreen`) because the period is shared with the Dashboard.
 *
 * Data comes through the shared read hooks (`stats` prefix, so a card change refetches).
 * Navigation is by callbacks: the app frame wires them in P18.06.
 */
import { Fragment, type ReactNode } from "react";
import { EmptyState } from "../../design/primitives/EmptyState";
import { Skeleton } from "../../design/primitives/Skeleton";
import { KPI_CARD } from "../../design/insights/KpiCard";
import type { InsightsPeriod, MasteryMethod } from "../../ipc/bindings";
import type { MapTheme } from "../../design/insights/tile-logic";
import { deckSearch } from "../deck/model";
import { CardMap, type CardMapProps } from "./CardMap";
import { DeckTiles } from "./DeckTiles";
import { LoadError } from "./LoadError";
import { STRINGS } from "./strings";
import { LINK_CLASS, TroublePanel } from "./TroublePanel";
import { useDeckInsightsLoad, useTroubleSpotsLoad } from "./useInsightsTree";

export interface DeckScreenProps {
  deckId: number;
  period: InsightsPeriod;
  /** The deck's full name when the caller already has it (the Dashboard tree does). */
  fullName?: string | undefined;
  masteryMethod?: MasteryMethod | undefined;
  /** Shows the streak line on the Consistency tile (Settings, P18.07). Default off. */
  showDeckStreak?: boolean | undefined;
  onOpenBrowser: (search: string) => void;
  onOpenCharts: (deckId: number) => void;
  /** Card Map colour theme from Settings (P18.07). Default "lastAnswer". */
  mapTheme?: MapTheme | undefined;
  /** A Card Map tile or table row was opened (P18.05c shows the card). */
  onOpenCard?: CardMapProps["onOpenCard"];
  /** Level of the deck title (the screen title level in the app). */
  headingLevel?: 1 | 2 | 3 | 4 | undefined;
}

const TILE_COUNT = 6;

function Breadcrumb({ fullName }: { fullName: string }) {
  const parts = fullName.split("::");
  return (
    // A labelled list, not a `nav` landmark: the app already has its navigation landmarks, and
    // several Deck screens on one page (the gallery) would repeat the same landmark name.
    <ol
      aria-label={STRINGS.deck.path}
      className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-ui text-label-2"
    >
      {parts.map((part, i) => {
        const last = i === parts.length - 1;
        return (
          <Fragment key={i}>
            <li
              aria-current={last ? "page" : undefined}
              className="min-w-0 [overflow-wrap:anywhere]"
            >
              {part}
            </li>
            {!last && (
              <li aria-hidden="true" className="text-label-3">
                ›
              </li>
            )}
          </Fragment>
        );
      })}
    </ol>
  );
}

export function DeckScreen({
  deckId,
  period,
  fullName: givenName,
  masteryMethod = "maturity",
  showDeckStreak = false,
  onOpenBrowser,
  onOpenCharts,
  mapTheme,
  onOpenCard,
  headingLevel = 1,
}: DeckScreenProps) {
  const deck = useDeckInsightsLoad(deckId, period, showDeckStreak);
  const trouble = useTroubleSpotsLoad(deckId);
  const Heading = ({ 1: "h1", 2: "h2", 3: "h3", 4: "h4" } as const)[headingLevel];
  const inner = Math.min(headingLevel + 1, 4) as 2 | 3 | 4;

  const data = deck.load.state === "ok" ? deck.load.data : null;
  const fullName = data?.node.fullName ?? givenName;
  const leaf = data?.node.name ?? fullName?.split("::").at(-1) ?? STRINGS.title;
  const empty = data !== null && data.node.cardCount === 0;

  let body: ReactNode;
  if (deck.load.state === "loading") {
    body = (
      <div
        role="status"
        aria-busy="true"
        aria-label={STRINGS.deck.loading}
        className="grid gap-3 @min-[40rem]:grid-cols-2 @min-[64rem]:grid-cols-3"
      >
        {Array.from({ length: TILE_COUNT }, (_, i) => (
          // Not a `KpiCard`: an empty tile title would be an empty heading. Same surface, radius
          // and padding as the real tile, and lines as tall as the ones they stand for.
          <div key={i} data-tile="" className={KPI_CARD}>
            <Skeleton className="h-[1lh] w-1/2 text-ui" />
            <Skeleton className="h-[1lh] w-24 rounded-sm text-display" />
            <Skeleton className="h-[1lh] w-32 rounded-xs text-ui" />
          </div>
        ))}
      </div>
    );
  } else if (deck.load.state === "error") {
    body = <LoadError error={deck.load.error} onRetry={deck.reload} headingLevel={inner} />;
  } else if (empty) {
    body = <EmptyState size="inline" headingLevel={inner} title={STRINGS.deck.empty} />;
  } else {
    body = (
      <>
        {data !== null && (
          <DeckTiles
            data={data}
            period={period}
            masteryMethod={masteryMethod}
            showDeckStreak={showDeckStreak}
            headingLevel={inner}
          />
        )}
        <TroublePanel
          load={trouble.load}
          onRetry={trouble.reload}
          onOpenBrowser={onOpenBrowser}
          headingLevel={inner}
        />
        <CardMap deckId={deckId} mapTheme={mapTheme} onOpenCard={onOpenCard} headingLevel={inner} />
      </>
    );
  }

  return (
    <div className="@container min-h-0 min-w-0 flex-1 overflow-auto">
      {/* The shell's inset (`px-8`, no page cap, §5.8a) and its bottom margin; tiles 12 px apart
          (§2.3). The header's own 12 px makes the title-to-tile gap the shell's 24 px. */}
      <div className="flex flex-col gap-3 px-8 pb-8">
        <header className="flex flex-col gap-2 pb-3">
          {fullName !== undefined ? (
            <Breadcrumb fullName={fullName} />
          ) : (
            <Skeleton className="h-4 w-40" />
          )}
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
            <Heading className="min-w-0 text-screen-title text-label [overflow-wrap:anywhere]">
              {leaf}
            </Heading>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-ui">
              <a
                href="#charts"
                className={LINK_CLASS}
                onClick={(e) => {
                  e.preventDefault();
                  onOpenCharts(deckId);
                }}
              >
                {STRINGS.deck.charts}
              </a>
              {fullName !== undefined && (
                <a
                  href="#browser"
                  className={LINK_CLASS}
                  onClick={(e) => {
                    e.preventDefault();
                    onOpenBrowser(deckSearch(fullName));
                  }}
                >
                  {STRINGS.deck.browser}
                </a>
              )}
            </div>
          </div>
        </header>
        {body}
      </div>
    </div>
  );
}
