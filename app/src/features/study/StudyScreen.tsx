/**
 * Study route entry (P11.04): owns one `StudySession` over the IPC bindings and starts it.
 * The app frame mounts this for the `study` route (request to master: add the route).
 * P14.02b: the custom scheduling script (if set) runs in a sandbox owned by this screen.
 */
import { useEffect, useState } from "react";
import { useAppSettings } from "../settings/AppSettings";
import { useEditNoteSheet } from "../editor/useEditNoteSheet";
import { ipcStudyApi } from "./api";
import { scriptCustomizer } from "./custom-scheduling";
import { Reviewer } from "./Reviewer";
import { peekStudyScope, resetStudyScope } from "./scope";
import { type StudyApi, StudySession } from "./session";
import { STUDY_STRINGS } from "./strings";

export interface StudyScreenProps {
  deckName: string;
  onExit?: () => void;
  api?: StudyApi;
}

export function StudyScreen({ deckName, onExit, api = ipcStudyApi }: StudyScreenProps) {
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
  const { open, sheet } = useEditNoteSheet({
    onSaved: () => {
      void session.refreshCurrent();
    },
  });
  // Settings › Study, as saved in the collection (this session or an earlier one).
  const { ui, prefs } = useAppSettings();
  return (
    <>
      <Reviewer
        session={session}
        deckName={scope === "collection" ? STUDY_STRINGS.allDecks : deckName}
        onEditNote={open}
        {...(onExit ? { onExit } : {})}
        twoButton={ui.twoButtonMode}
        showTimer={ui.showTimer}
        showCounts={ui.showRemainingCounts}
        showIntervals={ui.showIntervalLabels}
        cardWidth={ui.cardWidth}
        timeLimitMins={prefs?.timeLimitMins ?? 0}
      />
      {sheet}
    </>
  );
}
