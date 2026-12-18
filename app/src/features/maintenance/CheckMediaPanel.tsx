import { QueryClientContext } from "@tanstack/react-query";
import { useContext, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { Alert } from "../../design/primitives/Dialog";
import { Disclosure } from "../../design/primitives/Disclosure";
import { EmptyState } from "../../design/primitives/EmptyState";
import { toast } from "../../design/primitives/toast-store";
import type { MediaCheckOutput } from "../../ipc/bindings";
import { applyChanges } from "../../ipc/queries";
import { defaultApi, type MaintenanceApi } from "./api";
import { JobBody, useAutoStart } from "./job";
import { ListBox, Panel } from "./shared";
import { phaseMessage, STRINGS } from "./strings";
import { useJob } from "./useJob";

const S = STRINGS.checkMedia;
const MAX_ROWS = 200;

/**
 * Check Media: scans when it opens. The scan is a core job, so the live phase shows. It has no
 * Cancel: core renames badly named files first and rewrites the notes at the end, so stopping
 * halfway could leave a renamed file that its notes still point at under the old name.
 */
export function CheckMediaPanel({ api = defaultApi }: { api?: MaintenanceApi }) {
  const { job, run } = useJob<MediaCheckOutput>(api);
  // No client: a test or the gallery.
  const client = useContext(QueryClientContext);
  // The check returns an `OpOutput`. Its `op_changes` broadcast skips this window (the origin),
  // so a rewrite's changes are applied here; the panel shows the report.
  const rerun = () =>
    void run(async (id) => {
      const r = await api.mediaCheck(id);
      if (r.status !== "ok") return r;
      if (client) void applyChanges(client, r.data.changes);
      return { status: "ok" as const, data: r.data.output };
    });
  useAutoStart(true, rerun);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  /** Runs an action, toasts its outcome, then rescans. */
  const act = async (
    name: string,
    call: () => Promise<{ status: "ok"; data: number } | { status: "error" }>,
    done: (n: number) => string,
  ) => {
    setBusy(name);
    const r = await call();
    setBusy(null);
    toast.show(
      r.status === "ok"
        ? { title: done(r.data), kind: "success" }
        : { title: STRINGS.common.errorTitle, kind: "error" },
    );
    rerun();
  };
  const unwrapOp = async (
    p: Promise<{ status: "ok"; data: { output: number } } | { status: "error" }>,
  ) => {
    const r = await p;
    return r.status === "ok" ? { status: "ok" as const, data: r.data.output } : r;
  };

  const out = job.state === "ok" ? job.data : null;
  const footer = out && (
    <>
      {out.trashCount > 0 && (
        <>
          <Button
            loading={busy === "restore"}
            onClick={() => void act("restore", () => api.mediaRestoreTrash(), S.restored)}
          >
            {S.restoreTrash}
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              setConfirmEmpty(true);
            }}
          >
            {S.emptyTrash}
          </Button>
        </>
      )}
      <span className="flex-1" />
      {out.missingMediaNotes.length > 0 && (
        <Button
          loading={busy === "tag"}
          onClick={() => void act("tag", () => unwrapOp(api.mediaTagMissing(out)), S.tagged)}
        >
          {S.tagMissing}
        </Button>
      )}
      {out.unused.length > 0 && (
        <Button
          variant="primary"
          loading={busy === "trash"}
          onClick={() =>
            void act("trash", () => unwrapOp(api.mediaTrashUnused(out.unused)), S.trashed)
          }
        >
          {S.trashUnused}
        </Button>
      )}
    </>
  );

  return (
    <Panel intro={S.intro} footer={footer}>
      <JobBody
        job={job}
        auto
        phase={(label) => phaseMessage(label ?? "media.check.files")}
        onRetry={rerun}
        cancelled={{ title: S.cancelledTitle, body: S.cancelledBody }}
      />
      {out && <MediaReport out={out} />}
      <Alert
        open={confirmEmpty}
        onOpenChange={setConfirmEmpty}
        title={S.emptyTrashTitle}
        message={S.emptyTrashBody}
        confirmLabel={S.emptyTrash}
        cancelLabel={STRINGS.common.cancel}
        destructive
        onConfirm={() => act("empty", () => api.mediaEmptyTrash(), S.emptied)}
      />
    </Panel>
  );
}

function FileList({ title, files }: { title: string; files: readonly string[] }) {
  return (
    <Disclosure title={title} defaultOpen>
      <ListBox label={title}>
        {files.slice(0, MAX_ROWS).map((f) => (
          <li key={f} className="truncate px-3 py-1.5 font-mono text-reading text-label">
            {f}
          </li>
        ))}
        {files.length > MAX_ROWS && (
          <li className="px-3 py-1.5 text-fine text-label-2">{S.more(files.length - MAX_ROWS)}</li>
        )}
      </ListBox>
    </Disclosure>
  );
}

function MediaReport({ out }: { out: MediaCheckOutput }) {
  const clean = out.missing.length === 0 && out.unused.length === 0 && out.renamed.length === 0;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto" aria-live="polite">
      {clean && <EmptyState size="inline" title={S.okTitle} description={S.okBody} />}
      {out.missing.length > 0 && (
        <FileList title={S.missing(out.missing.length)} files={out.missing} />
      )}
      {out.unused.length > 0 && <FileList title={S.unused(out.unused.length)} files={out.unused} />}
      {out.renamed.length > 0 && (
        <FileList
          title={S.renamed(out.renamed.length)}
          files={out.renamed.map(([a, b]) => S.renamedRow(a, b))}
        />
      )}
      {out.trashCount > 0 && <p className="text-fine text-label-2">{S.trash(out.trashCount)}</p>}
    </div>
  );
}
