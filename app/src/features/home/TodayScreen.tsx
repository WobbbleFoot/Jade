/**
 * Today (DESIGN_SYSTEM §5.1, AW-REF-a; A-P11.01). The hero tile: today's ring, the greeting, one
 * sentence in plain words, **Study All**, and the long view (the streak and the 12-week map).
 * Under it, one tile per top-level deck with cards due, at most eight (owner, 2026-11-30: "Due
 * decks, max eight"), and one line about the rest with a link to the Decks page, where the
 * whole tree is managed (§5.1a).
 *
 * Counts, estimates and the streak come from the backend (`study_deck_tree`, `stats_graphs`,
 * `stats_study_streak`); React only displays them. They load together, so nothing moves in after
 * the screen appears. ⌘⇧N (`newDeck`) opens the New Deck dialog while this screen is mounted.
 */
import { Plus } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { markStartup } from "../../app-frame/startup-marks";
import { useActionHandlers, useCommandBus } from "../../app-frame/useActionHandlers";
import { HeatmapCalendar } from "../../design/charts/HeatmapCalendar";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { ProgressRing } from "../../design/primitives/Progress";
import { Skeleton, useDelayedFlag } from "../../design/primitives/Skeleton";
import { Tile } from "../../design/primitives/Tile";
import type {
  AppError,
  DeckId,
  DeckTreeNodeWithCounts,
  GraphsData,
  MenuAction,
  OpChanges,
} from "../../ipc/bindings";
import { CommandError } from "../../ipc/queries";
import { defaultApi, type HomeApi } from "./api";
import { settleOp, todayKey, useWarmQuery } from "./warm";
import { useNewDeck, useStudyDeck } from "./deck-actions";
import { DeckTile } from "./DeckTile";
import { COLUMN, SCREEN } from "./layout";
import {
  dailyProgress,
  dueCount,
  estimateOf,
  heatmapDays,
  isEmptyCollection,
  leadOf,
  summarize,
  timeOfDay,
  todayTiles,
} from "./model";
import { NewDeckDialog } from "./NewDeckDialog";
import { STRINGS } from "./strings";
import { useScreenReady } from "../../app-frame/ScreenReady";

export interface TodayScreenProps {
  api?: HomeApi | undefined;
  /** Open a deck (its tile's name). Default: study it. */
  onOpenDeck?: ((id: DeckId) => void) | undefined;
  /** Start studying a deck (`null` = the whole collection). Default: dispatch `studyNow`. */
  onStudy?: ((id: DeckId | null) => void) | undefined;
  /** "Try a Sample Deck" (P11.17). Default: dispatch `showOnboarding`. */
  onTrySample?: (() => void) | undefined;
  /** The greeting's clock (tests, gallery). */
  now?: (() => Date) | undefined;
}

type Load =
  | { state: "loading" }
  | { state: "error"; error: AppError }
  | {
      state: "ok";
      tree: DeckTreeNodeWithCounts;
      graphs: GraphsData | null;
      /** Consecutive study days; 0 hides the line (core's contract). */
      streak: number;
    };

/** Days of review history the heatmap needs (12 weeks). */
const HEATMAP_DAYS = 84;
const HEATMAP_WEEKS = 12;

export function TodayScreen({
  api = defaultApi,
  onOpenDeck,
  onStudy,
  onTrySample,
  now = () => new Date(),
}: TodayScreenProps) {
  const bus = useCommandBus();
  /** Try again is working: the error view stays (its title does not move) until the answer. */
  const [retrying, setRetrying] = useState(false);

  /**
   * The tree, and (best effort) today's stats and the streak, in one go. The last answer shows at
   * once on a return visit and refreshes behind it (SCREEN-DATA-WARM).
   */
  const key = todayKey(api);
  const query = useWarmQuery(key, async () => {
    const [tree, graphs, streak] = await Promise.all([
      api.studyDeckTree(),
      api.statsGraphs("", HEATMAP_DAYS).catch(() => null),
      api.statsStudyStreak().catch(() => null),
    ]);
    if (tree.status === "error") throw new CommandError(tree.error);
    return {
      tree: tree.data,
      graphs: graphs?.status === "ok" ? graphs.data : null,
      streak: streak?.status === "ok" ? streak.data.days : 0,
    };
  });
  // A failed refresh keeps what it has: the error view is only for a screen with nothing.
  const load: Load =
    query.data !== undefined
      ? { state: "ok", ...query.data }
      : query.error
        ? { state: "error", error: query.error.appError }
        : { state: "loading" };
  const { refetch, client } = query;
  const refresh = useCallback(async () => {
    await refetch();
  }, [refetch]);
  /** After an op here: this page, and the other screens' kept answers, refresh (r1 item 7). */
  const settle = (changes: OpChanges) => settleOp(client, changes, key);

  const settled = load.state !== "loading";
  useEffect(() => {
    if (settled) markStartup("first-screen");
  }, [settled]);

  const dispatch = (action: MenuAction) => bus.dispatch(action, "program");
  const study = useStudyDeck(api, onStudy);
  const newDeck = useNewDeck(api, settle);
  const openDeck = (id: DeckId) => {
    if (onOpenDeck) onOpenDeck(id);
    else void study.deck(id);
  };

  useActionHandlers({
    newDeck: () => {
      newDeck.setOpen(true);
    },
  });

  const greeting = STRINGS.greeting[timeOfDay(now().getHours())];
  const showSkeleton = useDelayedFlag(load.state === "loading");
  // The screen change waits for this (within its hold) before showing the screen (AW-MOTION).
  useScreenReady(load.state !== "loading");
  // Loading and the full screen carry the greeting inside the hero; error and empty have no hero.
  const titleAbove =
    load.state === "error" || (load.state === "ok" && isEmptyCollection(load.tree));
  const title = <h1 className="text-screen-title text-label">{greeting}</h1>;

  /**
   * The hero tile. It is drawn from the first frame with the same slots (ring, greeting, a line,
   * the pill's height), top-aligned, so the greeting never moves when the data lands (§2.5:
   * nothing jumps) and the long view only adds to the side or below.
   */
  const hero = (slots: {
    ring: ReactNode;
    lead: ReactNode;
    action: ReactNode;
    side?: ReactNode;
  }) => (
    <Tile
      as="section"
      padding="lg"
      aria-label={STRINGS.summary.label}
      className="@container"
      // The entrance's first step (§2.5). The skeleton's hero and the loaded one are the same
      // element, so the mark is there from the first render and the hero rises once, as it is
      // inserted; a mark gained when the data lands would replay the rise (NAV-JITTER).
      data-enter="1"
    >
      {/* The long view's column has a fixed width (room for 12 weeks of 14 px days), so the
          left column never narrows when the streak and the map arrive. */}
      <div className="grid grid-cols-1 items-start gap-8 @2xl:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="flex min-w-0 flex-wrap items-start gap-x-8 gap-y-6">
          <div className="flex size-20 shrink-0">{slots.ring}</div>
          {/* basis-48: ring and text stay side by side down to the default window width. */}
          <div className="flex min-w-0 flex-1 basis-48 flex-col items-start gap-2">
            {title}
            {slots.lead}
            <div className="mt-3 flex min-h-(--control-lg) items-center">{slots.action}</div>
          </div>
        </div>
        {slots.side}
      </div>
    </Tile>
  );

  let body;
  if (load.state === "loading") {
    // Shaped like the screen: the hero's slots, then two deck tiles (shown after 150 ms).
    body = (
      <>
        {hero({
          // A fixed size: the skeleton's own wrapper has no width inside this slot.
          ring: showSkeleton ? <Skeleton shape="circle" className="size-20" /> : null,
          lead: (
            <p className="text-lead" role="status" aria-busy="true" aria-label={STRINGS.loading}>
              {showSkeleton ? (
                <Skeleton className="inline-block h-[0.8em] w-64 max-w-full align-middle" />
              ) : (
                " "
              )}
            </p>
          ),
          action: null,
        })}
        {showSkeleton && (
          <div aria-hidden="true" className="@container">
            <div className="grid grid-cols-1 gap-3 pt-16 @xl:grid-cols-2">
              <Skeleton className="h-44 rounded-xl" />
              <Skeleton className="h-44 rounded-xl" />
            </div>
          </div>
        )}
      </>
    );
  } else if (load.state === "error") {
    body = (
      <div role="alert">
        <EmptyState
          size="inline"
          title={STRINGS.error.title}
          description={STRINGS.error.body}
          action={
            <Button
              loading={retrying}
              onClick={() => {
                setRetrying(true);
                void refresh().finally(() => {
                  setRetrying(false);
                });
              }}
            >
              {STRINGS.error.retry}
            </Button>
          }
        />
      </div>
    );
  } else if (isEmptyCollection(load.tree)) {
    body = (
      <Tile padding="lg">
        <EmptyState
          size="inline"
          headingLevel={2}
          title={STRINGS.empty.title}
          action={
            <Button variant="primary" onClick={() => dispatch("import")}>
              {STRINGS.empty.import}
            </Button>
          }
          secondaryAction={
            <span className="flex flex-wrap justify-center gap-2">
              <Button
                icon={<Plus />}
                onClick={() => {
                  newDeck.setOpen(true);
                }}
              >
                {STRINGS.empty.newDeck}
              </Button>
              <Button
                variant="plain"
                onClick={() => {
                  if (onTrySample) onTrySample();
                  else dispatch("showOnboarding");
                }}
              >
                {STRINGS.empty.sample}
              </Button>
            </span>
          }
        />
      </Tile>
    );
  } else {
    const summary = summarize(load.tree);
    const progress = dailyProgress(load.graphs?.today ?? null, summary);
    // Stats that failed to load are unknown, not zero: no ring number, no "nothing was due".
    const known = load.graphs !== null;
    const lead = leadOf({ due: dueCount(load.tree), doneToday: known ? progress.done : null });
    const about = STRINGS.lead.about(estimateOf(summary.estimatedMinutes));
    const decks = todayTiles(load.tree);
    const longView = load.streak > 0 || load.graphs !== null;
    body = (
      <>
        {hero({
          ring: known && (
            <ProgressRing
              size="xl"
              label={STRINGS.progress.label}
              value={progress.done}
              max={progress.max}
              valueText={() => STRINGS.progress.value(progress.done)}
            >
              <RingNumber value={STRINGS.count(progress.done)} />
              <span className="text-fine text-label-2">
                {STRINGS.progress.studied(progress.done)}
              </span>
            </ProgressRing>
          ),
          lead: (
            <p className="text-lead text-label-2">
              {"cards" in lead ? (
                <>
                  {/* One message, the count set in bold where the language puts it; one bidi
                      island, so right-to-left keeps number and words together. */}
                  <LeadSentence parts={STRINGS.lead.sentence(lead.cards, lead.kind)} />
                  {about !== null && <> {about}</>}
                </>
              ) : (
                STRINGS.lead[lead.kind]
              )}
            </p>
          ),
          action: !("cards" in lead) ? null : (
            <Button
              variant="primary"
              size="lg"
              data-screen-intent="study"
              onClick={() => {
                study.all();
              }}
            >
              {STRINGS.summary.studyAll}
            </Button>
          ),
          side: longView && (
            <div className="flex min-w-0 flex-col gap-3">
              {load.streak > 0 && (
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-display text-label tabular-nums">
                    {STRINGS.count(load.streak)}
                  </span>
                  <span className="text-ui text-label-2">{STRINGS.streak.label}</span>
                </p>
              )}
              {load.graphs && (
                <HeatmapCalendar
                  title={STRINGS.heatmap.title}
                  titleStyle="caption"
                  unit={STRINGS.heatmap.unit}
                  days={heatmapDays(load.graphs.reviews)}
                  today={now()}
                  weeks={HEATMAP_WEEKS}
                  headingLevel={2}
                />
              )}
            </div>
          ),
        })}

        <section aria-labelledby="today-decks" className="@container flex flex-col gap-4">
          <div
            data-enter="2"
            className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2"
          >
            <h2 id="today-decks" className="text-section-title text-label">
              {STRINGS.decks.heading}
            </h2>
            <Button
              variant="plain"
              icon={<Plus />}
              onClick={() => {
                newDeck.setOpen(true);
              }}
            >
              {STRINGS.decks.newDeck}
            </Button>
          </div>
          {decks.tiles.length > 0 && (
            <ul
              aria-label={STRINGS.decks.due}
              data-enter="3"
              className="grid grid-cols-1 gap-3 @xl:grid-cols-2"
            >
              {decks.tiles.map((deck) => (
                <DeckTile
                  key={deck.deckId}
                  deck={deck}
                  onOpen={openDeck}
                  onStudy={(id) => void study.deck(id)}
                />
              ))}
            </ul>
          )}
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-ui text-label-2">
            {decks.moreDue > 0 && <span>{STRINGS.decks.moreDue(decks.moreDue)}</span>}
            {decks.nothingDue > 0 && <span>{STRINGS.decks.nothingDue(decks.nothingDue)}</span>}
            <Button
              variant="plain"
              size="sm"
              chevron
              onClick={() => {
                dispatch("goDecks");
              }}
            >
              {STRINGS.decks.all(decks.total)}
            </Button>
          </p>
        </section>
      </>
    );
  }

  return (
    <div data-screen-scroller="" className={SCREEN}>
      <div className={COLUMN}>
        {titleAbove && <header>{title}</header>}
        {body}
      </div>
      <NewDeckDialog open={newDeck.open} onOpenChange={newDeck.setOpen} onCreate={newDeck.create} />
    </div>
  );
}

/** The lead's sentence with its count in bold (`STRINGS.lead.sentence`). */
function LeadSentence({ parts: [before, count, after] }: { parts: [string, string, string] }) {
  return (
    <bdi>
      {before}
      {count && <strong className="font-semibold text-label tabular-nums">{count}</strong>}
      {after}
    </bdi>
  );
}

/**
 * The number inside the hero ring. Heavy days run to thousands of answers: past five characters
 * ("12,345") it steps down a type size so it stays inside the ring's 80 px (break-ui, today-worst).
 */
function RingNumber({ value }: { value: string }) {
  return (
    <span
      className={`${value.length > 5 ? "text-ui font-semibold" : "text-tile-title"} text-label tabular-nums`}
    >
      {value}
    </span>
  );
}
