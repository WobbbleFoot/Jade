/**
 * Card Detail (P18.05c, plan §8.4): one card from the Card Map. Its question (and, on request,
 * its answer) is drawn by the sandboxed `CardFrame`; card HTML never enters this page (ADR-0006).
 * Under it: the right/wrong tally, then the rows Settings chose (`cardStatRows`). It never
 * grades: the reviewer's keys mean nothing here. Left and Right walk `orderedIds`, the list the
 * map handed over (mirrored in right-to-left layouts), and stop at its ends.
 *
 *   <CardDetail cardId={42} orderedIds={ids} fsrs onNavigate={setCard} onBack={…} />
 */
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useFrameChords } from "../../app-frame/useFrameChords";
import { CardFrame } from "../../card-frame/CardFrame";
import { openCardLink } from "../../card-frame/open-link";
import { Button } from "../../design/primitives/Button";
import { Disclosure } from "../../design/primitives/Disclosure";
import { EmptyState } from "../../design/primitives/EmptyState";
import { Skeleton } from "../../design/primitives/Skeleton";
import { Tile } from "../../design/primitives/Tile";
import { Tooltip } from "../../design/primitives/Tooltip";
import { useAppearance } from "../../design/theme";
import type { CardId, CardInsights, CardStats } from "../../ipc/bindings";
import { useCommandQuery, useRenderCard, useStatsCardInsights } from "../../ipc/queries";
import {
  difficultyLevel,
  formatDateTime,
  formatDifficulty,
  formatDuration,
  formatPercent,
  formatSpan,
} from "../card-info/format";
import { STRINGS as INFO } from "../card-info/strings";
import { DEFAULT_CARD_STAT_ROWS, type CardStatRow } from "./card-stat-rows";
import { LoadError } from "./LoadError";
import { STRINGS } from "./strings";
import { toLoad } from "./useInsightsTree";
import { formatLocale, wordLocale } from "../../i18n/numbers";

export interface CardDetailProps {
  cardId: CardId;
  /** The map's filtered and sorted list; previous and next walk it. */
  orderedIds: readonly CardId[];
  /** Rows under the tally, in order (P18.07 feeds this from settings). */
  cardStatRows?: readonly CardStatRow[] | undefined;
  /** FSRS is on for the collection; the memory row hides without it. */
  fsrs?: boolean | undefined;
  onNavigate: (cardId: CardId) => void;
  onBack: () => void;
  /** "Full card info". */
  onOpenCardInfo?: ((cardId: CardId) => void) | undefined;
  headingLevel?: 1 | 2 | 3 | 4 | undefined;
  /** Clock for "3 days ago" (tests, gallery). */
  now?: (() => number) | undefined;
}

const DAY = 86_400;
const NOOP = () => undefined;
const LINK =
  "rounded-xs text-accent-text underline-offset-2 hover:underline focus-visible:underline";
const TERM = "text-ui text-label-2";
const VALUE = "text-reading text-label [overflow-wrap:anywhere]";
const DIMMED = "aria-disabled:bg-fill-3 aria-disabled:text-label-disabled";
/** The question tile's inset and its frame's least height; the placeholder adds up the same two. */
const QUESTION_INSET = "py-3";
const QUESTION_MIN = "min-h-32";
/** One stat row inside the statistics tile; inset hairlines between rows (§2.3), no boxes. */
const ROW = "py-3";

/** "3 days ago", "last month": the nearest whole unit, in the user's language. */
function relative(ms: number, nowMs: number): string {
  const days = Math.floor((nowMs - ms) / (DAY * 1000));
  const rtf = new Intl.RelativeTimeFormat(wordLocale(), { numeric: "auto" });
  if (days < 30) return rtf.format(-Math.max(days, 0), "day");
  if (days < 365) return rtf.format(-Math.floor(days / 30), "month");
  return rtf.format(-Math.floor(days / 365), "year");
}

function Row({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <dl className={`flex flex-wrap items-baseline justify-between gap-x-4 ${ROW}`}>
      <dt className={TERM}>{term}</dt>
      <dd className={VALUE}>{children}</dd>
    </dl>
  );
}

function Memory({ stats, level: H }: { stats: CardStats; level: "h2" | "h3" | "h4" | "h5" }) {
  const m = stats.memoryState;
  const chance = stats.retrievability !== null ? formatPercent(stats.retrievability) : null;
  const lasts = m?.stability != null ? formatSpan(m.stability * DAY) : null;
  const level = m?.difficulty != null ? INFO.memory.levels[difficultyLevel(m.difficulty)] : null;
  return (
    // A group of rows, not a box: the tile's hairlines set it off (§2.3, §3 Tile).
    <section className={`flex flex-col ${ROW}`}>
      <H className="text-tile-title text-label">{INFO.memory.label}</H>
      {chance !== null && <Row term={INFO.memory.retrievability}>{chance}</Row>}
      {lasts !== null && <Row term={INFO.memory.stability}>{lasts}</Row>}
      {level !== null && <Row term={INFO.memory.difficulty}>{level}</Row>}
      <Disclosure title={INFO.technical.title}>
        {m?.difficulty != null && (
          <Row term={INFO.technical.difficulty}>{formatDifficulty(m.difficulty)}</Row>
        )}
        {lasts !== null && <Row term={INFO.technical.stability}>{lasts}</Row>}
        {chance !== null && <Row term={INFO.technical.retrievability}>{chance}</Row>}
      </Disclosure>
    </section>
  );
}

export function CardDetail({
  cardId,
  orderedIds,
  cardStatRows = DEFAULT_CARD_STAT_ROWS,
  fsrs = false,
  onNavigate,
  onBack,
  onOpenCardInfo = NOOP,
  headingLevel = 1,
  now = Date.now,
}: CardDetailProps) {
  const Heading = ({ 1: "h1", 2: "h2", 3: "h3", 4: "h4" } as const)[headingLevel];
  const Inner = ({ 1: "h2", 2: "h3", 3: "h4", 4: "h5" } as const)[headingLevel];
  const { resolved } = useAppearance();
  const chord = useFrameChords();
  const root = useRef<HTMLDivElement>(null);
  const [answerOf, setAnswerOf] = useState<CardId | null>(null);
  const answer = answerOf === cardId;

  const insights = toLoad<CardInsights>(useStatsCardInsights(cardId));
  const rendered = toLoad(useRenderCard(cardId, { browser: false, partial: false }));
  const memoryRow = cardStatRows.some((r) => r.id === "fsrsState" && r.visible) && fsrs;
  const memory = useCommandQuery("statsCard", [cardId], { enabled: memoryRow });

  const index = orderedIds.indexOf(cardId);
  const prevId = index > 0 ? orderedIds[index - 1] : undefined;
  const nextId = index >= 0 ? orderedIds[index + 1] : undefined;
  const step = (id: CardId | undefined) => {
    if (id !== undefined) onNavigate(id);
  };
  const rtl = () => root.current?.closest("[dir]")?.getAttribute("dir") === "rtl";
  const arrow = (key: string) => {
    if (key !== "ArrowLeft" && key !== "ArrowRight") return;
    step((key === "ArrowLeft") === rtl() ? nextId : prevId);
  };
  // On the document, not the root: while the next card loads the focused button is gone and
  // focus rests on the body, and the arrows must still work.
  const latest = useRef(arrow);
  useEffect(() => {
    latest.current = arrow;
  });
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const inside = t === document.body || root.current?.contains(t) === true;
      const typing = t.closest("input, textarea, select, [contenteditable]") !== null;
      if (!inside || typing || e.defaultPrevented) return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      latest.current(e.key);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const gone = [insights, rendered].some(
    (l) => l.load.state === "error" && l.load.error.kind === "NotFound",
  );
  const failed = [insights, rendered].find((l) => l.load.state === "error");
  let body;
  if (gone) {
    body = (
      <EmptyState
        size="inline"
        headingLevel={2}
        title={STRINGS.card.gone}
        action={<Button onClick={onBack}>{STRINGS.back}</Button>}
      />
    );
  } else if (failed?.load.state === "error") {
    body = (
      <LoadError
        error={failed.load.error}
        onRetry={() => {
          insights.reload();
          rendered.reload();
        }}
      />
    );
  } else if (insights.load.state === "loading" || rendered.load.state === "loading") {
    body = (
      // Same shape as the loaded fragment, so the button keeps its place (and focus) between cards.
      <>
        <div role="status" aria-label={STRINGS.card.loading}>
          <Skeleton className={`box-content w-full rounded-xl ${QUESTION_INSET} ${QUESTION_MIN}`} />
        </div>
        <div>
          <Button variant="primary" aria-disabled className={DIMMED}>
            {STRINGS.card.showAnswer}
          </Button>
        </div>
      </>
    );
  } else if (insights.load.state === "ok" && rendered.load.state === "ok") {
    const c = insights.load.data;
    const count = new Intl.NumberFormat(formatLocale());
    const stats = memory.data;
    const shown = cardStatRows.filter((r) => r.visible);
    const rows = shown.map((row) => {
      switch (row.id) {
        case "lastReviewed":
          return (
            <Row key={row.id} term={STRINGS.card.lastReviewed}>
              {c.lastAnsweredMs === null ? (
                STRINGS.card.never
              ) : (
                <Tooltip content={formatDateTime(Math.floor(c.lastAnsweredMs / 1000))}>
                  <time dateTime={new Date(c.lastAnsweredMs).toISOString()}>
                    {relative(c.lastAnsweredMs, now())}
                    {/* The tooltip is for the mouse; this is the same date for everyone else. */}
                    <span className="sr-only">
                      {" "}
                      ({formatDateTime(Math.floor(c.lastAnsweredMs / 1000))})
                    </span>
                  </time>
                </Tooltip>
              )}
            </Row>
          );
        case "fsrsState":
          return fsrs && stats?.memoryState ? (
            <Memory key={row.id} stats={stats} level={Inner} />
          ) : null;
        case "rightStreak":
          return (
            <Row key={row.id} term={STRINGS.card.rightStreak}>
              {count.format(c.rightStreak)}
            </Row>
          );
        case "lapses":
          return (
            <Row key={row.id} term={INFO.facts.lapses}>
              {count.format(c.lapses)}
            </Row>
          );
        case "avgTime":
          return (
            <Row key={row.id} term={STRINGS.card.avgTime}>
              {c.avgMs === null ? STRINGS.none : formatDuration(c.avgMs)}
            </Row>
          );
      }
    });
    body = (
      <>
        <Tile padding="none" className={`overflow-hidden ${QUESTION_INSET}`}>
          <CardFrame
            // A frame page serves one card (FRAME-PER-CARD), also when both cards are loaded already.
            key={cardId}
            card={rendered.load.data}
            side={answer ? "answer" : "question"}
            theme={resolved.scheme}
            platform={resolved.platform}
            autoplay={false}
            title={answer ? STRINGS.card.answerTitle : STRINGS.card.questionTitle}
            className={QUESTION_MIN}
            onLinkOpen={(url) => {
              void openCardLink(url);
            }}
            onKey={(k) => {
              chord(k);
              if (!k.ctrlKey && !k.metaKey && !k.altKey && !k.shiftKey) arrow(k.key);
            }}
          />
        </Tile>
        <div>
          <Button
            variant="primary"
            aria-pressed={answer}
            onClick={() => {
              setAnswerOf(answer ? null : cardId);
            }}
          >
            {answer ? STRINGS.card.showQuestion : STRINGS.card.showAnswer}
          </Button>
        </div>
        <Tile
          role="group"
          aria-label={STRINGS.card.stats}
          className="flex flex-col divide-y divide-separator py-3"
        >
          <dl className={`flex flex-wrap gap-x-8 gap-y-2 ${ROW}`}>
            {(
              [
                [STRINGS.card.right, c.right],
                [STRINGS.card.wrong, c.wrong],
              ] as const
            ).map(([label, n]) => (
              <div key={label}>
                <dt className={TERM}>{label}</dt>
                <dd className="text-display text-label tabular-nums">{count.format(n)}</dd>
              </div>
            ))}
          </dl>
          {rows}
        </Tile>
      </>
    );
  }

  return (
    <div ref={root} data-card-detail="" className="@container min-h-0 min-w-0 flex-1 overflow-auto">
      {/* The shell's inset (px-8) and the page cap, start-aligned under its Back button. */}
      <div className="flex w-full max-w-page flex-col gap-3 px-8 pb-8">
        {/* The shell shows no title in the card view, so this is the screen's one title. */}
        <header className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-3">
          <Heading className="min-w-0 text-screen-title text-label">{STRINGS.card.title}</Heading>
          {index >= 0 && (
            <span className="text-ui text-label-2 tabular-nums">
              {STRINGS.card.position(index + 1, orderedIds.length)}
            </span>
          )}
          <span className="flex-1" />
          {(
            [
              { label: STRINGS.card.previous, id: prevId, icon: <ChevronLeft /> },
              { label: STRINGS.card.next, id: nextId, icon: <ChevronRight /> },
            ] as const
          ).map(({ label, id, icon }) => (
            <Button
              key={label}
              size="sm"
              className={DIMMED}
              icon={<span className="rtl:-scale-x-100">{icon}</span>}
              // Not `disabled`: focus must stay put when the end of the list is reached.
              aria-disabled={id === undefined}
              onClick={() => {
                step(id);
              }}
            >
              {label}
            </Button>
          ))}
          <a
            href="#card-info"
            className={`${LINK} text-ui`}
            onClick={(e) => {
              e.preventDefault();
              onOpenCardInfo(cardId);
            }}
          >
            {STRINGS.card.fullInfo}
          </a>
        </header>
        {body}
      </div>
    </div>
  );
}
