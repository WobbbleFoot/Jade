/**
 * The reviewer's core loop (P11.04, DESIGN_SYSTEM §5.3), independent of React.
 *
 *   start → question ──reveal──▶ answer ──answer(r)──▶ question (next card) … → done
 *
 * Performance (§5.3 "answer → next card < 50 ms"): while the user reads, the next card is
 * fetched *and rendered* into a hidden card frame. Answering swaps that frame in synchronously;
 * `answer_card` and the queue refresh run afterwards, serialised, and only reconcile the view
 * (prefetch the following card, fix counts, or replace the shown card if the queue no longer
 * contains it). When nothing is prefetched yet the session shows `loading` until the queue
 * answers.
 *
 * Frames: three slots rotate (active → outgoing → prefetch), so the outgoing card can finish its
 * exit animation while the next one is pre-rendered elsewhere.
 *
 * The scheduler stays in the core: the session only sends back the state the core precomputed
 * for the chosen button (`SchedulingStates`), never computes one.
 */
import { isForAnotherCollection } from "../../app-frame/lost-edits";
import { collectionEpoch } from "../../ipc/collection-epoch";
import type {
  AppError,
  CardAnswer,
  CardId,
  DeckConfigInner,
  DeckId,
  QueueCounts,
  QueuedCard,
  QueuedCards,
  Rating,
  RenderedCard,
  TypedAnswer,
} from "../../ipc/bindings";
import { hasTypeBox } from "../../card-frame/protocol";
import { errorSentence } from "../../i18n/errors";
import { AnswerTimer } from "./answer-timer";
import { chosenAnswer, type CustomizedStates } from "./custom-scheduling/runner";
import { markAnswer } from "./perf";
import { closeAfterAnswer } from "./quit";
import type { StudyScope } from "./scope";

/** The deck options the reviewer acts on (STUDY-WIRE C1). */
export type StudyOptions = Pick<
  DeckConfigInner,
  "disableAutoplay" | "skipQuestionWhenReplayingAnswer" | "showTimer" | "stopTimerOnAnswer"
>;

/** The core's defaults, for a card whose options could not be read. */
export const DEFAULT_STUDY_OPTIONS: StudyOptions = {
  disableAutoplay: false,
  skipQuestionWhenReplayingAnswer: false,
  showTimer: false,
  stopTimerOnAnswer: false,
};

const sameOptions = (a: StudyOptions, b: StudyOptions): boolean =>
  a.disableAutoplay === b.disableAutoplay &&
  a.skipQuestionWhenReplayingAnswer === b.skipQuestionWhenReplayingAnswer &&
  a.showTimer === b.showTimer &&
  a.stopTimerOnAnswer === b.stopTimerOnAnswer;

/** What the session needs from the backend (`commands.*` in the app, fakes in tests). */
export interface StudyApi {
  queuedCards(limit: number, scope?: StudyScope): Promise<QueuedCards>;
  render(cardId: CardId): Promise<RenderedCard>;
  /** STUDY-WIRE C1: the options of the preset that governs `deckId`. */
  deckOptions?(deckId: DeckId): Promise<StudyOptions>;
  /** `leeched` (CCR-12) says the answer turned the card into a leech. */
  answer(answer: CardAnswer): Promise<AnswerResult | undefined>;
  /**
   * STUDY-WIRE: the answer's HTML with the comparison of `typed` and the expected answer filled
   * into its type-in place, and the comparison itself.
   */
  typedAnswer?(answerHtml: string, typed: string): Promise<TypedAnswer>;
  /** P14.02b: the custom scheduling script (config `cardStateCustomizer`), "" when unset. */
  customScript?(): Promise<string>;
}

export interface AnswerResult {
  leeched: boolean;
  /** The answer's own entry in the collection's undo queue; none = it can't be undone by itself. */
  undoStep?: number | null;
}

/** The answer has a place for the comparison (the core's `<code id="typeans" data-expected=…>`). */
const hasComparison = (card: RenderedCard): boolean =>
  hasTypeBox(card) &&
  card.answerHtml.includes('id="typeans"') &&
  card.answerHtml.includes('data-expected="');

export interface PreparedCard {
  queued: QueuedCard;
  rendered: RenderedCard;
  /** Its home deck's options. */
  options: StudyOptions;
}
/** Both render the same (the answer a typed one is compared with is part of it). */
const same = (a: PreparedCard, b: PreparedCard | null): boolean =>
  JSON.stringify(a.rendered) === JSON.stringify(b?.rendered);

export type StudyPhase = "loading" | "question" | "answer" | "done" | "error";

export type SlotIndex = 0 | 1 | 2;

type Slots = [PreparedCard | null, PreparedCard | null, PreparedCard | null];

/** What the error screen shows. */
export interface StudyError {
  /** The app's sentence for the error's kind, not the core's message. */
  sentence: string;
  /** The error in its own words, for Details. */
  raw: AppError;
  /**
   * Answers given since the last saved one (or `start()`) that were never written: those that
   * failed, and those queued behind them.
   */
  unsaved: number;
}

export interface StudySnapshot {
  phase: StudyPhase;
  current: PreparedCard | null;
  /** The prefetched card (question side, hidden). */
  next: PreparedCard | null;
  counts: QueueCounts;
  /** Three card-frame slots; `active` shows `current`. */
  slots: Readonly<Slots>;
  active: SlotIndex;
  /**
   * STUDY-WIRE: the shown answer's comparison and the text it was made from. Null on the question,
   * for a card with nothing to compare, and when the comparison failed.
   */
  typedAnswer: (TypedAnswer & { typed: string }) | null;
  /** Bumped every time a new card is shown (drives transitions and perf marks). */
  shownSeq: number;
  /** Cards answered in this session, oldest first. */
  history: readonly QueuedCard[];
  /**
   * The last answer's rating in this run (the session bar's leading end); null after a (re)start,
   * so an Undo or a refused answer leaves no colour behind.
   */
  lastRating: Rating | null;
  /**
   * Answers the user gave in this session, counted up on every one and never down (not on Undo, a
   * failed answer or a restart): the undo chip's key for "a fresh answer", which never repeats.
   */
  answerSeq: number;
  /** Set on the error screen only. */
  error: StudyError | null;
}

export interface StudySessionOptions {
  /** Wall clock in ms (injected for tests). */
  now?: () => number;
  /** Cards fetched per queue request: the head, the prefetch and one spare. */
  fetchLimit?: number;
  /** Called synchronously when an answer is accepted (performance marks). */
  onAnswer?: (cardId: CardId, rating: Rating) => void;
  /** Every answer's write; it resolves to whether the core has it. Default: closing waits for it. */
  onWrite?: (written: Promise<boolean>) => void;
  /** The backend reported the answered card became a leech (P11.05b). */
  onLeech?: (cardId: CardId) => void;
  /**
   * P14.02b: runs the custom scheduling script for a card while it is prepared. Resolves to
   * `null` to keep the core's states (no script; cached like a result). Rejects when the script
   * failed: the core's states apply and nothing is cached, so the card's next showing or
   * `refreshCurrent` runs it again. Never awaited by `answer`: a late result is ignored.
   */
  customizer?: (queued: QueuedCard) => Promise<CustomizedStates | null>;
  /**
   * CUSTOM-SCRIPT-LIVE: called at the start of every `start()` (first load, retry, Undo/Redo),
   * before the queue is read; the study screen re-reads the script there.
   */
  onStart?: () => void;
  /**
   * Resolves once the next card has painted (the study screen: `afterNextPaint`). The queue
   * refresh after an answer (counts, prefetch: more React commits and a card-frame load) waits
   * for it, so the next card's first frame and its fade are not held up (§2.5, §5.3). The answer
   * itself is written at once. Without it nothing waits (tests, the gallery).
   */
  afterNextPaint?: () => Promise<void>;
}

/** A-P11.04: grading keys from the card frame need the answer shown this long. */
export const FRAME_GRADE_DELAY_MS = 250;

/** How long a reveal waits for the typed answer's comparison before it goes on without it. */
export const COMPARE_LIMIT_MS = 2000;

const EMPTY_COUNTS: QueueCounts = { new: 0, learning: 0, review: 0 };

const rotate = (i: SlotIndex, by: 1 | 2): SlotIndex => ((i + by) % 3) as SlotIndex;

const appErrorOf = (error: unknown) => (error as { appError?: Partial<AppError> } | null)?.appError;

/**
 * The core's refusal of an answer to a card that is not at the top of the queue: below the head,
 * or no longer queued at all (reference parity, A-ANSWER-NOT-QUEUED).
 */
function notAtTop(error: unknown): boolean {
  const app = appErrorOf(error);
  return app?.kind === "InvalidInput" && app.message === "not at top of queue";
}

/** The words of anything thrown: never empty, never "[object Object]". English, like the core's. */
function rawMessage(error: unknown): string {
  const said =
    typeof error === "string"
      ? error
      : (error as { message?: unknown } | null | undefined)?.message;
  if (typeof said === "string" && said.trim()) return said;
  if (error instanceof Error) return error.name;
  try {
    const json = JSON.stringify(error) as string | undefined;
    if (json && !['""', "{}", "null"].includes(json)) return json;
  } catch {
    // Not JSON (a cycle): nothing readable in it.
  }
  return "Unknown error";
}

export class StudySession {
  private snapshot: StudySnapshot = {
    phase: "loading",
    current: null,
    next: null,
    counts: EMPTY_COUNTS,
    slots: [null, null, null],
    active: 0,
    typedAnswer: null,
    shownSeq: 0,
    history: [],
    lastRating: null,
    answerSeq: 0,
    error: null,
  };
  private readonly listeners = new Set<() => void>();
  private readonly timer = new AnswerTimer();
  private readonly now: () => number;
  /** For waits: the system clock can be set back. */
  private readonly sinceStart: () => number;
  private readonly fetchLimit: number;
  private readonly onAnswer: StudySessionOptions["onAnswer"];
  private readonly onWrite: NonNullable<StudySessionOptions["onWrite"]>;
  private onLeech: StudySessionOptions["onLeech"];
  /** Serialises answer_card + queue refresh. */
  private chain: Promise<void> = Promise.resolve();
  private pendingAnswers = 0;
  /** The latest (re)start's load, which runs outside `chain`. */
  private loading: Promise<void> = Promise.resolve();
  /** Invalidates async work from an earlier start(). */
  private generation = 0;
  private readonly customizer: StudySessionOptions["customizer"];
  /** Customised states by card id, with the original states they were computed from. */
  private readonly custom = new Map<
    CardId,
    { original: string; result: CustomizedStates | null }
  >();
  private runSeq = 0;
  /**
   * The newest script run per card not answered yet: the states it got and its `runSeq`. Only
   * that run may write the card's result; clearing the map (new script, restart) drops older runs.
   */
  private readonly customizing = new Map<CardId, { original: string; run: number }>();
  private readonly onStart: StudySessionOptions["onStart"];
  private readonly afterNextPaint: StudySessionOptions["afterNextPaint"];
  /** Ends the wait for the next card's paint early: the user acted again (reveal, answer). */
  private hurryPaint: (() => void) | null = null;
  /**
   * The backstop for a refused answer (not at the top, a `Conflict`, a missing card) restarts once
   * per refusal streak: a second refusal before any answer succeeds shows the error. A successful
   * answer or the user's `start()` re-arms it.
   */
  private backstopArmed = true;
  /**
   * `StudyError.unsaved` so far. It outlives the backstop's silent restart, so an error screen that
   * comes later still tells of the answers lost before it.
   */
  private unsaved = 0;
  /** Answers undone in this session, newest last, for Redo (`undoAnswer`, `redoAnswer`). */
  private readonly undone: QueuedCard[] = [];
  /** The card whose answer was undone last: the next start shows it if the core would take it. */
  private cameBack: CardId | null = null;
  /** The undo step of the last answer given; null until it is saved (`lastAnswerStep`). */
  private answerStep: number | null = null;
  /** Collection Undos/Redos in flight (`whileReverting`): no answer is taken while one is. */
  private reverting = 0;
  /** When the answer side of the current card was shown (A-P11.04). */
  private revealedAt: number | null = null;
  /** What is in the shown question's type-in box. Not in the snapshot: typing redraws nothing. */
  private typed = "";
  /** Counts the changes that may have touched deck options (`refreshQueue`). */
  private optionsVersion = 0;
  /** The `optionsVersion` each held card's options were read at; older ones are read again. */
  private readonly optionsRead = new Map<CardId, number>();
  /** The `shownSeq` whose reveal waits for its comparison. */
  private comparing: number | null = null;

  constructor(
    private readonly api: StudyApi,
    options: StudySessionOptions = {},
  ) {
    this.now = options.now ?? (() => Date.now());
    this.sinceStart = options.now ?? (() => performance.now());
    this.fetchLimit = options.fetchLimit ?? 3;
    this.onAnswer = options.onAnswer ?? markAnswer;
    this.onWrite = options.onWrite ?? closeAfterAnswer;
    this.onLeech = options.onLeech;
    this.customizer = options.customizer;
    this.onStart = options.onStart;
    this.afterNextPaint = options.afterNextPaint;
  }

  // ───────────────────────────── store interface ─────────────────────────────

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): StudySnapshot => this.snapshot;

  private set(patch: Partial<StudySnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const l of this.listeners) l();
  }

  // ───────────────────────────── commands ─────────────────────────────

  /** Loads (or reloads after an error) the session from the queue head. */
  start(): Promise<void> {
    this.backstopArmed = true;
    this.unsaved = 0;
    return this.restart();
  }

  private restart(): Promise<void> {
    this.loading = this.load();
    return this.loading;
  }

  private async load(): Promise<void> {
    this.generation += 1;
    const gen = this.generation;
    // An Undo of a script save restarts the session: no result of the old script may survive it.
    this.custom.clear();
    this.customizing.clear();
    this.onStart?.();
    this.chain = Promise.resolve();
    this.pendingAnswers = 0;
    const cameBack = this.cameBack;
    this.cameBack = null;
    this.set({
      phase: "loading",
      current: null,
      next: null,
      slots: [null, null, null],
      typedAnswer: null,
      lastRating: null,
      error: null,
    });
    try {
      const queue = await this.api.queuedCards(this.fetchLimit);
      if (gen !== this.generation) return;
      await this.showFromQueue(queue, gen, cameBack);
    } catch (error) {
      if (gen === this.generation) this.fail(error);
    }
  }

  /**
   * Another window changed what the queue is built from (deck options, an Undo, a card moved), or
   * a flag was undone here: reads it again behind the answers on their way, with the held cards'
   * deck options, and reconciles the view as after an answer. The one path for both (STUDY-JOIN).
   * The shown card stays, on the side and with the audio and the time it has, with its new states,
   * intervals, flags and options, unless the core would no longer take its answer: then the head
   * shows. A finished session goes on when there are cards again.
   */
  refreshQueue(): Promise<void> {
    const gen = this.generation;
    // At once: an answer given before this read brings the options along with its own.
    this.optionsVersion += 1;
    // A later restart read the queue after the change, and so will an answer given meanwhile. The
    // error screen's Retry does too.
    const superseded = () =>
      gen !== this.generation || this.pendingAnswers > 0 || this.snapshot.phase === "error";
    this.chain = this.chain.then(async () => {
      if (gen !== this.generation) return;
      // A start still loading may have read the queue before the change.
      await this.loading;
      if (superseded()) return;
      try {
        const reread = this.rereadOptions();
        const queue = await this.api.queuedCards(this.fetchLimit);
        const options = reread && (await reread);
        if (superseded()) return;
        // The prefetched card may have old states or have left the queue: `reconcile` fetches it
        // anew. The collection's last change is no longer the answer, so its undo chip goes.
        const slots: Slots = [...this.snapshot.slots];
        slots[rotate(this.snapshot.active, 1)] = null;
        this.set({ next: null, slots, lastRating: null });
        await this.reconcile(queue, options, gen);
      } catch (error) {
        if (!superseded()) this.fail(error);
      }
    });
    return this.chain;
  }

  /**
   * Re-renders the shown card (and the prefetched one) after its note was edited or the edit was
   * undone. Unlike `start()` this keeps the phase, so the side the user was on stays visible, and
   * does not touch the queue order, counts or the answer timer. A card that renders the same as
   * before keeps its frame, so nothing flashes and no audio plays again.
   */
  async refreshCurrent(): Promise<void> {
    const { current, next, phase } = this.snapshot;
    if (!current || (phase !== "question" && phase !== "answer")) return;
    const gen = this.generation;
    try {
      const [cur, nxt] = await Promise.all([
        this.prepare(current.queued),
        next ? this.prepare(next.queued) : Promise.resolve(null),
      ]);
      const gone = () =>
        gen !== this.generation || this.snapshot.current?.queued.card.id !== current.queued.card.id;
      if (gone()) return;
      // An edited card is compared with its new text, and both are shown in one step.
      let typedAnswer: StudySnapshot["typedAnswer"] = null;
      if (
        this.snapshot.phase === "answer" &&
        hasComparison(cur.rendered) &&
        !same(cur, this.snapshot.current)
      ) {
        typedAnswer = await this.compare(cur.rendered);
        if (gone() || this.getSnapshot().phase !== "answer") return;
      }
      const now = this.snapshot;
      if (!now.current) return;
      const slots: Slots = [...now.slots];
      const patch: Partial<StudySnapshot> = {};
      if (!same(cur, now.current)) {
        const fresh = { ...now.current, rendered: cur.rendered };
        slots[now.active] = fresh;
        patch.current = fresh;
        patch.typedAnswer = typedAnswer;
      }
      const slot = rotate(now.active, 1);
      if (nxt && now.next?.queued.card.id === nxt.queued.card.id && !same(nxt, now.next)) {
        const fresh = { ...now.next, rendered: nxt.rendered };
        slots[slot] = fresh;
        patch.next = fresh;
      }
      if (patch.current || patch.next) this.set({ ...patch, slots });
    } catch {
      // Keep showing the previous render; the edit itself already succeeded.
    }
  }

  /**
   * CUSTOM-SCRIPT-LIVE: the custom scheduling script changed. Forgets every result of the old
   * script and runs the new one for the shown and prefetched cards; a card still being prepared
   * runs it when it is shown or prefetched. The view is untouched (no redraw, no loading phase, a
   * revealed answer stays revealed); answering before the new script finishes uses the core's
   * states, never the old script's.
   */
  recustomize(): void {
    if (!this.customizer) return;
    this.custom.clear();
    this.customizing.clear();
    const { current, next } = this.snapshot;
    if (current) this.runCustomizer(current.queued);
    if (next) this.runCustomizer(next.queued);
  }

  /**
   * The user flagged a card: its new `cards.flags`. A flag changes nothing else about the card or
   * the queue, so the view, the side and the timer stay as they are.
   */
  setFlags(cardId: CardId, flags: number): void {
    this.updateCards((card) => {
      const { queued } = card;
      if (queued.card.id !== cardId) return card;
      return { ...card, queued: { ...queued, card: { ...queued.card, flags } } };
    });
  }

  reveal(): void {
    this.hurryPaint?.();
    const { phase, current, shownSeq } = this.snapshot;
    if (phase !== "question") return;
    // Only a card with something to compare waits for the core; every other one reveals at once.
    if (current && this.api.typedAnswer && hasComparison(current.rendered))
      void this.revealCompared(shownSeq);
    else this.showAnswer(null);
  }

  /**
   * The text in the shown question's type-in box, on every change (STUDY-WIRE). Ignored once the
   * card is being revealed, and for a card without a box.
   */
  type(text: string): void {
    const { phase, current, shownSeq } = this.snapshot;
    if (phase !== "question" || !current || this.comparing === shownSeq) return;
    if (hasTypeBox(current.rendered)) this.typed = text;
  }

  /**
   * A grade sent by a key pressed inside the card frame (A-P11.04): card JavaScript can fake
   * those, so it only counts once the answer has been visible for 250 ms. At most one grade per
   * card shown: the first accepted grade ends the answer phase and clears `revealedAt`. True when
   * the grade passed that gate; `answer` may still take no grade (an Undo in flight).
   */
  answerFromFrame(rating: Rating): boolean {
    if (this.frameGradeWait() > 0) return false;
    if (this.snapshot.phase !== "answer" || this.revealedAt === null) return false;
    this.answer(rating);
    return true;
  }

  /** How long (ms) a grade from the card's frame has to wait still; 0 when nothing holds it back. */
  frameGradeWait(): number {
    if (this.revealedAt === null) return 0;
    return Math.max(0, FRAME_GRADE_DELAY_MS - Math.max(0, this.sinceStart() - this.revealedAt));
  }

  /** Grades the card shown. No grade is taken with no answer shown or while an Undo is in flight. */
  answer(rating: Rating): void {
    const { phase, current } = this.snapshot;
    if (phase !== "answer" || !current || this.reverting > 0) return;
    this.hurryPaint?.();
    const { queued } = current;
    this.revealedAt = null;
    const { newState, customData } = chosenAnswer(queued.states, this.customFor(queued), rating);
    this.custom.delete(queued.card.id);
    this.optionsRead.delete(queued.card.id);
    const answer: CardAnswer = {
      cardId: queued.card.id,
      currentState: queued.states.current,
      newState,
      rating,
      answeredAt: this.now(),
      millisecondsTaken: Math.round(this.timer.elapsed(this.now())),
      customData,
    };
    this.answerStep = null;
    this.onAnswer?.(queued.card.id, rating);
    // A failed answer (and the ones queued after it) was never written: history drops back here.
    const historyBefore = this.snapshot.history.length;
    const history = [...this.snapshot.history, queued];
    const counts = {
      ...this.snapshot.counts,
      [queued.kind]: Math.max(0, this.snapshot.counts[queued.kind] - 1),
    };
    const given = { history, counts, lastRating: rating, answerSeq: this.snapshot.answerSeq + 1 };
    if (this.snapshot.next) {
      this.advanceTo(this.snapshot.next, given);
    } else {
      this.set({ phase: "loading", current: null, typedAnswer: null, ...given });
    }

    const gen = this.generation;
    const collection = collectionEpoch();
    this.pendingAnswers += 1;
    let written: (ok: boolean) => void = () => undefined;
    this.onWrite(new Promise((resolve) => (written = resolve)));
    this.chain = this.chain.then(async () => {
      // The grade is for the collection it was given in: another one may have the same card.
      if (gen !== this.generation || collectionEpoch() !== collection) {
        written(false);
        return;
      }
      let saved = false;
      try {
        let result: AnswerResult | undefined;
        try {
          result = await this.api.answer(answer);
        } catch (error) {
          result = await this.resend(error, answer, queued, collection);
        }
        saved = true;
        written(true);
        this.answerStep = result?.undoStep ?? null;
        // A saved answer ends the collection's redo chain, so an undone answer can't come back.
        // One that failed wrote nothing: Redo still restores the undone answer.
        this.changed();
        // Only this generation's answer ends its refusal streak (an older one may land after Undo).
        if (gen === this.generation) {
          this.backstopArmed = true;
          this.unsaved = 0;
        }
        if (result?.leeched) this.onLeech?.(answer.cardId);
        // A restart reset the count: an older answer landing now is not one of this generation's.
        if (gen === this.generation) this.pendingAnswers -= 1;
        // A later answer is already queued: it will refresh with fresher data.
        if (this.pendingAnswers > 0 || gen !== this.generation) return;
        // With no card shown (the answer left the session loading) there is no paint to wait
        // for: refresh at once, or the session would sit on its loading state.
        const paint = this.snapshot.phase === "loading" ? undefined : this.afterNextPaint;
        if (paint) {
          // A reveal or an answer during the wait ends it: a fast answer then finds its next card
          // prefetched instead of a loading state that would drop its keys.
          await new Promise<void>((resolve) => {
            this.hurryPaint = resolve;
            void paint().then(resolve);
          });
          this.hurryPaint = null;
          if (this.pendingAnswers > 0 || gen !== this.generation) return;
        }
        const reread = this.rereadOptions();
        const queue = await this.api.queuedCards(this.fetchLimit);
        const options = reread && (await reread);
        if (gen !== this.generation || this.pendingAnswers > 0) return;
        await this.reconcile(queue, options, gen);
      } catch (error) {
        written(saved);
        if (gen !== this.generation) return;
        // The answers queued after this one are never sent; if this one failed, it wasn't written
        // either. They leave the history, and no Undo is offered for them: it would revert an
        // earlier, saved change instead. A saved answer whose queue refresh failed stays.
        const kept = saved ? historyBefore + 1 : historyBefore;
        const dropped = this.snapshot.history.length - kept;
        if (dropped > 0) {
          this.unsaved += dropped;
          this.set({
            history: this.snapshot.history.slice(0, kept),
            lastRating: saved ? rating : null,
          });
        }
        const app = appErrorOf(error);
        // Check Database or another window removed the card: its grade has nowhere to go.
        const gone = !saved && app?.kind === "NotFound";
        if (gone || notAtTop(error) || (app?.kind === "Conflict" && !isForAnotherCollection(app))) {
          // A rebuild put another card ahead of the one answered, or dropped it from the queues,
          // after `reconcile` last read them (so its `answerable` flag was stale), or the card
          // changed and `resend` could not grade it as it is now: nothing was written, so re-read
          // from the head.
          if (this.backstopArmed) {
            this.backstopArmed = false;
            return this.restart();
          }
        }
        this.generation += 1;
        this.fail(error);
      }
    });
  }

  /**
   * The core refused `answer`. Options saved after the card was read change its states, and it then
   * refuses the old ones (`Conflict`) with nothing written: the same grade goes out once more with
   * the states the card has now. Not when the card was answered elsewhere (its reps differ), which
   * would grade it twice, or can't be answered now: the caller restarts from the head. Nor when
   * another collection than `collection` is open by now.
   */
  private async resend(
    error: unknown,
    answer: CardAnswer,
    queued: QueuedCard,
    collection: number,
  ): Promise<AnswerResult | undefined> {
    const app = appErrorOf(error);
    if (app?.kind !== "Conflict" || isForAnotherCollection(app)) throw error;
    const { cards } = await this.api.queuedCards(this.fetchLimit);
    const fresh = cards.find((c) => c.card.id === answer.cardId);
    if (!fresh?.answerable || fresh.card.reps !== queued.card.reps) throw error;
    if (collectionEpoch() !== collection) throw error;
    return this.api.answer({
      ...answer,
      currentState: fresh.states.current,
      ...chosenAnswer(fresh.states, this.customFor(fresh), answer.rating),
    });
  }

  /**
   * Runs a collection Undo or Redo (`work`): no answer is taken until it settles. The backend
   * reverts the change it has last, and `undoAnswer`/`redoAnswer` move the history's last entry, so
   * an answer landing in between would be the one dropped (or would end the redo chain while
   * `undone` still holds an entry). With answers held off, the history's last entry is the answer
   * the backend reverted, and nothing can drift.
   */
  async whileReverting<T>(work: () => Promise<T>): Promise<T> {
    this.reverting += 1;
    try {
      return await work();
    } finally {
      this.reverting -= 1;
    }
  }

  /** The undo step of the answer given last: the one the undo chip names. Read it after `idle()`. */
  lastAnswerStep(): number | null {
    return this.answerStep;
  }

  /**
   * The collection undid an answer (the reviewer's Undo, op `answerCard`): it leaves the history,
   * so the session bar no longer counts it, and waits for a Redo. Nothing when this session has no
   * answer left to undo (the answer was from before it).
   */
  undoAnswer(): void {
    const undone = this.snapshot.history.at(-1);
    if (!undone) return;
    this.undone.push(undone);
    this.cameBack = undone.card.id;
    this.set({ history: this.snapshot.history.slice(0, -1) });
  }

  /** The collection redid an answer: the last undone one counts again. */
  redoAnswer(): void {
    const redone = this.undone.pop();
    this.cameBack = null;
    if (redone) this.set({ history: [...this.snapshot.history, redone] });
  }

  /**
   * A new change was saved (an answer, or another op: bury, flag, an edit; not an Undo or Redo).
   * It ends the collection's redo chain, so no answer undone before it can come back: a later
   * Redo redoes something else and must not count one.
   */
  changed(): void {
    this.undone.length = 0;
  }

  /** Replaces the leech listener (the reviewer shows a toast). */
  setLeechHandler(handler: StudySessionOptions["onLeech"]): void {
    this.onLeech = handler;
  }

  /** Window visibility: hidden time doesn't count towards the answer time. */
  setHidden(hidden: boolean): void {
    this.timer.setHidden(hidden, this.now());
  }

  /** Resolves when every queued answer has been sent and reconciled (tests, teardown). */
  idle(): Promise<void> {
    return this.chain;
  }

  // ───────────────────────────── internals ─────────────────────────────

  private showAnswer(typedAnswer: StudySnapshot["typedAnswer"]): void {
    this.revealedAt = this.sinceStart();
    this.set({ phase: "answer", typedAnswer });
  }

  /** Reveals card `seq` with what was typed compared; again if the card is edited meanwhile. */
  private async revealCompared(seq: number): Promise<void> {
    if (this.comparing === seq) return;
    this.comparing = seq;
    for (;;) {
      const rendered = this.snapshot.current?.rendered;
      if (!rendered) return;
      const typedAnswer = await this.compare(rendered);
      if (this.snapshot.shownSeq !== seq || this.snapshot.phase !== "question") return;
      if (this.snapshot.current?.rendered !== rendered) continue;
      this.showAnswer(typedAnswer);
      return;
    }
  }

  /**
   * The comparison of what was typed with `card`'s answer; null when it failed or took longer than
   * `COMPARE_LIMIT_MS` (its late answer then goes nowhere).
   */
  private async compare(card: RenderedCard): Promise<StudySnapshot["typedAnswer"]> {
    const typed = this.typed;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<undefined>((resolve) => {
      timer = setTimeout(resolve, COMPARE_LIMIT_MS, undefined);
    });
    try {
      const result = await Promise.race([this.api.typedAnswer?.(card.answerHtml, typed), limit]);
      return result ? { ...result, typed } : null;
    } catch {
      // The answer matters more than its comparison: it is shown without one.
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private fail(error: unknown): void {
    console.warn("study: could not go on", error);
    const kind = appErrorOf(error)?.kind ?? "Internal";
    // An answer the core refuses twice is `InvalidInput` or `Conflict`, but the user entered
    // nothing here that they could correct: the general sentence fits ("Try again; … restart the
    // app").
    const said = kind === "InvalidInput" || kind === "Conflict" ? "Internal" : kind;
    this.set({
      phase: "error",
      error: {
        sentence: errorSentence(said),
        raw: { kind, message: rawMessage(error) },
        unsaved: this.unsaved,
      },
    });
  }

  /** Reads the shown card's deck options again when a change may have made them old, else null. */
  private rereadOptions(): Promise<StudyOptions | null> | null {
    const shown = this.snapshot.current?.queued;
    const stale = shown && this.optionsRead.get(shown.card.id) !== this.optionsVersion;
    return stale ? this.readOptions(shown) : null;
  }

  private async prepare(queued: QueuedCard): Promise<PreparedCard> {
    this.runCustomizer(queued);
    // Both at once; the read never fails.
    const reading = this.readOptions(queued);
    const rendered = await this.api.render(queued.card.id);
    const options = await reading;
    // Not read again when a save overtook this read: the card would wait for it. The refresh that
    // comes with the save, or the next answer, finds the version old and brings the new ones.
    return { queued, rendered, options: options ?? DEFAULT_STUDY_OPTIONS };
  }

  /** The options for `queued`; null when they can't be read (the card is studied all the same). */
  private async readOptions({ card }: QueuedCard): Promise<StudyOptions | null> {
    const version = this.optionsVersion;
    try {
      // A filtered deck has no preset of its own: its cards keep their home deck's.
      const options = await this.api.deckOptions?.(card.originalDeckId || card.deckId);
      if (!options) return null;
      this.optionsRead.set(card.id, version);
      return options;
    } catch {
      return null;
    }
  }

  /** Changes what is known about the cards held, in place: nothing new is shown. */
  private updateCards(update: (card: PreparedCard) => PreparedCard): void {
    const { current, next, slots } = this.snapshot;
    this.set({
      current: current && update(current),
      next: next && update(next),
      slots: slots.map((card) => card && update(card)) as Slots,
    });
  }

  /**
   * Starts the script for `queued` in the background (P14.02b), unless a result for these states
   * is cached or a run of the current script is already on its way.
   */
  private runCustomizer(queued: QueuedCard): void {
    if (!this.customizer) return;
    const original = JSON.stringify(queued.states);
    const id = queued.card.id;
    if (
      this.custom.get(id)?.original === original ||
      this.customizing.get(id)?.original === original
    )
      return;
    const run = ++this.runSeq;
    this.customizing.set(id, { original, run });
    // A newer run for the card (new states, a new script or a restart) owns its entry now.
    const newest = () => this.customizing.get(id)?.run === run;
    this.customizer(queued).then(
      (result) => {
        if (!newest()) return;
        this.customizing.delete(id);
        // `null` (no script, or a script that fails these states) is cached too, so showing the
        // card doesn't re-run it.
        this.custom.set(id, { original, result });
      },
      () => {
        // A failed run is not cached: the core's states apply until a later run succeeds.
        if (newest()) this.customizing.delete(id);
      },
    );
  }

  /** The script's result for `queued`, if it finished and the states haven't changed since. */
  private customFor(queued: QueuedCard): CustomizedStates | null {
    const entry = this.custom.get(queued.card.id);
    return entry?.original === JSON.stringify(queued.states) ? entry.result : null;
  }

  /** Swaps `card` into the next slot and makes it active (the old one becomes outgoing). */
  private advanceTo(card: PreparedCard, extra: Partial<StudySnapshot> = {}): void {
    const active = rotate(this.snapshot.active, 1);
    const slots: Slots = [...this.snapshot.slots];
    slots[active] = card;
    // The slot after the new active one is the old outgoing card: free it for the prefetch.
    slots[rotate(active, 1)] = null;
    // A no-op unless the script changed (or the session restarted) since `card` was prepared.
    this.runCustomizer(card.queued);
    this.timer.start(this.now());
    this.revealedAt = null;
    this.typed = "";
    this.set({
      ...extra,
      phase: "question",
      typedAnswer: null,
      current: card,
      next: null,
      slots,
      active,
      shownSeq: this.snapshot.shownSeq + 1,
    });
  }

  /**
   * Shows the queue's head; `first` instead when it is there and answerable. A shown card stays when
   * a learning card comes due before it (`reconcile`), so an undone answer's card may not be the head.
   */
  private async showFromQueue(
    queue: QueuedCards,
    gen: number,
    first: CardId | null = null,
  ): Promise<void> {
    const head = queue.cards.find((c) => c.card.id === first && c.answerable) ?? queue.cards[0];
    const following = queue.cards.find((c) => c !== head);
    if (!head) {
      this.set({ phase: "done", counts: queue.counts, current: null, next: null });
      return;
    }
    const prepared = await this.prepare(head);
    if (gen !== this.generation) return;
    this.advanceTo(prepared, { counts: queue.counts });
    await this.prefetch(following, gen);
  }

  private async prefetch(queued: QueuedCard | undefined, gen: number): Promise<void> {
    if (!queued) return;
    const slot = rotate(this.snapshot.active, 1);
    const id = queued.card.id;
    const held = this.snapshot.slots[slot]?.queued.card.id === id;
    const read = this.optionsRead.get(id);
    // No version: its options couldn't be read, and it keeps the defaults.
    if (held && (read === undefined || read === this.optionsVersion)) return;
    try {
      const prepared = await this.prepare(queued);
      if (gen !== this.generation || rotate(this.snapshot.active, 1) !== slot) return;
      if (this.snapshot.current?.queued.card.id === queued.card.id) return;
      const slots: Slots = [...this.snapshot.slots];
      slots[slot] = prepared;
      this.runCustomizer(prepared.queued); // see advanceTo
      this.set({ next: prepared, slots });
    } catch {
      // Not fatal: without a prefetch the next answer waits for the queue instead.
    }
  }

  /** `options`: the shown card's, when they were read again. */
  private async reconcile(
    queue: QueuedCards,
    options: StudyOptions | null,
    gen: number,
  ): Promise<void> {
    const shown = this.snapshot.current;
    if (!shown) {
      await this.showFromQueue(queue, gen);
      return;
    }
    const index = queue.cards.findIndex((c) => c.card.id === shown.queued.card.id);
    const fresh = queue.cards[index];
    // The shown card left the queue (e.g. buried with its sibling), or the core would refuse its
    // answer (CCR-STUDY-ANSWERABLE: a rebuild put a main-queue card ahead of it, a day-learning
    // card included): show the head. `answerable` is only trusted from this just-fetched queue; a
    // prefetched card was fetched below the head and is shown and answered all the same.
    if (!fresh?.answerable) {
      await this.showFromQueue(queue, gen);
      return;
    }
    // New states for the shown card get their own script run (a no-op when unchanged).
    this.runCustomizer(fresh);
    this.set({ counts: queue.counts, current: { ...shown, queued: fresh } });
    if (options && !sameOptions(options, shown.options))
      this.updateCards((card) =>
        card.queued.card.id === fresh.card.id ? { ...card, options } : card,
      );
    await this.prefetch(queue.cards[index + 1], gen);
  }
}
