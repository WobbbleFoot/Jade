/** The toolbar's sync button and its ⌘⇧Y action; sign-in and full-sync dialogs load on need. */
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useAppSettings } from "../features/settings/AppSettings";
import type { SyncApi } from "../features/sync/api";
import { useSyncOnClose } from "../features/sync/closeSync";
import { CloseSyncOverlay } from "../features/sync/CloseSyncOverlay";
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
  // Settings › Sync, as saved in the collection.
  const { ui, loaded } = useAppSettings();
  const sync = useSync(api, { media: ui.syncMedia });
  const [signIn, setSignIn] = useState(false);
  const { state } = sync;

  // "Sync when opening and closing": once per window, as soon as the saved settings and the
  // account are known; and before the main window closes (features/sync/closeSync.ts).
  const opened = useRef(false);
  const { syncNow } = sync;
  const syncOnOpen = loaded && ui.autoSyncOnOpenClose && state.account === "signedIn";
  useEffect(() => {
    if (!syncOnOpen || opened.current) return;
    opened.current = true;
    void syncNow();
  }, [syncOnOpen, syncNow]);
  const closing = useSyncOnClose(sync, { armed: syncOnOpen });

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
      <CloseSyncOverlay {...closing} />
    </>
  );
}
