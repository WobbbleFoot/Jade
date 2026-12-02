/**
 * What the window shows while it syncs before closing (SYNC-ON-CLOSE, DESIGN_SYSTEM §5.11).
 * Built from the modal primitives, so it fades and scales on the CSS springs (transform and
 * opacity only) and becomes a plain crossfade under Reduce Motion. It can't be dismissed: the
 * one way out is "Close now", which asks first when that would abandon a full sync.
 */
import { Button } from "../../design/primitives/Button";
import { Alert, Dialog } from "../../design/primitives/Dialog";
import { ProgressBar } from "../../design/primitives/Progress";
import type { CloseSyncView } from "./closeSync";
import { phaseLabel, STRINGS } from "./strings";

const S = STRINGS.close;

export function CloseSyncOverlay({
  phase,
  fullRunning,
  progress,
  closeNow,
  confirmAbandon,
  keepWaiting,
}: CloseSyncView) {
  const step = progress ? phaseLabel(progress.label) : null;
  return (
    <>
      <Dialog
        open={phase === "syncing"}
        dismissible={false}
        size="sm"
        title={S.title}
        description={fullRunning ? S.fullBody : S.body}
        footer={<Button onClick={closeNow}>{S.closeNow}</Button>}
      >
        <div className="flex flex-col gap-2">
          {/* The step is announced once, by the live line; the bar keeps a fixed name. */}
          <ProgressBar label={S.title} value={null} />
          <p className="text-footnote text-label-2" aria-live="polite">
            {step}
          </p>
        </div>
      </Dialog>
      <Alert
        open={phase === "confirmAbandon"}
        destructive
        title={S.confirmTitle}
        message={S.confirmBody}
        confirmLabel={S.confirmAction}
        cancelLabel={S.keepWaiting}
        onCancel={keepWaiting}
        onOpenChange={(open) => {
          if (!open) keepWaiting();
        }}
        onConfirm={confirmAbandon}
      />
    </>
  );
}
