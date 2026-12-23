/**
 * Card Info (P11.18, DESIGN_SYSTEM §5.11): one card's facts, its FSRS memory state (or SM-2
 * ease), an interval-over-time chart (with its table fallback) and the review history, plus
 * quick actions. Used by the Card Info window and as the body of a sheet; it fills its container.
 *
 * Look (DESIGN_SYSTEM §5.11, AW-READ-b1): plain-language facts as `reading` rows with `ui` labels
 * and inset hairlines, each section a flat Tile 12 px from the next, the chart and the review
 * table in tiles of their own. In its own window the screen title is a window title
 * (`section-title`); in a sheet the sheet's own title names it and there is no second one.
 *
 * Every figure comes from `stats_card`; `format.ts` only changes units.
 */
import { Pencil, Search } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { LineChart } from "../../design/charts/CartesianChart";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { Disclosure } from "../../design/primitives/Disclosure";
import { Skeleton, useDelayedFlag } from "../../design/primitives/Skeleton";
import { Tile } from "../../design/primitives/Tile";
import {
  type AppError,
  type CardId,
  type CardStats,
  commands,
  type NoteId,
} from "../../ipc/bindings";
import { fullDeckPath } from "../study/deck-path";
import {
  difficultyLevel,
  easeLevel,
  formatDate,
  formatDateTime,
  formatDifficulty,
  formatDuration,
  formatEase,
  formatPercent,
  formatShortDate,
  formatRevlogEase,
  formatRevlogInterval,
  formatSpan,
  intervalInDays,
} from "./format";
import { STRINGS } from "./strings";

export type CardInfoApi = Pick<typeof commands, "statsCard">;
export const defaultApi: CardInfoApi = commands;

export interface CardInfoProps {
  /** The card to show; `null` shows the "no card" state. */
  cardId: CardId | null;
  api?: CardInfoApi | undefined;
  /** Browse this card. Without it there is no Browse button (the bus has no payload for a search). */
  onBrowse?: ((cardId: CardId) => void) | undefined;
  /** Edit its note. Without it there is no Edit button (the bus has no payload for `editNote`). */
  onEdit?: ((noteId: NoteId) => void) | undefined;
  locale?: string | undefined;
  /**
   * Where it is shown. `window` (default): its own window, with a visible screen title. `sheet`:
   * inside a sheet whose title already names it, so it draws no title of its own.
   */
  host?: "window" | "sheet" | undefined;
}

type Load =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "error"; error: AppError }
  | { state: "ok"; stats: CardStats };

export const ROOT = "flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-y-auto bg-window";
const DAY = 86_400;

/** A list of facts: rows divided by hairlines inset to the tile's text edge (§2.3). */
const FACTS = "flex flex-col divide-y divide-separator";
const TILE_HEADING = "mb-2 text-tile-title font-semibold text-balance text-label";

/** One fact: a `ui` label on the leading side, its `reading` value on the trailing side. */
function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-(--row-list) min-w-0 items-baseline justify-between gap-4 py-2.5">
      <dt className="shrink-0 text-ui text-label-2">{term}</dt>
      <dd
        title={typeof children === "string" ? children : undefined}
        className="min-w-0 truncate text-end text-reading text-label tabular-nums"
      >
        {children}
      </dd>
    </div>
  );
}

/** The screen's title (window host only: a sheet has its own) over the card's subtitle. */
function Header({
  host,
  subtitle,
  children,
}: {
  host: "window" | "sheet";
  subtitle: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-3 pb-1">
      <div className="flex min-w-0 flex-col gap-1">
        {host === "window" && (
          <h1 className="text-section-title text-balance text-label">{STRINGS.title}</h1>
        )}
        {subtitle}
      </div>
      {children}
    </header>
  );
}

export function CardInfo({
  cardId,
  api = defaultApi,
  onBrowse,
  onEdit,
  locale,
  host = "window",
}: CardInfoProps) {
  const [load, setLoad] = useState<Load>({ state: "idle" });
  const [attempt, setAttempt] = useState(0);

  const fetchStats = useCallback(
    async (id: CardId): Promise<Load> => {
      try {
        const r = await api.statsCard(id);
        return r.status === "ok"
          ? { state: "ok", stats: r.data }
          : { state: "error", error: r.error };
      } catch (e) {
        return { state: "error", error: { kind: "Internal", message: String(e) } };
      }
    },
    [api],
  );

  useEffect(() => {
    if (cardId === null) return;
    let live = true;
    void fetchStats(cardId).then((next) => {
      if (live) setLoad(next);
    });
    return () => {
      live = false;
    };
  }, [cardId, fetchStats, attempt]);

  // A new card id shows the loading state until its stats arrive (stale data never shows).
  const [shownId, setShownId] = useState(cardId);
  if (shownId !== cardId) {
    setShownId(cardId);
    setLoad(cardId === null ? { state: "idle" } : { state: "loading" });
  }
  const current: Load =
    cardId === null ? { state: "idle" } : load.state === "idle" ? { state: "loading" } : load;
  const showSkeleton = useDelayedFlag(current.state === "loading");

  let body: React.ReactNode;
  if (current.state === "idle") {
    body = <EmptyState title={STRINGS.none.title} description={STRINGS.none.body} />;
  } else if (current.state === "loading") {
    body = showSkeleton ? (
      <>
        <Header host={host} subtitle={<Skeleton shape="text" className="w-64 text-reading" />}>
          {/* The height of the buttons that come with the card. */}
          {(onBrowse ?? onEdit) && <span aria-hidden className="h-(--control-md)" />}
        </Header>
        <div
          role="status"
          aria-busy="true"
          aria-label={STRINGS.loading}
          className="flex flex-col gap-3"
        >
          {/* As tall as the facts tile: twelve rows, Technical details and the padding. */}
          <Skeleton className="h-[calc(var(--row-list)*14)] rounded-xl" />
          <Skeleton className="h-48 rounded-xl" />
        </div>
      </>
    ) : null;
  } else if (current.state === "error") {
    body = (
      <EmptyState
        title={STRINGS.error.title}
        description={
          current.error.kind === "NotFound" ? STRINGS.error.notFound : STRINGS.error.body
        }
        action={
          current.error.kind === "NotFound" ? undefined : (
            <Button
              variant="primary"
              onClick={() => {
                setLoad({ state: "loading" });
                setAttempt((n) => n + 1);
              }}
            >
              {STRINGS.error.retry}
            </Button>
          )
        }
      />
    );
  } else {
    body = (
      <Details
        stats={current.stats}
        locale={locale}
        host={host}
        {...(onBrowse
          ? {
              onBrowse: () => {
                onBrowse(current.stats.cardId);
              },
            }
          : {})}
        {...(onEdit
          ? {
              onEdit: () => {
                onEdit(current.stats.noteId);
              },
            }
          : {})}
      />
    );
  }

  return (
    <div className={ROOT}>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 px-6 py-6">{body}</div>
    </div>
  );
}

function Details({
  stats,
  locale,
  host,
  onBrowse,
  onEdit,
}: {
  stats: CardStats;
  locale: string | undefined;
  host: "window" | "sheet";
  onBrowse?: () => void;
  onEdit?: () => void;
}) {
  const fsrs = stats.memoryState !== null;
  const isNew = stats.reviews === 0 && stats.duePosition !== null;
  const deck = fullDeckPath(stats.deck);
  const date = (secs: number | null) =>
    secs === null ? STRINGS.facts.never : formatDate(secs, locale);
  const oldestFirst = [...stats.revlog].reverse();
  const chartData = oldestFirst.map((r) => ({
    key: String(r.id),
    label: formatShortDate(Math.floor(r.id / 1000), locale),
    values: [intervalInDays(r.interval)],
  }));

  return (
    <>
      <Header
        host={host}
        subtitle={
          <p className="truncate text-reading text-label-2">
            {stats.template} · {stats.notetype} · {deck}
          </p>
        }
      >
        {(onBrowse !== undefined || onEdit !== undefined) && (
          <div role="group" aria-label={STRINGS.actions.label} className="flex gap-2">
            {onBrowse && (
              <Button icon={<Search />} onClick={onBrowse}>
                {STRINGS.actions.browse}
              </Button>
            )}
            {onEdit && (
              <Button icon={<Pencil />} onClick={onEdit}>
                {STRINGS.actions.edit}
              </Button>
            )}
          </div>
        )}
      </Header>

      <Tile as="section" aria-label={STRINGS.facts.label} padding="none" className="px-6 py-3">
        <dl className={FACTS}>
          <Fact term={STRINGS.facts.added}>{date(stats.added)}</Fact>
          <Fact term={STRINGS.facts.firstReview}>{date(stats.firstReview)}</Fact>
          <Fact term={STRINGS.facts.latestReview}>{date(stats.latestReview)}</Fact>
          {isNew ? (
            <Fact term={STRINGS.facts.position}>
              {STRINGS.facts.positionValue(stats.duePosition ?? 0)}
            </Fact>
          ) : (
            <Fact term={STRINGS.facts.due}>{date(stats.dueDate)}</Fact>
          )}
          <Fact term={STRINGS.facts.interval}>
            {isNew ? STRINGS.facts.newCard : formatSpan(stats.intervalDays * DAY)}
          </Fact>
          <Fact term={STRINGS.facts.reviews}>{stats.reviews}</Fact>
          <Fact term={STRINGS.facts.lapses}>{stats.lapses}</Fact>
          <Fact term={STRINGS.facts.averageTime}>{formatDuration(stats.averageMillis)}</Fact>
          <Fact term={STRINGS.facts.totalTime}>{formatDuration(stats.totalMillis)}</Fact>
          <Fact term={STRINGS.facts.notetype}>{stats.notetype}</Fact>
          <Fact term={STRINGS.facts.template}>{stats.template}</Fact>
          <Fact term={STRINGS.facts.deck}>{deck}</Fact>
        </dl>
        <Disclosure title={STRINGS.technical.title} className="mt-1 mb-2">
          <dl className={FACTS}>
            {stats.memoryState?.difficulty != null && (
              <Fact term={STRINGS.technical.difficulty}>
                {formatDifficulty(stats.memoryState.difficulty, locale)}
              </Fact>
            )}
            {stats.memoryState?.stability != null && (
              <Fact term={STRINGS.technical.stability}>
                {formatSpan(stats.memoryState.stability * DAY)}
              </Fact>
            )}
            {stats.retrievability !== null && (
              <Fact term={STRINGS.technical.retrievability}>
                {formatPercent(stats.retrievability, locale)}
              </Fact>
            )}
            {stats.desiredRetention !== null && (
              <Fact term={STRINGS.technical.desiredRetention}>
                {formatPercent(stats.desiredRetention, locale)}
              </Fact>
            )}
            {!fsrs && stats.ease > 0 && (
              <Fact term={STRINGS.technical.ease}>{formatEase(stats.ease, locale)}</Fact>
            )}
            <Fact term={STRINGS.facts.cardId}>
              <span className="font-mono select-text">{stats.cardId}</span>
            </Fact>
            <Fact term={STRINGS.facts.noteId}>
              <span className="font-mono select-text">{stats.noteId}</span>
            </Fact>
          </dl>
        </Disclosure>
      </Tile>

      {(stats.memoryState !== null || (!fsrs && stats.ease > 0)) && (
        <Tile as="section" aria-labelledby="card-info-memory">
          <h2 id="card-info-memory" className={TILE_HEADING}>
            {STRINGS.memory.label}
          </h2>
          <dl className={FACTS}>
            {!stats.memoryState && (
              <Fact term={STRINGS.memory.difficulty}>
                {STRINGS.memory.levels[easeLevel(stats.ease)]}
              </Fact>
            )}
            {stats.retrievability !== null && stats.memoryState && (
              <Fact term={STRINGS.memory.retrievability}>
                {formatPercent(stats.retrievability, locale)}
              </Fact>
            )}
            {stats.memoryState?.stability != null && (
              <Fact term={STRINGS.memory.stability}>
                {formatSpan(stats.memoryState.stability * DAY)}
              </Fact>
            )}
            {stats.memoryState?.difficulty != null && (
              <Fact term={STRINGS.memory.difficulty}>
                {STRINGS.memory.levels[difficultyLevel(stats.memoryState.difficulty)]}
              </Fact>
            )}
            {stats.desiredRetention !== null && (
              <Fact term={STRINGS.memory.desiredRetention}>
                {formatPercent(stats.desiredRetention, locale)}
              </Fact>
            )}
          </dl>
        </Tile>
      )}

      <Tile as="section">
        {chartData.length > 0 ? (
          <LineChart
            title={STRINGS.chart.title}
            xLabel={STRINGS.chart.xLabel}
            data={chartData}
            formatValue={(days) => formatSpan(days * DAY)}
            headingLevel={2}
            area
            timeAxis
          />
        ) : (
          <EmptyState
            size="inline"
            headingLevel={2}
            title={STRINGS.chart.title}
            description={STRINGS.chart.empty}
          />
        )}
      </Tile>

      <Tile as="section" aria-labelledby="card-info-revlog">
        <h2 id="card-info-revlog" className={TILE_HEADING}>
          {STRINGS.revlog.label}
        </h2>
        {stats.revlog.length === 0 ? (
          <p className="text-reading text-label-2">{STRINGS.revlog.empty}</p>
        ) : (
          <div className="overflow-x-auto">
            <table aria-labelledby="card-info-revlog" className="w-full text-start text-label">
              <thead className="text-ui font-semibold text-label-2">
                <tr className="border-b border-separator">
                  <th scope="col" className="py-1.5 pe-3 text-start font-semibold">
                    {STRINGS.revlog.date}
                  </th>
                  <th scope="col" className="py-1.5 pe-3 text-start font-semibold">
                    {STRINGS.revlog.type}
                  </th>
                  <th scope="col" className="py-1.5 pe-3 text-start font-semibold">
                    {STRINGS.revlog.rating}
                  </th>
                  <th scope="col" className="py-1.5 pe-3 text-end font-semibold">
                    {STRINGS.revlog.interval}
                  </th>
                  <th scope="col" className="py-1.5 pe-3 text-end font-semibold">
                    {fsrs ? STRINGS.revlog.difficulty : STRINGS.revlog.ease}
                  </th>
                  <th scope="col" className="py-1.5 text-end font-semibold">
                    {STRINGS.revlog.time}
                  </th>
                </tr>
              </thead>
              <tbody className="text-ui tabular-nums">
                {stats.revlog.map((r) => (
                  <tr key={r.id} className="border-b border-separator last:border-b-0">
                    <td className="py-1.5 pe-3 whitespace-nowrap">
                      {formatDateTime(Math.floor(r.id / 1000), locale)}
                    </td>
                    <td className="py-1.5 pe-3">{STRINGS.revlog.kinds[r.reviewKind]}</td>
                    <td
                      className={
                        r.buttonChosen === 1 ? "py-1.5 pe-3 text-danger-text" : "py-1.5 pe-3"
                      }
                    >
                      {STRINGS.revlog.buttons[r.buttonChosen] ?? STRINGS.revlog.buttons[0]}
                    </td>
                    <td className="py-1.5 pe-3 text-end">{formatRevlogInterval(r.interval)}</td>
                    <td className="py-1.5 pe-3 text-end">{formatRevlogEase(r, fsrs, locale)}</td>
                    <td className="py-1.5 text-end">{formatDuration(r.takenMillis)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Tile>
    </>
  );
}
