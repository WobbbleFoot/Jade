/**
 * Statistics (P11.14, DESIGN_SYSTEM §5.8, ANALYSIS §22): scope picker + period control and a grid
 * of chart cards over `stats_graphs`. Every aggregate comes from the backend; the charts kit
 * (P10.06) supplies tooltips, keyboard crosshair and table fallbacks.
 *
 * Click-through: "Browse cards due today/tomorrow" under Future Due opens the browser with a
 * `prop:due` search via `onBrowse` (default: dispatch `openBrowse`). Per-bar clicks need a
 * charts-kit hook (CCR in the P11.14 report).
 *
 * A-Q24: Statistics lives in the main window only (a screen, never a separate window).
 */
import { Search } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { useCommandBus } from "../../app-frame/useActionHandlers";
import {
  BUTTON_COLORS,
  buttonData,
  cardCountSlices,
  dayCountData,
  histogramData,
  hourData,
  REVIEW_COLORS,
  REVIEW_KINDS,
  reviewData,
  type SeriesDef,
} from "../../design/charts/adapters";
import { BarChart, Histogram } from "../../design/charts/CartesianChart";
import { DonutChart } from "../../design/charts/DonutChart";
import { HeatmapCalendar } from "../../design/charts/HeatmapCalendar";
import { RetentionTable } from "../../design/charts/RetentionTable";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { SegmentedControl } from "../../design/primitives/SegmentedControl";
import { Select } from "../../design/primitives/Select";
import { Skeleton, useDelayedFlag } from "../../design/primitives/Skeleton";
import { Tile } from "../../design/primitives/Tile";
import { stillBelowFold } from "../../design/reveal";
import { type AppError, commands, type GraphsData, type HistogramBucket } from "../../ipc/bindings";
import {
  binDays,
  dayLabel,
  dueSearch,
  foldFar,
  futureSpan,
  hasFar,
  isEmpty,
  overdueAsToday,
  pastSpan,
  RANGE_DAYS,
  retentionCutRows,
  reviewsFirstDay,
  scopeSearch,
  spanLabel,
  type StatsRange,
  type StatsScope,
  todaySummary,
} from "./model";
import { COLUMN, SCREEN } from "../home/layout";
import { CURRENT_DECK, pinnedDeckName } from "./pinned-deck";
import { STRINGS } from "./strings";
import { formatLocale } from "../../i18n/numbers";

export type StatsApi = Pick<typeof commands, "statsGraphs">;
export const defaultApi: StatsApi = commands;

export interface StatsScreenProps {
  api?: StatsApi | undefined;
  /** Open the browser on a search. Default: dispatch `openBrowse`. */
  onBrowse?: ((search: string) => void) | undefined;
  defaultScope?: StatsScope | undefined;
  /** A deck passed in by the route, as a `deck:"Name"` search: the "deck" scope is that deck, not the current one. */
  deckSearch?: string | undefined;
  defaultRange?: StatsRange | undefined;
  /** "Today" for the calendar (tests, gallery). */
  now?: (() => Date) | undefined;
  locale?: string | undefined;
}

type Load =
  { state: "loading" } | { state: "error"; error: AppError } | { state: "ok"; data: GraphsData };

/** A chart tile's own layout; the surface and its 24 px padding come from `Tile` (§3). */
const CARD = "flex min-w-0 flex-col gap-3";
/** Two columns from ~46rem; charts measure their own width. Tiles 12 px apart (§5.8). */
export const GRID = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,22rem),1fr))] gap-3";
/** Today's counters in one row that wraps on narrow windows; numbers line up under any label. */
const TODAY_STATS =
  "grid items-end grid-cols-[repeat(auto-fit,minmax(7.5rem,1fr))] gap-x-4 gap-y-3";

const REVIEW_SERIES: SeriesDef[] = REVIEW_KINDS.map((k) => ({
  key: k,
  label: STRINGS.reviewKinds[k],
  color: REVIEW_COLORS[k],
}));
const HOUR_SERIES: SeriesDef[] = [
  { key: "correct", label: STRINGS.hours.correct, color: "chart-good" },
  { key: "incorrect", label: STRINGS.hours.incorrect, color: "chart-again" },
];
const BUTTON_SERIES: SeriesDef[] = (["again", "hard", "good", "easy"] as const).map((k, i) => ({
  key: k,
  label: STRINGS.buttons[k],
  color: BUTTON_COLORS[i] ?? "chart-good",
}));

/**
 * A tooltip on the True Retention rows the selected range cuts short (owner 2026-12-05:
 * "Tooltip only"); rows with complete data get none.
 */
const retentionHints = (range: StatsRange) =>
  Object.fromEntries(retentionCutRows(range).map((p) => [p, STRINGS.retention.rangeHint]));

function Card({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <Tile as="section" ref={stillBelowFold} className={wide ? `${CARD} col-span-full` : CARD}>
      {children}
    </Tile>
  );
}

const percentLabel = (start: number | null, i: number, buckets: readonly HistogramBucket[]) =>
  start === null ? `≥${String(buckets[i - 1]?.start ?? 0)}%` : `${String(start)}%`;
const daysLabel = (start: number | null, i: number, buckets: readonly HistogramBucket[]) =>
  start === null ? `≥${spanLabel(buckets[i - 1]?.start ?? 0)}` : spanLabel(start);

export function StatsScreen({
  api = defaultApi,
  onBrowse,
  defaultScope: defaultScopeProp,
  deckSearch,
  defaultRange = "month",
  now = () => new Date(),
  locale,
}: StatsScreenProps) {
  const bus = useCommandBus();
  const pinned = deckSearch ?? CURRENT_DECK;
  const [scope, setScope] = useState<StatsScope>(
    defaultScopeProp ?? (deckSearch === undefined ? "collection" : "deck"),
  );
  const [range, setRange] = useState<StatsRange>(defaultRange);
  const [metric, setMetric] = useState<"count" | "time">("count");
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  const fetchData = useCallback(
    async (s: StatsScope, r: StatsRange): Promise<Load> => {
      try {
        const res = await api.statsGraphs(scopeSearch(s, pinned), RANGE_DAYS[r]);
        return res.status === "ok"
          ? { state: "ok", data: res.data }
          : { state: "error", error: res.error };
      } catch (e) {
        return { state: "error", error: { kind: "Internal", message: String(e) } };
      }
    },
    [api, pinned],
  );

  useEffect(() => {
    let live = true;
    void fetchData(scope, range).then((next) => {
      if (live) setLoad(next);
    });
    return () => {
      live = false;
    };
  }, [fetchData, scope, range, attempt]);

  const browse = (search: string) => {
    if (onBrowse) onBrowse(search);
    else bus.dispatch("openBrowse", "program");
  };
  const showSkeleton = useDelayedFlag(load.state === "loading");
  const number = new Intl.NumberFormat(formatLocale(locale));
  const percent = new Intl.NumberFormat(formatLocale(locale), {
    style: "percent",
    maximumFractionDigits: 0,
  });

  let body: ReactNode;
  if (load.state === "loading") {
    body = showSkeleton ? (
      <div role="status" aria-busy="true" aria-label={STRINGS.loading} className={GRID}>
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-56 rounded-xl" />
        ))}
      </div>
    ) : null;
  } else if (load.state === "error") {
    body = (
      <EmptyState
        title={STRINGS.error.title}
        description={STRINGS.error.body}
        action={
          <Button
            onClick={() => {
              setLoad({ state: "loading" });
              setAttempt((n) => n + 1);
            }}
          >
            {STRINGS.error.retry}
          </Button>
        }
      />
    );
  } else if (isEmpty(load.data)) {
    body = <EmptyState title={STRINGS.empty.title} description={STRINGS.empty.body} />;
  } else {
    const g = load.data;
    const past = pastSpan(range, [...g.reviews, ...g.added]);
    const reviewsFrom = reviewsFirstDay(range, g.reviews);
    const future = futureSpan(range, g.futureDue);
    const today = todaySummary(g.today);
    const pct = (v: number | null) => (v === null ? "—" : percent.format(v));
    body = (
      <div className={GRID}>
        {/* Layout A (STATS-UI-POLISH): Today is a full-width summary band, so the next row
            (Future Due, wide) starts flush; a day with no study is one compact line. */}
        <Card wide>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            {/* Same title style as the chart tiles below (`tile-title`, §3 Charts). */}
            <h2 className="text-tile-title font-semibold text-label">{STRINGS.today.title}</h2>
            <p className={today.studied === 0 ? "text-ui text-label-2" : "text-ui text-label"}>
              {today.studied === 0
                ? STRINGS.today.none
                : STRINGS.today.studied(today.studied, today.minutes)}
            </p>
          </div>
          {today.studied > 0 && (
            <dl className={TODAY_STATS}>
              {(
                [
                  [STRINGS.today.again, number.format(today.again)],
                  [STRINGS.today.correct, pct(today.correct)],
                  [STRINGS.today.matureCorrect, pct(today.matureCorrect)],
                  [STRINGS.today.learn, number.format(g.today.learnCount)],
                  [STRINGS.today.review, number.format(g.today.reviewCount)],
                  [STRINGS.today.relearn, number.format(g.today.relearnCount)],
                  [STRINGS.today.filtered, number.format(g.today.earlyReviewCount)],
                ] as const
              ).map(([term, value]) => (
                <div key={term} className="flex min-w-0 flex-col gap-0.5">
                  <dt className="text-ui text-label-2">{term}</dt>
                  <dd className="text-tile-title text-label tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </Card>

        <Card wide>
          <BarChart
            title={STRINGS.futureDue.title}
            xLabel={STRINGS.futureDue.xLabel}
            data={binDays(
              dayCountData(
                foldFar(overdueAsToday(g.futureDue), future - 1),
                0,
                future - 1,
                dayLabel,
              ),
            )}
            series={[{ key: "due", label: STRINGS.futureDue.cards, color: "chart-young" }]}
            headingLevel={2}
            timeAxis
          />
          {g.futureDueHasBacklog && (
            <p className="text-ui text-label-2">{STRINGS.futureDue.backlog}</p>
          )}
          {hasFar(g.futureDue, future - 1) && (
            <p className="text-ui text-label-2">{STRINGS.futureDue.far}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              icon={<Search />}
              onClick={() => {
                browse(dueSearch(0, scope, pinned));
              }}
            >
              {STRINGS.futureDue.browseToday}
            </Button>
            <Button
              size="sm"
              icon={<Search />}
              onClick={() => {
                browse(dueSearch(1, scope, pinned));
              }}
            >
              {STRINGS.futureDue.browseTomorrow}
            </Button>
          </div>
        </Card>

        <Card wide>
          <HeatmapCalendar
            title={STRINGS.calendar.title}
            unit={STRINGS.calendar.unit}
            days={g.reviews.map((r) => ({
              day: r.day,
              count: r.learn + r.relearn + r.young + r.mature + r.filtered,
            }))}
            today={now()}
            weeks={range === "month" ? 5 : 53}
            headingLevel={2}
          />
        </Card>

        <Card wide>
          <BarChart
            title={STRINGS.reviews.title}
            titleAction={
              <SegmentedControl
                size="sm"
                aria-label={STRINGS.reviews.metric}
                value={metric}
                onValueChange={setMetric}
                options={[
                  { value: "count", label: STRINGS.reviews.count },
                  { value: "time", label: STRINGS.reviews.time },
                ]}
              />
            }
            xLabel={STRINGS.reviews.xLabel}
            data={binDays(
              reviewData(foldFar(g.reviews, reviewsFrom), reviewsFrom, 0, dayLabel, metric),
            )}
            series={REVIEW_SERIES}
            formatValue={metric === "time" ? STRINGS.reviews.minutes : undefined}
            headingLevel={2}
            timeAxis
          />
          {hasFar(g.reviews, reviewsFrom) && (
            <p className="text-ui text-label-2">{STRINGS.reviews.far}</p>
          )}
        </Card>

        <Card>
          <DonutChart
            title={STRINGS.cardCounts.title}
            centreLabel={STRINGS.cardCounts.centre}
            slices={cardCountSlices(g.cardCounts, (k) => STRINGS.cardCounts.kinds[k])}
            headingLevel={2}
          />
        </Card>

        <Card>
          <Histogram
            title={STRINGS.intervals.title}
            xLabel={STRINGS.intervals.xLabel}
            data={histogramData(g.intervals, (s, i) => daysLabel(s, i, g.intervals))}
            headingLevel={2}
          />
          <p className="mt-2 text-ui text-label-2">{STRINGS.intervals.subtitle}</p>
        </Card>

        {g.fsrs ? (
          <>
            <Card>
              <Histogram
                title={STRINGS.difficulty.title}
                xLabel={STRINGS.difficulty.xLabel}
                data={histogramData(g.difficulty, (s, i) => percentLabel(s, i, g.difficulty))}
                series={[{ key: "cards", label: STRINGS.difficulty.series, color: "chart-young" }]}
                headingLevel={2}
              />
              <p className="mt-2 text-ui text-label-2">{STRINGS.difficulty.subtitle}</p>
            </Card>
            <Card>
              <Histogram
                title={STRINGS.stability.title}
                xLabel={STRINGS.stability.xLabel}
                data={histogramData(g.stability, (s, i) => daysLabel(s, i, g.stability))}
                headingLevel={2}
              />
              <p className="mt-2 text-ui text-label-2">{STRINGS.stability.subtitle}</p>
            </Card>
            <Card>
              <Histogram
                title={STRINGS.retrievability.title}
                xLabel={STRINGS.retrievability.xLabel}
                data={histogramData(g.retrievability, (s, i) =>
                  percentLabel(s, i, g.retrievability),
                )}
                headingLevel={2}
              />
              <p className="mt-2 text-ui text-label-2">{STRINGS.retrievability.subtitle}</p>
            </Card>
          </>
        ) : (
          <Card>
            <Histogram
              title={STRINGS.ease.title}
              xLabel={STRINGS.ease.xLabel}
              data={histogramData(g.eases, (s, i) => percentLabel(s, i, g.eases))}
              series={[{ key: "cards", label: STRINGS.ease.series, color: "chart-young" }]}
              headingLevel={2}
            />
            <p className="mt-2 text-ui text-label-2">{STRINGS.ease.subtitle}</p>
          </Card>
        )}

        <Card>
          <BarChart
            title={STRINGS.hours.title}
            xLabel={STRINGS.hours.xLabel}
            data={hourData(g.hours, (h) => String(h))}
            series={HOUR_SERIES}
            headingLevel={2}
          />
        </Card>

        <Card>
          <BarChart
            title={STRINGS.buttons.title}
            xLabel={STRINGS.buttons.xLabel}
            data={buttonData(g.buttons, (k) => STRINGS.buttons.kinds[k])}
            series={BUTTON_SERIES}
            headingLevel={2}
          />
        </Card>

        <Card>
          <BarChart
            title={STRINGS.added.title}
            xLabel={STRINGS.added.xLabel}
            data={binDays(dayCountData(foldFar(g.added, 1 - past), 1 - past, 0, dayLabel))}
            series={[{ key: "added", label: STRINGS.added.series, color: "chart-new" }]}
            headingLevel={2}
            timeAxis
          />
          {hasFar(g.added, 1 - past) && <p className="text-ui text-label-2">{STRINGS.added.far}</p>}
        </Card>

        <Card wide>
          <RetentionTable
            title={STRINGS.retention.title}
            table={g.trueRetention}
            labels={STRINGS.retention}
            periodHints={retentionHints(range)}
            headingLevel={2}
            // A period label stays on one line ("Last month"); a narrow tile scrolls the table.
            className="[&_tbody_th]:whitespace-nowrap"
          />
          <p className="mt-2 text-ui text-label-2">{STRINGS.retention.subtitle}</p>
        </Card>
      </div>
    );
  }

  return (
    <div data-screen-scroller="" className={SCREEN}>
      <div className={COLUMN}>
        {/* The entrance (§2.5): the title, its controls, then the tiles. Every marked element is
            there from the first render, so data landing (or a new scope or period) never
            replays a rise (NAV-JITTER). */}
        <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <h1 data-enter="1" className="text-screen-title text-label">
            {STRINGS.title}
          </h1>
          <div data-enter="2" className="flex flex-wrap items-center gap-2">
            <Select
              aria-label={STRINGS.scope.label}
              value={scope}
              onValueChange={(v) => {
                setLoad({ state: "loading" });
                setScope(v);
              }}
              options={[
                { value: "collection", label: STRINGS.scope.collection },
                {
                  value: "deck",
                  label: deckSearch === undefined ? STRINGS.scope.deck : pinnedDeckName(deckSearch),
                },
              ]}
            />
            <SegmentedControl
              aria-label={STRINGS.range.label}
              value={range}
              onValueChange={(v) => {
                setLoad({ state: "loading" });
                setRange(v);
              }}
              options={[
                { value: "month", label: STRINGS.range.month },
                { value: "year", label: STRINGS.range.year },
                { value: "all", label: STRINGS.range.all },
              ]}
            />
          </div>
        </header>
        <div data-enter="3">{body}</div>
      </div>
    </div>
  );
}
