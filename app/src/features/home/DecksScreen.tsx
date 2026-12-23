/**
 * The Decks page (DESIGN_SYSTEM §5.1a, AW-REF-a): the whole deck tree, for finding and managing.
 * It opens with its title and one sentence with the totals, then the deck list in one tile: the
 * shared `DeckList` (keyboard model, disclosure, inline rename, drag into another deck, delete
 * with undo, the context menu), with labelled count columns.
 *
 * Moved from Today (owner, 2026-11-30: "Due decks, max eight"): Today shows only the decks with
 * cards due; everything else is managed here. Counts come from core (`study_deck_tree`).
 */
import { Plus } from "lucide-react";
import { lazy, Suspense, useCallback, useState } from "react";
import { useActionHandlers, useCommandBus } from "../../app-frame/useActionHandlers";
import { Button } from "../../design/primitives/Button";
import { Alert } from "../../design/primitives/Dialog";
import { EmptyState } from "../../design/primitives/EmptyState";
import type { TreeMove } from "../../design/primitives/Sidebar";
import { Skeleton, useDelayedFlag } from "../../design/primitives/Skeleton";
import { Tile } from "../../design/primitives/Tile";
import { toast } from "../../design/primitives/toast-store";
import type {
  AppError,
  DeckId,
  DeckTreeNodeWithCounts,
  MenuAction,
  OpChanges,
} from "../../ipc/bindings";
import { CommandError } from "../../ipc/queries";
import { toastOp } from "../../ipc/undo-offer";
import { showUndoRefused } from "../../app-frame/undo-refusal";
import { openWindow } from "../../platform/windows";
import { defaultApi, type HomeApi } from "./api";
import { decksKey, settleOp, useWarmQuery } from "./warm";
import { COUNT_COLUMN, DeckList } from "./DeckList";
import { useNewDeck, useStudyDeck } from "./deck-actions";
import {
  dueCount,
  type DeckIndexEntry,
  indexDecks,
  isEmptyCollection,
  parentForMove,
  renamedFullName,
} from "./model";
import { NewDeckDialog } from "./NewDeckDialog";
import { STRINGS } from "./strings";
import { COLUMN, SCREEN } from "./layout";
import { useScreenReady } from "../../app-frame/ScreenReady";

const ExportSheet = lazy(() =>
  import("../import/ExportSheet").then((m) => ({ default: m.ExportSheet })),
);

export interface DecksScreenProps {
  api?: HomeApi | undefined;
  /** Open a deck (click / Space). Default: study it. */
  onOpenDeck?: ((id: DeckId) => void) | undefined;
  /** Start studying a deck. Default: dispatch `studyNow`. */
  onStudy?: ((id: DeckId | null) => void) | undefined;
  /** "Try a Sample Deck" on the empty state (P11.17). Default: dispatch `showOnboarding`. */
  onTrySample?: (() => void) | undefined;
  /** Open Statistics pinned to a deck. Default: make it current, then dispatch `openStats`. */
  onOpenStats?: ((id: DeckId) => void) | undefined;
}

type Load =
  | { state: "loading" }
  | { state: "error"; error: AppError }
  | { state: "ok"; tree: DeckTreeNodeWithCounts };

export function DecksScreen({
  api = defaultApi,
  onOpenDeck,
  onStudy,
  onTrySample,
  onOpenStats,
}: DecksScreenProps) {
  const bus = useCommandBus();
  /** Try again is working: the error view stays until the answer, so nothing blinks. */
  const [retrying, setRetrying] = useState(false);

  // The last list shows at once on a return visit and refreshes behind it (SCREEN-DATA-WARM).
  const key = decksKey(api);
  const query = useWarmQuery(key, async () => {
    const tree = await api.studyDeckTree();
    if (tree.status === "error") throw new CommandError(tree.error);
    return tree.data;
  });
  // A failed refresh keeps the list it has: the error view is only for a screen with nothing.
  const load: Load =
    query.data !== undefined
      ? { state: "ok", tree: query.data }
      : query.error
        ? { state: "error", error: query.error.appError }
        : { state: "loading" };
  const { refetch, client } = query;
  const refresh = useCallback(async () => {
    await refetch();
  }, [refetch]);
  /** After an op here: this list, and the other screens' kept answers, refresh (r1 item 7). */
  const settle = (changes: OpChanges) => settleOp(client, changes, key);

  const dispatch = (action: MenuAction) => bus.dispatch(action, "program");
  const study = useStudyDeck(api, onStudy);
  const newDeck = useNewDeck(api, settle);

  const withCurrent = async (id: DeckId, action: MenuAction) => {
    const r = await api.decksSetCurrent(id);
    if (r.status === "ok") dispatch(action);
    else toast.show({ title: STRINGS.toast.studyFailed, kind: "error" });
  };

  const addCards = (id: DeckId) => {
    openWindow("add", id).catch(() => {
      toast.show({ title: STRINGS.toast.addFailed, kind: "error" });
    });
  };

  const index = load.state === "ok" ? indexDecks(load.tree) : new Map<DeckId, DeckIndexEntry>();
  const [pendingDelete, setPendingDelete] = useState<DeckId | null>(null);
  /** The row whose Export… is open. Hosted here: the bus carries no deck id to the frame's sheet. */
  const [exporting, setExporting] = useState<DeckId | null>(null);
  // While it is open, the frame's Export (menu, shortcut) would stack a second sheet: swallow it.
  useActionHandlers(exporting === null ? {} : { export: () => undefined });

  const remove = async (id: DeckId) => {
    const name = index.get(id)?.node.name ?? "";
    const r = await api.decksRemove([id], "delete");
    if (r.status === "error") {
      toast.show({ title: STRINGS.toast.deleteFailed, kind: "error" });
      return;
    }
    await settle(r.data.changes);
    toastOp(r.data, STRINGS.toast.deleted(name, r.data.output), {
      label: STRINGS.toast.undo,
      onUndo: (step) => {
        void (async () => {
          const u = await api.collectionUndo(null, step);
          if (u.status === "error") {
            if (!showUndoRefused(u.error))
              toast.show({ title: STRINGS.toast.undoFailed, kind: "error" });
            return;
          }
          await settle(u.data.changes);
          toast.show({ title: STRINGS.toast.restored(name), kind: "success" });
        })();
      },
    });
  };

  const rename = async (id: DeckId, leaf: string) => {
    const full = index.get(id)?.fullName;
    if (full === undefined) return;
    const r = await api.decksRename(id, renamedFullName(full, leaf));
    if (r.status === "ok") {
      await settle(r.data.changes);
      return;
    }
    toast.show({ title: STRINGS.toast.renameFailed, kind: "error" });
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
    await settle(r.data.changes);
    toastOp(r.data, STRINGS.toast.moved(idx.get(id)?.node.name ?? ""), {
      label: STRINGS.toast.undo,
      onUndo: (step) => {
        void api.collectionUndo(null, step).then((u) => {
          if (u.status === "ok") return settle(u.data.changes);
          showUndoRefused(u.error);
          return refresh();
        });
      },
    });
  };

  useActionHandlers({
    newDeck: () => {
      newDeck.setOpen(true);
    },
  });

  const showSkeleton = useDelayedFlag(load.state === "loading");
  // The screen change waits for this (within its hold) before showing the screen (AW-MOTION).
  useScreenReady(load.state !== "loading");

  let body;
  if (load.state === "loading") {
    body = showSkeleton ? (
      <div role="status" aria-busy="true" aria-label={STRINGS.loading}>
        <Skeleton className="h-96 rounded-xl" />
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
              loading={retrying}
              onClick={() => {
                setRetrying(true);
                void refresh().finally(() => {
                  setRetrying(false);
                });
              }}
            >
              {STRINGS.error.retry}
            </Button>
          }
        />
      </div>
    );
  } else if (isEmptyCollection(load.tree)) {
    // As on Today (§5.1); New Deck stays in the header, so only Import and the sample are here.
    body = (
      <Tile padding="lg">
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
            <Button
              variant="plain"
              onClick={() => {
                if (onTrySample) onTrySample();
                else dispatch("showOnboarding");
              }}
            >
              {STRINGS.empty.sample}
            </Button>
          }
        />
      </Tile>
    );
  } else {
    body = (
      <Tile padding="none" className="flex flex-col py-2" data-enter="3">
        <div
          aria-hidden="true"
          className="flex justify-end gap-0 px-4 pb-1 text-ui font-semibold text-label-2"
        >
          <span className={COUNT_COLUMN}>{STRINGS.decks.column.new}</span>
          <span className={COUNT_COLUMN}>{STRINGS.decks.column.learning}</span>
          <span className={COUNT_COLUMN}>{STRINGS.decks.column.review}</span>
        </div>
        <DeckList
          root={load.tree}
          onOpen={(id) => {
            if (onOpenDeck) onOpenDeck(id);
            else void study.deck(id);
          }}
          onStudy={(id) => void study.deck(id)}
          onAddCards={addCards}
          onOptions={(id) => void withCurrent(id, "openDeckOptions")}
          onExport={setExporting}
          onStats={(id) => {
            if (onOpenStats) onOpenStats(id);
            else void withCurrent(id, "openStats");
          }}
          onDelete={(id) => {
            setPendingDelete(id);
          }}
          onRename={(id, leaf) => void rename(id, leaf)}
          onMove={(m, idx) => void move(m, idx)}
          onCollapsedChange={(id, collapsed) => void api.decksSetCollapsed(id, collapsed, false)}
        />
      </Tile>
    );
  }

  return (
    <div data-screen-scroller="" className={SCREEN}>
      <div className={COLUMN}>
        <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          {/* The entrance (§2.5): the title block, New Deck, the list. The header is the same
              element in every state, so it carries its marks from the first render and rises once,
              as it is inserted; a mark gained when the data lands would replay the rise on content
              already on screen (NAV-JITTER). */}
          <div data-enter="1" className="flex min-w-0 flex-col gap-2">
            <h1 className="text-screen-title text-label">{STRINGS.decks.heading}</h1>
            {/* The line is there from the first frame, so New Deck never moves when data lands. */}
            <p className="text-lead text-label-2">
              {load.state === "ok" && !isEmptyCollection(load.tree)
                ? STRINGS.decks.pageLead(load.tree.children.length, dueCount(load.tree))
                : " "}
            </p>
          </div>
          <Button
            icon={<Plus />}
            data-enter="2"
            onClick={() => {
              newDeck.setOpen(true);
            }}
          >
            {STRINGS.decks.newDeck}
          </Button>
        </header>
        {body}
      </div>
      <NewDeckDialog open={newDeck.open} onOpenChange={newDeck.setOpen} onCreate={newDeck.create} />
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
      {exporting !== null && (
        <Suspense fallback={null}>
          <ExportSheet
            open
            deckId={exporting}
            onOpenChange={(open) => {
              if (!open) setExporting(null);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
