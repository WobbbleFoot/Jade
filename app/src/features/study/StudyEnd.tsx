/**
 * The end of a session (DESIGN_SYSTEM §5.3, AW-REF-c2): rare, so it is a moment. Centred: Today's
 * ring (its "N studied" is the screen's one count, owner STUDY-CARD-RESTYLE), the streak, three
 * facts as small tiles, then one filled pill. Every number is the core's (`end-data.ts`); a part
 * whose read failed is absent, never an error or a spinner.
 */
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { Skeleton } from "../../design/primitives/Skeleton";
import { TILE_SURFACE } from "../../design/primitives/Tile";
import { remaining, waitOf } from "../deck/model";
import { TodayRing } from "../home/TodayRing";
import type { EndData } from "./end-data";
import { focusIsLost } from "./keys";
import { STUDY_STRINGS } from "./strings";

const S = STUDY_STRINGS.summary;

/**
 * A fact tile: the tile surface (`TILE_SURFACE`, the fill and its contrast hairline) at the tall radius
 * (§2.4 `--r-tall`), too tall to be a pill.
 */
const FACT = `flex min-w-36 flex-col items-center gap-0.5 rounded-tall px-5 py-4 ${TILE_SURFACE}`;

const COLUMN =
  "mx-auto flex min-h-full w-full max-w-180 flex-col items-center justify-center gap-6 px-6 py-12 text-center";

export interface StudyEndActions {
  onKeepGoing: () => void;
  onBackToday: () => void;
  /** Custom study for the session's deck; absent on a collection session (no deck to apply it to). */
  onCustomStudy?: (() => void) | undefined;
}

export interface StudyEndProps extends StudyEndActions {
  /** Null while it loads. */
  data: EndData | null;
  /**
   * A learning card is due (the countdown reached 0, or core said it is due now): study it.
   * Answers false when it will not restart (it just did, and found no card).
   */
  onWaitOver?: () => boolean;
  /** Keep going may be offered (not after a collection session: it would study the same set). */
  canKeepGoing?: boolean;
}

/** Seconds left on core's wait, ticking each second; calls `onOver` once at 0. */
function useCountdown(secs: number, onOver: (() => void) | undefined): number {
  const [elapsed, setElapsed] = useState(0);
  // A new wait starts from its own value: the old one's elapsed time would end it at once.
  const [counting, setCounting] = useState(secs);
  if (counting !== secs) {
    setCounting(secs);
    setElapsed(0);
  }
  const over = useRef(onOver);
  useEffect(() => {
    over.current = onOver;
  });
  useEffect(() => {
    if (secs <= 0) return;
    const started = Date.now();
    const id = setInterval(() => {
      setElapsed(Date.now() - started);
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, [secs]);
  const left = remaining(secs, elapsed);
  useEffect(() => {
    if (secs > 0 && left === 0) over.current?.();
  }, [secs, left]);
  return left;
}

function Fact({ value, label, timer }: { value: string; label: string; timer?: boolean }) {
  return (
    <li data-tile="" className={FACT}>
      <span
        role={timer ? "timer" : undefined}
        className="text-section-title text-label tabular-nums"
      >
        {value}
      </span>
      <span className="text-ui text-label-2">{label}</span>
    </li>
  );
}

export function StudyEnd({
  data,
  onKeepGoing,
  onBackToday,
  onWaitOver,
  canKeepGoing = true,
  onCustomStudy,
}: StudyEndProps) {
  const headingId = useId();
  const root = useRef<HTMLDivElement>(null);
  // A learning card due now: the session restarts at once, and the end screen keeps its loading
  // shape meanwhile (no flash). If it will not restart, the end screen shows, with no wait.
  const dueNow = data?.nextLearnSecs === 0;
  const [refused, setRefused] = useState(false);
  const waitOver = useRef(onWaitOver);
  useEffect(() => {
    waitOver.current = onWaitOver;
  });
  useEffect(() => {
    if (dueNow && waitOver.current?.() !== true) setRefused(true);
  }, [dueNow]);
  const shown = data !== null && (!dueNow || refused);
  // The card area that held focus is gone: the end screen's one action takes it (WCAG 2.4.3).
  useEffect(() => {
    if (shown && focusIsLost())
      root.current
        ?.querySelector<HTMLElement>("[data-screen-action]")
        ?.focus({ preventScroll: true });
  }, [shown]);
  const wait = dueNow ? null : (data?.nextLearnSecs ?? null);
  const left = useCountdown(wait ?? 0, onWaitOver);

  if (!shown) {
    // The screen's shape, shown after 150 ms (each Skeleton waits on its own): the summary case
    // with its ring, so no headline bar (the heading is for screen readers there).
    return (
      <div className={COLUMN} role="status" aria-busy="true" aria-label={S.loading}>
        <Skeleton shape="circle" className="size-20" />
        <Skeleton className="h-6 w-72 max-w-full" />
        <div className="flex flex-wrap justify-center gap-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20 w-36 rounded-tall" />
          ))}
        </div>
        <Skeleton className="h-(--control-lg) w-48 rounded-full" />
      </div>
    );
  }

  const { summary, streak, congrats, ring, ringFrom, due } = data;
  const backToday = (primary: boolean) => (
    <Button
      variant={primary ? "primary" : "plain"}
      size={primary ? "lg" : "md"}
      onClick={onBackToday}
      {...(primary ? { "data-screen-action": "" } : {})}
    >
      {S.backToday}
    </Button>
  );
  const customStudy = onCustomStudy && (
    <Button variant="plain" size="md" onClick={onCustomStudy}>
      {S.customStudy}
    </Button>
  );

  if (summary?.answered === 0) {
    // Nothing answered (a deck with nothing due): the old sentence and the way back.
    return (
      <div ref={root} className="flex min-h-0 flex-1 flex-col">
        <EmptyState
          title={STUDY_STRINGS.done.title}
          description={STUDY_STRINGS.done.description}
          action={backToday(true)}
          secondaryAction={customStudy}
          className="flex-1"
        />
      </div>
    );
  }

  const keepGoing = canKeepGoing && due !== null && due > 0;
  return (
    <div ref={root} data-screen-scroller="" className="min-h-0 flex-1 overflow-y-auto">
      <section aria-labelledby={headingId} className={COLUMN}>
        {ring && <TodayRing done={ring.done} max={ring.max} sweepFrom={ringFrom ?? undefined} />}
        <div className="flex flex-col items-center gap-2">
          {/* The screen's one heading. With a summary and the ring, the ring's "N studied" is the
              one number shown (owner: no "N cards done." line): that is today's total (50 this
              morning and 3 now read 53), not this session's count. The heading is then for screen
              readers only. Without the ring (Today's read failed) nothing on screen says what
              happened, so it shows; without a summary the old sentence is the visible fallback. */}
          <h2
            id={headingId}
            className={summary && ring ? "sr-only" : "text-display text-balance text-label"}
          >
            {summary ? S.heading : STUDY_STRINGS.done.title}
          </h2>
          {streak !== null && streak > 0 && (
            <p className="text-lead text-balance text-label-2">{S.streak(streak)}</p>
          )}
        </div>
        {(summary !== null || congrats !== null || wait !== null) && (
          <ul aria-label={S.facts} className="flex flex-wrap justify-center gap-3">
            {summary && (
              <>
                <Fact value={S.time(summary.timeSecs)} label={S.timeLabel} />
                <Fact
                  value={S.remembered(summary.remembered, summary.answered)}
                  label={S.rememberedLabel(summary.answered)}
                />
              </>
            )}
            {wait !== null ? (
              <Fact value={S.wait(waitOf(left))} label={S.waitLabel} timer />
            ) : (
              congrats && <Fact value={S.day(congrats.nextDayWhen)} label={S.dayLabel} />
            )}
          </ul>
        )}
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
          {keepGoing ? (
            <>
              <Button variant="primary" size="lg" onClick={onKeepGoing} data-screen-action="">
                {S.keepGoing}
              </Button>
              {backToday(false)}
            </>
          ) : (
            <>
              {backToday(true)}
              {customStudy}
            </>
          )}
        </div>
      </section>
    </div>
  );
}

/** Loads the end data once shown. */
export function StudyEndLoader({
  load,
  ...actions
}: StudyEndActions & {
  load: () => Promise<EndData>;
  onWaitOver: () => boolean;
  canKeepGoing: boolean;
}) {
  const [data, setData] = useState<EndData | null>(null);
  useEffect(() => {
    let live = true;
    void load().then((d) => {
      if (live) setData(d);
    });
    return () => {
      live = false;
    };
  }, [load]);
  return <StudyEnd data={data} {...actions} />;
}
