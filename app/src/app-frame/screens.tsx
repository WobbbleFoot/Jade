/**
 * The main window's screens. Each one is a feature module (ui-study, ui-authoring) loaded lazily;
 * a module that isn't in the tree yet falls back to a placeholder, so the frame never depends on
 * an unmerged branch.
 *
 *   today  → features/home/TodayScreen      (P11.01)
 *   study  → features/study/StudyScreen     (P11.04)
 *   stats  → features/stats/StatsScreen     (P11.14, main window only: A-Q24)
 *   browse → features/browser/Browser       (P11.09, also detachable: A-Q24)
 *   decks  → placeholder
 *
 * About is not a screen (A-Q8): the `about` action opens the About window (P16.01).
 */
import { CalendarCheck, ChartColumn, GraduationCap, Layers, Search } from "lucide-react";
import { type ComponentType, lazy, type ReactNode, Suspense } from "react";
import { EmptyState } from "../design/primitives/EmptyState";
import { Spinner } from "../design/primitives/Spinner";
import type { ScreenId } from "./navigation";
import { STRINGS } from "./strings";

export const SCREEN_ICONS: Readonly<Record<ScreenId, ReactNode>> = {
  today: <CalendarCheck aria-hidden="true" />,
  decks: <Layers aria-hidden="true" />,
  browse: <Search aria-hidden="true" />,
  stats: <ChartColumn aria-hidden="true" />,
  study: <GraduationCap aria-hidden="true" />,
};

/** What the frame hands each screen: its route parameter and the navigation it may need. */
export interface ScreenContext {
  /** The route parameter (a deck name for `study`, a search for `browse`). */
  param?: string | undefined;
  /** Leave the screen (Back). */
  onExit: () => void;
  /** Open Browse on a search, in this window. */
  onBrowse: (search: string) => void;
}

/** A screen component as the frame mounts it. */
export type ScreenComponent = ComponentType<ScreenContext>;
export type ScreenRegistry = Partial<Record<ScreenId, ScreenComponent>>;

/** The props each feature module accepts (only what the frame passes). */
interface FeatureProps {
  today: Record<string, never>;
  study: { deckName: string; onExit?: () => void };
  stats: { onBrowse?: (search: string) => void };
  browse: { initialSearch?: string };
}

type Loader = () => Promise<Record<string, unknown>>;

// Globs resolve to `{}` when a file doesn't exist yet: no build or type error, just a placeholder.
const MODULES: Record<string, Loader> = import.meta.glob<Record<string, unknown>>([
  "../features/home/TodayScreen.tsx",
  "../features/study/StudyScreen.tsx",
  "../features/stats/StatsScreen.tsx",
  "../features/browser/Browser.tsx",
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

const Today = feature<FeatureProps["today"]>("../features/home/TodayScreen.tsx", "TodayScreen");
const Study = feature<FeatureProps["study"]>("../features/study/StudyScreen.tsx", "StudyScreen");
const Stats = feature<FeatureProps["stats"]>("../features/stats/StatsScreen.tsx", "StatsScreen");
const Browse = feature<FeatureProps["browse"]>("../features/browser/Browser.tsx", "Browser");

/** The screens found in the tree, adapted to `ScreenContext`. */
export const DEFAULT_SCREENS: ScreenRegistry = {
  ...(Today && { today: () => <Today /> }),
  ...(Study && {
    study: ({ param, onExit }: ScreenContext) => <Study deckName={param ?? ""} onExit={onExit} />,
  }),
  ...(Stats && { stats: ({ onBrowse }: ScreenContext) => <Stats onBrowse={onBrowse} /> }),
  ...(Browse && {
    browse: ({ param }: ScreenContext) => <Browse initialSearch={param ?? ""} />,
  }),
};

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
      className="flex min-h-full items-center justify-center gap-2 p-8 text-body text-label-2"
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
  if (!Component) return <PlaceholderScreen screen={screen} />;
  return (
    <Suspense fallback={<Loading />}>
      <Component {...context} />
    </Suspense>
  );
}
