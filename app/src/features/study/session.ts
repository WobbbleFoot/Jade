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
import type {
  CardAnswer,
  CardId,
  QueueCounts,
  QueuedCard,
  QueuedCards,
  Rating,
  RenderedCard,
} from "../../ipc/bindings";
import { AnswerTimer } from "./answer-timer";
import { markAnswer } from "./perf";

/** What the session needs from the backend (`commands.*` in the app, fakes in tests). */
export interface StudyApi {
  queuedCards(limit: number): Promise<QueuedCards>;
  render(cardId: CardId): Promise<RenderedCard>;
  /** `leeched` (CCR-12) says the answer turned the card into a leech. */
  answer(answer: CardAnswer): Promise<AnswerResult | undefined>;
}

export interface AnswerResult {
  leeched: boolean;
}

export interface PreparedCard {
  queued: QueuedCard;
  rendered: RenderedCard;
}

export type StudyPhase = "loading" | "question" | "answer" | "done" | "error";

export type SlotIndex = 0 | 1 | 2;

type Slots = [PreparedCard | null, PreparedCard | null, PreparedCard | null];

export interface StudySnapshot {
  phase: StudyPhase;
  current: PreparedCard | null;
  /** The prefetched card (question side, hidden). */
  next: PreparedCard | null;
  counts: QueueCounts;
  /** Three card-frame slots; `active` shows `current`. */
  slots: Readonly<Slots>;
  active: SlotIndex;
  /** Bumped every time a new card is shown (drives transitions and perf marks). */
  shownSeq: number;
  /** Cards answered in this session, oldest first. */
  history: readonly QueuedCard[];
  error: string | null;
}

export interface StudySessionOptions {
  /** Wall clock in ms (injected for tests). */
  now?: () => number;
  /** Cards fetched per queue request: the head, the prefetch and one spare. */
  fetchLimit?: number;
  /** Called synchronously when an answer is accepted (performance marks). */
  onAnswer?: (cardId: CardId, rating: Rating) => void;
  /** The backend reported the answered card became a leech (P11.05b). */
  onLeech?: (cardId: CardId) => void;
}

const EMPTY_COUNTS: QueueCounts = { new: 0, learning: 0, review: 0 };

const rotate = (i: SlotIndex, by: 1 | 2): SlotIndex => ((i + by) % 3) as SlotIndex;

function message(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error)
    return String(error.message);
  return String(error);
}

export class StudySession {
  private snapshot: StudySnapshot = {
    phase: "loading",
    current: null,
    next: null,
    counts: EMPTY_COUNTS,
    slots: [null, null, null],
    active: 0,
    shownSeq: 0,
    history: [],
    error: null,
  };
  private readonly listeners = new Set<() => void>();
  private readonly timer = new AnswerTimer();
  private readonly now: () => number;
  private readonly fetchLimit: number;
  private readonly onAnswer: StudySessionOptions["onAnswer"];
  private onLeech: StudySessionOptions["onLeech"];
  /** Serialises answer_card + queue refresh. */
  private chain: Promise<void> = Promise.resolve();
  private pendingAnswers = 0;
  /** Invalidates async work from an earlier start(). */
  private generation = 0;

  constructor(
    private readonly api: StudyApi,
    options: StudySessionOptions = {},
  ) {
    this.now = options.now ?? (() => Date.now());
    this.fetchLimit = options.fetchLimit ?? 3;
    this.onAnswer = options.onAnswer ?? markAnswer;
    this.onLeech = options.onLeech;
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
  async start(): Promise<void> {
    this.generation += 1;
    const gen = this.generation;
    this.chain = Promise.resolve();
    this.pendingAnswers = 0;
    this.set({
      phase: "loading",
      current: null,
      next: null,
      slots: [null, null, null],
      error: null,
    });
    try {
      const queue = await this.api.queuedCards(this.fetchLimit);
      if (gen !== this.generation) return;
      await this.showFromQueue(queue, gen);
    } catch (error) {
      if (gen === this.generation) this.fail(error);
    }
  }

  /**
   * Re-renders the shown card (and the prefetched one) after its note was edited or the edit was
   * undone. Unlike `start()` this keeps the phase, so the side the user was on stays visible, and
   * does not touch the queue order, counts or the answer timer.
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
      const now = this.snapshot;
      if (gen !== this.generation || now.current?.queued.card.id !== current.queued.card.id) return;
      const slots: Slots = [...now.slots];
      slots[now.active] = { queued: now.current.queued, rendered: cur.rendered };
      const patch: Partial<StudySnapshot> = {
        current: { queued: now.current.queued, rendered: cur.rendered },
        slots,
      };
      const slot = rotate(now.active, 1);
      if (nxt && now.next?.queued.card.id === nxt.queued.card.id) {
        const fresh = { queued: now.next.queued, rendered: nxt.rendered };
        slots[slot] = fresh;
        patch.next = fresh;
      }
      this.set(patch);
    } catch {
      // Keep showing the previous render; the edit itself already succeeded.
    }
  }

  reveal(): void {
    if (this.snapshot.phase === "question") this.set({ phase: "answer" });
  }

  answer(rating: Rating): void {
    const { phase, current } = this.snapshot;
    if (phase !== "answer" || !current) return;
    const { queued } = current;
    const answer: CardAnswer = {
      cardId: queued.card.id,
      currentState: queued.states.current,
      newState: queued.states[rating],
      rating,
      answeredAt: this.now(),
      millisecondsTaken: Math.round(this.timer.elapsed(this.now())),
      customData: null,
    };
    this.onAnswer?.(queued.card.id, rating);
    const history = [...this.snapshot.history, queued];
    const counts = {
      ...this.snapshot.counts,
      [queued.kind]: Math.max(0, this.snapshot.counts[queued.kind] - 1),
    };
    if (this.snapshot.next) {
      this.advanceTo(this.snapshot.next, { history, counts });
    } else {
      this.set({ phase: "loading", current: null, history, counts });
    }

    const gen = this.generation;
    this.pendingAnswers += 1;
    this.chain = this.chain.then(async () => {
      if (gen !== this.generation) return;
      try {
        const result = await this.api.answer(answer);
        if (result?.leeched) this.onLeech?.(answer.cardId);
        this.pendingAnswers -= 1;
        // A later answer is already queued: it will refresh with fresher data.
        if (this.pendingAnswers > 0 || gen !== this.generation) return;
        const queue = await this.api.queuedCards(this.fetchLimit);
        if (gen !== this.generation || this.pendingAnswers > 0) return;
        await this.reconcile(queue, gen);
      } catch (error) {
        if (gen === this.generation) {
          this.generation += 1;
          this.fail(error);
        }
      }
    });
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

  private fail(error: unknown): void {
    this.set({ phase: "error", error: message(error) });
  }

  private async prepare(queued: QueuedCard): Promise<PreparedCard> {
    return { queued, rendered: await this.api.render(queued.card.id) };
  }

  /** Swaps `card` into the next slot and makes it active (the old one becomes outgoing). */
  private advanceTo(card: PreparedCard, extra: Partial<StudySnapshot> = {}): void {
    const active = rotate(this.snapshot.active, 1);
    const slots: Slots = [...this.snapshot.slots];
    slots[active] = card;
    // The slot after the new active one is the old outgoing card: free it for the prefetch.
    slots[rotate(active, 1)] = null;
    this.timer.start(this.now());
    this.set({
      ...extra,
      phase: "question",
      current: card,
      next: null,
      slots,
      active,
      shownSeq: this.snapshot.shownSeq + 1,
    });
  }

  private async showFromQueue(queue: QueuedCards, gen: number): Promise<void> {
    const [head, following] = queue.cards;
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
    if (this.snapshot.slots[slot]?.queued.card.id === queued.card.id) return;
    try {
      const prepared = await this.prepare(queued);
      if (gen !== this.generation || rotate(this.snapshot.active, 1) !== slot) return;
      if (this.snapshot.current?.queued.card.id === queued.card.id) return;
      const slots: Slots = [...this.snapshot.slots];
      slots[slot] = prepared;
      this.set({ next: prepared, slots });
    } catch {
      // Not fatal: without a prefetch the next answer waits for the queue instead.
    }
  }

  private async reconcile(queue: QueuedCards, gen: number): Promise<void> {
    const shown = this.snapshot.current;
    if (!shown) {
      await this.showFromQueue(queue, gen);
      return;
    }
    const index = queue.cards.findIndex((c) => c.card.id === shown.queued.card.id);
    if (index < 0) {
      // The shown card left the queue (e.g. buried with its sibling): start from the new head.
      await this.showFromQueue(queue, gen);
      return;
    }
    const fresh = queue.cards[index];
    this.set({
      counts: queue.counts,
      current: fresh ? { queued: fresh, rendered: shown.rendered } : shown,
    });
    await this.prefetch(queue.cards[index + 1], gen);
  }
}
