/**
 * Study route entry (P11.04): owns one `StudySession` over the IPC bindings and starts it.
 * The app frame mounts this for the `study` route (request to master: add the route).
 * P14.02b: the custom scheduling script (if set) runs in a sandbox owned by this screen.
 */
import { useEffect, useState } from "react";
import { useEditNoteSheet } from "../editor/useEditNoteSheet";
import { ipcStudyApi } from "./api";
import { scriptCustomizer } from "./custom-scheduling";
import { Reviewer } from "./Reviewer";
import { type StudyApi, StudySession } from "./session";

export interface StudyScreenProps {
  deckName: string;
  onExit?: () => void;
  api?: StudyApi;
}

export function StudyScreen({ deckName, onExit, api = ipcStudyApi }: StudyScreenProps) {
  const [{ session, customizer }] = useState(() => {
    const c = api.customScript
      ? scriptCustomizer(() => api.customScript?.() ?? Promise.resolve(""), deckName)
      : null;
    return {
      customizer: c,
      session: new StudySession(api, c ? { customizer: (q) => c.customize(q) } : {}),
    };
  });
  useEffect(() => {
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
  return (
    <>
      <Reviewer
        session={session}
        deckName={deckName}
        onEditNote={open}
        {...(onExit ? { onExit } : {})}
      />
      {sheet}
    </>
  );
}
