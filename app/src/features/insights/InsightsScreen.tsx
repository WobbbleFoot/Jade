/**
 * Insights screen shell (P18.05a-c, plan §8.1-§8.4). Owns the sub-view state (dashboard, deck,
 * card), the Period choice and what Back must restore. While a card is open the Deck screen stays
 * mounted but hidden, so Back finds its filters, sort, view and scroll exactly as left. The
 * app frame route comes with P18.06; tests and the gallery render this component directly, inside
 * an `IpcQueryProvider`.
 *
 * Period is session state (D11): it lives here so the Deck screen shares it, and is not stored.
 */
import { ChevronLeft } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { SegmentedControl } from "../../design/primitives/SegmentedControl";
import { Tile } from "../../design/primitives/Tile";
import type { MapTheme } from "../../design/insights/tile-logic";
import type { CardId, InsightsNode, InsightsPeriod } from "../../ipc/bindings";
import { CardDetail } from "./CardDetail";
import { type CardStatRow } from "./card-stat-rows";
import { Dashboard } from "./Dashboard";
import { DeckScreen } from "./DeckScreen";
import { STRINGS } from "./strings";
import { useInsightsTree } from "./useInsightsTree";

/** Where the user is. */
export type SubView =
  | { kind: "dashboard" }
  | { kind: "deck"; deckId: number }
  | { kind: "card"; deckId: number; cardId: CardId; orderedIds: readonly CardId[] };

export interface InsightsScreenProps {
  /** Level of the screen title (1 in the app; the gallery nests several screens in a page). */
  headingLevel?: 1 | 2 | 3 | 4 | undefined;
  /** "Open in Browser" and every Trouble spots item (P18.06 wires it to the app frame). */
  onOpenBrowser?: ((search: string) => void) | undefined;
  /** "Detailed charts" (P18.06). */
  onOpenCharts?: ((deckId: number) => void) | undefined;
  /** Shows the streak on the Consistency tile; P18.07 feeds it from settings. Default off. */
  showDeckStreak?: boolean | undefined;
  /** Card Map colour theme; P18.07 feeds it from settings. The on-screen control sits on top. */
  mapTheme?: MapTheme | undefined;
  /** A Card Map tile or row was opened (the screen shows Card Detail itself; this is a hook). */
  onOpenCard?: ((cardId: CardId, orderedIds: readonly CardId[]) => void) | undefined;
  /** "Full card info" on Card Detail (the app frame opens the Card Info sheet). */
  onOpenCardInfo?: ((cardId: CardId) => void) | undefined;
  /** Rows under the tally on Card Detail; P18.07 feeds it from settings (see `normalizeCardStatRows`). */
  cardStatRows?: readonly CardStatRow[] | undefined;
}

const PERIODS = [
  { value: "week", label: STRINGS.period.week },
  { value: "month", label: STRINGS.period.month },
] as const satisfies readonly { value: InsightsPeriod; label: string }[];

const NOOP = () => undefined;

/**
 * The page inset (§2.3 `px-8`) without the page cap: the Dashboard is a data table, and a table
 * keeps its columns (§5.8a), so it takes the full width; the 980 px cap is for tile grids and
 * prose. The title and the tile's column share the inset, so they line up. No screen scroller:
 * the tree virtualises against its own scroller and the deck and card views own theirs.
 */
const PAGE = "flex w-full flex-col px-8";

export function InsightsScreen({
  headingLevel = 1,
  onOpenBrowser = NOOP,
  onOpenCharts = NOOP,
  showDeckStreak = false,
  mapTheme = "lastAnswer",
  onOpenCard,
  onOpenCardInfo,
  cardStatRows,
}: InsightsScreenProps) {
  const Heading = ({ 1: "h1", 2: "h2", 3: "h3", 4: "h4" } as const)[headingLevel];
  const [period, setPeriod] = useState<InsightsPeriod>("week");
  const [view, setView] = useState<SubView>({ kind: "dashboard" });
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  /** The deck to focus when the Dashboard reappears after Back (cleared by any other change). */
  const [restoreFocus, setRestoreFocus] = useState<number | null>(null);
  /** The element that opened Card Detail, to focus again on Back. */
  const opener = useRef<HTMLElement | null>(null);
  const scrollTop = useRef(0);
  const [scroll] = useState(() => ({
    get: () => scrollTop.current,
    set: (top: number) => {
      scrollTop.current = top;
    },
  }));
  // Keyed by period, so the Deck screen's Period change and Back share the Dashboard's data.
  const { load, reload } = useInsightsTree(period);

  // The entrance (§2.5) runs once, when the screen is inserted: after a visit to a deck, the
  // title and tile Back re-inserts carry no mark, so they don't rise again (NAV-JITTER).
  const [visited, setVisited] = useState(false);
  if (!visited && view.kind !== "dashboard") setVisited(true);
  const enter = (step: "1" | "2" | "3") => (visited ? undefined : step);

  const deckId = view.kind === "dashboard" ? null : view.deckId;
  const inCard = view.kind === "card";
  useLayoutEffect(() => {
    if (!inCard && opener.current) {
      if (opener.current.isConnected) opener.current.focus();
      opener.current = null;
    }
  }, [inCard]);

  // A deck or a card opened: what was pressed is gone, or inert behind the card. Focus goes to the
  // opened level's heading, as after a screen change (`followHeading`), so it never drops to the
  // page (WCAG 2.4.3). The heading does nothing on Enter, so a held key opens one level only, and
  // it is inside Card Detail, whose arrow keys work at once.
  const levels = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (view.kind === "dashboard") return;
    const active = document.activeElement;
    if (active !== null && active !== document.body && !active.closest("[inert]")) return;
    const heading = Array.from(
      levels.current?.querySelectorAll<HTMLElement>(`h${String(headingLevel)}`) ?? [],
    ).find((h) => !h.closest("[inert]"));
    if (!heading) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }, [view.kind, headingLevel]);

  const deckNode =
    deckId !== null && load.state === "ok"
      ? load.tree.nodes.find((n) => n.deckId === deckId)
      : undefined;

  const back =
    view.kind === "dashboard" ? null : (
      <Button
        variant="plain"
        icon={<ChevronLeft aria-hidden="true" className="rtl:rotate-180" />}
        onClick={() => {
          if (view.kind === "card") {
            setView({ kind: "deck", deckId: view.deckId });
          } else {
            setRestoreFocus(view.deckId);
            setView({ kind: "dashboard" });
          }
        }}
      >
        {STRINGS.back}
      </Button>
    );

  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col">
      <header
        className={`${PAGE} flex-row flex-wrap items-end justify-between gap-x-6 gap-y-3 pt-8 pb-6`}
      >
        {back}
        {view.kind === "dashboard" ? (
          <Heading data-enter={enter("1")} className="min-w-0 flex-1 text-screen-title text-label">
            {STRINGS.title}
          </Heading>
        ) : (
          <span className="flex-1" />
        )}
        {view.kind !== "card" && (
          <div data-enter={enter("2")}>
            <SegmentedControl
              aria-label={STRINGS.period.label}
              options={PERIODS}
              value={period}
              onValueChange={(next) => {
                setRestoreFocus(null);
                setPeriod(next);
              }}
            />
          </div>
        )}
      </header>
      <div ref={levels} className="relative flex min-h-0 flex-1 flex-col">
        {view.kind === "dashboard" && (
          // The tile is the same element in every state (loading, tree, empty, error), so it
          // carries its mark from the first render and data landing never replays the rise.
          <div className={`${PAGE} min-h-0 flex-1 pb-8`}>
            <Tile
              padding="none"
              data-enter={enter("3")}
              className="flex min-h-0 shrink flex-col overflow-clip px-3 py-2"
            >
              <Dashboard
                load={load}
                period={period}
                onRetry={reload}
                expanded={expanded}
                onExpandedChange={setExpanded}
                onOpenDeck={(node: InsightsNode) => {
                  setView({ kind: "deck", deckId: node.deckId });
                }}
                scroll={scroll}
                restoreFocusDeckId={restoreFocus}
              />
            </Tile>
          </div>
        )}
        {view.kind !== "dashboard" && (
          // Hidden, not unmounted, while a card is open: same size, so nothing re-lays out, and
          // its scroll positions, filters, sort and view survive until Back.
          <div
            className={`absolute inset-0 flex flex-col${inCard ? " invisible" : ""}`}
            inert={inCard}
            aria-hidden={inCard || undefined}
          >
            <DeckScreen
              deckId={view.deckId}
              period={period}
              fullName={deckNode?.fullName}
              masteryMethod={load.state === "ok" ? load.tree.masteryMethod : undefined}
              showDeckStreak={showDeckStreak}
              onOpenBrowser={onOpenBrowser}
              onOpenCharts={onOpenCharts}
              mapTheme={mapTheme}
              onOpenCard={(cardId, orderedIds) => {
                opener.current =
                  document.activeElement instanceof HTMLElement ? document.activeElement : null;
                setView({ kind: "card", deckId: view.deckId, cardId, orderedIds });
                onOpenCard?.(cardId, orderedIds);
              }}
              headingLevel={headingLevel}
            />
          </div>
        )}
        {view.kind === "card" && (
          <CardDetail
            cardId={view.cardId}
            orderedIds={view.orderedIds}
            cardStatRows={cardStatRows}
            fsrs={load.state === "ok" && load.tree.fsrsEnabled}
            headingLevel={headingLevel}
            onNavigate={(cardId) => {
              setView({ ...view, cardId });
            }}
            onBack={() => {
              setView({ kind: "deck", deckId: view.deckId });
            }}
            onOpenCardInfo={onOpenCardInfo}
          />
        )}
      </div>
    </div>
  );
}
