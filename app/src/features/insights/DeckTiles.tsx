/**
 * The Deck screen's KPI tiles (P18.05b1, plan §8.3), one `KpiCard` per KPI in plan order. Every
 * figure is what core returned; this file only formats and lays out. A missing figure reads
 * "No data" (never 0 or NaN) and a series with fewer than two days draws no sparkline.
 *
 * The Workload tile shows `estMinutesToday` as "About N min" (owner answer A-P05.05: accepted;
 * nothing when core has none, "< 1 min" below a minute).
 */
import { DeltaBadge } from "../../design/insights/DeltaBadge";
import { KpiCard, type KpiCardProps } from "../../design/insights/KpiCard";
import { Sparkline } from "../../design/insights/Sparkline";
import type { DailySeries, DeckInsights, InsightsPeriod, MasteryMethod } from "../../ipc/bindings";
import {
  countText,
  durationText,
  estimateText,
  PERIOD_DAYS,
  percent,
  RETENTION_DELTA_NEUTRAL_PP,
  retentionStatus,
  secondsText,
  trendValues,
} from "./model";
import { RetentionValue } from "./RetentionValue";
import { STRINGS } from "./strings";

export interface DeckTilesProps {
  data: DeckInsights;
  period: InsightsPeriod;
  masteryMethod: MasteryMethod;
  /** The streak line shows only when this is true (the Settings switch, P18.07). */
  showDeckStreak: boolean;
  headingLevel: 2 | 3 | 4;
}

const FOOT_ROW = "flex items-baseline justify-between gap-3";

function Trend({
  series,
  name,
  format,
  baseline,
}: {
  series: DailySeries;
  name: string;
  format: (n: number) => string;
  baseline?: "zero";
}) {
  const values = trendValues(series);
  const first = values?.[0];
  const last = values?.at(-1);
  if (values === null || first === undefined || last === undefined) return null;
  return (
    <Sparkline
      values={values}
      baseline={baseline}
      timeAxis
      label={STRINGS.trend(name, series.values.length, format(first), format(last))}
    />
  );
}

/** Seven bars, one per day, scaled to the busiest day; the label lists every figure. */
function ForecastBars({ days }: { days: readonly number[] }) {
  const max = Math.max(1, ...days);
  return (
    <div
      role="img"
      aria-label={STRINGS.tile.next7Label(days.map((n) => countText(n)).join(", "))}
      className="flex h-8 w-28 items-end gap-1"
    >
      {days.map((n, i) => (
        <span
          key={i}
          className="min-h-0.5 flex-1 rounded-xs bg-chart-1"
          style={{ height: `${String(Math.max(4, Math.round((n / max) * 100)))}%` }}
        />
      ))}
    </div>
  );
}

export function DeckTiles({
  data,
  period,
  masteryMethod,
  showDeckStreak,
  headingLevel,
}: DeckTilesProps) {
  const { node } = data;
  const r = node.retention;
  const days = PERIOD_DAYS[period];
  const common = { headingLevel } satisfies Partial<KpiCardProps>;
  const status = retentionStatus(node);
  const noData = STRINGS.none;
  const estimate = estimateText(node.estMinutesToday);

  const targetFooter = r.targetIsMixed
    ? STRINGS.tile.targetMixed
    : r.target !== null
      ? STRINGS.tile.target(percent(r.target))
      : null;
  const activeDelta = node.activeDays - node.activeDaysPrevious;
  const streak = showDeckStreak && data.streakDays !== null ? data.streakDays : null;

  return (
    <div className="grid gap-3 @min-[40rem]:grid-cols-2 @min-[64rem]:grid-cols-3">
      <KpiCard
        {...common}
        label={STRINGS.col.retention}
        help={STRINGS.retentionHelp}
        value={<RetentionValue retention={r} />}
        status={r.current === null ? undefined : (status ?? undefined)}
        delta={
          r.current !== null && r.deltaPp !== null ? (
            <DeltaBadge
              delta={r.deltaPp}
              unit={STRINGS.pointsUnit}
              neutralBelow={RETENTION_DELTA_NEUTRAL_PP}
            />
          ) : undefined
        }
        sparkline={
          <Trend series={data.retentionDaily} name={STRINGS.col.retention} format={percent} />
        }
        footer={targetFooter}
      />
      <KpiCard
        {...common}
        label={masteryMethod === "fsrs" ? STRINGS.col.masteryFsrs : STRINGS.col.masteryMaturity}
        value={percent(node.mastery)}
      />
      <KpiCard
        {...common}
        label={STRINGS.tile.workload}
        value={countText(node.dueToday)}
        unit={STRINGS.col.due}
        status={node.overdue > 0 ? STRINGS.overdue(node.overdue) : undefined}
        sparkline={<ForecastBars days={data.forecastNext7} />}
        footer={
          <>
            <p>{STRINGS.nextSeven(node.forecast7)}</p>
            {estimate !== null && <p>{estimate}</p>}
          </>
        }
      />
      <KpiCard
        {...common}
        label={STRINGS.col.avg}
        value={secondsText(node.avgSecs)}
        sparkline={
          <Trend series={data.avgSecsDaily} name={STRINGS.col.avg} format={(n) => secondsText(n)} />
        }
        footer={STRINGS.tile.median(secondsText(data.medianSecs))}
      />
      <KpiCard
        {...common}
        label={STRINGS.tile.time}
        value={durationText(node.timeTodayMs)}
        unit={STRINGS.tile.today}
        sparkline={
          <Trend
            series={data.timeDailyMs}
            name={STRINGS.tile.time}
            format={durationText}
            baseline="zero"
          />
        }
        footer={
          <dl className="flex flex-col gap-0.5">
            <div className={FOOT_ROW}>
              <dt>{STRINGS.tile.days7}</dt>
              <dd className="tabular-nums">{durationText(data.time7dMs)}</dd>
            </div>
            <div className={FOOT_ROW}>
              <dt>{STRINGS.tile.days30}</dt>
              <dd className="tabular-nums">{durationText(data.time30dMs)}</dd>
            </div>
            <div className={FOOT_ROW}>
              <dt>{STRINGS.tile.allTime}</dt>
              <dd className="tabular-nums">{durationText(node.timeTotalMs)}</dd>
            </div>
          </dl>
        }
      />
      <KpiCard
        {...common}
        label={STRINGS.tile.consistency}
        value={STRINGS.activeDays(node.activeDays, days)}
        delta={<DeltaBadge delta={activeDelta} unit={STRINGS.daysUnit} digits={0} />}
        sparkline={
          <Trend
            series={data.reviewsDaily}
            name={STRINGS.tile.consistency}
            format={(n) => countText(n)}
            baseline="zero"
          />
        }
        footer={
          <>
            <p>
              {STRINGS.tile.reviewsPerDay(
                data.reviewsPerActiveDay === null
                  ? noData
                  : countText(Math.round(data.reviewsPerActiveDay)),
              )}
            </p>
            {streak !== null && (
              <p>
                {STRINGS.tile.streak(streak)}
                {data.longestStreakDays !== null &&
                  ` (${STRINGS.tile.longest(data.longestStreakDays)})`}
              </p>
            )}
          </>
        }
      />
    </div>
  );
}
