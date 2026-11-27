/** The toolbar's sync button and its ⌘⇧Y action; sign-in and full-sync dialogs load on need. */
import { lazy, Suspense, useState } from "react";
import type { SyncApi } from "../features/sync/api";
import { SyncButton, type SyncButtonState } from "../features/sync/SyncButton";
import { useSync } from "../features/sync/useSync";
import { useActionHandlers } from "./useActionHandlers";

const SyncDialogs = lazy(() => import("./SyncDialogs"));

export default function SyncMount({
  api,
  shortcut,
}: {
  api: SyncApi | undefined;
  shortcut?: string | undefined;
}) {
  const sync = useSync(...(api ? [api] : []));
  const [signIn, setSignIn] = useState(false);
  const { state } = sync;

  const run = () => {
    if (state.account === "signedOut") setSignIn(true);
    else if (state.status === "needsFullSync" && state.fullReason) sync.reopenFull();
    else if (state.status !== "syncing") void sync.syncNow();
  };
  useActionHandlers({ sync: run });

  const buttonState: SyncButtonState = state.account === "signedOut" ? "signedOut" : state.status;
  return (
    <>
      <SyncButton state={buttonState} onClick={run} {...(shortcut ? { shortcut } : {})} />
      {(signIn || state.fullReason) && (
        <Suspense fallback={null}>
          <SyncDialogs sync={sync} signIn={signIn} onSignInChange={setSignIn} />
        </Suspense>
      )}
    </>
  );
}
