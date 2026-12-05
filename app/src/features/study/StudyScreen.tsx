/**
 * Study route entry (P11.04): owns one `StudySession` over the IPC bindings and starts it.
 * The app frame mounts this for the `study` route (request to master: add the route).
 * P14.02b: the custom scheduling script (if set) runs in a sandbox owned by this screen.
 */
import { lazy, Suspense, useEffect, useState } from "react";
import { toast } from "../../design/primitives/toast-store";
import { type CardId, commands } from "../../ipc/bindings";
import { openWindow } from "../../platform/windows";
import { useAppSettings } from "../settings/AppSettings";
import type { EditNoteApi } from "../editor/EditNoteSheet";
import { useEditNoteSheet } from "../editor/useEditNoteSheet";
import { ipcStudyApi } from "./api";
import { scriptCustomizer } from "./custom-scheduling";
import { useConfigChanged } from "./custom-scheduling/live";
import type { ScriptSandbox } from "./custom-scheduling/runner";
import { Reviewer } from "./Reviewer";
import { peekStudyScope, resetStudyScope } from "./scope";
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
}

export function StudyScreen({
  deckName,
  onExit,
  onBrowse,
  api = ipcStudyApi,
  makeSandbox,
}: StudyScreenProps) {
  const [{ session, customizer, scope, reread, editApi }] = useState(() => {
    const scope = peekStudyScope();
    const scoped: StudyApi = { ...api, queuedCards: (limit) => api.queuedCards(limit, scope) };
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
    return { customizer: c, scope, session, reread, editApi };
  });
  useConfigChanged(reread);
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
  const openDeckOptions = () => {
    openWindow("deckOptions").catch(() => {
      toast.show({ title: STUDY_STRINGS.actions.windowFailed, kind: "error" });
    });
  };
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
        {...(onExit ? { onExit } : {})}
        twoButton={ui.twoButtonMode}
        showTimer={ui.showTimer}
        showCounts={ui.showRemainingCounts}
        showIntervals={ui.showIntervalLabels}
        cardWidth={ui.cardWidth}
        timeLimitMins={prefs?.timeLimitMins ?? 0}
      />
      {sheet}
      {info === null ? null : (
        <Suspense fallback={null}>
          <LazyCardInfoSheet
            open={info.open}
            cardId={info.cardId}
            {...(onBrowse ? { onBrowse } : {})}
            onNoteSaved={() => void session.refreshCurrent()}
            onOpenChange={(next) => {
              if (!next) setInfo({ cardId: info.cardId, open: false });
            }}
          />
        </Suspense>
      )}
    </>
  );
}
