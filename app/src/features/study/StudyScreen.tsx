/**
 * Study route entry (P11.04): owns one `StudySession` over the IPC bindings and starts it.
 * The app frame mounts this for the `study` route (request to master: add the route).
 * P14.02b: the custom scheduling script (if set) runs in a sandbox owned by this screen.
 */
import { QueryClientContext } from "@tanstack/react-query";
import { lazy, Suspense, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useCommandBus } from "../../app-frame/useActionHandlers";
import { toast } from "../../design/primitives/toast-store";
import { type CardId, commands, type DeckId, type QueuedCard } from "../../ipc/bindings";
import { useOpApplied } from "../../ipc/queries";
import { modalOpen } from "../../platform/bus";
import { openWindow } from "../../platform/windows";
import { useAppSettings } from "../settings/AppSettings";
import type { EditNoteApi } from "../editor/EditNoteSheet";
import { useEditNoteSheet } from "../editor/useEditNoteSheet";
import { ipcStudyApi } from "./api";
import { scriptCustomizer } from "./custom-scheduling";
import { useConfigChanged } from "./custom-scheduling/live";
import { useOnceFocused, useOnceReady } from "./useOnceFocused";
import type { ScriptSandbox } from "./custom-scheduling/runner";
import { readCurrentDeck } from "../../app-frame/current-deck";
import { loadEnd, markSession, type StudyEndApi } from "./end-data";
import { Reviewer } from "./Reviewer";
import { StudyEndLoader } from "./StudyEnd";
import { peekStudyScope, resetStudyScope, type StudyScope } from "./scope";
import { afterNextPaint } from "./paint";
import { type StudyApi, StudySession } from "./session";
import { STUDY_STRINGS } from "./strings";

// Card Info loads on first use, so the study route's chunk does not carry it.
const LazyCardInfoSheet = lazy(() => import("../card-info/CardInfoSheet"));

export interface StudyScreenProps {
  deckName: string;
  onExit?: () => void;
  /** Card Info's Browse: open Browse on a search (`cid:<id>`). Without it Card Info has no Browse. */
  onBrowse?: (search: string) => void;
  api?: StudyApi;
  /** The custom scheduling script's sandbox (tests; the app uses the hidden iframe). */
  makeSandbox?: () => ScriptSandbox;
  /** The end screen's reads (§5.3); the IPC commands by default. */
  endApi?: StudyEndApi;
  /**
   * Handed the read of the deck this session studies; it resolves to null over the whole collection
   * or once Study goes.
   */
  onStudyDeck?: ((deck: Promise<number | null>) => void) | undefined;
  /** An undo or redo made another deck current (it undid a Custom Study build): study that one. */
  onCurrentDeckChanged?: (() => void) | undefined;
  /**
   * How many times Custom Study has raised today's limits. When it goes up on the end screen the
   * session asks for cards again; mid-session the card on show stays.
   */
  limitsRaised?: number | undefined;
}

const userIsHere = () => document.hasFocus() && !modalOpen();

/** The deck a card belongs to: its original deck while a filtered deck borrows it. */
function homeDeck(queued: QueuedCard | undefined): DeckId | null {
  if (!queued) return null;
  const { originalDeckId, deckId } = queued.card;
  return originalDeckId === 0 ? deckId : originalDeckId;
}

/** `id` when it is a normal deck; null for a filtered, missing or unreadable one. */
async function normalDeck(id: DeckId | null): Promise<DeckId | null> {
  if (id === null) return null;
  const deck = await commands.decksGet(id);
  return deck.status === "ok" && deck.data?.kind.normal ? id : null;
}

export function StudyScreen({
  deckName,
  onExit,
  onBrowse,
  api = ipcStudyApi,
  makeSandbox,
  endApi = commands,
  onStudyDeck,
  onCurrentDeckChanged,
  limitsRaised = 0,
}: StudyScreenProps) {
  const [{ session, customizer, scope: firstScope, setScope, reread, editApi }] = useState(() => {
    let scope = peekStudyScope();
    const scoped: StudyApi = { ...api, queuedCards: (limit) => api.queuedCards(limit, scope) };
    const setScope = (next: StudyScope) => {
      scope = next;
    };
    // Once a read applies after cards gave up on a timed-out one, those cards run again.
    const c = api.customScript
      ? scriptCustomizer(() => api.customScript?.() ?? Promise.resolve(""), deckName, makeSandbox, {
          onLateApply: () => {
            session.recustomize();
          },
        })
      : null;
    // CUSTOM-SCRIPT-LIVE: re-read the script; a changed one applies to the shown card and later
    // ones. `refresh` answers false once disposed, so an unmount mid-refresh touches nothing.
    const reread = c
      ? () => {
          void c.refresh().then((changed) => {
            if (changed) session.recustomize();
          });
        }
      : null;
    let starts = 0;
    const session: StudySession = new StudySession(scoped, {
      // The queue refresh after an answer waits for the next card's first frames (§2.5, §5.3).
      afterNextPaint: () => afterNextPaint(),
      ...(c
        ? {
            customizer: (q) => c.customize(q),
            // Undo/Redo and retry restart the session; Undo of a script save made in this window
            // reaches it only that way. The first start loads the script on first use anyway.
            // No recustomize: start() just dropped every result and each run from here on waits
            // for this read, so a recustomize would only run the restarted cards a second time.
            // If the read passes the load timeout, the cards that gave up run again when it (or
            // a newer read) lands, changed text or not (`onLateApply`).
            onStart: () => {
              starts += 1;
              if (starts > 1) void c.refresh();
            },
          }
        : {}),
    });
    // A saved edit is a new change: it ends the collection's redo chain, so the session's too.
    // Only the save itself: the edit's Undo (the sheet's toast) calls `onSaved` as well.
    const editApi: EditNoteApi = {
      notesGet: commands.notesGet,
      notetypesGet: commands.notetypesGet,
      tagsAll: commands.tagsAll,
      collectionUndo: commands.collectionUndo,
      mediaAddFile: commands.mediaAddFile,
      notesUpdate: async (...args) => {
        const result = await commands.notesUpdate(...args);
        if (result.status === "ok") session.changed();
        return result;
      },
    };
    return { customizer: c, scope, setScope, session, reread, editApi };
  });
  const [scope, showScope] = useState(firstScope);
  useConfigChanged(reread);
  // Deck Options (its own window) or an Undo in another window: the queue is stale, and the deck's
  // options with it (another preset chosen for the deck says `studyQueues` as well). This window's
  // answers say `studyQueues` too, and its other changes restart the session themselves, except those
  // of a sheet that opens over any screen: Import, whose new cards the end screen asks for, and Empty
  // Cards and Find Duplicates, which may have deleted the card on show. So may Check Database, also
  // when it ends after its sheet was closed.
  // What can start a card waits until the user is here, with no other window in front and no sheet
  // open: no card's sound or answer time starts behind one. With a card on show, a change in another
  // window comes at once: the card stays, with its new intervals.
  const redraw = useOnceFocused(() => void session.refreshCurrent());
  const refreshOnceHere = useOnceReady(() => void session.refreshQueue(), userIsHere);
  const afterSheet = useOnceReady(() => {
    if (session.getSnapshot().phase === "done") void session.start();
    else void session.refreshQueue();
  }, userIsHere);
  useOpApplied((changes, op, own) => {
    const done = session.getSnapshot().phase === "done";
    if (own) {
      const deleted = op === "emptyCards" || op === "removeNotes";
      // Study's own Delete Note, with no sheet open, restarts the session itself.
      const repaired = op === "checkDatabase" && changes.studyQueues;
      if (repaired || (done ? deleted || op === "import" : deleted && modalOpen())) afterSheet();
      return;
    }
    // Its note may have been edited there, or its note type.
    if (changes.notes || changes.noteText || changes.notetypes) redraw();
    if (changes.deckConfig || changes.studyQueues) {
      if (done) refreshOnceHere();
      else void session.refreshQueue();
    }
  });
  // The sitting's start, asked once as Study opens (before the first queue read, never waited
  // for); Keep going keeps it, so the end screen counts the whole sitting.
  const mark = useRef<Promise<number | null>>(Promise.resolve(null));
  useEffect(() => {
    mark.current = markSession(endApi);
  }, [endApi]);
  // The deck this session studies (core's current deck, read as Study opens), none over the whole
  // collection: the frame's custom study and the end screen's link use only this. The frame is
  // handed the read itself, so a custom study asked before it lands waits for it (c3 r2).
  const [currentDeck, setCurrentDeck] = useState<number | null>(null);
  const deckRead = useRef<Promise<number | null>>(Promise.resolve(null));
  useEffect(() => {
    let live = true;
    deckRead.current = readCurrentDeck(endApi);
    void deckRead.current.then((id) => {
      if (live) setCurrentDeck(id);
    });
    return () => {
      live = false;
    };
  }, [endApi]);
  const deck = scope === "collection" ? null : currentDeck;
  useEffect(() => {
    onStudyDeck?.(scope === "collection" ? Promise.resolve(null) : deckRead.current);
  }, [onStudyDeck, scope, endApi]);
  useEffect(
    () => () => {
      onStudyDeck?.(Promise.resolve(null));
    },
    [onStudyDeck],
  );
  const followCurrentDeck = async () => {
    if (scope === "collection") return;
    const [studied, now] = await Promise.all([deckRead.current, readCurrentDeck(endApi)]);
    if (now !== null && now !== studied) onCurrentDeckChanged?.();
  };
  useEffect(() => {
    resetStudyScope();
    void session.start();
  }, [session]);
  useEffect(
    () => () => {
      customizer?.dispose();
    },
    [customizer],
  );
  const { open, sheet, noteId } = useEditNoteSheet({
    api: editApi,
    onSaved: () => {
      void session.refreshCurrent();
    },
  });
  // The reviewer registers openCardInfo and openDeckOptions on the bus, which shadows the app
  // frame's and the platform's; so this screen supplies both. Never re-dispatch openDeckOptions
  // from here: this handler is the top of its stack and would call itself.
  // Kept after it closes (`open: false`) so the sheet can play its exit and Base UI puts focus back
  // where it was; the next open replaces the card.
  const [info, setInfo] = useState<{ cardId: CardId; open: boolean } | null>(null);
  // Options is for the card's own deck. With no card on screen: the studied deck, or the last
  // answered card's when that is the whole collection or a filtered deck (it has no options).
  const openDeckOptions = () => {
    const open = async () => {
      const { current, history } = session.getSnapshot();
      const target =
        homeDeck(current?.queued) ??
        (await normalDeck(scope === "collection" ? null : await deckRead.current)) ??
        homeDeck(history.at(-1));
      if (target === null) toast.show({ title: STUDY_STRINGS.actions.optionsNeedDeck });
      else await openWindow("deckOptions", target);
    };
    open().catch(() => {
      toast.show({ title: STUDY_STRINGS.actions.windowFailed, kind: "error" });
    });
  };
  const bus = useCommandBus();
  const queryClient = useContext(QueryClientContext);
  const loadEndData = useCallback(
    () => loadEnd(endApi, mark.current, queryClient, scope),
    [endApi, queryClient, scope],
  );
  // Keep going (§5.3): what Study All studies, in place. The same session restarts over the whole
  // collection, so the customizer, the mark and the reviewer (its time-limit timer) all stay.
  const keepGoing = () => {
    setScope("collection");
    showScope("collection");
    void session.start();
  };
  // A learning card is due: study it, in the session's own scope. Once per card shown, so a
  // restart that finds no card (core's count and the queue disagree) ends on the end screen.
  const dueRestartAt = useRef(-1);
  const studyDueCard = () => {
    const seq = session.getSnapshot().shownSeq;
    if (dueRestartAt.current === seq) return false;
    dueRestartAt.current = seq;
    void session.start();
    return true;
  };
  const raisesSeen = useRef(limitsRaised);
  useEffect(() => {
    if (raisesSeen.current === limitsRaised) return;
    raisesSeen.current = limitsRaised;
    if (session.getSnapshot().phase === "done") void session.start();
  }, [session, limitsRaised]);
  // Settings › Study, as saved in the collection (this session or an earlier one).
  const { ui, prefs } = useAppSettings();
  return (
    <>
      <Reviewer
        session={session}
        deckName={scope === "collection" ? STUDY_STRINGS.allDecks : deckName}
        onEditNote={open}
        sheetOpen={noteId !== null || info?.open === true}
        onCardInfo={(cardId) => {
          setInfo({ cardId, open: true });
        }}
        onDeckOptions={openDeckOptions}
        onReverted={() => void followCurrentDeck()}
        {...(onExit ? { onExit } : {})}
        twoButton={ui.twoButtonMode}
        showTimer={ui.showTimer}
        showCounts={ui.showRemainingCounts}
        showIntervals={ui.showIntervalLabels}
        cardWidth={ui.cardWidth}
        timeLimitMins={prefs?.timeLimitMins ?? 0}
        end={
          <StudyEndLoader
            load={loadEndData}
            onKeepGoing={keepGoing}
            onBackToday={() => bus.dispatch("goToday", "program")}
            onWaitOver={studyDueCard}
            canKeepGoing={scope !== "collection"}
            onCustomStudy={deck === null ? undefined : () => bus.dispatch("customStudy", "program")}
          />
        }
      />
      {sheet}
      {info === null ? null : (
        <Suspense fallback={null}>
          <LazyCardInfoSheet
            open={info.open}
            cardId={info.cardId}
            {...(onBrowse ? { onBrowse } : {})}
            onNoteSaved={() => void session.refreshCurrent()}
            editApi={editApi}
            onOpenChange={(next) => {
              if (!next) setInfo({ cardId: info.cardId, open: false });
            }}
          />
        </Suspense>
      )}
    </>
  );
}
