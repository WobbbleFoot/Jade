/**
 * The reviewer (P11.04, DESIGN_SYSTEM §5.3): focus layout with a slim bar (from the start: leave,
 * the deck path, the session bar, the undo chip, the timer, the counts with the current card's
 * underlined, and the ••• menu), the card surface hosting three sandboxed card frames
 * (active, outgoing, prefetched), and the answer bar (Show Answer, then Again · Hard · Good · Easy
 * with interval labels). Keys: Space/↩ reveal then Good, 1–4 answer; keys pressed inside the
 * card frame are forwarded by the frame (protocol `key`).
 *
 * Motion (§2.5, studied all day): the answered card goes at once and the next fades in over the
 * card duration (100 ms), with no movement; Again uses the same motion, and Reduce Motion changes
 * nothing (it is already only a fade). A CSS transition on opacity only. The frame probe times
 * each fade; a device whose fades keep missing the budget gets the next card at once (card level 0).
 *
 * The card sits in a subtle frame (no fill, a hairline) a fixed 32 px under the Study bar, anchored
 * at its top edge and growing downward, so showing the answer never moves the question.
 */
import { ChevronLeft } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type CardPlatform, type FrameKey, hasTypeBox } from "../../card-frame/protocol";
import type * as FrameProbe from "../../design/frame-probe";
import { CardFrame, type CardFrameHandle, sameRenderedCard } from "../../card-frame/CardFrame";
import { openCardLink } from "../../card-frame/open-link";
import type { TtsEngine } from "../../card-frame/tts";
import { useReducedMotion } from "../../design/motion";
import { Button } from "../../design/primitives/Button";
import { cx } from "../../design/primitives/cx";
import { EmptyState } from "../../design/primitives/EmptyState";
import { IconButton } from "../../design/primitives/IconButton";
import { Kbd } from "../../design/primitives/Kbd";
import { SessionBar } from "../../design/primitives/Progress";
import { Skeleton } from "../../design/primitives/Skeleton";
import { keepToastsClear } from "../../design/primitives/toast-room";
import { Tooltip } from "../../design/primitives/Tooltip";
import { useOptionalAppearance } from "../../design/theme";
import { commands } from "../../ipc/bindings";
import type {
  CardId,
  MenuAction,
  NoteId,
  QueueCounts,
  QueueEntryKind,
  Rating,
  RenderedCard,
} from "../../ipc/bindings";
import { ipcReviewerActions, type ReviewerActionsApi } from "./actions";
import { createLateKeys } from "./late-keys";
import { CardTimer, ReviewerMenu, useReviewerActions, useReviewerTts } from "./ReviewerActions";
import { type AutoAdvanceConfig, TWO_BUTTON_RATINGS, twoButtonRating } from "./modes";
import {
  edgeBarClass,
  TimeLimitSheet,
  useAutoAdvance,
  useFullScreen,
  useLeechNotice,
  useTimeLimit,
} from "./ReviewerModes";
import { useActionHandlers, useCommandBus } from "../../app-frame/useActionHandlers";
import { ErrorDetails } from "../../i18n/ErrorDetails";
import { type ActionHandler, DECLINED, modalOpen } from "../../platform";
import { beforeClose, useCloseHold } from "../../platform/leave";
import { deckPath, deckPathLead, fullDeckPath } from "./deck-path";
import { DEFAULT_COLLAPSE_SECS, formatAnswerIntervalLong } from "./format";
import {
  focusIsLost,
  isButtonTarget,
  isEditableTarget,
  isStudyKey,
  type StudyKey,
  studyKeyAction,
  trackKeyboardFocus,
} from "./keys";
import { markNextShown } from "./perf";
import { RATING_FILL } from "./rating-fill";
import type { SlotIndex, StudySession, StudySnapshot } from "./session";
import { STUDY_STRINGS } from "./strings";

const RATINGS: readonly Rating[] = ["again", "hard", "good", "easy"];

const COUNT_TEXT: Readonly<Record<QueueEntryKind, string>> = {
  new: "text-count-new",
  learning: "text-count-learn",
  review: "text-count-review",
};

/** An empty document for frames with nothing to show yet (keeps the iframe booted). */
const BLANK_CARD: RenderedCard = {
  questionHtml: "",
  answerHtml: "",
  css: "",
  questionAvTags: [],
  answerAvTags: [],
  notetypeKind: "normal",
  ord: 0,
  templateName: "",
  latexMissing: false,
};

/**
 * Where a revealed #answer lands below the card area's top, in CSS px: the
 * `--study-answer-margin` token (tokens.css), read at run time. The token is a `calc()`, and a
 * custom property's computed value keeps it unevaluated ("calc(4px * 2)"), so the card area takes
 * it as its `scroll-padding-top`, which the browser resolves to px. Without a stylesheet (jsdom)
 * that is empty: then `ANSWER_MARGIN`.
 */
function answerMargin(area: HTMLElement): number {
  const px = parseFloat(getComputedStyle(area).scrollPaddingTop);
  return Number.isNaN(px) ? ANSWER_MARGIN : px;
}

/** `--study-answer-margin` at text scale 1, in px (answer-margin.test.ts keeps the two equal). */
export const ANSWER_MARGIN = 8;

/** The next card fades in over the card duration (§2.5: within 120 ms, no movement). */
const SLOT_FADE_IN = "transition-opacity duration-(--motion-dur-card) ease-fade";

/**
 * How a slot shows. The active card fades in, or at card level 0 (`fade` false: this device's card
 * changes kept missing the frame budget, §2.5) swaps in at once; the answered one and the
 * prefetched one are hidden at once, with no transition. Nothing moves, so Reduce Motion needs no
 * other path.
 */
function slotMotion(role: SlotRole, fade = true): { className: string; style: CSSProperties } {
  return role === "active"
    ? { className: fade ? SLOT_FADE_IN : "transition-none", style: { opacity: 1 } }
    : { className: "transition-none", style: { opacity: 0 } };
}

/** A card probe's cap is this many times the fade's duration (DESIGN_SYSTEM §2.5). */
const FADE_CAP_FACTOR = 10;
/** The cap when no duration can be read: 10 × the 100 ms card fade. */
const FADE_CAP_FALLBACK_MS = 1000;

/** The longest duration in a CSS time list ("0.1s", "100ms, 0s"); null when none parses. */
function longestMs(value: string): number | null {
  let longest: number | null = null;
  for (const part of value.split(",")) {
    const m = /^\s*(\d*\.?\d+)(ms|s)\s*$/.exec(part);
    if (!m) continue;
    const ms = Number(m[1]) * (m[2] === "s" ? 1000 : 1);
    longest = Math.max(longest ?? 0, ms);
  }
  return longest;
}

/**
 * How long a card probe may run on `slot` before it is ended: 10 × the slot's computed transition
 * duration, read after the commit; 0 when that duration is 0 (no fade). If it can't be read,
 * 10 × `--motion-dur-card`, else 1 s.
 */
function fadeCapMs(slot: HTMLElement): number {
  const own = longestMs(getComputedStyle(slot).transitionDuration);
  if (own !== null) return own * FADE_CAP_FACTOR;
  const token = longestMs(
    getComputedStyle(document.documentElement).getPropertyValue("--motion-dur-card"),
  );
  return token ? token * FADE_CAP_FACTOR : FADE_CAP_FALLBACK_MS;
}

/** The card level before the probe module is in: the fade (frame-probe's `CARD_FADE`). */
const CARD_FADE_LEVEL = 1;
const noMotionState = () => () => undefined;

/**
 * Times Study's card changes with the frame probe (§2.5, AW-MOTION-c) and gives the card level:
 * true while the next card fades in. The probe module is loaded on mount (it is lazy, see
 * `app-frame/AppFrame.tsx`); until it is in, cards fade and a change isn't timed.
 *
 * A change starts when the active slot switches (the commit whose frame shows the new slot: that
 * is when its opacity transition starts) and stops one frame after that slot's opacity transition
 * ends. It counts (`ran`) only if the card was drawn by then: a card still behind the placeholder
 * when its fade ended was never seen fading, so its frames time the card's loading, not the fade.
 * A newer switch, a cancelled transition, a hidden window or unmounting stops it uncounted; a slot
 * with no transition duration isn't timed, and a fade whose end never comes is capped
 * (`fadeCapMs`). At most one runs.
 */
function useCardProbe(
  active: SlotIndex,
  slots: RefObject<(HTMLDivElement | null)[]>,
  shown: RefObject<{ active: SlotIndex; showing: boolean }>,
): boolean {
  const [probe, setProbe] = useState<typeof FrameProbe | null>(null);
  // Read when a change starts, so a change that began before the import resolved stays untimed.
  const loaded = useRef<typeof FrameProbe | null>(null);
  useEffect(() => {
    let live = true;
    import("../../design/frame-probe").then(
      (module) => {
        loaded.current = module;
        if (live) setProbe(module);
      },
      () => {
        // No probe (a failed chunk): cards still fade, untimed.
      },
    );
    return () => {
      live = false;
    };
  }, []);
  const subscribe = useCallback(
    (listener: () => void) => (probe ? probe.onMotionState(listener) : noMotionState()),
    [probe],
  );
  const level = useSyncExternalStore(subscribe, () =>
    probe ? probe.motionState().cardLevel : CARD_FADE_LEVEL,
  );
  const fade = level >= CARD_FADE_LEVEL;

  // The stop of the change being timed; it clears itself.
  const running = useRef<((ran: boolean) => void) | null>(null);
  const last = useRef(active);
  useLayoutEffect(() => {
    if (last.current === active) return;
    last.current = active;
    running.current?.(false);
    const module = loaded.current;
    const slot = slots.current[active];
    // At card level 0 nothing fades, so there is nothing to time.
    if (!module || !fade || !slot) return;
    // No transition to wait for (a zero duration): nothing fades, so nothing is timed.
    const cap = fadeCapMs(slot);
    if (cap === 0) return;
    const stop = module.probeCard();
    const listening = new AbortController();
    const { signal } = listening;
    let frame = 0;
    let ended = false;
    const drawnNow = () => shown.current.active === active && shown.current.showing;
    // The fade's length, for one that ran with no frame gap to time (`probeCard`).
    const fadeMs = cap / FADE_CAP_FACTOR;
    const finish = (ran: boolean) => {
      if (running.current !== finish) return;
      running.current = null;
      listening.abort();
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      stop(ran, fadeMs);
    };
    // The cap: a fade whose events never come must not keep the probe's frame loop going. It counts
    // all the same: on a page that was never hidden, a fade this late is a stutter the user saw.
    const timer = setTimeout(() => {
      finish(drawnNow());
    }, cap);
    const fadeEvent = (event: Event) =>
      event.target === slot && (event as TransitionEvent).propertyName === "opacity";
    slot.addEventListener(
      "transitionend",
      (event) => {
        if (!fadeEvent(event) || ended) return;
        ended = true;
        // One more frame: the fade's last frame is painted before the probe stops.
        frame = requestAnimationFrame(() => {
          finish(drawnNow());
        });
      },
      { signal },
    );
    slot.addEventListener(
      "transitioncancel",
      (event) => {
        if (fadeEvent(event)) finish(false);
      },
      { signal },
    );
    // A hidden window pauses frames: end the change at once, uncounted, with nothing left running.
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") finish(false);
      },
      { signal },
    );
    running.current = finish;
  }, [active, fade, slots, shown]);
  useEffect(
    () => () => {
      running.current?.(false);
    },
    [],
  );
  return fade;
}

/** A dialog, sheet, alert or the palette, until it starts to close (Base UI's `data-closed`). */
const OPEN_LAYER = ["dialog", "alertdialog"]
  .map((role) => `[role="${role}"]:not([data-closed])`)
  .join();

type SlotRole = "active" | "next" | "outgoing";

function roleOf(slot: SlotIndex, active: SlotIndex): SlotRole {
  if (slot === active) return "active";
  return slot === (active + 1) % 3 ? "next" : "outgoing";
}

/** A slot's frame page: `n` is its iframe's key, `card` the card it was given, if any yet. */
interface SlotPage {
  n: number;
  card: CardId | null;
}

/**
 * How long the slots stay as they are before the page of the card that left is closed and a new one
 * loaded: after the next card's fade (100 ms), yet well before the slot's next card.
 */
const LEAVE_MS = 150;

/** The card whose page `slot` needs; none once its card has been answered. */
const cardIn = (slots: StudySnapshot["slots"], active: SlotIndex, slot: SlotIndex) =>
  roleOf(slot, active) === "outgoing" ? null : (slots[slot]?.queued.card.id ?? null);

/**
 * Every card has a frame page of its own (FRAME-PER-CARD): what a card's scripts leave behind ends
 * with their page, so no page is ever given a second card. The page of a card that left is replaced
 * by an empty one after `LEAVE_MS`, or with the slot's next card when that comes sooner; never in
 * the commit of an answer, which it would hold up.
 */
function useSlotPages({ slots, active }: StudySnapshot): readonly SlotPage[] {
  const [pages, setPages] = useState<readonly SlotPage[]>(() =>
    slots.map(() => ({ n: 0, card: null })),
  );
  const now = pages.map((page, i) => {
    const card = cardIn(slots, active, i as SlotIndex);
    if (card === null || page.card === card) return page;
    return { n: page.card === null ? page.n : page.n + 1, card };
  });
  if (now.some((page, i) => page !== pages[i])) setPages(now);
  useEffect(() => {
    const timer = setTimeout(() => {
      setPages((all) => {
        const left = (page: SlotPage, i: number) =>
          page.card !== null && cardIn(slots, active, i as SlotIndex) === null;
        if (!all.some(left)) return all;
        return all.map((page, i) => (left(page, i) ? { n: page.n + 1, card: null } : page));
      });
    }, LEAVE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [slots, active]);
  return now;
}

// ───────────────────────────────── Counts ─────────────────────────────────

export function StudyCounts({
  counts,
  current,
}: {
  counts: QueueCounts;
  current: QueueEntryKind | null;
}) {
  const kinds: QueueEntryKind[] = ["new", "learning", "review"];
  return (
    <div
      role="group"
      aria-label={STUDY_STRINGS.counts.label}
      className="flex items-center gap-3 text-ui"
    >
      {kinds.map((kind) => {
        const isCurrent = kind === current;
        const name = `${String(counts[kind])} ${STUDY_STRINGS.counts.kinds[kind]}`;
        return (
          // The tooltip names the kind for sighted users, on hover or keyboard focus (WCAG 2.1.1).
          // The focus stop is one image with a name ("2 to review, current card"), so a screen
          // reader says what it landed on (WCAG 4.1.2, P15.04g).
          <Tooltip key={kind} content={STUDY_STRINGS.counts.tips[kind](counts[kind])}>
            <span
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the tooltip's trigger
              tabIndex={0}
              role="img"
              aria-label={isCurrent ? `${name}, ${STUDY_STRINGS.counts.current}` : name}
              className="inline-flex items-baseline"
            >
              <span
                data-kind={kind}
                aria-current={isCurrent ? "true" : undefined}
                className={cx(
                  "font-semibold tabular-nums",
                  COUNT_TEXT[kind],
                  isCurrent && "underline decoration-2 underline-offset-4",
                )}
              >
                {counts[kind]}
              </span>
            </span>
          </Tooltip>
        );
      })}
    </div>
  );
}

// ───────────────────────────────── Undo chip ─────────────────────────────────

/** How long the undo chip offers itself after each answer (§5.3 "Undo"). */
export const UNDO_CHIP_MS = 5000;

/**
 * True for 5 s after each answer. `answer` names the answer (the session's `answerSeq`, which
 * never repeats); a new one restarts the 5 s, and `null` (before the first answer, after a
 * restart or a failed answer) hides the chip.
 */
function useFreshAnswer(answer: string | null): boolean {
  const [expired, setExpired] = useState<string | null>(null);
  useEffect(() => {
    if (answer === null) return;
    const id = setTimeout(() => {
      setExpired(answer);
    }, UNDO_CHIP_MS);
    return () => {
      clearTimeout(id);
    };
  }, [answer]);
  return answer !== null && expired !== answer;
}

/**
 * The undo chip (§3 "Undo chip"): a secondary pill with its key hint. Its slot is always there so
 * nothing in the bar moves; when it goes it fades out in `dur.micro` (opacity only, so Reduce
 * Motion needs nothing else) and is inert and hidden from assistive tech. The answer's name then
 * takes its place as quiet text until the next answer, so the session bar's colour is never the only
 * sign of it (WCAG 1.4.1); out of the flow, so it moves nothing.
 */
export function UndoChip({
  live,
  last,
  onUndo,
  focusAway,
}: {
  live: boolean;
  /** The answer it undoes, named in its label (the session bar's end shows it by colour only). */
  last: Rating | null;
  onUndo: () => void;
  /** Where focus goes when the chip leaves while it has it (the card area, or a fallback). */
  focusAway: () => void;
}) {
  const slot = useRef<HTMLDivElement>(null);
  // Before paint, so before the browser's focus fix-up drops focus from the now inert chip to the
  // page: a keyboard user stays in the reviewer (WCAG 2.4.3).
  useLayoutEffect(() => {
    if (!live && slot.current?.contains(document.activeElement)) focusAway();
  }, [live, focusAway]);
  return (
    <div className="relative shrink-0">
      <div
        ref={slot}
        data-undo-chip=""
        aria-hidden={live ? undefined : true}
        inert={!live}
        className={cx(
          "shrink-0 transition-opacity duration-(--motion-dur-micro) ease-fade",
          !live && "pointer-events-none opacity-0",
        )}
      >
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            // `inert` is the guard; this one also holds where inert is not supported.
            if (live) onUndo();
          }}
        >
          {/* All four labels share one cell, so the chip is always as wide as the longest (no shift). */}
          <span className="grid">
            {RATINGS.map((rating) => {
              const shown = rating === (last ?? "good");
              return (
                <span
                  key={rating}
                  data-undo-label=""
                  aria-hidden={shown ? undefined : true}
                  className={cx("col-start-1 row-start-1", !shown && "invisible")}
                >
                  {STUDY_STRINGS.undoAnswer(STUDY_STRINGS.ratings[rating])}
                </span>
              );
            })}
          </span>
          <span aria-hidden="true" className="inline-flex">
            <Kbd keys={[STUDY_STRINGS.keys.undo]} variant="subtle" />
          </span>
        </Button>
      </div>
      {last !== null && (
        // Hidden from assistive tech: the status region says the rating with the next card.
        <span
          aria-hidden="true"
          data-last-rating=""
          className={cx(
            "pointer-events-none absolute inset-y-0 start-0 flex items-center text-fine whitespace-nowrap text-label-2 transition-opacity duration-(--motion-dur-micro) ease-fade",
            live && "opacity-0",
          )}
        >
          {STUDY_STRINGS.ratings[last]}
        </span>
      )}
    </div>
  );
}

// ───────────────────────────────── Answer bar ─────────────────────────────────

/**
 * Focus in the answer bar never drops to the page (WCAG 2.4.3, P15.04g). When the half that has it
 * turns inert (or Show Answer turns disabled), it moves on: from Show Answer to Good (the answer
 * Space gives), from a grade to the next card's Show Answer. While the next card loads, Show Answer
 * can't take it: it waits on `focusAway`'s target, and goes to Show Answer once that can take it.
 * In a layout effect, so it moves before the browser's focus fix-up would drop it.
 */
function useAnswerBarFocus(
  bar: RefObject<HTMLDivElement | null>,
  answering: boolean,
  phase: StudySnapshot["phase"],
  focusAway: (() => void) | undefined,
): void {
  const parked = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const root = bar.current;
    if (!root) return;
    const active = document.activeElement;
    const show = root.querySelector<HTMLButtonElement>("[data-show-answer]");
    const target = answering
      ? root.querySelector<HTMLElement>('[data-rating="good"]')
      : show && !show.disabled
        ? show
        : null;
    const lost =
      active !== null &&
      root.contains(active) &&
      (active.closest("[inert]") !== null || (active as HTMLButtonElement).disabled);
    if (lost) {
      if (target) target.focus({ preventScroll: true });
      else {
        focusAway?.();
        parked.current = document.activeElement;
        return;
      }
    } else if (parked.current !== null && active === parked.current) {
      // Still waiting for Show Answer.
      if (!target) return;
      target.focus({ preventScroll: true });
    }
    parked.current = null;
  }, [bar, answering, phase, focusAway]);
}

export interface AnswerBarProps {
  phase: StudySnapshot["phase"];
  intervals: readonly number[] | null;
  collapseSecs?: number;
  onReveal: () => void;
  onAnswer: (rating: Rating) => void;
  /** Two-button mode (P11.05b): Again and Good only. */
  twoButton?: boolean;
  /** Show each button's next review time (Settings › Study). Default true. */
  showIntervals?: boolean;
  /**
   * Where focus waits when the half that had it hides and the other half can't take it yet
   * (Show Answer is disabled while the next card loads): the card area.
   */
  focusAway?: () => void;
}

export function AnswerBar({
  phase,
  intervals,
  collapseSecs = DEFAULT_COLLAPSE_SECS,
  onReveal,
  onAnswer,
  twoButton = false,
  showIntervals = true,
  focusAway,
}: AnswerBarProps) {
  // Both states share one grid cell, so the bar is as tall as the taller one in either phase, at
  // any text size: the card area, and the card anchored in it, never moves on reveal or on the
  // next card (§5.3). The state not in use is invisible, inert and hidden from assistive tech; it
  // switches at once, nothing animates.
  const answering = phase === "answer" && intervals !== null;
  const bar = useRef<HTMLDivElement>(null);
  const hidden = (yes: boolean) =>
    yes ? ({ inert: true, "aria-hidden": true } as const) : ({} as const);
  useAnswerBarFocus(bar, answering, phase, focusAway);
  return (
    <div ref={bar} data-answer-bar="" className="grid w-full">
      <div
        {...hidden(answering)}
        className={cx("col-start-1 row-start-1 flex items-center", answering && "invisible")}
      >
        {/* Tinted, not filled (owner, 2026-12-05), so Study has no filled primary. */}
        <Button
          variant="tinted"
          size="lg"
          fullWidth
          disabled={phase !== "question"}
          onClick={onReveal}
          data-show-answer=""
        >
          {STUDY_STRINGS.showAnswer}
          <Kbd keys={[STUDY_STRINGS.keys.space]} variant="onButton" aria-hidden="true" />
        </Button>
      </div>
      <div
        {...hidden(!answering)}
        role="group"
        aria-label={STUDY_STRINGS.answerBar}
        className={cx(
          "col-start-1 row-start-1 flex w-full justify-center gap-2",
          !answering && "invisible",
        )}
      >
        {(twoButton ? TWO_BUTTON_RATINGS : RATINGS).map((rating) => {
          const i = RATINGS.indexOf(rating);
          const secs = intervals?.[i] ?? null;
          const name = STUDY_STRINGS.ratings[rating];
          const interval =
            showIntervals && secs !== null ? formatAnswerIntervalLong(secs, collapseSecs) : null;
          const key = String(i + 1);
          return (
            <button
              key={rating}
              type="button"
              data-rating={rating}
              onClick={() => {
                onAnswer(rating);
              }}
              className="press flex min-h-14 max-w-55 min-w-0 flex-1 basis-0 cursor-default flex-col items-center justify-center gap-0.5 rounded-tall bg-fill-3 px-4 py-2 text-center text-label select-none contrast-more:ring-1 contrast-more:ring-control-border contrast-more:ring-inset"
            >
              {/* All four alike (owner, 2026-12-05), three lines: the interval on top, the dot and
                  the name, the key number below. The name is "Good, in 4 days" (WCAG 2.5.3), from
                  one template a translation can reorder, so it still starts with the answer's
                  word; the lines are its picture and hidden from assistive tech, and the key is
                  visual only (the key is in the menu). */}
              <span className="sr-only">
                {interval === null ? name : STUDY_STRINGS.answerName(name, interval)}
              </span>
              {showIntervals && (
                <span
                  aria-hidden="true"
                  data-line="interval"
                  className="text-ui text-label-2 tabular-nums"
                >
                  {/* No intervals yet (loading): an empty line of the same height keeps the room. */}
                  {interval ?? "\u00a0"}
                </span>
              )}
              <span
                aria-hidden="true"
                data-line="name"
                className="flex items-center gap-1.5 text-ui font-semibold text-label"
              >
                <span
                  aria-hidden="true"
                  data-rating-dot=""
                  className={cx("size-2 shrink-0 rounded-full", RATING_FILL[rating])}
                />
                {name}
              </span>
              <span aria-hidden="true" data-line="key" className="text-fine text-label-2">
                <Kbd keys={[key]} variant="plain" />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ───────────────────────────────── Card stage ─────────────────────────────────

/**
 * The card's frame (owner, STUDY-CARD-RESTYLE: "Old frame, subtle"; STUDY-CARD-FILL: "Card fills
 * the frame"): one 1 px separator hairline at the tile radius, the control border under increased
 * contrast. No padding: the note's `.card` colour fills the frame edge to edge, clipped to the
 * radius, and the inset comes from inside the card (the frame's body margin, 20 px as in the reference reviewer).
 * The content colour shows only under a note whose `.card` is transparent. Flat: no shadow, and no
 * inset ring on top of the border (Tile's surface would add a second contrast hairline).
 */
const CARD_FRAME =
  "overflow-hidden rounded-xl border border-separator bg-content contrast-more:border-control-border";

/** Nothing goes along with it: the native side only gives the page a turn (CCR-USER-GESTURE). */
const askUserGesture = () => commands.windowsUserGesture();

function CardStage({
  snap,
  scheme,
  platform,
  fontScale,
  onKey,
  onAnswerTop,
  onTypeAnswer,
  sheetOpen,
  reachedWithTab,
  frameRef,
  hostRef,
  tts,
}: {
  frameRef: RefObject<CardFrameHandle | null>;
  /** The card host, the parent's: the reveal scroll measures from it. */
  hostRef: RefObject<HTMLDivElement | null>;
  tts: TtsEngine;
  snap: StudySnapshot;
  scheme: "light" | "dark";
  platform: CardPlatform;
  fontScale: number;
  /** `left`: pressed in a card that has gone since, before the app had taken its grade. */
  onKey: (key: FrameKey, left: boolean) => void;
  /** The active card's `#answer` offset on the answer side. */
  onAnswerTop: (top: number) => void;
  /** The active question's type-in box changed, or ↩ was pressed in it (`submit`). */
  onTypeAnswer: (text: string, submit: boolean) => void;
  /** The user moved to this control with Tab. */
  reachedWithTab: (el: Element | null) => boolean;
  /** A sheet over the reviewer has the focus (its dialog may not be in the page yet). */
  sheetOpen: boolean;
}) {
  const pages = useSlotPages(snap);
  const [heights, setHeights] = useState<[number, number, number]>([0, 0, 0]);
  // The card each slot's frame last reported drawn (fonts, images and size included), and the page
  // it is on: another card that looks the same is not on screen before its own page has drawn it.
  const [drawn, setDrawn] = useState<
    readonly ({ page: number | undefined; card: RenderedCard } | null)[]
  >([null, null, null]);
  const height = heights[snap.active];
  const showAnswer = snap.phase === "answer";
  // STUDY-WIRE C1: the deck's "Don't play audio automatically", read as a side is shown and kept
  // for it. Changing a frame's `autoplay` draws it again and plays, so an option saved while a
  // side is being read counts from the next one.
  const options = snap.slots[snap.active]?.options;
  const read = `${String(snap.shownSeq)} ${snap.phase}`;
  const autoplay = !options?.disableAutoplay;
  const [audio, setAudio] = useState({ read, autoplay });
  if (audio.read !== read) setAudio({ read, autoplay });
  // The card that leaves takes its sound with it. With autoplay its frame is drawn again, which
  // stops it; without, nothing about that frame changes.
  useEffect(() => {
    const leaving = frameRef.current;
    return () => leaving?.stopAudio();
  }, [snap.active, frameRef]);
  // The placeholder stays until the frame says the active card is really drawn; a frame at zero
  // height or still showing the previous card is never visible.
  const activeCard = snap.slots[snap.active]?.rendered;
  const activeDrawn = drawn[snap.active];
  const showing =
    activeCard !== undefined &&
    activeDrawn != null &&
    activeDrawn.page === pages[snap.active]?.n &&
    sameRenderedCard(activeDrawn.card, activeCard);
  // STUDY-REVEAL-JITTER: what the host's direct height write may trust. A frame's handlers are
  // refreshed in a passive effect, so a leaving frame's late `resize` can still carry the closure
  // of a render where it was active: the gate reads these refs, set at commit instead.
  const committed = useRef({ active: snap.active, showing });
  const slotRefs = useRef<(HTMLDivElement | null)[]>([]);
  const fade = useCardProbe(snap.active, slotRefs, committed);
  // The latest height each slot's frame reported (every slot: the next card reports while it is
  // not active). Ahead of `heights`, whose update may land after a more urgent commit; the latest
  // report, not the largest, since a card can shrink.
  const reported = useRef<[number?, number?, number?]>([]);
  useLayoutEffect(() => {
    committed.current = { active: snap.active, showing };
    // Re-assert the height after every commit: React skips the style when the prop did not
    // change, which would leave a stray direct write in place; and an urgent commit that runs
    // before the `heights` update must not put an older height back.
    const host = hostRef.current;
    if (host)
      host.style.height = showing ? `${String(reported.current[snap.active] ?? height)}px` : "";
  });
  // After a click in a card its frame has the keyboard. It must not keep it when the card leaves:
  // keys pressed there would go nowhere (FRAME-PER-CARD). `blur` alone leaves them there in WebKit.
  useLayoutEffect(() => {
    const at = document.activeElement;
    if (!(at instanceof HTMLIFrameElement) || !hostRef.current?.contains(at)) return;
    // Never from the background: it could raise the window.
    if (document.hasFocus()) window.focus();
    at.blur();
  }, [snap.active, hostRef]);
  // STUDY-WIRE: a question with a type-in box gets the keyboard once it is drawn, one time per
  // card, unless the user is on another control. Once a card replaces another, only a control the
  // user reached with Tab, or a text field, counts as that: the ••• menu, for one, hands the focus
  // back to its button after Bury, where the next answer's letters would be shortcuts. While a sheet or the palette is open (the palette
  // that ran Study Now may still hold the focus) it waits: closing moves the focus, then it looks
  // again, after the event, when the focus has landed.
  const wantsTyping = snap.phase === "question" && showing && hasTypeBox(activeCard);
  const typingAsked = useRef(-1);
  useEffect(() => {
    if (!wantsTyping || sheetOpen || typingAsked.current === snap.shownSeq) return;
    const listening = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      if (document.querySelector(OPEN_LAYER)) return;
      listening.abort();
      typingAsked.current = snap.shownSeq;
      const at = document.activeElement;
      const free =
        focusIsLost() ||
        // The screen's heading: where opening Study puts focus, not a control anyone is using.
        at?.matches('h1[tabindex="-1"]') === true ||
        at?.closest("[data-answer-bar]") != null ||
        hostRef.current?.closest("[data-screen-scroller]")?.contains(at) === true ||
        (snap.shownSeq > 1 && !reachedWithTab(at) && !isEditableTarget(at));
      if (free) frameRef.current?.focusTypeBox();
    };
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(look);
    };
    const { signal } = listening;
    document.addEventListener("focusin", later, { signal });
    document.addEventListener("focusout", later, { signal });
    look();
    return () => {
      listening.abort();
      clearTimeout(timer);
    };
  }, [wantsTyping, snap.shownSeq, sheetOpen, reachedWithTab, frameRef, hostRef]);

  return (
    <div data-tile="" className={CARD_FRAME}>
      {/* The height is set, never animated: motion is transform and opacity only (§2.5). */}
      <div
        ref={hostRef}
        data-card-host=""
        className="relative"
        style={showing ? { height } : undefined}
      >
        {!showing && (
          // The frame has no padding: the placeholder keeps the tile's inset (24 px, plus 8).
          <div aria-busy="true" className="flex flex-col gap-3 px-6 py-8">
            <Skeleton shape="text" lines={3} />
          </div>
        )}
        {([0, 1, 2] as const).map((slot) => {
          const role = roleOf(slot, snap.active);
          const page = pages[slot]?.n;
          // The new page of a slot whose card has left stays empty.
          const card = pages[slot]?.card == null ? null : snap.slots[slot];
          const side =
            role === "next" || (role === "active" && !showAnswer) ? "question" : "answer";
          const motion = slotMotion(role, fade);
          return (
            <div
              key={slot}
              ref={(el) => {
                slotRefs.current[slot] = el;
              }}
              data-slot-role={role}
              aria-hidden={role === "active" ? undefined : true}
              inert={role !== "active"}
              style={motion.style}
              className={cx(
                "absolute inset-x-0 top-0",
                motion.className,
                role !== "active" && "pointer-events-none",
              )}
            >
              <CardFrame
                key={page}
                card={card?.rendered ?? BLANK_CARD}
                cardId={card?.queued.card.id}
                side={side}
                theme={scheme}
                platform={platform}
                fontScale={fontScale}
                autoplay={role === "active" && audio.autoplay}
                replayQuestion={options?.skipQuestionWhenReplayingAnswer === false}
                title={STUDY_STRINGS.card}
                // One voice for the three frames: only the card on stage may use or stop it.
                tts={role === "active" ? tts : null}
                onStage={role === "active"}
                {...(role === "active" && { ref: frameRef, answerHtml: snap.typedAnswer?.html })}
                {...(role === "active" && !showAnswer && { askUserGesture })}
                {...(role !== "next" && {
                  onKey: (k: FrameKey) => {
                    onKey(k, committed.current.active !== slot);
                  },
                })}
                onTypeAnswer={(text, submit) => {
                  // Only the card on screen: a card's script can post this from any slot, and a
                  // leaving frame's handlers are refreshed late (see `committed`).
                  if (committed.current.active === slot) onTypeAnswer(text, submit);
                }}
                onLinkOpen={(url) => {
                  if (committed.current.active === slot) void openCardLink(url);
                }}
                onDrawn={(c) => {
                  setDrawn((prev) => {
                    if (prev[slot]?.card === c && prev[slot].page === page) return prev;
                    return prev.with(slot, { page, card: c });
                  });
                }}
                onHeight={(h, answerTop) => {
                  reported.current[slot] = h;
                  // STUDY-REVEAL-JITTER: the tile grows with the frame, in this task, when this
                  // slot is the committed active one; React's commit writes the same height.
                  if (
                    committed.current.active === slot &&
                    committed.current.showing &&
                    hostRef.current
                  )
                    hostRef.current.style.height = `${String(h)}px`;
                  setHeights((prev) => {
                    if (prev[slot] === h) return prev;
                    const copy: [number, number, number] = [...prev];
                    copy[slot] = h;
                    return copy;
                  });
                  if (role === "active" && side === "answer" && answerTop !== null)
                    onAnswerTop(answerTop);
                }}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ───────────────────────────────── Reviewer ─────────────────────────────────

/** A sheet or dialog is over the reviewer. The command palette (its own dialog) does not count. */
/**
 * Ends the reviewer's focus hand-off (`focusAway`) on its next blur. A window switch blurs the
 * focused element too, while the document has no focus: that one keeps the hand-off (re-armed), so
 * the reviewer takes focus back when the window returns. One module-level function, so re-arming
 * never stacks listeners.
 */
function dropHandOffTabIndex(this: HTMLElement): void {
  if (!document.hasFocus()) {
    this.addEventListener("blur", dropHandOffTabIndex, { once: true });
    return;
  }
  this.removeAttribute("tabindex");
}

/** The card on screen has a type-in box (STUDY-WIRE). */
const typeCardShown = (snap: StudySnapshot): boolean =>
  snap.current !== null && hasTypeBox(snap.current.rendered);

/** Applies a key to the session; true when it was a reviewer key. */
function handleStudyKey(
  session: StudySession,
  key: StudyKey,
  twoButton = false,
  fromFrame = false,
): boolean {
  const action = studyKeyAction(key, session.getSnapshot().phase);
  if (!action) return false;
  if (action.type === "reveal") session.reveal();
  else {
    const rating = twoButton ? twoButtonRating(action.rating) : action.rating;
    // A-P11.04: card JavaScript can forge frame keys; the session rate-limits those grades.
    if (fromFrame) session.answerFromFrame(rating);
    else session.answer(rating);
  }
  // A grade key is the reviewer's even when the session refuses the grade (an Undo in flight, or a
  // frame grade too soon): Space would otherwise scroll the card area, and the frame path would
  // run it as an action key.
  return true;
}

/** The reveal in words: right, or what was typed and the answer. Plain text from the tokens. */
function revealText(typedAnswer: StudySnapshot["typedAnswer"]): string {
  const say = STUDY_STRINGS.announce;
  const tokens = typedAnswer?.tokens ?? [];
  const expected = tokens.map((token) => token.good ?? token.missed ?? "").join("");
  // Nothing was compared, or the field has no text to say (only a picture).
  if (!typedAnswer || expected.trim() === "") return say.answer;
  const [only] = tokens.length === 1 ? tokens : [];
  if (only?.good !== undefined) return say.answerCorrect;
  // The whole answer is missing: nothing usable was typed.
  if (only) return say.answerBlank(expected);
  return say.answerTyped(typedAnswer.typed, expected);
}

/**
 * On a type-in card, what the user types belongs to the card (T1). A card script can still push the
 * focus out to the app (`parent.focus()`, or making the host replace the frame), and the rest of the
 * word would then grade, bury or delete. So while the focus was last put in the card and nothing
 * here moved it (a press on the page, focus on a control), a key that arrives here does nothing but
 * take the focus back. Tab may always leave.
 */
function useCardKeepsKeys(
  on: boolean,
  host: RefObject<HTMLDivElement | null>,
  frame: RefObject<CardFrameHandle | null>,
): void {
  useEffect(() => {
    if (!on) return;
    const inCard = (el: EventTarget | null) =>
      el instanceof HTMLIFrameElement && host.current?.contains(el) === true;
    let typing = inCard(document.activeElement);
    const listening = new AbortController();
    const opts = { capture: true, signal: listening.signal };
    document.addEventListener(
      "focusin",
      (e) => {
        typing = inCard(e.target);
      },
      opts,
    );
    // A press on the page. Some screen readers press with a click alone, no pointer before it.
    for (const press of ["pointerdown", "click"])
      document.addEventListener(
        press,
        () => {
          typing = false;
        },
        opts,
      );
    // A click into the frame gives the page no `focusin`, only this, with the frame active.
    window.addEventListener(
      "blur",
      () => {
        if (inCard(document.activeElement)) typing = true;
      },
      opts,
    );
    // Capture on the window: before the reviewer's own keys and the app's shortcuts.
    window.addEventListener(
      "keydown",
      (e) => {
        // No frame: nothing to give the key to (the error screen).
        if (!typing || e.key === "Tab" || !frame.current) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        frame.current.focusTypeBox();
      },
      opts,
    );
    return () => {
      listening.abort();
    };
  }, [on, host, frame]);
}

/**
 * What the reviewer's live region says (§7, P15.04g): loading, the reveal, and each card after the
 * first, naming the answer that brought it ("Good. Next card"; the session bar shows it by colour
 * only). Keyed per event, so one event is said once.
 */
function useAnnouncement(snap: StudySnapshot): { key: string; text: string } | null {
  // The answer count when the shown card changed, and the rating if an answer changed it.
  const [seen, setSeen] = useState({
    shown: snap.shownSeq,
    answers: snap.answerSeq,
    rating: null as Rating | null,
  });
  if (seen.shown !== snap.shownSeq) {
    const rating = snap.answerSeq !== seen.answers ? snap.lastRating : null;
    setSeen({ shown: snap.shownSeq, answers: snap.answerSeq, rating });
  }
  const seq = String(snap.shownSeq);
  if (snap.phase === "loading") return { key: `l${seq}`, text: STUDY_STRINGS.loading };
  if (snap.phase === "answer") return { key: `a${seq}`, text: revealText(snap.typedAnswer) };
  if (snap.phase !== "question" || snap.shownSeq <= 1 || seen.shown !== snap.shownSeq) return null;
  const rating = seen.rating === null ? null : STUDY_STRINGS.ratings[seen.rating];
  return { key: `q${seq}`, text: STUDY_STRINGS.announce.next(rating) };
}

export interface ReviewerProps {
  session: StudySession;
  deckName: string;
  /** Leave the reviewer (Back to Decks). */
  onExit?: () => void;
  /** Learn-ahead limit for the `<` interval prefix (config `collapseTime`). */
  collapseSecs?: number;
  /** P11.05: backend for bury/suspend/flag/mark/delete/undo (mock IPC by default). */
  actionsApi?: ReviewerActionsApi;
  /** Opens the editor sheet on the note (E). */
  onEditNote?: (noteId: NoteId) => void;
  /** Opens Card Info (I). */
  onCardInfo?: (cardId: CardId) => void;
  /** Opens the deck's options (O). */
  onDeckOptions?: () => void;
  /** An undo or redo ran: it may have changed the current deck. */
  onReverted?: () => void;
  /** Settings › Study: show the time spent on the current card, whatever its deck says. */
  showTimer?: boolean;
  /** P11.05b: the deck preset's auto-advance settings (off when seconds are null/0). */
  autoAdvance?: AutoAdvanceConfig;
  /** Two-button mode: Again and Good only. */
  twoButton?: boolean;
  /** Session time limit in minutes (preferences `timeLimitMins`, 0 = off). */
  timeLimitMins?: number;
  /** Show the new / learning / to-review counts in the bar (Settings › Study). Default true. */
  showCounts?: boolean;
  /** Show each answer button's next review time (Settings › Study). Default true. */
  showIntervals?: boolean;
  /** How wide the card and the answer bar may grow (Settings › Study). Default `default`. */
  cardWidth?: CardWidth;
  /**
   * A sheet the host opened over the reviewer (Card Info, Edit) is open or still loading. Its
   * dialog is not in the DOM yet while its chunk loads, so the keys must stop here too.
   */
  sheetOpen?: boolean;
  /** Wall clock in ms (tests). */
  now?: () => number;
  /** The end of the session, shown when the queue is done (`StudyEnd`). */
  end?: ReactNode;
}

export type CardWidth = "narrow" | "default" | "wide";

/** The reading column per width setting, in steps of the spacing scale. */
export const CARD_WIDTHS: Readonly<Record<CardWidth, string>> = {
  narrow: "max-w-140",
  default: "max-w-180",
  wide: "max-w-240",
};

const ANSWER_ACTIONS: ReadonlySet<MenuAction> = new Set<MenuAction>([
  "showAnswer",
  "answerAgain",
  "answerHard",
  "answerGood",
  "answerEasy",
]);

export function Reviewer({
  session,
  deckName,
  onExit,
  collapseSecs,
  actionsApi = ipcReviewerActions,
  onEditNote,
  onCardInfo,
  onDeckOptions,
  onReverted,
  showTimer = false,
  autoAdvance,
  twoButton = false,
  timeLimitMins = 0,
  showCounts = true,
  showIntervals = true,
  cardWidth = "default",
  sheetOpen = false,
  now = Date.now,
  end,
}: ReviewerProps) {
  const snap = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const appearance = useOptionalAppearance();
  const reduced = useReducedMotion();
  const scroller = useRef<HTMLDivElement>(null);

  const scheme = appearance?.resolved.scheme ?? "light";
  const platform: CardPlatform = appearance?.resolved.platform ?? "linux";
  const fontScale = appearance?.resolved.textScale ?? 1;
  const frameRef = useRef<CardFrameHandle>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);
  const bus = useCommandBus();
  useLeechNotice(session);
  const lateKeys = useRef<ReturnType<typeof createLateKeys>>(null);
  /** Before anything else the user does: gives the grade that still waits (`late-keys.ts`). */
  const flushLate = useCallback(() => lateKeys.current?.flush() === true, []);
  useAutoAdvance(session, snap, autoAdvance, true, {
    answer: (r) => {
      if (flushLate()) return;
      session.answer(twoButton ? twoButtonRating(r) : r);
    },
    bury: () => {
      if (flushLate()) return;
      bus.dispatch("buryCard", "program");
    },
  });
  // Runs before any handler, those that leave Study too. The keyboard layer also offers Space and 1–4,
  // which are this component's own keys (`onKeyDown`).
  useEffect(
    () =>
      bus.subscribe(({ action, source }) => {
        if (source !== "keyboard" || !ANSWER_ACTIONS.has(action)) flushLate();
      }),
    [bus, flushLate],
  );
  // Quitting or closing the window too.
  useCloseHold();
  useEffect(() => beforeClose(() => void flushLate()), [flushLate]);
  const limit = useTimeLimit(snap, timeLimitMins, now);
  const fullScreen = useFullScreen();
  const tts = useReviewerTts();
  const {
    run: runActionKey,
    voiceDialog,
    undoAnswer,
  } = useReviewerActions({
    session,
    beforeAction: flushLate,
    api: actionsApi,
    frame: frameRef,
    onEditNote,
    // Opened with the keyboard, nothing is focused, so the sheet would have nowhere to give focus
    // back to: park it on the card area first (WCAG 2.4.3).
    onCardInfo:
      onCardInfo &&
      ((id) => {
        const active = document.activeElement;
        if (!active || active === document.body) scroller.current?.focus({ preventScroll: true });
        onCardInfo(id);
      }),
    onDeckOptions,
    onReverted,
  });
  // The Study menu's Show Answer and Again–Easy items, and the same entries in the command
  // palette. Menu and palette only: Space and 1–4 stay on this component's own key path (above),
  // which has the repeat, dialog and time-limit guards, so the keyboard layer must not take them
  // (DECLINED = unhandled = no preventDefault). Like the keys, a wrong-phase item does nothing,
  // and while a sheet or the time-limit sheet is open the menu is paused too.
  const serve =
    (act: () => void): ActionHandler =>
    ({ source }) => {
      if (source !== "menu" && source !== "palette") return DECLINED;
      if (limit.open || sheetOpen || modalOpen()) return;
      act();
    };
  const grade = (rating: Rating) =>
    serve(() => {
      session.answer(twoButton ? twoButtonRating(rating) : rating);
    });
  useActionHandlers({
    showAnswer: serve(() => {
      session.reveal();
    }),
    answerAgain: grade("again"),
    answerHard: grade("hard"),
    answerGood: grade("good"),
    answerEasy: grade("easy"),
  });
  const frameKey = (k: FrameKey, waited = false) => {
    if (limit.open || sheetOpen || modalOpen()) return;
    if (!handleStudyKey(session, k, twoButton, !waited)) runActionKey(k, platform, false, true);
  };
  const pressFrameKey = useRef(frameKey);
  useEffect(() => {
    pressFrameKey.current = frameKey;
  });
  useEffect(() => {
    const keys = createLateKeys(session, (k, waited) => {
      // What is typed on a card with a box is meant for the box: never a shortcut or a grade here.
      if (!typeCardShown(session.getSnapshot())) pressFrameKey.current(k, waited);
    });
    lateKeys.current = keys;
    return () => {
      keys.dispose();
    };
  }, [session]);
  useLayoutEffect(() => {
    lateKeys.current?.shown();
  }, [snap.shownSeq]);
  const runKey = useRef(runActionKey);
  useEffect(() => {
    runKey.current = runActionKey;
  });

  // Which element has keyboard focus, kept across the key handler's re-subscriptions.
  const focusModality = useRef<ReturnType<typeof trackKeyboardFocus>>(null);
  const reachedWithTab = useCallback(
    (el: Element | null) => focusModality.current?.reachedWithTab(el) === true,
    [],
  );
  useEffect(() => {
    const tracker = trackKeyboardFocus(window);
    focusModality.current = tracker;
    return () => {
      tracker.dispose();
      focusModality.current = null;
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isEditableTarget(e.target)) return;
      // ↩ in a type-in box moves focus to Good while the key may still be down (STUDY-WIRE).
      if (
        e.key === "Enter" &&
        e.repeat &&
        typeCardShown(session.getSnapshot()) &&
        e.target instanceof Element &&
        e.target.closest("[data-answer-bar]")
      ) {
        e.preventDefault();
        return;
      }
      const inBar = e.target instanceof Element && e.target.closest("[data-answer-bar]") !== null;
      let graded = false;
      if (!limit.open && !sheetOpen && !modalOpen()) {
        const age = performance.now() - e.timeStamp;
        if (isStudyKey(e) && (inBar || !isButtonTarget(e.target)) && lateKeys.current?.isOld(age)) {
          e.preventDefault();
          return;
        }
        // The grade that waited moves the focus on: then this key is not for the button it was on.
        graded = flushLate();
        if (isStudyKey(e)) lateKeys.current?.early(e);
      }
      // Space/↩ on a button the keyboard focused press it (Tab to "Undo Good", ↩ undoes). After a
      // click, or a mouse pick in the ••• menu that hands focus back to its trigger, they still
      // reveal and grade. 1–4 grade from anywhere.
      if (
        (e.key === " " || e.key === "Enter") &&
        !(graded && inBar) &&
        isButtonTarget(e.target) &&
        focusModality.current?.hasKeyboardFocus(e.target)
      ) {
        // Focus moves on from Show Answer to Good (and back): a held key must not press both.
        if (e.repeat && e.target instanceof Element && e.target.closest("[data-answer-bar]"))
          e.preventDefault();
        return;
      }
      // Catalogue shortcuts reach the bus through the app's keyboard layer; only the reviewer's
      // aliases (Z, F5) are handled here.
      if (limit.open || sheetOpen) return;
      // A sheet or dialog over the reviewer (Card Info, Edit) owns its keys: Space or 1–4 there
      // must not answer the card behind it.
      if (e.target instanceof Element && e.target.closest('[role="dialog"], [role="alertdialog"]'))
        return;
      if (handleStudyKey(session, e, twoButton) || runKey.current(e, platform, true))
        e.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [session, flushLate, platform, twoButton, limit.open, sheetOpen]);

  // New card: back to the top. Reveal: bring #answer into view once if it's below the fold.
  const scrolledFor = useRef(-1);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [snap.shownSeq]);
  // The frame reports `#answer`'s offset in the same message as the card's new height; scrolling
  // in that handler ran before the stage had grown, so the browser clamped the scroll to the old,
  // shorter content (idle: no scroll, under load: scrolled). Remember the offset and scroll in an
  // effect, after the commit that gave the stage its height.
  const [answerAt, setAnswerAt] = useState<{ seq: number; top: number } | null>(null);
  const onAnswerTop = (top: number) => {
    setAnswerAt({ seq: snap.shownSeq, top });
  };
  // `answerAt.top` is measured in the card frame; the frame's host sits below the anchor padding
  // and the tile's hairline, so read where it is in the view now and measure from the card area.
  useEffect(() => {
    const el = scroller.current;
    if (!el || answerAt?.seq !== snap.shownSeq) return;
    if (scrolledFor.current === snap.shownSeq) return;
    const host = hostRef.current;
    const hostTop = host ? host.getBoundingClientRect().top - el.getBoundingClientRect().top : 0;
    const answerInView = hostTop + answerAt.top;
    if (answerInView <= el.clientHeight * 0.6) return;
    scrolledFor.current = snap.shownSeq;
    const target = el.scrollTop + answerInView - answerMargin(el);
    if (typeof el.scrollTo === "function")
      el.scrollTo({ top: target, behavior: reduced ? "auto" : "smooth" });
    else el.scrollTop = target;
  }, [answerAt, snap.shownSeq, reduced]);

  useEffect(() => {
    const onVisibility = () => {
      session.setHidden(document.hidden);
    };
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [session]);

  // After the end screen (Keep going, or a learning card come due), the first card shown takes
  // focus back to the card area when the end screen's button that held it is gone (WCAG 2.4.3).
  const afterEnd = useRef(false);
  useEffect(() => {
    if (snap.phase === "done") afterEnd.current = true;
    else if (snap.phase === "question" && afterEnd.current) {
      afterEnd.current = false;
      if (focusIsLost()) scroller.current?.focus({ preventScroll: true });
    } else if (snap.phase === "error" && focusIsLost()) {
      // What had the focus went with the card (WCAG 2.4.3). The message takes it, not Try Again:
      // the next Space of someone grading fast would press that before they read the message.
      root.current
        ?.querySelector<HTMLElement>("[data-study-error]")
        ?.focus({ preventScroll: true });
    }
  }, [snap.phase]);

  // Performance: the next card is on screen once React committed it.
  useLayoutEffect(() => {
    markNextShown();
  }, [snap.shownSeq]);

  // STUDY-WIRE: revealed from the type-in box, focus is still in the card's frame. It goes to Good,
  // as from Show Answer (`useAnswerBarFocus`). Cards without a box keep it where it is.
  // Only for a real ↩ in the box (T1): after any other key in the card's frame the user may still be
  // typing, and what they type must not reach the app.
  const submitted = useRef(-1);
  const { phase, shownSeq } = snap;
  useLayoutEffect(() => {
    const at = document.activeElement;
    const handOff = phase === "answer" && submitted.current === shownSeq;
    if (handOff && at instanceof HTMLIFrameElement && hostRef.current?.contains(at))
      root.current
        ?.querySelector<HTMLElement>('[data-answer-bar] [data-rating="good"]')
        ?.focus({ preventScroll: true });
  }, [phase, shownSeq]);
  const current = snap.current;
  const studying = snap.phase === "question" || snap.phase === "answer";
  // Not on the error screen, which keeps `current` but has no card.
  useCardKeepsKeys(studying && typeCardShown(snap), hostRef, frameRef);

  // No counts before the first queue answer or after an error (they would read "0 0 0").
  const countsKnown = snap.phase !== "error" && (snap.shownSeq > 0 || snap.phase === "done");
  // Session progress, for display only: answered of answered + still due (0 of 0 → empty).
  const answered = snap.history.length;
  const remaining = snap.counts.new + snap.counts.learning + snap.counts.review;
  const progress = answered + remaining > 0 ? answered / (answered + remaining) : 0;
  // The card area; on the done and error screens (no card area) their button, else the reviewer
  // itself, so focus never falls to the page (WCAG 2.4.3).
  const focusAway = useCallback(() => {
    const target =
      scroller.current ??
      root.current?.querySelector<HTMLElement>("[data-screen-action]") ??
      root.current;
    if (target && target === root.current) {
      // The reviewer is focusable only while it holds this focus: a permanent tabIndex would let
      // a click on empty bar space focus it (and draw its ring).
      target.setAttribute("tabindex", "-1");
      target.addEventListener("blur", dropHandOffTabIndex, { once: true });
    }
    target?.focus({ preventScroll: true });
  }, []);
  const undoLive = useFreshAnswer(snap.lastRating === null ? null : String(snap.answerSeq));
  const announcement = useAnnouncement(snap);

  return (
    <section
      ref={root}
      aria-label={STUDY_STRINGS.region}
      data-fullscreen={fullScreen.full || undefined}
      onPointerMove={fullScreen.onPointerMove}
      // No fill of its own: the window paints the page colour and the tint behind it (§2.1).
      className="flex h-full min-h-0 w-full flex-col focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
    >
      {voiceDialog}
      {/* One row that never wraps: the path truncates first (it gives way a hundred times faster),
          then the session bar shrinks to its minimum; the rest keeps its size. */}
      <header
        className={cx(
          "flex min-h-10 shrink-0 items-center gap-3 border-b border-separator px-4 py-1.5 text-ui",
          edgeBarClass(fullScreen.full, fullScreen.edge === "top"),
        )}
      >
        {onExit && (
          <IconButton label={STUDY_STRINGS.leave} onClick={onExit}>
            <ChevronLeft className="rtl:-scale-x-100" />
          </IconButton>
        )}
        {/* The `studyNow` route carries no deck name yet: no empty heading (axe empty-heading). */}
        {deckName && (
          <Tooltip content={<bdi>{fullDeckPath(deckName)}</bdi>}>
            {/* Focusable so keyboard users get the full path's tooltip too (WCAG 2.1.1, 1.4.13). */}
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the tooltip's trigger */}
            <h2 tabIndex={0} className="min-w-0 shrink-100 truncate font-semibold text-label">
              {/* The name is the whole path; the visible text is its end (WCAG 2.5.3). */}
              <bdi>
                {/* The space stays outside the hidden span (it is trimmed inside it), and at the
                    start of the line it takes no room on screen. */}
                {deckPathLead(deckName) && (
                  <>
                    <span className="sr-only">{deckPathLead(deckName).trimEnd()}</span>{" "}
                  </>
                )}
                <span data-deck-path-shown="">{deckPath(deckName)}</span>
              </bdi>
            </h2>
          </Tooltip>
        )}
        <div className="flex min-w-16 flex-1 basis-60 items-center">
          {countsKnown && (
            <SessionBar
              value={progress}
              last={snap.lastRating === null ? undefined : RATING_FILL[snap.lastRating]}
              label={STUDY_STRINGS.sessionProgress}
            />
          )}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          <UndoChip
            live={undoLive}
            last={snap.lastRating}
            onUndo={() => {
              flushLate();
              void undoAnswer();
            }}
            focusAway={focusAway}
          />
          {studying && (
            <CardTimer
              seq={snap.shownSeq}
              shown={showTimer || current?.options.showTimer === true}
              answered={snap.phase === "answer"}
              stopOnAnswer={current?.options.stopTimerOnAnswer === true}
            />
          )}
          {showCounts && countsKnown && (
            <StudyCounts
              counts={snap.counts}
              current={studying ? (current?.queued.kind ?? null) : null}
            />
          )}
          <ReviewerMenu
            platform={platform}
            hasCard={studying && current !== null}
            flags={current?.queued.card.flags ?? 0}
          />
        </div>
      </header>

      {snap.phase === "done" ? (
        (end ?? (
          <EmptyState
            title={STUDY_STRINGS.done.title}
            description={STUDY_STRINGS.done.description}
            action={
              onExit && (
                <Button variant="primary" onClick={onExit} data-screen-action="">
                  {STUDY_STRINGS.done.back}
                </Button>
              )
            }
            className="flex-1"
          />
        ))
      ) : snap.phase === "error" ? (
        // The wrapper has the box the EmptyState had, so the block stays where it was.
        <div
          role="alert"
          tabIndex={-1}
          data-study-error=""
          // eslint-disable-next-line jade/no-bare-outline-none -- a message, not a control: it holds the focus so that Tab goes on to Try Again
          className="flex min-h-full flex-1 flex-col outline-none"
        >
          <EmptyState
            title={
              snap.error?.unsaved
                ? STUDY_STRINGS.error.unsaved(snap.error.unsaved)
                : STUDY_STRINGS.error.title
            }
            description={snap.error?.sentence}
            action={
              <Button
                variant="primary"
                data-screen-action=""
                onClick={() => {
                  void session.start();
                }}
              >
                {STUDY_STRINGS.error.retry}
              </Button>
            }
            secondaryAction={snap.error && <ErrorDetails error={snap.error.raw} />}
            className="flex-1"
          />
        </div>
      ) : (
        <>
          {/* Focusable so keyboard users can scroll long cards (axe scrollable-region-focusable);
              Space/Enter still bubble to the reviewer's window handler. */}
          <div
            ref={scroller}
            data-screen-scroller=""
            role="region"
            aria-label={STUDY_STRINGS.cardArea}
            // Scrollable regions must be keyboard-focusable (WCAG 2.1.1, axe scrollable-region-focusable).
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            // scroll-padding-top carries --study-answer-margin for the #answer scroll (answerMargin).
            // `relative`: the hidden status below is absolute, and must be placed and clipped here;
            // against the page, a long card stretched the page itself.
            className="relative min-h-0 flex-1 scroll-pt-(--study-answer-margin) overflow-y-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring"
          >
            {/* The card sits a fixed 32 px under the Study bar (owner, STUDY-CARD-RESTYLE: "Near the
                top after all"), its top edge anchored; it grows downward, so revealing the answer
                never moves the question. */}
            <div
              data-card-width={cardWidth}
              className={cx("mx-auto w-full px-6 pt-8 pb-8", CARD_WIDTHS[cardWidth])}
            >
              <CardStage
                snap={snap}
                scheme={scheme}
                platform={platform}
                fontScale={fontScale}
                onAnswerTop={onAnswerTop}
                onTypeAnswer={(text, submit) => {
                  if (!typeCardShown(session.getSnapshot())) return;
                  session.type(text);
                  if (!submit || limit.open || sheetOpen || modalOpen()) return;
                  submitted.current = session.getSnapshot().shownSeq;
                  session.reveal();
                }}
                sheetOpen={limit.open || sheetOpen}
                reachedWithTab={reachedWithTab}
                frameRef={frameRef}
                hostRef={hostRef}
                tts={tts}
                onKey={(k, left) => {
                  if (left) {
                    lateKeys.current?.add(k);
                    return;
                  }
                  flushLate();
                  frameKey(k);
                }}
              />
              {/* The one polite region (§7): each message is a new node, so the same words said
                  again (two buries in a row) are announced again, and a re-render says nothing. */}
              <p className="sr-only" role="status">
                {announcement && <span key={announcement.key}>{announcement.text}</span>}
              </p>
            </div>
          </div>
          <footer
            ref={keepToastsClear}
            className={cx(
              "shrink-0 border-t border-separator bg-material-bar px-6 py-3 material-bar",
              edgeBarClass(fullScreen.full, fullScreen.edge === "bottom"),
            )}
          >
            <div className={cx("mx-auto w-full", CARD_WIDTHS[cardWidth])}>
              <AnswerBar
                phase={snap.phase}
                intervals={current?.queued.buttonIntervalsSecs ?? null}
                {...(collapseSecs === undefined ? {} : { collapseSecs })}
                onReveal={() => {
                  session.reveal();
                }}
                onAnswer={(rating) => {
                  if (!flushLate()) session.answer(rating);
                }}
                twoButton={twoButton}
                showIntervals={showIntervals}
                focusAway={focusAway}
              />
            </div>
          </footer>
        </>
      )}
      <TimeLimitSheet
        open={limit.open}
        studied={limit.studied}
        minutes={limit.minutes}
        onContinue={limit.resume}
        onEnd={onExit}
      />
    </section>
  );
}
