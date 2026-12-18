/**
 * Settings → Sync (P13.07): account, "Sync now", progress with Cancel, error states with a way
 * forward, and the full-sync choice. Pass a `controller` to share state with a toolbar button.
 */
import { useState } from "react";
import { Button } from "../../design/primitives/Button";
import { EmptyState } from "../../design/primitives/EmptyState";
import { ProgressBar } from "../../design/primitives/Progress";
import { toast } from "../../design/primitives/toast-store";
import { defaultApi, type SyncApi } from "./api";
import { AccountSheet } from "./AccountSheet";
import { FullSyncDialog } from "./FullSyncDialog";
import { progressValue } from "./logic";
import { phaseLabel, STRINGS } from "./strings";
import { type SyncController, useSync } from "./useSync";

const S = STRINGS.panel;

export function SyncPanel({
  api = defaultApi,
  controller,
  initialServer,
  startWithSheetOpen = false,
}: {
  api?: SyncApi;
  controller?: SyncController;
  initialServer?: string;
  startWithSheetOpen?: boolean;
}) {
  const own = useSync(api);
  const c = controller ?? own;
  const { state } = c;
  const [sheet, setSheet] = useState(startWithSheetOpen);
  const syncing = state.status === "syncing";

  const signedIn = state.account === "signedIn";
  const err = state.error
    ? STRINGS.errors[state.error === "cancelled" ? "other" : state.error]
    : null;

  const doSignOut = async () => {
    await c.signOut();
    toast.show({ title: S.signOutDone, kind: "info" });
  };

  return (
    <section className="flex w-full min-w-0 flex-col gap-4 p-5" aria-label={S.title}>
      <p className="text-reading text-label-2">{S.intro}</p>

      {state.account === "unknown" && (
        <p className="text-ui text-label-2" aria-live="polite">
          {S.checking}
        </p>
      )}

      {state.account === "signedOut" && (
        <EmptyState
          size="inline"
          title={state.error === "auth" ? STRINGS.errors.auth.title : S.signedOutTitle}
          description={state.error === "auth" ? STRINGS.errors.auth.body : S.signedOutBody}
          action={
            <Button
              variant="primary"
              onClick={() => {
                setSheet(true);
              }}
            >
              {S.signIn}
            </Button>
          }
        />
      )}

      {signedIn && (
        <div className="flex flex-col gap-3 rounded-lg border border-separator bg-content p-4">
          <div>
            <h3 className="text-reading font-semibold text-label">{S.signedInTitle}</h3>
            <p className="text-ui text-label-2 break-words">
              {state.username && state.endpoint
                ? S.signedInAs(state.username, state.endpoint)
                : S.signedInUnknown}
            </p>
          </div>

          {syncing ? (
            <div className="flex flex-col gap-2" aria-live="polite">
              <ProgressBar
                label={S.progress}
                value={
                  state.progress
                    ? progressValue(state.progress.current, state.progress.total)
                    : null
                }
                max={state.progress?.total ?? undefined}
              />
              <p className="text-ui text-label-2">
                {state.progress ? phaseLabel(state.progress.label) : STRINGS.status.syncing}
              </p>
            </div>
          ) : (
            <p className="text-ui text-label-2" aria-live="polite">
              {state.notice === "done"
                ? S.done
                : state.notice === "noChanges"
                  ? S.noChanges
                  : state.notice === "cancelled"
                    ? S.cancelled
                    : STRINGS.status[state.status]}
            </p>
          )}

          {err && (
            <div
              role="alert"
              data-error-kind={state.error}
              className="rounded-md border-s-4 border-danger-fill bg-fill-1 p-3"
            >
              <p className="text-reading font-semibold text-label">{err.title}</p>
              <p className="text-ui text-label">{err.body}</p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {syncing ? (
              <Button
                onClick={() => {
                  void c.cancel();
                }}
              >
                {S.cancel}
              </Button>
            ) : state.status === "needsFullSync" && state.fullReason ? (
              <Button variant="primary" onClick={c.reopenFull}>
                {S.choose}
              </Button>
            ) : (
              <Button variant="primary" onClick={() => void c.syncNow()}>
                {state.status === "error" ? STRINGS.errors.retry : S.syncNow}
              </Button>
            )}
            <span className="flex-1" />
            <Button disabled={syncing} onClick={() => void doSignOut()}>
              {S.signOut}
            </Button>
          </div>
        </div>
      )}

      <AccountSheet
        open={sheet}
        onOpenChange={setSheet}
        onSignIn={c.signIn}
        onRegister={c.register}
        {...(initialServer !== undefined ? { initialServer } : {})}
      />
      {state.fullReason && (
        <FullSyncDialog
          open={state.fullOpen}
          reason={state.fullReason}
          onOpenChange={(open) => {
            if (!open) c.dismissFull();
          }}
          onChoose={c.chooseFull}
          loadSummary={c.loadSummary}
        />
      )}
    </section>
  );
}
