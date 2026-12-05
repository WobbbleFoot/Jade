/**
 * The end of a session (DESIGN_SYSTEM §5.3, AW-REF-c2): rare, so it is a moment. Centred: Today's
 * ring, the cards done, the streak, three facts as small tiles, then one filled pill. Every number
 * is the core's (`end-data.ts`); a part whose read failed is absent, never an error or a spinner.
 */
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { cx } from "../../design/primitives/cx";
import { EmptyState } from "../../design/primitives/EmptyState";
import { Skeleton } from "../../design/primitives/Skeleton";
import { TILE } from "../../design/primitives/Tile";
import { completionView, remaining, waitOf } from "../deck/model";
import { TodayRing } from "../home/TodayRing";
import type { EndData } from "./end-data";
import { STUDY_STRINGS } from "./strings";

const S = STUDY_STRINGS.summary;

/** A fact tile: a tile at the tall radius (§2.4 `--r-tall`), too tall to be a pill. */
const FACT = cx(
  TILE.replace("rounded-xl", "rounded-tall"),
  "flex min-w-36 flex-col items-center gap-0.5 px-5 py-4",
);

const COLUMN =
  "mx-auto flex min-h-full w-full max-w-180 flex-col items-center justify-center gap-6 px-6 py-12 text-center";

export interface StudyEndActions {
  onKeepGoing: () => void;
  onBackToday: () => void;
  onCustomStudy: () => void;
}

export interface StudyEndProps extends StudyEndActions {
  /** Null while it loads. */
  data: EndData | null;
  /** The countdown to the next learning card reached 0: read again. */
  onWaitOver?: () => void;
}

/** Seconds left on core's wait, ticking each second; calls `onOver` once at 0. */
function useCountdown(secs: number, onOver: (() => void) | undefined): number {
  const [elapsed, setElapsed] = useState(0);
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
  onCustomStudy,
  onWaitOver,
}: StudyEndProps) {
  const headingId = useId();
  const wait = data?.congrats ? completionView(data.congrats).learningWait : null;
  const left = useCountdown(wait?.secs ?? 0, onWaitOver);

  if (data === null) {
    // The screen's shape, shown after 150 ms (each Skeleton waits on its own).
    return (
      <div className={COLUMN} role="status" aria-busy="true" aria-label={S.loading}>
        <Skeleton shape="circle" className="size-20" />
        <Skeleton className="h-10 w-64 max-w-full" />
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

  if (summary?.answered === 0) {
    // Nothing answered (a deck with nothing due): the old sentence and the way back.
    return (
      <EmptyState
        title={STUDY_STRINGS.done.title}
        description={STUDY_STRINGS.done.description}
        action={backToday(true)}
        className="flex-1"
      />
    );
  }

  const keepGoing = due !== null && due > 0;
  return (
    <div data-screen-scroller="" className="min-h-0 flex-1 overflow-y-auto">
      <section aria-labelledby={headingId} className={COLUMN}>
        {ring && (
          // TODO(H15 merge): pass `sweepFrom={ringFrom}` to the ring once ProgressRing takes it.
          <div data-sweep-from={ringFrom ?? undefined}>
            <TodayRing done={ring.done} max={ring.max} />
          </div>
        )}
        <div className="flex flex-col items-center gap-2">
          <h2 id={headingId} className="text-display text-balance text-label">
            {summary ? S.headline(summary.cards) : STUDY_STRINGS.done.title}
          </h2>
          {streak !== null && streak > 0 && (
            <p className="text-lead text-balance text-label-2">{S.streak(streak)}</p>
          )}
        </div>
        {(summary ?? congrats) !== null && (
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
            {congrats &&
              (wait ? (
                <Fact value={S.wait(waitOf(left))} label={S.waitLabel} timer />
              ) : (
                <Fact value={S.day(congrats.nextDayWhen)} label={S.dayLabel} />
              ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2">
          {keepGoing ? (
            <>
              <Button variant="primary" size="lg" onClick={onKeepGoing} data-screen-action="">
                {S.keepGoing(due)}
              </Button>
              {backToday(false)}
            </>
          ) : (
            <>
              {backToday(true)}
              <Button variant="plain" onClick={onCustomStudy}>
                {S.customStudy}
              </Button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

/** Loads the end data once shown (and again when the next learning card comes due). */
export function StudyEndLoader({
  load,
  ...actions
}: StudyEndActions & { load: () => Promise<EndData> }) {
  const [data, setData] = useState<EndData | null>(null);
  const [reads, setReads] = useState(0);
  useEffect(() => {
    let live = true;
    void load().then((d) => {
      if (live) setData(d);
    });
    return () => {
      live = false;
    };
  }, [load, reads]);
  return (
    <StudyEnd
      data={data}
      {...actions}
      onWaitOver={() => {
        setReads((n) => n + 1);
      }}
    />
  );
}
