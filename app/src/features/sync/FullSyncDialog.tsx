/**
 * Full-sync choice (DESIGN_SYSTEM §5.11, SYNC_PROTOCOL §4.3). Both sides have content, so Athena
 * never picks for the user: choose a side, then confirm an explicit destructive Alert that says
 * what will be lost. Nothing is selected by default.
 */
import { useState } from "react";
import { Alert, Button, Dialog, DialogClose, Radio, RadioGroup } from "../../design/primitives";
import type { FullSyncDirection, FullSyncReason } from "../../ipc/bindings";
import { STRINGS } from "./strings";

const S = STRINGS.full;

export function FullSyncDialog({
  open,
  reason,
  onOpenChange,
  onChoose,
}: {
  open: boolean;
  reason: FullSyncReason;
  onOpenChange: (open: boolean) => void;
  onChoose: (direction: FullSyncDirection) => void | Promise<void>;
}) {
  const [choice, setChoice] = useState<FullSyncDirection | null>(null);
  const [confirming, setConfirming] = useState(false);
  const upload = choice === "upload";

  return (
    <>
      <Dialog
        open={open && !confirming}
        onOpenChange={onOpenChange}
        title={S.title}
        description={`${S.reason(reason)} ${S.intro}`}
        dismissible={false}
        footer={
          <>
            <DialogClose>
              <Button>{S.cancel}</Button>
            </DialogClose>
            <Button
              variant="primary"
              disabled={choice === null}
              onClick={() => {
                setConfirming(true);
              }}
            >
              {S.continue}
            </Button>
          </>
        }
      >
        <RadioGroup<FullSyncDirection>
          aria-label={S.group}
          value={choice ?? undefined}
          onValueChange={setChoice}
        >
          <Choice value="upload" label={S.upload} body={S.uploadBody} />
          <Choice value="download" label={S.download} body={S.downloadBody} />
        </RadioGroup>
      </Dialog>
      <Alert
        open={open && confirming}
        destructive
        title={upload ? S.confirmUploadTitle : S.confirmDownloadTitle}
        message={upload ? S.confirmUploadBody : S.confirmDownloadBody}
        confirmLabel={upload ? S.confirmUploadAction : S.confirmDownloadAction}
        cancelLabel={STRINGS.account.cancel}
        onOpenChange={(next) => {
          if (!next) setConfirming(false);
        }}
        onCancel={() => {
          setConfirming(false);
        }}
        onConfirm={async () => {
          if (choice === null) return;
          setConfirming(false);
          onOpenChange(false);
          await onChoose(choice);
        }}
      />
    </>
  );
}

function Choice({ value, label, body }: { value: FullSyncDirection; label: string; body: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-md border border-separator p-3">
      <Radio value={value} label={label} />
      <p className="pl-6 text-callout text-label-2">{body}</p>
    </div>
  );
}
