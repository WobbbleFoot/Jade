/**
 * Study route entry (P11.04): owns one `StudySession` over the IPC bindings and starts it.
 * The app frame mounts this for the `study` route (request to master: add the route).
 * P14.02b: the custom scheduling script (if set) runs in a sandbox owned by this screen.
 */
import { lazy, Suspense, useEffect, useState } from "react";
import { toast } from "../../design/primitives/toast-store";
import type { CardId } from "../../ipc/bindings";
import { openWindow } from "../../platform/windows";
import { useAppSettings } from "../settings/AppSettings";
import { useEditNoteSheet } from "../editor/useEditNoteSheet";
import { ipcStudyApi } from "./api";
import { scriptCustomizer } from "./custom-scheduling";
import { Reviewer } from "./Reviewer";
import { peekStudyScope, resetStudyScope } from "./scope";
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
}

export function StudyScreen({ deckName, onExit, onBrowse, api = ipcStudyApi }: StudyScreenProps) {
  const [{ session, customizer, scope }] = useState(() => {
    const scope = peekStudyScope();
    const scoped: StudyApi = { ...api, queuedCards: (limit) => api.queuedCards(limit, scope) };
    const c = api.customScript
      ? scriptCustomizer(() => api.customScript?.() ?? Promise.resolve(""), deckName)
      : null;
    return {
      customizer: c,
      scope,
      session: new StudySession(scoped, c ? { customizer: (q) => c.customize(q) } : {}),
    };
  });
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
