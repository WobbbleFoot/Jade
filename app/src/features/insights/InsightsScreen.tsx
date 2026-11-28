/**
 * Insights screen shell (P18.05a, plan §8.1/§8.2). Owns the sub-view state (dashboard, then deck;
 * the card view arrives with P18.05c), the Period choice and what Back must restore. The app
 * frame route comes with P18.06; tests and the gallery render this component directly.
 *
 * Period is session state (D11): it lives here so the Deck screen shares it, and is not stored.
 */
import { ChevronLeft } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { SegmentedControl } from "../../design/primitives/SegmentedControl";
import { commands, type InsightsNode, type InsightsPeriod } from "../../ipc/bindings";
import { Dashboard } from "./Dashboard";
import { STRINGS } from "./strings";
import { type InsightsApi, useInsightsTree } from "./useInsightsTree";

/** Where the user is. P18.05b fills `deck`; P18.05c adds `card`. */
export type SubView = { kind: "dashboard" } | { kind: "deck"; deckId: number };

export interface InsightsScreenProps {
  api?: InsightsApi | undefined;
  /** Level of the screen title (1 in the app; the gallery nests several screens in a page). */
  headingLevel?: 1 | 2 | 3 | 4 | undefined;
}

const PERIODS = [
  { value: "week", label: STRINGS.period.week },
  { value: "month", label: STRINGS.period.month },
] as const satisfies readonly { value: InsightsPeriod; label: string }[];

export function InsightsScreen({ api = commands, headingLevel = 1 }: InsightsScreenProps) {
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
  const { load, reload } = useInsightsTree(api, period);

  const deckName =
    view.kind === "deck" && load.state === "ok"
      ? (load.tree.nodes.find((n) => n.deckId === view.deckId)?.fullName ?? null)
      : null;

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
        <Heading className="min-w-0 flex-1 truncate text-title-2">
          {view.kind === "deck" && deckName !== null ? deckName : STRINGS.title}
        </Heading>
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
        // Placeholder until P18.05b (Deck screen).
        <p className="p-4 text-body text-label-2">{STRINGS.deckPlaceholder}</p>
      )}
    </div>
  );
}
