/**
 * The main window's screens. Each one is a feature module (ui-study, ui-authoring) loaded lazily;
 * a module that isn't in the tree yet falls back to a placeholder, so the frame never depends on
 * an unmerged branch.
 *
 *   today  → features/home/TodayScreen      (P11.01)
 *   study  → features/study/StudyScreen     (P11.04)
 *   stats  → features/stats/StatsScreen     (P11.14, main window only: A-Q24)
 *   insights → features/insights/InsightsRoute (P18.06, main window: A-Q24)
 *   browse → features/browser/Browser       (P11.09, also detachable: A-Q24)
 *   deck   → features/deck/DeckOverview     (P11.02, route `deck/<id>`)
 *   notetypes → features/notetypes/NotetypesManager (P11.13)
 *   settings  → features/settings/SettingsWindow    (P11.15)
 *   decks  → features/home/DecksScreen      (AW-REF-a: the deck tree, moved from Today)
 *
 * Sheets over the current screen (`DEFAULT_OVERLAYS`): import and export (P11.16), card info (P11.18).
 *
 * About is not a screen (A-Q8): the `about` action opens the About window (P16.01).
 */
import {
  CalendarCheck,
  ChartColumn,
  GraduationCap,
  Lightbulb,
  Layers,
  Search,
  Settings,
  SquareStack,
} from "lucide-react";
import { type ComponentType, lazy, type ReactNode, Suspense } from "react";
import { pinnedDeck } from "../features/stats/pinned-deck";
import { EmptyState } from "../design/primitives/EmptyState";
import { Spinner } from "../design/primitives/Spinner";
import type { ScreenId } from "./navigation";
import { STRINGS } from "./strings";

export const SCREEN_ICONS: Readonly<Record<ScreenId, ReactNode>> = {
  today: <CalendarCheck aria-hidden="true" />,
  decks: <Layers aria-hidden="true" />,
  browse: <Search aria-hidden="true" />,
  stats: <ChartColumn aria-hidden="true" />,
  insights: <Lightbulb aria-hidden="true" />,
  study: <GraduationCap aria-hidden="true" />,
  deck: <Layers aria-hidden="true" />,
  notetypes: <SquareStack aria-hidden="true" />,
  settings: <Settings aria-hidden="true" />,
};

/** What the frame hands each screen: its route parameter and the navigation it may need. */
export interface ScreenContext {
  /** The route parameter (a deck name for `study`, a search for `browse`). */
  param?: string | undefined;
  /** Leave the screen (Back). */
  onExit: () => void;
  /** The screen Back returns to; undefined when there is nothing to go back to. */
  from?: ScreenId | undefined;
  /** Open Browse on a search, in this window. */
  onBrowse: (search: string) => void;
  /** Open a deck's overview (`deck/<id>`). */
  onOpenDeck: (deckId: number) => void;
  /** Start studying (the current deck). */
  onStudy: () => void;
  /** Open Statistics for a deck (Insights "Detailed charts"). */
  onOpenStats: (deckId: number) => void;
  /** Open the Card Info sheet on a card (Insights "Full card info"). */
  onOpenCardInfo: (cardId: number) => void;
}

/**
 * The deck page's Back (AW-REF-b): with history it always goes back, whichever screen or overlay
 * opened the deck, and its label names Today or Decks, else just "Back"; with none it goes to Decks.
 */
export function deckBack(from: ScreenId | undefined): {
  back: boolean;
  backTo: "today" | "decks" | "back";
} {
  if (from === undefined) return { back: false, backTo: "decks" };
  return { back: true, backTo: from === "today" || from === "decks" ? from : "back" };
}

/** A screen component as the frame mounts it. */
export type ScreenComponent = ComponentType<ScreenContext>;
export type ScreenRegistry = Partial<Record<ScreenId, ScreenComponent>>;

/** The props each feature module accepts (only what the frame passes). */
interface FeatureProps {
  today: { onOpenDeck?: (id: number) => void; onStudy?: () => void };
  decks: {
    onOpenDeck?: (id: number) => void;
    onStudy?: () => void;
    onOpenStats?: (id: number) => void;
  };
  deck: {
    deckId: number;
    onStudy?: () => void;
    onBack?: () => void;
    backTo?: "today" | "decks" | "back";
    onOpenStats?: (id: number) => void;
  };
  notetypes: Record<string, never>;
  settings: Record<string, never>;
  study: { deckName: string; onExit?: () => void; onBrowse?: (search: string) => void };
  stats: {
    onBrowse?: (search: string) => void;
    defaultScope?: "collection" | "deck";
    deckSearch?: string;
  };
  insights: {
    onOpenBrowser?: (search: string) => void;
    onOpenCharts?: (deckId: number) => void;
    onOpenCardInfo?: (cardId: number) => void;
  };
  browse: { initialSearch?: string };
}

type Loader = () => Promise<Record<string, unknown>>;

// Globs resolve to `{}` when a file doesn't exist yet: no build or type error, just a placeholder.
const MODULES: Record<string, Loader> = import.meta.glob<Record<string, unknown>>([
  "../features/home/TodayScreen.tsx",
  "../features/home/DecksScreen.tsx",
  "../features/study/StudyScreen.tsx",
  "../features/stats/StatsScreen.tsx",
  "../features/insights/InsightsRoute.tsx",
  "../features/browser/Browser.tsx",
  "../features/deck/DeckOverview.tsx",
  "../features/notetypes/NotetypesManager.tsx",
  "../features/settings/SettingsWindow.tsx",
  "../features/import/ImportSheet.tsx",
  "../features/import/ExportSheet.tsx",
  "../features/card-info/CardInfo.tsx",
  "../features/filtered/FilteredDeckSheet.tsx",
  "../features/filtered/CustomStudyDialog.tsx",
]);

function feature<P>(path: string, exportName: string): ComponentType<P> | null {
  const load = MODULES[path];
  if (!load) return null;
  return lazy(async () => {
    const component = (await load())[exportName] as ComponentType<P> | undefined;
    if (!component) throw new Error(`${path} has no export ${exportName}`);
    return { default: component };
  });
}

const PRELOADABLE = {
  today: "../features/home/TodayScreen.tsx",
  study: "../features/study/StudyScreen.tsx",
} as const;

/**
 * Starts fetching a screen's code without rendering it (SIZE-2). `today` is requested before
 * React starts, so the first screen's chunk loads alongside the frame instead of after its first
 * render (index.html also carries `modulepreload` links for it; vite.config.ts). `study` is
 * requested once the window is idle, so "Study All" opens without a loading state. A failure is
 * ignored here: rendering the screen imports it again and reports the error.
 */
export function preloadScreen(screen: keyof typeof PRELOADABLE): void {
  MODULES[PRELOADABLE[screen]]?.().catch(() => undefined);
}

const Today = feature<FeatureProps["today"]>(PRELOADABLE.today, "TodayScreen");
const Study = feature<FeatureProps["study"]>(PRELOADABLE.study, "StudyScreen");
const Decks = feature<FeatureProps["decks"]>("../features/home/DecksScreen.tsx", "DecksScreen");
const Stats = feature<FeatureProps["stats"]>("../features/stats/StatsScreen.tsx", "StatsScreen");
const Insights = feature<FeatureProps["insights"]>(
  "../features/insights/InsightsRoute.tsx",
  "InsightsRoute",
);
const Browse = feature<FeatureProps["browse"]>("../features/browser/Browser.tsx", "Browser");

const Deck = feature<FeatureProps["deck"]>("../features/deck/DeckOverview.tsx", "DeckOverview");
const Notetypes = feature<FeatureProps["notetypes"]>(
  "../features/notetypes/NotetypesManager.tsx",
  "NotetypesManager",
);
const Settings_ = feature<FeatureProps["settings"]>(
  "../features/settings/SettingsWindow.tsx",
  "SettingsWindow",
);

/** The screens found in the tree, adapted to `ScreenContext`. */
export const DEFAULT_SCREENS: ScreenRegistry = {
  ...(Today && {
    today: ({ onOpenDeck, onStudy }: ScreenContext) => (
      <Today onOpenDeck={onOpenDeck} onStudy={onStudy} />
    ),
  }),
  ...(Decks && {
    decks: ({ onOpenDeck, onStudy, onOpenStats }: ScreenContext) => (
      <Decks onOpenDeck={onOpenDeck} onStudy={onStudy} onOpenStats={onOpenStats} />
    ),
  }),
  ...(Deck && {
    deck: ({ param, onStudy, onExit, from, onOpenStats }: ScreenContext) => {
      const { back, backTo } = deckBack(from);
      return (
        <Deck
          deckId={Number(param)}
          onStudy={onStudy}
          backTo={backTo}
          onOpenStats={onOpenStats}
          {...(back && { onBack: onExit })}
        />
      );
    },
  }),
  ...(Notetypes && { notetypes: () => <Notetypes /> }),
  ...(Settings_ && { settings: () => <Settings_ /> }),
  ...(Study && {
    study: ({ param, onExit, onBrowse }: ScreenContext) => (
      <Study deckName={param ?? ""} onExit={onExit} onBrowse={onBrowse} />
    ),
  }),
  // Param: a `deck:"Name"` search (from Insights' "Detailed charts") scopes Statistics to that
  // deck without touching the collection; the older "deck" means the current deck.
  ...(Stats && {
    stats: ({ param, onBrowse }: ScreenContext) => {
      const deck = pinnedDeck(param);
      return (
        <Stats
          onBrowse={onBrowse}
          {...(deck !== null && { deckSearch: deck })}
          {...(param === "deck" && { defaultScope: "deck" as const })}
        />
      );
    },
  }),
  ...(Insights && {
    insights: ({ onBrowse, onOpenStats, onOpenCardInfo }: ScreenContext) => (
      <Insights
        onOpenBrowser={onBrowse}
        onOpenCharts={onOpenStats}
        onOpenCardInfo={onOpenCardInfo}
      />
    ),
  }),
  ...(Browse && {
    browse: ({ param }: ScreenContext) => <Browse initialSearch={param ?? ""} />,
  }),
};

/** A sheet the frame opens over the current screen. */
export interface OverlayProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The deck of the current route (`deck/<id>`), when there is one. */
  deckId?: number | undefined;
  /** Opens a deck screen (after a filtered deck was saved). */
  onOpenDeck?: ((id: number) => void) | undefined;
  /** Goes to Study (after custom study built a deck). */
  onStudy?: (() => void) | undefined;
  /** The card the Card Info sheet shows (handed over by Insights); none = the "no card" state. */
  cardId?: number | undefined;
  /** Opens Browse on a search and closes the overlay (Card Info's Browse: `cid:<id>`). */
  onBrowse?: ((search: string) => void) | undefined;
}
export type OverlayId = "import" | "export" | "cardInfo" | "newFilteredDeck" | "customStudy";
export type OverlayRegistry = Partial<Record<OverlayId, ComponentType<OverlayProps>>>;

const ImportSheet = feature<OverlayProps>("../features/import/ImportSheet.tsx", "ImportSheet");
const ExportSheet = feature<OverlayProps>("../features/import/ExportSheet.tsx", "ExportSheet");
// The sheet chrome (Base UI dialog) loads with Card Info, not with the frame.
const CardInfo = feature<{ cardId: number | null }>(
  "../features/card-info/CardInfo.tsx",
  "CardInfo",
);
const CardInfoOverlay = lazy(() => import("./CardInfoOverlay"));
const FilteredDeckSheet = feature<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deckId: number;
  initialSearch?: string | undefined;
  onSaved?: (deckId: number) => void;
}>("../features/filtered/FilteredDeckSheet.tsx", "FilteredDeckSheet");
const CustomStudyDialog = feature<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  deckId: number;
  onApplied?: (builtDeck: boolean) => void;
}>("../features/filtered/CustomStudyDialog.tsx", "CustomStudyDialog");

/** The overlays found in the tree. Card Info shows the "no card" state until a card is selected. */
export const DEFAULT_OVERLAYS: OverlayRegistry = {
  ...(ImportSheet && { import: ImportSheet }),
  ...(ExportSheet && { export: ExportSheet }),
  // deckId 0 creates; the Browser has no search hook yet, so no initialSearch is passed.
  ...(FilteredDeckSheet && {
    newFilteredDeck: ({ open, onOpenChange, onOpenDeck }: OverlayProps) => (
      <FilteredDeckSheet
        open={open}
        onOpenChange={onOpenChange}
        deckId={0}
        onSaved={(id) => {
          onOpenDeck?.(id);
        }}
      />
    ),
  }),
  ...(CustomStudyDialog && {
    customStudy: ({ open, onOpenChange, deckId, onStudy }: OverlayProps) => (
      <CustomStudyDialog
        open={open && deckId !== undefined}
        onOpenChange={onOpenChange}
        deckId={deckId ?? 0}
        onApplied={(built) => {
          if (built) onStudy?.();
        }}
      />
    ),
  }),
  ...(CardInfo && { cardInfo: CardInfoOverlay }),
};

/**
 * One h1 per page: the frame's title is a plain label, so each screen owns its h1. These render
 * a visible one (greeting, "Statistics", the deck name); every other screen, and the placeholder,
 * gets a screen-reader-only h1 from `Screen`.
 */
const SCREENS_WITH_OWN_H1: ReadonlySet<ScreenId> = new Set([
  "today",
  "decks",
  "stats",
  "insights",
  "deck",
]);

/** Stand-in for a screen whose module isn't in the tree yet. */
export function PlaceholderScreen({ screen }: { screen: ScreenId }) {
  return (
    <EmptyState
      icon={SCREEN_ICONS[screen]}
      title={STRINGS.screens[screen]}
      description={STRINGS.placeholders[screen]}
    />
  );
}

function Loading() {
  return (
    <p
      aria-busy="true"
      className="flex min-h-full items-center justify-center gap-2 p-8 text-ui text-label-2"
    >
      <Spinner />
      {STRINGS.loading}
    </p>
  );
}

export function Screen({
  screen,
  registry = DEFAULT_SCREENS,
  ...context
}: ScreenContext & { screen: ScreenId; registry?: ScreenRegistry | undefined }) {
  const Component = registry[screen];
  const ownsH1 = Component !== undefined && SCREENS_WITH_OWN_H1.has(screen);
  return (
    <>
      {!ownsH1 && <h1 className="sr-only">{STRINGS.screens[screen]}</h1>}
      {Component ? (
        <Suspense fallback={<Loading />}>
          <Component {...context} />
        </Suspense>
      ) : (
        <PlaceholderScreen screen={screen} />
      )}
    </>
  );
}
