import { useState } from "react";
import { Button } from "../../design/primitives/Button";
import { Alert } from "../../design/primitives/Dialog";
import { Disclosure } from "../../design/primitives/Disclosure";
import { EmptyState } from "../../design/primitives/EmptyState";
import { toast } from "../../design/primitives/toast-store";
import type { MediaCheckOutput } from "../../ipc/bindings";
import { defaultApi, type MaintenanceApi, newJobId, useAsync } from "./api";
import { ErrorView, ListBox, Loading, Panel } from "./shared";
import { STRINGS } from "./strings";

const S = STRINGS.checkMedia;
const MAX_ROWS = 200;

export function CheckMediaPanel({ api = defaultApi }: { api?: MaintenanceApi }) {
  const [result, rerun] = useAsync(() => api.mediaCheck(newJobId()), true);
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
    void rerun();
  };
  const unwrapOp = async (
    p: Promise<{ status: "ok"; data: { output: number } } | { status: "error" }>,
  ) => {
    const r = await p;
    return r.status === "ok" ? { status: "ok" as const, data: r.data.output } : r;
  };

  const out = result.state === "ok" ? result.data : null;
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
      {result.state === "loading" && <Loading label={S.loading} />}
      {result.state === "error" && <ErrorView error={result.error} onRetry={() => void rerun()} />}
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
          <li key={f} className="truncate px-3 py-1.5 font-mono text-footnote text-label">
            {f}
          </li>
        ))}
        {files.length > MAX_ROWS && (
          <li className="px-3 py-1.5 text-footnote text-label-2">
            {S.more(files.length - MAX_ROWS)}
          </li>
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
      {out.trashCount > 0 && (
        <p className="text-footnote text-label-2">{S.trash(out.trashCount)}</p>
      )}
    </div>
  );
}
