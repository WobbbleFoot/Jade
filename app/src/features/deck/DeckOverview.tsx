/**
 * Deck overview and the "done for today" completion state (DESIGN_SYSTEM §5.2, §5.3; P11.02).
 *
 * Counts, the time estimate, the learning wait and the next study day are all core's
 * (`study_deck_tree`, `study_congrats_info`, `stats_graphs`); React only displays them.
 * Opening a finished deck makes it the current one (`decks_set_current`), once per visit; the
 * congrats info names the deck itself. Navigation goes out through props or the command bus.
 */
import { Check, ChevronLeft } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useActionHandlers, useCommandBus } from "../../app-frame/useActionHandlers";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { Skeleton, useDelayedFlag } from "../../design/primitives/Skeleton";
import { Tile } from "../../design/primitives/Tile";
import { revealBelowFold } from "../../design/reveal";
import { toast } from "../../design/primitives/toast-store";
import type {
  AppError,
  CongratsInfo,
  Deck,
  DeckId,
  DeckTreeNodeWithCounts,
  MenuAction,
  OpChanges,
} from "../../ipc/bindings";
import { CustomStudyDialog } from "../filtered/CustomStudyDialog";
import { FilteredDeckSheet } from "../filtered/FilteredDeckSheet";
import { defaultApi as defaultFilteredApi, type FilteredApi } from "../filtered/api";
import { errorSentence } from "../../i18n/errors";
import { ErrorDetails } from "../../i18n/ErrorDetails";
import { STRINGS as FILTERED } from "../filtered/strings";
import { addCardsTo, openAddFor } from "../home/deck-actions";
import { estimateOf, renamedFullName } from "../home/model";
import { SCREEN } from "../home/layout";
import { CommandError } from "../../ipc/queries";
import { toastOp } from "../../ipc/undo-offer";
import { showUndoRefused } from "../../app-frame/undo-refusal";
import { openWindow } from "../../platform/windows";
import { deckOverviewKey, settleOp, useWarmQuery } from "../home/warm";
import { defaultApi, type DeckApi } from "./api";
import { DeckMoreMenu, DescriptionSheet, RenameDeckDialog } from "./DeckMore";
import { requestStudyScope } from "../study/scope";
import { Description, descriptionBlocks } from "./markdown";
import {
  comingUp,
  completionView,
  deckSearch,
  descriptionOf,
  findDeck,
  isDone,
  isEmptyDeck,
  remaining,
  waitOf,
} from "./model";
import { STRINGS } from "./strings";
import { readCurrentDeck } from "../../app-frame/current-deck";
import { useScreenReady } from "../../app-frame/ScreenReady";
import { formatLocale } from "../../i18n/numbers";

export interface DeckOverviewProps {
  deckId: DeckId;
  api?: DeckApi | undefined;
  /** Filtered-deck and Custom Study commands (tests, gallery). */
  filteredApi?: FilteredApi | undefined;
  /**
   * Start studying the current deck: its id (this deck, or the session Custom Study built), nothing
   * when it can't be read. Default: dispatch `studyNow`.
   */
  onStudy?: ((id?: DeckId) => void) | undefined;
  /** Go back (history). Default: dispatch `goDecks`. */
  onBack?: (() => void) | undefined;
  /** Where `onBack` returns, for its label: Today, Decks (default; also with nothing to go back
   * to), or any other screen ("Back"). */
  backTo?: "today" | "decks" | "back" | undefined;
  /** Open Statistics pinned to this deck. Default: make it current, then dispatch `openStats`. */
  onOpenStats?: ((id: DeckId) => void) | undefined;
  /** Open Browse on a search. Default: make the deck current, then dispatch `openBrowse`. */
  onBrowse?: ((search: string) => void) | undefined;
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
      /** Core's study day, "YYYY-MM-DD" (Coming up's days count from it; DAY-FROM-CORE). */
      todayDate: string;
      congrats: CongratsInfo | null;
    };

const FORECAST_DAYS = 7;
/**
 * How long a deck's page stays after its visit (r1 item 5): long enough for the back-and-forth
 * of a study session, short enough that pages of decks not seen for a while don't pile up.
 */
const KEEP_PAGE_MS = 30 * 60_000;
/** The deck is gone: shown while on screen, never kept for a later visit (it may come back). */
const isMissing = (page: unknown) => page === null;
/** The page column (§2.3): the hero tile and Coming up are one group, so 12 px apart. */
const COLUMN = "mx-auto flex w-full max-w-page flex-col gap-3 px-8 py-8";

export function DeckOverview({
  deckId,
  api = defaultApi,
  filteredApi = defaultFilteredApi,
  onStudy,
  onBack,
  backTo = "decks",
  onOpenStats,
  onBrowse,
}: DeckOverviewProps) {
  const bus = useCommandBus();
  // The last page shows at once on a return visit and refreshes behind it (SCREEN-DATA-WARM).
  // Opening the page writes nothing: Study, Options and Add name or select the deck themselves.
  const key = deckOverviewKey(deckId, api);
  const query = useWarmQuery(
    key,
    async () => {
      // Wave 1: the tree and the deck record do not depend on each other.
      const [tree, deck] = await Promise.all([
        api.studyDeckTree(),
        api.decksGet(deckId).catch(() => null),
      ]);
      if (tree.status === "error") throw new CommandError(tree.error);
      const hit = findDeck(tree.data, deckId);
      // An answer, not a failure: it replaces the page of a deck deleted since (never kept).
      if (!hit) return null;
      // Wave 2: the forecast, and the congrats info for this deck (CCR-22; it names the deck).
      const congratsOf = async (): Promise<CongratsInfo | null> => {
        const info = await api.studyCongratsInfo(deckId);
        return info.status === "ok" ? info.data : null;
      };
      const [graphs, congrats] = await Promise.all([
        api.statsGraphs(deckSearch(hit.fullName), 30).catch(() => null),
        isDone(hit.node) && !isEmptyDeck(hit.node) ? congratsOf() : null,
      ]);
      return {
        node: hit.node,
        fullName: hit.fullName,
        deck: deck?.status === "ok" ? deck.data : null,
        upcoming: graphs?.status === "ok" ? comingUp(graphs.data.futureDue, FORECAST_DAYS) : null,
        todayDate: graphs?.status === "ok" ? graphs.data.todayDate : "",
        congrats,
      };
    },
    { gcTime: KEEP_PAGE_MS, forget: isMissing },
  );
  // A failed refresh keeps the page it has: the error view is only for a page with nothing.
  const load: Load =
    query.data === null
      ? { state: "error", error: { kind: "NotFound", message: STRINGS.error.notFound } }
      : query.data !== undefined
        ? { state: "ok", ...query.data }
        : query.error
          ? { state: "error", error: query.error.appError }
          : { state: "loading" };
  const { refetch, client } = query;
  const reload = useCallback(async () => {
    await refetch();
  }, [refetch]);
  /** After an op here: this page, and the other screens' kept answers, refresh (r1 item 7). */
  const settle = (changes: OpChanges) => settleOp(client, changes, key);

  const showSkeleton = useDelayedFlag(load.state === "loading");
  // The screen change waits for this (within its hold) before showing the screen (AW-MOTION).
  useScreenReady(load.state !== "loading");
  const [customOpen, setCustomOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [descriptionOpen, setDescriptionOpen] = useState(false);

  const dispatch = useCallback((a: MenuAction) => bus.dispatch(a, "program"), [bus]);

  const startStudy = useCallback(
    (id?: DeckId) => {
      requestStudyScope("currentDeck");
      if (onStudy) onStudy(id);
      else dispatch("studyNow");
    },
    [onStudy, dispatch],
  );

  const study = useCallback(async () => {
    const r = await api.decksSetCurrent(deckId);
    if (r.status === "error") {
      toast.show({ title: STRINGS.studyFailed, kind: "error" });
      return;
    }
    startStudy(deckId);
  }, [api, deckId, startStudy]);

  const current = async (action: MenuAction) => {
    const r = await api.decksSetCurrent(deckId);
    if (r.status === "ok") dispatch(action);
    else toast.show({ title: STRINGS.error.title, kind: "error" });
  };

  /** Browse on this deck: core writes the search, so any name is right in it. */
  const browse = async () => {
    if (!onBrowse) return current("openBrowse");
    if (load.state !== "ok") return;
    const r = await api.searchBuild([{ deck: load.fullName }], "and").catch(() => null);
    if (r?.status === "ok") onBrowse(r.data);
    else toast.show({ title: STRINGS.error.title, kind: "error" });
  };

  /** After a toast's Undo: shows the deck as it is now, and why when core refused. */
  const undone = (u: Awaited<ReturnType<DeckApi["collectionUndo"]>>) => {
    if (u.status === "ok") return settle(u.data.changes);
    showUndoRefused(u.error);
    return reload();
  };

  const unbury = async () => {
    const r = await api.schedulerUnburyDeck(deckId, "all");
    if (r.status === "error") {
      toast.show({ title: STRINGS.done.unburyFailed, kind: "error" });
      return;
    }
    toastOp(r.data, STRINGS.done.unburied(r.data.output), {
      label: STRINGS.done.undo,
      onUndo: (step) => {
        void api.collectionUndo(null, step).then(undone);
      },
    });
    await settle(r.data.changes);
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
    await settle(r.data.changes);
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
    toastOp(r.data, FILTERED.actions.emptied, {
      label: FILTERED.actions.undo,
      onUndo: (step) => {
        void filteredApi.collectionUndo(null, step).then(undone);
      },
    });
    await settle(r.data.changes);
  };

  /** Renames the deck's own name, keeping its parent (as the Decks page's inline rename). */
  const rename = async (leaf: string): Promise<boolean> => {
    if (load.state !== "ok") return false;
    const r = await api.decksRename(deckId, renamedFullName(load.fullName, leaf, load.node.name));
    if (r.status === "error") return false;
    await settle(r.data.changes);
    return true;
  };

  const emptyDeck = load.state === "ok" && !load.node.filtered && isEmptyDeck(load.node);
  const done = load.state === "ok" && !emptyDeck && isDone(load.node);
  const okId = load.state === "ok";

  const addCards = useCallback(() => {
    addCardsTo(api, deckId, STRINGS.empty.addFailed);
  }, [api, deckId]);
  // While this page is on show, loaded or not, a plain Add (⌘N, the toolbar, the menu) suggests its
  // deck: used for a blank note, as in the reference, where opening a deck makes it current. It writes
  // nothing. A filtered deck holds no notes of its own.
  const suggestAdd = () => {
    openAddFor(deckId, STRINGS.empty.addFailed, true);
  };
  // Deck Options (O, the menu, the palette) is this deck's too, not the one studied last.
  // A filtered deck's options are its own sheet, the one its Edit link opens.
  useActionHandlers(
    load.state === "ok" && load.node.filtered
      ? {
          openDeckOptions: () => {
            setEditOpen(true);
          },
        }
      : { openAdd: suggestAdd, openDeckOptions: () => openWindow("deckOptions", deckId) },
  );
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
      if (emptyDeck) addCards();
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

  const studyLabel =
    load.state === "ok"
      ? STRINGS.actions.studyFor(
          estimateOf(load.node.estimatedSecs === null ? null : load.node.estimatedSecs / 60),
        )
      : STRINGS.actions.study;

  const moreMenu =
    load.state === "ok" ? (
      <DeckMoreMenu
        name={load.node.name}
        filtered={load.node.filtered}
        onStats={() => {
          if (onOpenStats) onOpenStats(deckId);
          else void current("openStats");
        }}
        onDescription={() => {
          setDescriptionOpen(true);
        }}
        onExport={() => void current("export")}
        onRename={() => {
          setRenameOpen(true);
        }}
      />
    ) : null;

  /** Plain links beside the pill (§5.2): a chevron where they go somewhere, "…" where they ask. */
  const links =
    load.state !== "ok" ? null : load.node.filtered ? (
      <>
        <Button variant="plain" onClick={() => void rebuild()}>
          {FILTERED.actions.rebuild}
        </Button>
        <Button variant="plain" onClick={() => void empty()}>
          {FILTERED.actions.empty}
        </Button>
        <Button
          variant="plain"
          onClick={() => {
            setEditOpen(true);
          }}
        >
          {FILTERED.actions.edit}
        </Button>
        {/* The last link and ••• wrap together, so ••• never sits alone on a line. */}
        <span className="inline-flex items-center gap-x-1">
          <Button variant="plain" chevron onClick={() => void browse()}>
            {STRINGS.actions.browse}
          </Button>
          {moreMenu}
        </span>
      </>
    ) : (
      <>
        <Button
          variant="plain"
          onClick={() => {
            setCustomOpen(true);
          }}
        >
          {STRINGS.actions.customStudy}
        </Button>
        <Button variant="plain" chevron onClick={() => void current("openDeckOptions")}>
          {STRINGS.actions.options}
        </Button>
        {/* The last link and ••• wrap together, so ••• never sits alone on a line. */}
        <span className="inline-flex items-center gap-x-1">
          <Button variant="plain" chevron onClick={() => void browse()}>
            {STRINGS.actions.browse}
          </Button>
          {moreMenu}
        </span>
      </>
    );

  const backLink = (
    <Button
      variant="plain"
      size="sm"
      className="-ms-3"
      icon={<ChevronLeft className="rtl:-scale-x-100" />}
      onClick={back}
    >
      {backTo === "today"
        ? STRINGS.backToday
        : backTo === "back"
          ? STRINGS.backGeneric
          : STRINGS.back}
    </Button>
  );

  let hero;
  if (load.state === "loading") {
    // The hero's shape from the first frame (§2.5): the back link is real, the rest waits 150 ms.
    // The loading, error and loaded heroes are one element, so each carries the entrance's first
    // step from the first render: the hero rises once, as it is inserted, never again when the
    // data lands (NAV-JITTER).
    hero = (
      <Tile as="section" padding="lg" data-enter="1">
        {backLink}
        {showSkeleton && (
          <div role="status" aria-label={STRINGS.loading} className="mt-2 flex flex-col gap-4">
            <Skeleton className="h-10 w-72 max-w-full" />
            <Skeleton className="h-5 w-96 max-w-full" />
            <Skeleton className="mt-4 h-(--control-lg) w-48 rounded-full" />
          </div>
        )}
      </Tile>
    );
  } else if (load.state === "error") {
    hero = (
      <Tile as="section" padding="lg" aria-label={STRINGS.error.title} data-enter="1">
        {backLink}
        <div role="alert" className="mt-2">
          <EmptyState
            size="inline"
            title={STRINGS.error.title}
            description={errorSentence(load.error.kind)}
            action={
              <div className="flex flex-col items-center gap-3">
                <Button
                  variant="primary"
                  loading={retrying}
                  onClick={() => {
                    setRetrying(true);
                    void reload().finally(() => {
                      setRetrying(false);
                    });
                  }}
                >
                  {STRINGS.error.retry}
                </Button>
                <ErrorDetails error={load.error} />
              </div>
            }
            secondaryAction={
              <Button variant="plain" onClick={() => dispatch("goDecks")}>
                {STRINGS.done.backToDecks}
              </Button>
            }
          />
        </div>
      </Tile>
    );
  } else {
    const desc = descriptionOf(load.deck);
    const parents = load.fullName.split("::").slice(0, -1);
    let state;
    if (emptyDeck) {
      state = (
        <section aria-label={STRINGS.empty.title} className="mt-6 self-stretch">
          <EmptyState
            size="inline"
            headingLevel={2}
            title={STRINGS.empty.title}
            description={STRINGS.empty.body}
            action={
              <Button variant="primary" size="lg" onClick={addCards}>
                {STRINGS.empty.addCards}
              </Button>
            }
            secondaryAction={
              <span className="flex flex-wrap items-center justify-center gap-1">
                <Button variant="plain" onClick={() => dispatch("import")}>
                  {STRINGS.empty.import}
                </Button>
                {moreMenu}
              </span>
            }
          />
        </section>
      );
    } else if (done) {
      state = (
        <Completion
          info={load.congrats}
          filteredDeck={load.node.filtered}
          onUnbury={() => void unbury()}
          onRefresh={() => void reload()}
          links={links}
        />
      );
    } else {
      state = (
        <div className="mt-6 flex flex-wrap items-center gap-x-1 gap-y-2">
          <Button
            variant="primary"
            size="lg"
            className="me-3"
            aria-keyshortcuts="Enter"
            data-screen-intent="study"
            onClick={() => void study()}
          >
            {studyLabel}
          </Button>
          {links}
        </div>
      );
    }
    hero = (
      <Tile as="section" padding="lg" aria-labelledby="deck-title" data-enter="1">
        {backLink}
        {/* The text keeps at least 22rem; when the counts don't fit beside it they go below
            (§5.2: "When the tile is narrow the numbers go below and may wrap"). */}
        <div className="mt-2 flex flex-wrap items-start justify-between gap-x-12 gap-y-6">
          <div className="flex min-w-0 flex-[1_1_22rem] flex-col items-start gap-2">
            {/* A name is the user's own text: isolated (an Arabic name in an English UI keeps its order),
                and a word too long for the line breaks inside itself (anywhere, not break-word:
                the start-aligned column sizes to its content). */}
            <h1 id="deck-title" className="text-screen-title text-label [overflow-wrap:anywhere]">
              <bdi>{load.node.name}</bdi>
            </h1>
            {parents.length > 0 && (
              <p className="text-fine text-label-2 [overflow-wrap:anywhere]">
                {/* Each parent's name isolated; "›" is a mirrored character, so the path reads
                    the right way round in either direction. */}
                {STRINGS.fullNameParts()[0]}
                {parents.map((p, i) => (
                  <span key={i}>
                    {i > 0 && " › "}
                    <bdi>{p}</bdi>
                  </span>
                ))}
                {STRINGS.fullNameParts()[1]}
              </p>
            )}
            {desc && <DescriptionBlock {...desc} />}
          </div>
          {!emptyDeck && !done && <Counts node={load.node} />}
        </div>
        {state}
      </Tile>
    );
  }

  return (
    <div data-screen-scroller="" className={SCREEN}>
      <div className={COLUMN}>
        {hero}
        {load.state === "ok" && !emptyDeck && load.upcoming && (
          // The below-the-fold reveal (§2.5 Scroll), when drawn below the fold, on a wrapper:
          // the tile is the entrance's second step, and one element runs only one animation.
          <div ref={revealBelowFold}>
            <ComingUp counts={load.upcoming} from={load.todayDate} />
          </div>
        )}
      </div>
      <CustomStudyDialog
        open={customOpen}
        onOpenChange={setCustomOpen}
        deckId={deckId}
        api={filteredApi}
        onApplied={(built) => {
          // Core made the session deck it built the current one: study that, not this page's deck.
          if (built)
            void readCurrentDeck().then((id) => {
              startStudy(id ?? undefined);
            });
          else void reload();
        }}
      />
      {load.state === "ok" && (
        <RenameDeckDialog
          open={renameOpen}
          onOpenChange={setRenameOpen}
          name={load.node.name}
          onRename={rename}
        />
      )}
      <DescriptionSheet
        open={descriptionOpen}
        onOpenChange={(open) => {
          setDescriptionOpen(open);
          if (!open) void reload();
        }}
        deckId={deckId}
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

/**
 * The description in the prose width, at most about nine lines until "Show more": a long one
 * (imported decks often carry pages of instructions) must not push Study Now below the fold.
 */
function DescriptionBlock({ text, markdown }: { text: string; markdown: boolean }) {
  const blocks = useMemo(() => descriptionBlocks(text, markdown), [text, markdown]);
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      setLong(el.scrollHeight > el.clientHeight + 1);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <section
      aria-label={STRINGS.description.label}
      className="mt-2 flex max-w-measure flex-col items-start gap-1"
    >
      <div ref={ref} id="deck-description" className={open ? "" : "max-h-[9lh] overflow-hidden"}>
        <Description blocks={blocks} />
      </div>
      {(long || open) && (
        <Button
          variant="plain"
          size="sm"
          className="-ms-3"
          aria-expanded={open}
          aria-controls="deck-description"
          onClick={() => {
            setOpen((o) => !o);
          }}
        >
          {open ? STRINGS.description.less : STRINGS.description.more}
        </Button>
      )}
    </section>
  );
}

/** The three numbers at the tile's end side (§5.2): `display`, label colour, a data-colour dot. */
function Counts({ node }: { node: DeckTreeNodeWithCounts }) {
  const cells = [
    { label: STRINGS.counts.new, n: node.newCount, dot: "bg-count-new" },
    { label: STRINGS.counts.learning, n: node.learnCount, dot: "bg-count-learn" },
    { label: STRINGS.counts.review, n: node.reviewCount, dot: "bg-count-review" },
  ];
  return (
    <section aria-label={STRINGS.counts.label} className="shrink-0 pt-1">
      <dl className="flex flex-wrap gap-x-8 gap-y-4">
        {cells.map((c) => (
          <div key={c.label} className="flex min-w-0 flex-col gap-1">
            <dt className="flex items-center gap-1.5 text-ui text-label-2">
              <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${c.dot}`} />
              {c.label}
            </dt>
            {/* Zero is dimmed (A-Q19); the number sits above its label. */}
            <dd
              className={`-order-1 text-display tabular-nums ${c.n === 0 ? "text-label-3" : "text-label"}`}
            >
              {STRINGS.count(c.n)}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Completion({
  info,
  filteredDeck,
  onUnbury,
  onRefresh,
  links,
}: {
  info: CongratsInfo | null;
  filteredDeck: boolean;
  onUnbury: () => void;
  onRefresh: () => void;
  links: React.ReactNode;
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
    ? new Intl.DateTimeFormat(formatLocale(), { hour: "numeric", minute: "2-digit" }).format(
        nextDay,
      )
    : "";
  return (
    <section aria-label={STRINGS.done.title} className="mt-6 flex flex-col items-start gap-3">
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 animate-fade-in items-center justify-center rounded-full bg-success text-accent-fg [&_svg]:size-5"
        >
          <Check />
        </span>
        <h2 className="text-tile-title text-label">{STRINGS.done.title}</h2>
      </div>
      <p className="max-w-measure text-reading text-label-2">{STRINGS.done.body}</p>
      {view && (
        <div className="flex max-w-measure flex-col gap-1 text-ui text-label-2">
          {view.learningWait ? (
            <>
              <p>{STRINGS.done.learning(view.learningWait.cards)}</p>
              <p role="timer" className="text-lead text-label tabular-nums">
                {STRINGS.done.wait(waitOf(left))}
              </p>
            </>
          ) : (
            nextDay && <p>{STRINGS.done.nextDay(view.nextDayWhen, time)}</p>
          )}
          {view.reviewsLimited && <p>{STRINGS.done.reviewLimit}</p>}
          {view.newLimited && <p>{STRINGS.done.newLimit}</p>}
          {view.buried && <p>{STRINGS.done.buried}</p>}
          {(view.filtered || filteredDeck) && <p>{STRINGS.done.filtered}</p>}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-1 gap-y-2">
        {view?.buried && (
          <Button variant="primary" className="me-3" onClick={onUnbury}>
            {STRINGS.done.unbury}
          </Button>
        )}
        {links}
      </div>
    </section>
  );
}

/**
 * The next 7 days (§5.2): bars scaled to the largest day, each day's number above its bar and its
 * name under it; today's bar is `success`, the others a quiet fill (the numbers carry the values,
 * so colour adds nothing but "today"). Spoken as one sentence (the parts are presentational).
 */
export function ComingUp({ counts, from }: { counts: readonly number[]; from: string }) {
  const max = Math.max(1, ...counts);
  const total = counts.reduce((a, b) => a + b, 0);
  return (
    // The entrance's second step (§2.5): the whole tile, after the hero.
    <Tile
      as="section"
      aria-labelledby="deck-coming-up"
      data-enter="2"
      className="flex flex-col gap-4"
    >
      <h2 id="deck-coming-up" className="text-tile-title text-label">
        {STRINGS.comingUp.title}
      </h2>
      {total === 0 ? (
        <p className="text-reading text-label-2">{STRINGS.comingUp.none}</p>
      ) : (
        <div role="img" aria-label={STRINGS.comingUp.label(counts)} className="flex gap-2">
          {counts.map((n, i) => (
            <div
              key={i}
              title={STRINGS.comingUp.day(i, n)}
              className="flex min-w-0 flex-1 flex-col items-center gap-1.5"
            >
              <span
                className={`text-fine tabular-nums ${n === 0 ? "text-label-3" : "text-label-2"}`}
              >
                {STRINGS.count(n)}
              </span>
              <div className="flex h-20 w-full items-end border-b border-separator">
                <div
                  className={`w-full rounded-t-xs ${i === 0 ? "bg-success" : "bg-fill-1"}`}
                  style={{ height: `${String(n === 0 ? 0 : Math.max(4, (n / max) * 100))}%` }}
                />
              </div>
              <span className={`truncate text-fine ${i === 0 ? "text-label" : "text-label-2"}`}>
                {STRINGS.comingUp.weekday(i, from)}
              </span>
            </div>
          ))}
        </div>
      )}
    </Tile>
  );
}
