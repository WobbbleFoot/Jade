/**
 * Study route entry (P11.04): owns one `StudySession` over the IPC bindings and starts it.
 * The app frame mounts this for the `study` route (request to master: add the route).
 */
import { useEffect, useState } from "react";
import { ipcStudyApi } from "./api";
import { Reviewer } from "./Reviewer";
import { type StudyApi, StudySession } from "./session";

export interface StudyScreenProps {
  deckName: string;
  onExit?: () => void;
  api?: StudyApi;
}

export function StudyScreen({ deckName, onExit, api = ipcStudyApi }: StudyScreenProps) {
  const [session] = useState(() => new StudySession(api));
  useEffect(() => {
    void session.start();
  }, [session]);
  return <Reviewer session={session} deckName={deckName} {...(onExit ? { onExit } : {})} />;
}
