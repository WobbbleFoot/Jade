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
import { QueryClientContext } from "@tanstack/react-query";
import {
  type ComponentProps,
  type ComponentType,
  createElement,
  lazy,
  type ReactNode,
  Suspense,
  useContext,
} from "react";
import type { ExportTarget } from "../features/import/target";
import { pinnedDeck } from "../features/stats/pinned-deck";
import type { NoteId } from "../ipc/bindings";
import { EmptyState } from "../design/primitives/EmptyState";
import { SCREEN_AGGREGATES } from "../ipc/invalidation";
import { type ScreenId, routeKey } from "./navigation";
import { STRINGS } from "./strings";
import { ScreenErrorBoundary } from "./ScreenErrorBoundary";
import { ReadyOnMount, ScreenReadyScope } from "./ScreenReady";
import { ScreenSkeleton } from "./ScreenSkeleton";
import { SrH1 } from "./SrH1";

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
  /**
   * Start studying: the deck the screen just made current (its id, so a stale read can't swap it),
   * null for the whole collection ("Study All"), or nothing for the current deck.
   */
  onStudy: (deckId?: number | null) => void;
  /**
   * Study reports its read of the deck it is studying (core's current deck), resolving to null for
   * the whole collection, none known, or Study gone. The frame's custom study from Study uses only
   * this, and waits for the read (AW-REF-c3 r2).
   */
  onStudyDeck?: ((deck: Promise<number | null>) => void) | undefined;
  /** Study's undo or redo made another deck current: its entry gives way to one on that deck. */
  onCurrentDeckChanged?: (() => void) | undefined;
  /**
   * How many times Custom Study has raised today's limits (OPTIONS-WINDOW-a): when it goes up while
   * the end screen shows, Study asks for cards again.
   */
  limitsRaised?: number | undefined;
  /** Open Statistics for a deck (Insights "Detailed charts"). */
  onOpenStats: (deckId: number) => void;
  /** Open the Card Info sheet on a card (Insights "Full card info"). */
  onOpenCardInfo: (cardId: number) => void;
  /** Open the Export sheet on these notes (Browse's Export Selection). */
  onExportNotes?: ((noteIds: NoteId[]) => void) | undefined;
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
  today: { onOpenDeck?: (id: number) => void; onStudy?: (deckId?: number | null) => void };
  decks: {
    onOpenDeck?: (id: number) => void;
    onStudy?: (deckId?: number | null) => void;
    onOpenStats?: (id: number) => void;
  };
  deck: {
    deckId: number;
    onStudy?: (deckId?: number | null) => void;
    onBack?: () => void;
    backTo?: "today" | "decks" | "back";
    onOpenStats?: (id: number) => void;
    onBrowse?: (search: string) => void;
  };
  notetypes: Record<string, never>;
  settings: Record<string, never>;
  study: {
    deckName: string;
    onExit?: () => void;
    onBrowse?: (search: string) => void;
    onStudyDeck?: ((deck: Promise<number | null>) => void) | undefined;
    onCurrentDeckChanged?: (() => void) | undefined;
    limitsRaised?: number | undefined;
  };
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
  browse: { initialSearch?: string; onExport?: ScreenContext["onExportNotes"] };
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

/** Modules already fetched, by path: their screens render on the first frame (below). */
const LOADED = new Map<string, Record<string, unknown>>();

/**
 * The features whose lazy component saw its module's import fail, by path: each one's renewer
 * (`feature`). React keeps a rejected import forever, so a feature here gets a fresh lazy from the
 * module's next successful fetch, by any path (a preload, the screen change's hold, Try Again), or
 * from a new visit to its screen (`renewIfFailed`), whichever comes first.
 */
const FAILED_IMPORTS = new Map<string, Set<() => void>>();

// Two fetches of one module at once (the screen change's hold and the visit) share one download:
// concurrent imports of a module share its module-map entry.
function fetchModule(path: string): Promise<Record<string, unknown>> | null {
  const load = MODULES[path];
  if (!load) return null;
  return load().then((module) => {
    LOADED.set(path, module);
    const renewers = FAILED_IMPORTS.get(path);
    FAILED_IMPORTS.delete(path);
    renewers?.forEach((renew) => {
      renew();
    });
    return module;
  });
}

/** A feature's component, and a fresh attempt at its code if its import failed. */
type Feature<P> = ComponentType<P> & {
  /**
   * Gives the feature a fresh lazy if its current one's import failed (it is in
   * `FAILED_IMPORTS`); does nothing otherwise, so a second call is harmless. A new visit to its
   * screen calls it once, before the screen first renders (`ScreenErrorBoundary`).
   */
  renewIfFailed: () => void;
};

/**
 * A feature module's component, loaded lazily. A stable wrapper that renders the feature's current
 * `lazy`: once that one's import fails it keeps the failure (React never asks again), so the feature
 * gets a fresh one from the module's next successful fetch (Try Again; a preload before the visit,
 * which then opens the screen on its first frame), or from a new visit (`renewIfFailed`), which
 * loads it as any visit does. Never while rendering: React retries a failed render, and each fresh
 * lazy fetches. A render error renews nothing: the lazy is fine, and the boundary mounts it again.
 */
function feature<P extends object>(path: string, exportName: string): Feature<P> | null {
  if (!MODULES[path]) return null;
  const pick = (module: Record<string, unknown>) => {
    const component = module[exportName] as ComponentType<P> | undefined;
    if (!component) throw new Error(`${path} has no export ${exportName}`);
    return { default: component };
  };
  const load = () =>
    lazy(() => {
      const ready = LOADED.get(path);
      // Already fetched (preloaded): a thenable that answers at once, so React renders the screen on
      // its first frame instead of committing the loading fallback for one frame (AW-MOTION: the
      // screen change's new snapshot must be the screen). React reads `lazy` through `.then`.
      if (ready)
        return {
          then: (resolve: (value: { default: ComponentType<P> }) => void) => {
            resolve(pick(ready));
          },
        } as unknown as Promise<{ default: ComponentType<P> }>;
      const pending = fetchModule(path);
      if (!pending) return Promise.reject(new Error(`${path} is missing`));
      return pending.then(pick, (error: unknown) => {
        // This lazy keeps the failure: renew it on the module's next fetch, or now if one that
        // ran alongside has already brought the module in.
        if (LOADED.has(path)) renew();
        else FAILED_IMPORTS.set(path, (FAILED_IMPORTS.get(path) ?? new Set()).add(renew));
        throw error;
      });
    });
  const renew = () => {
    current = load();
  };
  // In the set only while the current lazy is the one whose import failed (`renew` takes it out).
  const renewIfFailed = () => {
    const failed = FAILED_IMPORTS.get(path);
    if (!failed?.delete(renew)) return;
    if (failed.size === 0) FAILED_IMPORTS.delete(path);
    renew();
  };
  let current = load();
  // `createElement`, not `<Current />` through an alias: the React Compiler inlines the alias
  // into a lowercase tag, which renders as an unknown DOM element.
  function Feature(props: P) {
    return createElement(current, props);
  }
  return Object.assign(Feature, { renewIfFailed });
}

/** Where each main-window screen's code lives. */
const SCREEN_MODULES: Readonly<Record<ScreenId, string>> = {
  today: "../features/home/TodayScreen.tsx",
  decks: "../features/home/DecksScreen.tsx",
  study: "../features/study/StudyScreen.tsx",
  stats: "../features/stats/StatsScreen.tsx",
  insights: "../features/insights/InsightsRoute.tsx",
  browse: "../features/browser/Browser.tsx",
  deck: "../features/deck/DeckOverview.tsx",
  notetypes: "../features/notetypes/NotetypesManager.tsx",
  settings: "../features/settings/SettingsWindow.tsx",
};

/**
 * Fetches a screen's code without rendering it (SIZE-2, AW-MOTION). `today` is requested before
 * React starts, so the first screen's chunk loads alongside the frame (index.html also carries
 * `modulepreload` links for it; vite.config.ts); `study` once the window is idle; any screen when
 * the pointer or focus reaches something that leads to it, and on navigation, where the old
 * screen waits for it (the hold, `screen-transition.ts`); and by the error state's Try Again
 * (`ScreenErrorBoundary`). Never rejects, so callers may fire and forget: resolves to false when
 * the code failed to load (asking again may work: the intent listener does), true once there is
 * nothing left to fetch (loaded, or no module in the tree). A screen that has not rendered yet
 * imports its code itself when it first renders, and shows the error state if that fails; once it
 * has, rendering never asks again, but the next successful fetch here, or a new visit, renews it
 * (`feature`).
 */
export function preloadScreen(screen: ScreenId): Promise<boolean> {
  const path = SCREEN_MODULES[screen];
  if (LOADED.has(path)) return Promise.resolve(true);
  const pending = fetchModule(path);
  if (!pending) return Promise.resolve(true);
  return pending.then(
    () => true,
    () => false,
  );
}

const Today = feature<FeatureProps["today"]>(SCREEN_MODULES.today, "TodayScreen");
const Study = feature<FeatureProps["study"]>(SCREEN_MODULES.study, "StudyScreen");
const Decks = feature<FeatureProps["decks"]>(SCREEN_MODULES.decks, "DecksScreen");
const Stats = feature<FeatureProps["stats"]>(SCREEN_MODULES.stats, "StatsScreen");
const Insights = feature<FeatureProps["insights"]>(SCREEN_MODULES.insights, "InsightsRoute");
const Browse = feature<FeatureProps["browse"]>(SCREEN_MODULES.browse, "Browser");

const Deck = feature<FeatureProps["deck"]>(SCREEN_MODULES.deck, "DeckOverview");
const Notetypes = feature<FeatureProps["notetypes"]>(SCREEN_MODULES.notetypes, "NotetypesManager");
const Settings_ = feature<FeatureProps["settings"]>(SCREEN_MODULES.settings, "SettingsWindow");

/** Each app screen's fresh attempt at code that failed to load, for a new visit (`Screen`). */
const RENEW_IF_FAILED: Readonly<Record<ScreenId, (() => void) | undefined>> = {
  today: Today?.renewIfFailed,
  decks: Decks?.renewIfFailed,
  study: Study?.renewIfFailed,
  stats: Stats?.renewIfFailed,
  insights: Insights?.renewIfFailed,
  browse: Browse?.renewIfFailed,
  deck: Deck?.renewIfFailed,
  notetypes: Notetypes?.renewIfFailed,
  settings: Settings_?.renewIfFailed,
};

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
    deck: ({ param, onStudy, onExit, from, onOpenStats, onBrowse }: ScreenContext) => {
      const { back, backTo } = deckBack(from);
      return (
        <Deck
          deckId={Number(param)}
          onStudy={onStudy}
          backTo={backTo}
          onOpenStats={onOpenStats}
          onBrowse={onBrowse}
          {...(back && { onBack: onExit })}
        />
      );
    },
  }),
  ...(Notetypes && { notetypes: () => <Notetypes /> }),
  ...(Settings_ && { settings: () => <Settings_ /> }),
  ...(Study && {
    study: ({
      param,
      onExit,
      onBrowse,
      onStudyDeck,
      onCurrentDeckChanged,
      limitsRaised,
    }: ScreenContext) => (
      <Study
        deckName={param ?? ""}
        onExit={onExit}
        onBrowse={onBrowse}
        onStudyDeck={onStudyDeck}
        onCurrentDeckChanged={onCurrentDeckChanged}
        limitsRaised={limitsRaised}
      />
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
    browse: ({ param, onExportNotes }: ScreenContext) => (
      <Browse initialSearch={param ?? ""} onExport={onExportNotes} />
    ),
  }),
};

/** A sheet the frame opens over the current screen. */
export interface OverlayProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * The deck of the current route (`deck/<id>`), when there is one; for `filteredDeckOptions` the
   * filtered deck to edit.
   */
  deckId?: number | undefined;
  /** Opens a deck screen (after a filtered deck was saved). */
  onOpenDeck?: ((id: number) => void) | undefined;
  /** Goes to Study (after custom study built a deck). */
  onStudy?: (() => void) | undefined;
  /** Custom study raised today's limits and built no deck: Study's end screen can go on. */
  onLimitsRaised?: (() => void) | undefined;
  /** The card the Card Info sheet shows (handed over by Insights); none = the "no card" state. */
  cardId?: number | undefined;
  /** What the Export sheet offers next to all decks; none = the deck of the route, if any. */
  target?: ExportTarget | undefined;
  /** Opens Browse on a search and closes the overlay (Card Info's Browse: `cid:<id>`). */
  onBrowse?: ((search: string) => void) | undefined;
  /** The file the Import sheet starts with, or takes while it has none (DEEPLINK-WIRE). */
  initialPath?: string | null | undefined;
  /** What the Import sheet says it can't import, by name, until a file is chosen. */
  refused?: string | null | undefined;
  /** The Import sheet can't take a file now: its user is choosing one, or it has one. */
  onTaken?: ((taken: boolean) => void) | undefined;
}
export type OverlayId =
  "import" | "export" | "cardInfo" | "newFilteredDeck" | "filteredDeckOptions" | "customStudy";
export type OverlayRegistry = Partial<Record<OverlayId, ComponentType<OverlayProps>>>;

// Typed by the sheet itself, so a prop the frame gives it another meaning doesn't compile.
const ImportSheet = feature<
  ComponentProps<typeof import("../features/import/ImportSheet").ImportSheet>
>("../features/import/ImportSheet.tsx", "ImportSheet");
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

/** Deck Options for a filtered deck: the same sheet as New Filtered Deck, on that deck. */
function FilteredDeckOptions({ open, onOpenChange, deckId, onOpenDeck }: OverlayProps) {
  const client = useContext(QueryClientContext);
  return (
    FilteredDeckSheet && (
      <FilteredDeckSheet
        open={open && deckId !== undefined}
        onOpenChange={onOpenChange}
        deckId={deckId ?? 0}
        onSaved={(id) => {
          // Its page may be the screen behind the sheet: going there again reads nothing anew.
          void client?.invalidateQueries({ queryKey: [...SCREEN_AGGREGATES.deckOverview.key, id] });
          onOpenDeck?.(id);
        }}
      />
    )
  );
}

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
    filteredDeckOptions: FilteredDeckOptions,
  }),
  ...(CustomStudyDialog && {
    customStudy: ({ open, onOpenChange, deckId, onStudy, onLimitsRaised }: OverlayProps) => (
      <CustomStudyDialog
        open={open && deckId !== undefined}
        onOpenChange={onOpenChange}
        deckId={deckId ?? 0}
        onApplied={(built) => {
          if (built) onStudy?.();
          else onLimitsRaised?.();
        }}
      />
    ),
  }),
  ...(CardInfo && { cardInfo: CardInfoOverlay }),
};

/**
 * One h1 per page: the frame's title is a plain label, so each screen owns its h1. These render
 * a visible one (greeting, "Statistics", the deck name, Settings' tab name); every other screen,
 * and the placeholder, gets a screen-reader-only h1 from `Screen`.
 */
const SCREENS_WITH_OWN_H1: ReadonlySet<ScreenId> = new Set([
  "today",
  "decks",
  "stats",
  "insights",
  "deck",
  "settings",
]);

/** Screens that open with their title and a block of content under it (not a tool's layout). */
const TITLE_SCREENS: ReadonlySet<ScreenId> = new Set([
  "today",
  "decks",
  "deck",
  "stats",
  "insights",
]);

/**
 * How a screen enters on a screen change (DESIGN_SYSTEM §2.5): a title screen rises its opening
 * block, next heading and tiles on a forward change; a tool screen (Settings too, though it has
 * its own h1) settles as a whole. `changeScreen` marks it on <html> as `data-screen-kind`
 * (theme.css).
 */
export function screenKind(screen: ScreenId): "title" | "tool" {
  return TITLE_SCREENS.has(screen) ? "title" : "tool";
}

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

/**
 * Screens that report their own readiness (`useScreenReady`, when their first data is in); every
 * other screen is ready once its code has loaded and it has mounted.
 */
const SCREENS_REPORTING_READY: ReadonlySet<ScreenId> = new Set(["today", "decks", "deck"]);

export function Screen({
  screen,
  registry = DEFAULT_SCREENS,
  ...context
}: ScreenContext & { screen: ScreenId; registry?: ScreenRegistry | undefined }) {
  const Component = registry[screen];
  const ownsH1 = Component !== undefined && SCREENS_WITH_OWN_H1.has(screen);
  const reportsOwn = registry === DEFAULT_SCREENS && SCREENS_REPORTING_READY.has(screen);
  const title = STRINGS.screens[screen];
  const id = routeKey({ screen, param: context.param });
  return (
    <ScreenReadyScope id={id}>
      {!ownsH1 && <SrH1>{title}</SrH1>}
      {Component ? (
        // A screen that fails to open (its code or its render) shows the error state here; the
        // frame stays usable (SCREEN-ERROR-BOUNDARY). Keyed by the route: a new visit mounts the
        // screen again, and code that failed to load gets a fresh attempt (`renewIfFailed`), so
        // the visit loads it as any visit does: the skeleton, then the screen or the error state.
        // Try Again fetches the app's screens' code (a no-op once loaded) and remounts the screen;
        // a test registry's screen is simply remounted.
        <ScreenErrorBoundary
          key={id}
          screen={screen}
          heading={ownsH1 ? title : undefined}
          renewIfFailed={registry === DEFAULT_SCREENS ? RENEW_IF_FAILED[screen] : undefined}
          reload={
            registry === DEFAULT_SCREENS ? () => preloadScreen(screen) : () => Promise.resolve(true)
          }
        >
          {/* A screen that owns its h1 has none while its code loads: the fallback carries one.
              The fallback is a skeleton shaped like the screen, after 150 ms (§2.5 "Hold, then swap"). */}
          <Suspense
            fallback={
              <>
                {ownsH1 && <SrH1>{title}</SrH1>}
                <ScreenSkeleton kind={screenKind(screen)} />
              </>
            }
          >
            <Component {...context} />
            {!reportsOwn && <ReadyOnMount />}
          </Suspense>
        </ScreenErrorBoundary>
      ) : (
        <>
          <PlaceholderScreen screen={screen} />
          <ReadyOnMount />
        </>
      )}
    </ScreenReadyScope>
  );
}
