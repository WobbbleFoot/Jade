/**
 * Full-sync choice (DESIGN_SYSTEM §5.11, SYNC_PROTOCOL §4.3). Both sides have content, so Jade
 * never picks for the user: choose a side, then confirm an explicit destructive Alert that says
 * what will be lost. Nothing is selected by default.
 */
import { useEffect, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { Alert, Dialog, DialogClose } from "../../design/primitives/Dialog";
import { Radio, RadioGroup } from "../../design/primitives/Radio";
import type { FullSyncDirection, FullSyncReason } from "../../ipc/bindings";
import type { FullSyncSummary, SideCounts } from "./api";
import { STRINGS } from "./strings";
import { formatLocale } from "../../i18n/numbers";

const S = STRINGS.full;

export function FullSyncDialog({
  open,
  reason,
  onOpenChange,
  onChoose,
  loadSummary,
}: {
  open: boolean;
  reason: FullSyncReason;
  onOpenChange: (open: boolean) => void;
  onChoose: (direction: FullSyncDirection) => void | Promise<void>;
  /** Fetches what each side holds so the user sees what would be lost; null = unavailable. */
  loadSummary?: () => Promise<FullSyncSummary | null>;
}) {
  const [summary, setSummary] = useState<FullSyncSummary | null | "loading">("loading");
  useEffect(() => {
    if (!open || !loadSummary) return;
    let live = true;
    void loadSummary().then((s) => {
      if (live) setSummary(s);
    });
    return () => {
      live = false;
    };
  }, [open, loadSummary]);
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
        {loadSummary && <SummaryTable summary={summary} />}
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

function when(ms: number): string {
  return new Date(ms).toLocaleString(formatLocale(), { dateStyle: "medium", timeStyle: "short" });
}

function counts(c: SideCounts): string {
  return S.counts(c.notes, c.cards, c.revlog);
}

/** What each side holds, so "what will be lost" is concrete. */
function SummaryTable({ summary }: { summary: FullSyncSummary | null | "loading" }) {
  if (summary === "loading") {
    return (
      <p className="mb-3 text-ui text-label-2" aria-live="polite">
        {S.loadingCompare}
      </p>
    );
  }
  if (summary === null) {
    return <p className="mb-3 text-ui text-label-2">{S.summaryFailed}</p>;
  }
  return (
    <dl aria-label={S.compare} className="mb-3 grid grid-cols-2 gap-3 text-ui">
      <div className="flex flex-col gap-0.5 rounded-md bg-fill-1 p-3">
        <dt className="text-ui font-semibold text-label">{S.thisDevice}</dt>
        <dd className="text-label">{counts(summary.local)}</dd>
        <dd className="text-ui text-label-2">
          {summary.localLastSync === null ? S.neverSynced : S.lastSync(when(summary.localLastSync))}
        </dd>
        <dd className="text-ui text-label-2">{S.changed(when(summary.localModified))}</dd>
      </div>
      <div className="flex flex-col gap-0.5 rounded-md bg-fill-1 p-3">
        <dt className="text-ui font-semibold text-label">{S.server}</dt>
        <dd className="text-label">{counts(summary.server)}</dd>
        <dd className="text-ui text-label-2">{S.changed(when(summary.serverModified))}</dd>
      </div>
    </dl>
  );
}

function Choice({ value, label, body }: { value: FullSyncDirection; label: string; body: string }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-md border border-separator p-3">
      <Radio value={value} label={label} />
      <p className="ps-6 text-ui text-label-2">{body}</p>
    </div>
  );
}
