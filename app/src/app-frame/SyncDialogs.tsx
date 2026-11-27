/** Sign-in sheet and full-sync choice for the toolbar's sync button. Loaded on first use. */
import { AccountSheet } from "../features/sync/AccountSheet";
import { FullSyncDialog } from "../features/sync/FullSyncDialog";
import type { SyncController } from "../features/sync/useSync";

export default function SyncDialogs({
  sync,
  signIn,
  onSignInChange,
}: {
  sync: SyncController;
  signIn: boolean;
  onSignInChange: (open: boolean) => void;
}) {
  const { state } = sync;
  return (
    <>
      <AccountSheet
        open={signIn}
        onOpenChange={onSignInChange}
        onSignIn={sync.signIn}
        onRegister={sync.register}
      />
      {state.fullReason && (
        <FullSyncDialog
          open={state.fullOpen}
          reason={state.fullReason}
          onOpenChange={(open) => {
            if (!open) sync.dismissFull();
          }}
          onChoose={sync.chooseFull}
          loadSummary={sync.loadSummary}
        />
      )}
    </>
  );
}
