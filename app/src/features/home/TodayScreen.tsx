/**
 * Today (home) and the deck list (DESIGN_SYSTEM §5.1, P11.01): greeting, the summary card with
 * the study button (A-P11.01: "Study <current deck>"), the daily progress ring, a 12-week heatmap and the deck tree with its actions.
 *
 * Counts and time estimates come from the backend (`study_deck_tree`); React only displays them.
 * Navigation goes out through props (the frame wires them) or the command bus: Study dispatches
 * `studyNow` after making the deck current, Options `openDeckOptions`, Export `export`, Import
 * `import`. ⌘⇧N (`newDeck`) opens the New Deck dialog while this screen is mounted.
 */
import { Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { markStartup } from "../../app-frame/startup-marks";
import { useActionHandlers, useCommandBus } from "../../app-frame/useActionHandlers";
import { HeatmapCalendar } from "../../design/charts/HeatmapCalendar";
import { Button } from "../../design/primitives/Button";
import { Alert } from "../../design/primitives/Dialog";
import { EmptyState } from "../../design/primitives/EmptyState";
import { ProgressRing } from "../../design/primitives/Progress";
import type { TreeMove } from "../../design/primitives/Sidebar";
import { Skeleton, useDelayedFlag } from "../../design/primitives/Skeleton";
import { toast } from "../../design/primitives/toast-store";
import type {
  AppError,
  DeckId,
  DeckTreeNodeWithCounts,
  GraphsData,
  MenuAction,
} from "../../ipc/bindings";
import { defaultApi, type HomeApi } from "./api";
import { requestStudyScope } from "../study/scope";
import { DeckList } from "./DeckList";
import {
  dailyProgress,
  estimateOf,
  type DeckIndexEntry,
  heatmapDays,
  indexDecks,
  isEmptyCollection,
  parentForMove,
  renamedFullName,
  summarize,
  timeOfDay,
} from "./model";
import { NewDeckDialog } from "./NewDeckDialog";
import { STRINGS } from "./strings";

export interface TodayScreenProps {
  api?: HomeApi | undefined;
  /** Open a deck (click / Space). Default: study it (the overview arrives in P11.02). */
  onOpenDeck?: ((id: DeckId) => void) | undefined;
  /** Start studying a deck (`null` = no deck known). Default: dispatch `studyNow`. */
  onStudy?: ((id: DeckId | null) => void) | undefined;
  /** "Try a Sample Deck" (P11.17). Default: dispatch `showOnboarding`. */
  onTrySample?: (() => void) | undefined;
  /** The greeting's clock (tests, gallery). */
  now?: (() => Date) | undefined;
}

type Load =
  | { state: "loading" }
  | { state: "error"; error: AppError }
  | {
      state: "ok";
      tree: DeckTreeNodeWithCounts;
      graphs: GraphsData | null;
    };

/** Days of review history the heatmap needs (12 weeks). */
const HEATMAP_DAYS = 84;
const HEATMAP_WEEKS = 12;

// No fill of its own: the window paints the page colour and the tint behind every screen (§2.1).
export const SCREEN = "flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-y-auto";
export const COLUMN = "mx-auto flex w-full max-w-3xl flex-col gap-6 px-8 py-8";
export const CARD = "rounded-xl bg-content p-5 shadow-raised";

export function TodayScreen({
  api = defaultApi,
  onOpenDeck,
  onStudy,
  onTrySample,
  now = () => new Date(),
}: TodayScreenProps) {
  const bus = useCommandBus();
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [newDeckOpen, setNewDeckOpen] = useState(false);

  /** Loads the tree (and, best effort, today's stats for the ring and heatmap). */
  const fetchLoad = useCallback(async (): Promise<Load> => {
    try {
      const [tree, graphs] = await Promise.all([
        api.studyDeckTree(),
        api.statsGraphs("", HEATMAP_DAYS).catch(() => null),
      ]);
      return tree.status === "error"
        ? { state: "error", error: tree.error }
        : {
            state: "ok",
            tree: tree.data,
            graphs: graphs?.status === "ok" ? graphs.data : null,
          };
    } catch (e) {
      return { state: "error", error: { kind: "Internal", message: String(e) } };
    }
  }, [api]);

  const refresh = useCallback(async () => {
    setLoad(await fetchLoad());
  }, [fetchLoad]);

  useEffect(() => {
    let live = true;
    void fetchLoad().then((next) => {
      if (!live) return;
      markStartup("first-screen");
      setLoad(next);
    });
    return () => {
      live = false;
    };
  }, [fetchLoad]);

  const dispatch = (action: MenuAction) => bus.dispatch(action, "program");

  const study = async (id: DeckId | null) => {
    requestStudyScope("currentDeck");
    if (id !== null) {
      const r = await api.decksSetCurrent(id);
      if (r.status === "error") {
        toast.show({ title: STRINGS.toast.studyFailed, kind: "error" });
        return;
      }
    }
    if (onStudy) onStudy(id);
    else dispatch("studyNow");
  };

  /** A-P11.01: the whole collection; core builds the queue, each deck keeps its own limits. */
  const studyAll = () => {
    requestStudyScope("collection");
    if (onStudy) onStudy(null);
    else dispatch("studyNow");
  };

  const withCurrent = async (id: DeckId, action: MenuAction) => {
    const r = await api.decksSetCurrent(id);
    if (r.status === "ok") dispatch(action);
    else toast.show({ title: STRINGS.toast.studyFailed, kind: "error" });
  };

  const index = load.state === "ok" ? indexDecks(load.tree) : new Map<DeckId, DeckIndexEntry>();

  const [pendingDelete, setPendingDelete] = useState<DeckId | null>(null);

  const remove = async (id: DeckId) => {
    const name = index.get(id)?.node.name ?? "";
    const r = await api.decksRemove([id], "delete");
    if (r.status === "error") {
      toast.show({ title: STRINGS.toast.deleteFailed, kind: "error" });
      return;
    }
    await refresh();
    toast.undoable(STRINGS.toast.deleted(name, r.data.output), {
      label: STRINGS.toast.undo,
      onUndo: () => {
        void (async () => {
          const u = await api.collectionUndo();
          if (u.status === "error") {
            toast.show({ title: STRINGS.toast.undoFailed, kind: "error" });
            return;
          }
          await refresh();
          toast.show({ title: STRINGS.toast.restored(name), kind: "success" });
        })();
      },
    });
  };

  const rename = async (id: DeckId, leaf: string) => {
    const full = index.get(id)?.fullName;
    if (full === undefined) return;
    const r = await api.decksRename(id, renamedFullName(full, leaf));
    if (r.status === "error") toast.show({ title: STRINGS.toast.renameFailed, kind: "error" });
    await refresh();
  };

  const move = async (m: TreeMove, idx: ReadonlyMap<DeckId, DeckIndexEntry>) => {
    const parent = parentForMove(m, idx);
    if (parent === undefined) return;
    const id = Number(m.id);
    const r = await api.decksReparent([id], parent);
    if (r.status === "error") {
      toast.show({ title: STRINGS.toast.moveFailed, kind: "error" });
      return;
    }
    await refresh();
    toast.undoable(STRINGS.toast.moved(idx.get(id)?.node.name ?? ""), {
      label: STRINGS.toast.undo,
      onUndo: () => {
        void api.collectionUndo().then(refresh);
      },
    });
  };

  const create = async (name: string) => {
    const r = await api.decksAdd(name);
    if (r.status === "error") {
      toast.show({ title: STRINGS.toast.createFailed, kind: "error" });
      return false;
    }
    await refresh();
    toast.show({ title: STRINGS.toast.created(name), kind: "success" });
    return true;
  };

  useActionHandlers({
    newDeck: () => {
      setNewDeckOpen(true);
    },
  });

  const greeting = STRINGS.greeting[timeOfDay(now().getHours())];
  const showSkeleton = useDelayedFlag(load.state === "loading");

  let body;
  if (load.state === "loading") {
    body = showSkeleton ? (
      <div
        role="status"
        aria-busy="true"
        aria-label={STRINGS.loading}
        className="flex flex-col gap-6"
      >
        <Skeleton className="h-28 rounded-xl" />
        <Skeleton shape="text" lines={6} />
      </div>
    ) : null;
  } else if (load.state === "error") {
    body = (
      <div role="alert">
        <EmptyState
          size="inline"
          title={STRINGS.error.title}
          description={STRINGS.error.body}
          action={
            <Button
              onClick={() => {
                setLoad({ state: "loading" });
                void refresh();
              }}
            >
              {STRINGS.error.retry}
            </Button>
          }
        />
      </div>
    );
  } else if (isEmptyCollection(load.tree)) {
    body = (
      <div className={CARD}>
        <EmptyState
          size="inline"
          headingLevel={2}
          title={STRINGS.empty.title}
          action={
            <Button variant="primary" onClick={() => dispatch("import")}>
              {STRINGS.empty.import}
            </Button>
          }
          secondaryAction={
            <span className="flex flex-wrap justify-center gap-2">
              <Button
                icon={<Plus />}
                onClick={() => {
                  setNewDeckOpen(true);
                }}
              >
                {STRINGS.empty.newDeck}
              </Button>
              <Button
                onClick={() => {
                  if (onTrySample) onTrySample();
                  else dispatch("showOnboarding");
                }}
              >
                {STRINGS.empty.sample}
              </Button>
            </span>
          }
        />
      </div>
    );
  } else {
    const summary = summarize(load.tree);
    const progress = dailyProgress(load.graphs?.today ?? null, summary);
    const estimate = STRINGS.summary.aboutMinutes(estimateOf(summary.estimatedMinutes));
    body = (
      <>
        <section
          aria-label={STRINGS.summary.label}
          className={`${CARD} flex flex-wrap items-center gap-5`}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            {summary.done ? (
              <>
                <p className="text-title-3 text-label">{STRINGS.summary.allDone}</p>
                <p className="text-body text-label-2">{STRINGS.summary.allDoneBody}</p>
              </>
            ) : (
              <p className="text-title-3 text-label-2">
                {/* Each "count label" pair is its own bidi island, so a right-to-left sentence keeps number and label together. */}
                <bdi>
                  <strong className="font-semibold text-count-review tabular-nums">
                    {summary.reviewCount}
                  </strong>{" "}
                  {STRINGS.summary.toReview}
                </bdi>
                {summary.learnCount > 0 && (
                  <>
                    {" · "}
                    <bdi>
                      <strong className="font-semibold text-count-learn tabular-nums">
                        {summary.learnCount}
                      </strong>{" "}
                      {STRINGS.summary.learning}
                    </bdi>
                  </>
                )}
                {" · "}
                <bdi>
                  <strong className="font-semibold text-count-new tabular-nums">
                    {summary.newCount}
                  </strong>{" "}
                  {STRINGS.summary.new}
                </bdi>
                {estimate !== null && (
                  <>
                    {" · "}
                    <bdi>{estimate}</bdi>
                  </>
                )}
              </p>
            )}
          </div>
          <div className="flex items-center gap-3">
            <ProgressRing
              size="lg"
              label={STRINGS.progress.label}
              value={progress.done}
              max={progress.total}
              valueText={() => STRINGS.progress.value(progress.done, progress.total)}
            />
            <span className="text-footnote text-label-2">
              {STRINGS.progress.caption(progress.done)}
            </span>
          </div>
          {!summary.done && (
            <Button
              variant="primary"
              size="lg"
              onClick={() => {
                studyAll();
              }}
            >
              {STRINGS.summary.studyAll}
            </Button>
          )}
        </section>

        {load.graphs && (
          <HeatmapCalendar
            title={STRINGS.heatmap.title}
            unit={STRINGS.heatmap.unit}
            days={heatmapDays(load.graphs.reviews)}
            today={now()}
            weeks={HEATMAP_WEEKS}
            headingLevel={2}
          />
        )}

        <section aria-labelledby="today-decks" className="flex flex-col gap-2">
          <h2 id="today-decks" className="text-title-3 text-label">
            {STRINGS.decks.heading}
          </h2>
          <div className={`${CARD} p-1`}>
            <DeckList
              root={load.tree}
              onOpen={(id) => {
                if (onOpenDeck) onOpenDeck(id);
                else void study(id);
              }}
              onStudy={(id) => void study(id)}
              onAddCards={(id) => void withCurrent(id, "openAdd")}
              onOptions={(id) => void withCurrent(id, "openDeckOptions")}
              onExport={(id) => void withCurrent(id, "export")}
              onDelete={(id) => {
                setPendingDelete(id);
              }}
              onRename={(id, leaf) => void rename(id, leaf)}
              onMove={(m, idx) => void move(m, idx)}
              onCollapsedChange={(id, collapsed) =>
                void api.decksSetCollapsed(id, collapsed, false)
              }
            />
          </div>
        </section>
      </>
    );
  }

  return (
    <div className={SCREEN}>
      <div className={COLUMN}>
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-large-title text-label">{greeting}</h1>
          {load.state === "ok" && !isEmptyCollection(load.tree) && (
            <Button
              icon={<Plus />}
              onClick={() => {
                setNewDeckOpen(true);
              }}
            >
              {STRINGS.decks.newDeck}
            </Button>
          )}
        </header>
        {body}
      </div>
      <NewDeckDialog open={newDeckOpen} onOpenChange={setNewDeckOpen} onCreate={create} />
      <Alert
        destructive
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title={STRINGS.deleteConfirm.title(
          pendingDelete === null ? "" : (index.get(pendingDelete)?.node.name ?? ""),
        )}
        message={STRINGS.deleteConfirm.message}
        confirmLabel={STRINGS.deleteConfirm.confirm}
        cancelLabel={STRINGS.deleteConfirm.cancel}
        onConfirm={() => (pendingDelete === null ? undefined : remove(pendingDelete))}
      />
    </div>
  );
}
