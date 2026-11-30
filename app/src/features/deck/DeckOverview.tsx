/**
 * Deck overview and the "done for today" completion state (DESIGN_SYSTEM §5.2, §5.3; P11.02).
 *
 * Counts, the time estimate, the learning wait and the next study day are all core's
 * (`study_deck_tree`, `study_congrats_info`, `stats_graphs`); React only displays them.
 * Opening a deck makes it the current one (`decks_set_current`), because core's congrats info is
 * about the current deck. Navigation goes out through props or the command bus.
 */
import { Check, ChevronLeft } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useCommandBus } from "../../app-frame/useActionHandlers";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { Skeleton, useDelayedFlag } from "../../design/primitives/Skeleton";
import { toast } from "../../design/primitives/toast-store";
import type {
  AppError,
  CongratsInfo,
  Deck,
  DeckId,
  DeckTreeNodeWithCounts,
  MenuAction,
} from "../../ipc/bindings";
import { CustomStudyDialog } from "../filtered/CustomStudyDialog";
import { FilteredDeckSheet } from "../filtered/FilteredDeckSheet";
import { defaultApi as defaultFilteredApi, type FilteredApi } from "../filtered/api";
import { errorSentence } from "../../i18n/errors";
import { ErrorDetails } from "../../i18n/ErrorDetails";
import { STRINGS as FILTERED } from "../filtered/strings";
import { estimateOf } from "../home/model";
import { STRINGS as HOME } from "../home/strings";
import { defaultApi, type DeckApi } from "./api";
import { requestStudyScope } from "../study/scope";
import { Description, descriptionBlocks } from "./markdown";
import {
  comingUp,
  completionView,
  deckSearch,
  dayWord,
  descriptionOf,
  findDeck,
  isDone,
  isEmptyDeck,
  remaining,
  waitOf,
} from "./model";
import { STRINGS } from "./strings";

export interface DeckOverviewProps {
  deckId: DeckId;
  api?: DeckApi | undefined;
  /** Filtered-deck and Custom Study commands (tests, gallery). */
  filteredApi?: FilteredApi | undefined;
  /** Start studying the deck (it is already current). Default: dispatch `studyNow`. */
  onStudy?: ((id: DeckId) => void) | undefined;
  /** Back to the deck list. Default: dispatch `goDecks`. */
  onBack?: (() => void) | undefined;
  /** The clock for "today / tomorrow" (tests, gallery). */
  now?: (() => Date) | undefined;
}

type Load =
  | { state: "loading" }
  | { state: "error"; error: AppError }
  | {
      state: "ok";
      node: DeckTreeNodeWithCounts;
      fullName: string;
      deck: Deck | null;
      upcoming: number[] | null;
      congrats: CongratsInfo | null;
    };

// No fill of its own: the window paints the page colour and the tint behind every screen (§2.1).
const SCREEN = "flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-y-auto";
const COLUMN = "mx-auto flex w-full max-w-3xl flex-col gap-6 px-8 py-8";
const CARD = "rounded-xl bg-content p-5 shadow-raised";
const FORECAST_DAYS = 7;

export function DeckOverview({
  deckId,
  api = defaultApi,
  filteredApi = defaultFilteredApi,
  onStudy,
  onBack,
  now = () => new Date(),
}: DeckOverviewProps) {
  const bus = useCommandBus();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const showSkeleton = useDelayedFlag(load.state === "loading");
  const [customOpen, setCustomOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  const fetchLoad = useCallback(async (): Promise<Load> => {
    try {
      const tree = await api.studyDeckTree();
      if (tree.status === "error") return { state: "error", error: tree.error };
      const hit = findDeck(tree.data, deckId);
      if (!hit)
        return { state: "error", error: { kind: "NotFound", message: STRINGS.error.notFound } };
      const [deck, graphs] = await Promise.all([
        api.decksGet(deckId).catch(() => null),
        api.statsGraphs(deckSearch(hit.fullName), 30).catch(() => null),
      ]);
      let congrats: CongratsInfo | null = null;
      if (isDone(hit.node) && !isEmptyDeck(hit.node)) {
        // Congrats info for this deck (CCR-22).
        const cur = await api.decksSetCurrent(deckId);
        const info = cur.status === "ok" ? await api.studyCongratsInfo(deckId) : null;
        congrats = info?.status === "ok" ? info.data : null;
      }
      return {
        state: "ok",
        node: hit.node,
        fullName: hit.fullName,
        deck: deck?.status === "ok" ? deck.data : null,
        upcoming: graphs?.status === "ok" ? comingUp(graphs.data.futureDue, FORECAST_DAYS) : null,
        congrats,
      };
    } catch (e) {
      return { state: "error", error: { kind: "Internal", message: String(e) } };
    }
  }, [api, deckId]);

  const reload = useCallback(async () => {
    setLoad(await fetchLoad());
  }, [fetchLoad]);

  useEffect(() => {
    let live = true;
    void fetchLoad().then((next) => {
      if (live) setLoad(next);
    });
    return () => {
      live = false;
    };
  }, [fetchLoad]);

  const dispatch = useCallback((a: MenuAction) => bus.dispatch(a, "program"), [bus]);

  const study = useCallback(async () => {
    const r = await api.decksSetCurrent(deckId);
    if (r.status === "error") {
      toast.show({ title: STRINGS.studyFailed, kind: "error" });
      return;
    }
    requestStudyScope("currentDeck");
    if (onStudy) onStudy(deckId);
    else dispatch("studyNow");
  }, [api, deckId, onStudy, dispatch]);

  const current = async (action: MenuAction) => {
    const r = await api.decksSetCurrent(deckId);
    if (r.status === "ok") dispatch(action);
    else toast.show({ title: STRINGS.error.title, kind: "error" });
  };

  const unbury = async () => {
    const r = await api.schedulerUnburyDeck(deckId, "all");
    if (r.status === "error") {
      toast.show({ title: STRINGS.done.unburyFailed, kind: "error" });
      return;
    }
    toast.undoable(STRINGS.done.unburied(r.data.output), {
      label: STRINGS.done.undo,
      onUndo: () => {
        void api.collectionUndo().then(reload);
      },
    });
    await reload();
  };

  const rebuild = async () => {
    const r = await filteredApi.schedulerFilteredRebuild(deckId);
    if (r.status === "error") {
      toast.show({
        title: FILTERED.actions.failed,
        description: errorSentence(r.error.kind),
        kind: "error",
      });
      return;
    }
    toast.show({ title: FILTERED.actions.rebuilt(r.data.output), kind: "success" });
    await reload();
  };

  const empty = async () => {
    const r = await filteredApi.schedulerFilteredEmpty(deckId);
    if (r.status === "error") {
      toast.show({
        title: FILTERED.actions.failed,
        description: errorSentence(r.error.kind),
        kind: "error",
      });
      return;
    }
    toast.undoable(FILTERED.actions.emptied, {
      label: FILTERED.actions.undo,
      onUndo: () => {
        void filteredApi.collectionUndo().then(reload);
      },
    });
    await reload();
  };

  const emptyDeck = load.state === "ok" && !load.node.filtered && isEmptyDeck(load.node);
  const done = load.state === "ok" && !emptyDeck && isDone(load.node);
  const okId = load.state === "ok";

  /**
   * Opens the Add window for this deck. The deck is made current first: the Add window starts on
   * the current deck (its "add to current deck" preference), so this is the preselection.
   */
  const addCards = useCallback(async () => {
    const r = await api.decksSetCurrent(deckId);
    if (r.status === "error") {
      toast.show({ title: STRINGS.empty.addFailed, kind: "error" });
      return;
    }
    dispatch("openAdd");
  }, [api, deckId, dispatch]);
  // ↩ studies (DESIGN_SYSTEM §5.2) unless focus is on something that uses Enter itself.
  useEffect(() => {
    if (!okId || done) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (
        t instanceof HTMLElement &&
        t.closest("button,a,input,textarea,select,[role=menuitem],[contenteditable]")
      )
        return;
      e.preventDefault();
      if (emptyDeck) void addCards();
      else void study();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [okId, done, emptyDeck, study, addCards]);

  const back = () => {
    if (onBack) onBack();
    else dispatch("goDecks");
  };

  let body;
  let title = "";
  if (load.state === "loading") {
    body = showSkeleton ? (
      <div role="status" aria-label={STRINGS.loading} className="flex flex-col gap-4">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    ) : null;
  } else if (load.state === "error") {
    body = (
      <EmptyState
        title={STRINGS.error.title}
        description={errorSentence(load.error.kind)}
        action={
          <div className="flex flex-col items-center gap-3">
            <Button
              variant="primary"
              onClick={() => {
                setLoad({ state: "loading" });
                void reload();
              }}
            >
              {STRINGS.error.retry}
            </Button>
            <ErrorDetails error={load.error} />
          </div>
        }
        secondaryAction={<Button onClick={back}>{STRINGS.done.backToDecks}</Button>}
      />
    );
  } else {
    title = load.node.name;
    const desc = descriptionOf(load.deck);
    const actions = (
      <>
        {load.node.filtered ? (
          <>
            <Button onClick={() => void rebuild()}>{FILTERED.actions.rebuild}</Button>
            <Button onClick={() => void empty()}>{FILTERED.actions.empty}</Button>
            <Button
              onClick={() => {
                setEditOpen(true);
              }}
            >
              {FILTERED.actions.edit}
            </Button>
          </>
        ) : (
          <>
            <Button
              onClick={() => {
                setCustomOpen(true);
              }}
            >
              {STRINGS.actions.customStudy}
            </Button>
            <Button
              onClick={() => {
                void current("openDeckOptions");
              }}
            >
              {STRINGS.actions.options}
            </Button>
          </>
        )}
        <Button
          onClick={() => {
            void current("openBrowse");
          }}
        >
          {STRINGS.actions.browse}
        </Button>
      </>
    );
    body = (
      <>
        {desc && (
          <section aria-label={STRINGS.description.label} className={CARD}>
            <Description blocks={descriptionBlocks(desc.text, desc.markdown)} />
          </section>
        )}
        {emptyDeck ? (
          <section aria-label={STRINGS.empty.title} className={CARD}>
            <EmptyState
              size="inline"
              headingLevel={2}
              title={STRINGS.empty.title}
              description={STRINGS.empty.body}
              action={
                <Button variant="primary" size="lg" onClick={() => void addCards()}>
                  {STRINGS.empty.addCards}
                </Button>
              }
              secondaryAction={
                <Button onClick={() => dispatch("import")}>{STRINGS.empty.import}</Button>
              }
            />
          </section>
        ) : done ? (
          <Completion
            info={load.congrats}
            filteredDeck={load.node.filtered}
            now={now}
            onUnbury={() => void unbury()}
            onRefresh={() => void reload()}
            actions={actions}
          />
        ) : (
          <Counts node={load.node} onStudy={() => void study()} actions={actions} />
        )}
        {!emptyDeck && load.upcoming && <ComingUp counts={load.upcoming} />}
      </>
    );
  }

  return (
    <div className={SCREEN}>
      <div className={COLUMN}>
        <header className="flex flex-col gap-1">
          <div>
            <Button
              variant="plain"
              size="sm"
              icon={<ChevronLeft className="rtl:-scale-x-100" />}
              onClick={back}
            >
              {STRINGS.back}
            </Button>
          </div>
          {title !== "" && (
            <>
              <h1 className="text-large-title text-label [overflow-wrap:anywhere]">{title}</h1>
              {load.state === "ok" && load.fullName !== title && (
                <p className="text-footnote text-label-2 [overflow-wrap:anywhere]">
                  {STRINGS.fullName(load.fullName)}
                </p>
              )}
            </>
          )}
        </header>
        {body}
      </div>
      <CustomStudyDialog
        open={customOpen}
        onOpenChange={setCustomOpen}
        deckId={deckId}
        api={filteredApi}
        onApplied={(built) => {
          if (built) dispatch("studyNow");
          else void reload();
        }}
      />
      <FilteredDeckSheet
        open={editOpen}
        onOpenChange={setEditOpen}
        deckId={deckId}
        api={filteredApi}
        onSaved={() => void reload()}
      />
    </div>
  );
}

function Counts({
  node,
  onStudy,
  actions,
}: {
  node: DeckTreeNodeWithCounts;
  onStudy: () => void;
  actions: React.ReactNode;
}) {
  const estimate = HOME.summary.aboutMinutes(
    estimateOf(node.estimatedSecs === null ? null : node.estimatedSecs / 60),
  );
  const cells = [
    { label: STRINGS.counts.new, n: node.newCount, color: "text-count-new" },
    { label: STRINGS.counts.learning, n: node.learnCount, color: "text-count-learn" },
    { label: STRINGS.counts.review, n: node.reviewCount, color: "text-count-review" },
  ];
  return (
    <section aria-label={STRINGS.counts.label} className={`${CARD} flex flex-col gap-5`}>
      <dl className="grid grid-cols-3 gap-4 text-center">
        {cells.map((c) => (
          <div key={c.label} className="flex min-w-0 flex-col items-center gap-1">
            <dd className={`order-1 text-numeral-xl tabular-nums ${c.color}`}>{c.n}</dd>
            <dt className="text-subheadline text-label-2">{c.label}</dt>
          </div>
        ))}
      </dl>
      {estimate !== null && (
        <p className="text-center text-footnote text-label-2">{STRINGS.estimate(estimate)}</p>
      )}
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button variant="primary" size="lg" aria-keyshortcuts="Enter" onClick={onStudy}>
          {STRINGS.actions.study}
        </Button>
        {actions}
      </div>
    </section>
  );
}

function Completion({
  info,
  filteredDeck,
  now,
  onUnbury,
  onRefresh,
  actions,
}: {
  info: CongratsInfo | null;
  filteredDeck: boolean;
  now: () => Date;
  onUnbury: () => void;
  onRefresh: () => void;
  actions: React.ReactNode;
}) {
  const view = useMemo(() => (info ? completionView(info) : null), [info]);
  const startSecs = view?.learningWait?.secs ?? 0;
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (startSecs <= 0) return;
    const started = Date.now();
    const id = setInterval(() => {
      setElapsed(Date.now() - started);
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, [startSecs]);
  const left = remaining(startSecs, elapsed);
  // The wait is over: ask core again (the card is due now).
  useEffect(() => {
    if (startSecs > 0 && left === 0) onRefresh();
  }, [startSecs, left, onRefresh]);

  const nextDay = view ? new Date(view.nextDayAt * 1000) : null;
  const time = nextDay
    ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(nextDay)
    : "";
  return (
    <section
      aria-label={STRINGS.done.title}
      className={`${CARD} flex flex-col items-center gap-4 text-center`}
    >
      <span
        aria-hidden="true"
        className="flex size-12 animate-fade-in items-center justify-center rounded-full bg-success text-accent-fg"
      >
        <Check />
      </span>
      <h2 className="text-title-2 text-label">{STRINGS.done.title}</h2>
      <p className="text-body text-label-2">{STRINGS.done.body}</p>
      {view && (
        <div className="flex flex-col gap-1 text-body text-label-2">
          {view.learningWait ? (
            <>
              <p>{STRINGS.done.learning(view.learningWait.cards)}</p>
              <p role="timer" className="text-headline text-label tabular-nums">
                {STRINGS.done.wait(waitOf(left))}
              </p>
            </>
          ) : (
            nextDay && <p>{STRINGS.done.nextDay(dayWord(now(), nextDay), time)}</p>
          )}
          {view.reviewsLimited && <p>{STRINGS.done.reviewLimit}</p>}
          {view.newLimited && <p>{STRINGS.done.newLimit}</p>}
          {view.buried && <p>{STRINGS.done.buried}</p>}
          {(view.filtered || filteredDeck) && <p>{STRINGS.done.filtered}</p>}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {view?.buried && (
          <Button variant="primary" onClick={onUnbury}>
            {STRINGS.done.unbury}
          </Button>
        )}
        {actions}
      </div>
    </section>
  );
}

function ComingUp({ counts }: { counts: readonly number[] }) {
  const max = Math.max(1, ...counts);
  const total = counts.reduce((a, b) => a + b, 0);
  return (
    <section aria-labelledby="deck-coming-up" className={`${CARD} flex flex-col gap-3`}>
      <h2 id="deck-coming-up" className="text-headline text-label">
        {STRINGS.comingUp.title}
      </h2>
      {total === 0 ? (
        <p className="text-body text-label-2">{STRINGS.comingUp.none}</p>
      ) : (
        <div
          role="img"
          aria-label={STRINGS.comingUp.label(counts)}
          className="flex h-16 items-end gap-2"
        >
          {counts.map((n, i) => (
            <div
              key={i}
              title={STRINGS.comingUp.day(i, n)}
              className="flex h-full min-w-0 flex-1 flex-col justify-end"
            >
              <div
                className={`rounded-xs ${i === 0 ? "bg-accent" : "bg-chart-1"}`}
                style={{ height: `${String(Math.max(n === 0 ? 0 : 6, (n / max) * 100))}%` }}
              />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
