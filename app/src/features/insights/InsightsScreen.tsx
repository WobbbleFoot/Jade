/**
 * Insights screen shell (P18.05a/b1, plan §8.1-§8.3). Owns the sub-view state (dashboard, then
 * deck; the card view arrives with P18.05c), the Period choice and what Back must restore. The
 * app frame route comes with P18.06; tests and the gallery render this component directly, inside
 * an `IpcQueryProvider`.
 *
 * Period is session state (D11): it lives here so the Deck screen shares it, and is not stored.
 */
import { ChevronLeft } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { SegmentedControl } from "../../design/primitives/SegmentedControl";
import type { MapTheme } from "../../design/insights/tile-logic";
import type { CardId, InsightsNode, InsightsPeriod } from "../../ipc/bindings";
import { Dashboard } from "./Dashboard";
import { DeckScreen } from "./DeckScreen";
import { STRINGS } from "./strings";
import { useInsightsTree } from "./useInsightsTree";

/** Where the user is. P18.05c adds `card`. */
export type SubView = { kind: "dashboard" } | { kind: "deck"; deckId: number };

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
  /** A Card Map tile or row was opened, with the filtered and sorted card ids (P18.05c). */
  onOpenCard?: ((cardId: CardId, orderedIds: readonly CardId[]) => void) | undefined;
}

const PERIODS = [
  { value: "week", label: STRINGS.period.week },
  { value: "month", label: STRINGS.period.month },
] as const satisfies readonly { value: InsightsPeriod; label: string }[];

const NOOP = () => undefined;

export function InsightsScreen({
  headingLevel = 1,
  onOpenBrowser = NOOP,
  onOpenCharts = NOOP,
  showDeckStreak = false,
  mapTheme = "lastAnswer",
  onOpenCard,
}: InsightsScreenProps) {
  const Heading = ({ 1: "h1", 2: "h2", 3: "h3", 4: "h4" } as const)[headingLevel];
  const [period, setPeriod] = useState<InsightsPeriod>("week");
  const [view, setView] = useState<SubView>({ kind: "dashboard" });
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  /** The deck to focus when the Dashboard reappears after Back (cleared by any other change). */
  const [restoreFocus, setRestoreFocus] = useState<number | null>(null);
  const scrollTop = useRef(0);
  const [scroll] = useState(() => ({
    get: () => scrollTop.current,
    set: (top: number) => {
      scrollTop.current = top;
    },
  }));
  // Keyed by period, so the Deck screen's Period change and Back share the Dashboard's data.
  const { load, reload } = useInsightsTree(period);

  const deckNode =
    view.kind === "deck" && load.state === "ok"
      ? load.tree.nodes.find((n) => n.deckId === view.deckId)
      : undefined;

  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col bg-content">
      <header className="flex items-center gap-3 border-b border-separator px-4 py-3">
        {view.kind === "deck" && (
          <Button
            variant="plain"
            icon={<ChevronLeft aria-hidden="true" className="rtl:rotate-180" />}
            onClick={() => {
              setRestoreFocus(view.deckId);
              setView({ kind: "dashboard" });
            }}
          >
            {STRINGS.back}
          </Button>
        )}
        {view.kind === "dashboard" ? (
          <Heading className="min-w-0 flex-1 truncate text-title-2">{STRINGS.title}</Heading>
        ) : (
          <span className="flex-1" />
        )}
        <SegmentedControl
          aria-label={STRINGS.period.label}
          options={PERIODS}
          value={period}
          onValueChange={(next) => {
            setRestoreFocus(null);
            setPeriod(next);
          }}
        />
      </header>
      {view.kind === "dashboard" ? (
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
      ) : (
        <DeckScreen
          deckId={view.deckId}
          period={period}
          fullName={deckNode?.fullName}
          masteryMethod={load.state === "ok" ? load.tree.masteryMethod : undefined}
          showDeckStreak={showDeckStreak}
          onOpenBrowser={onOpenBrowser}
          onOpenCharts={onOpenCharts}
          mapTheme={mapTheme}
          onOpenCard={onOpenCard}
          headingLevel={headingLevel}
        />
      )}
    </div>
  );
}
