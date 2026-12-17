import { useState } from "react";
import { Badge } from "../../design/primitives/Badge";
import { Button } from "../../design/primitives/Button";
import { Checkbox } from "../../design/primitives/Checkbox";
import { Alert } from "../../design/primitives/Dialog";
import { EmptyState } from "../../design/primitives/EmptyState";
import { toast } from "../../design/primitives/toast-store";
import { defaultApi, type MaintenanceApi, useAsync } from "./api";
import { emptyCardsSelection } from "./logic";
import { ErrorView, ListBox, Loading, Panel } from "./shared";
import { STRINGS } from "./strings";

const S = STRINGS.emptyCards;
/** Rows rendered at once; the summary still counts everything (worst case: thousands). */
const MAX_ROWS = 500;

export function EmptyCardsPanel({ api = defaultApi }: { api?: MaintenanceApi }) {
  const [report, reload] = useAsync(() => api.maintenanceEmptyCardsReport(), true);
  const [keepNotes, setKeepNotes] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const notes = report.state === "ok" ? report.data : [];
  const selection = emptyCardsSelection(notes, keepNotes);

  const remove = async () => {
    setBusy(true);
    const r = await api.maintenanceRemoveEmptyCards(selection);
    setBusy(false);
    if (r.status === "ok") {
      toast.show({ title: S.done(r.data.output), kind: "success" });
      void reload();
    } else {
      toast.show({ title: STRINGS.common.errorTitle, kind: "error" });
    }
  };

  const ready = report.state === "ok" && notes.length > 0;

  return (
    <Panel
      intro={S.intro}
      footer={
        ready && (
          <>
            <Checkbox label={S.keepNotes} checked={keepNotes} onCheckedChange={setKeepNotes} />
            <span className="flex-1" />
            <Button
              variant="destructive"
              disabled={selection.length === 0}
              loading={busy}
              onClick={() => {
                setConfirming(true);
              }}
            >
              {S.delete(selection.length)}
            </Button>
          </>
        )
      }
    >
      {report.state === "loading" && <Loading label={S.loading} />}
      {report.state === "error" && <ErrorView error={report.error} onRetry={() => void reload()} />}
      {report.state === "ok" && notes.length === 0 && (
        <EmptyState size="inline" title={S.noneTitle} description={S.noneBody} />
      )}
      {ready && (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <h3 className="text-reading font-semibold text-label">
            {S.summary(
              notes.reduce((n, x) => n + x.cardIds.length, 0),
              notes.length,
            )}
          </h3>
          <ListBox label={S.tab}>
            {notes.slice(0, MAX_ROWS).map((n) => (
              <li key={n.noteId} className="flex items-center gap-3 px-3 py-2 text-reading">
                <span className="flex-1 truncate text-label">{S.note(n.noteId)}</span>
                {n.willDeleteNote && !keepNotes && <Badge tone="danger">{S.deletesNote}</Badge>}
                <span className="text-fine tabular-nums text-label-2">
                  {S.cards(n.cardIds.length)}
                </span>
              </li>
            ))}
            {notes.length > MAX_ROWS && (
              <li className="px-3 py-2 text-fine text-label-2">
                {STRINGS.checkMedia.more(notes.length - MAX_ROWS)}
              </li>
            )}
          </ListBox>
        </div>
      )}
      <Alert
        open={confirming}
        onOpenChange={setConfirming}
        title={S.confirmTitle(selection.length)}
        message={S.confirmBody}
        confirmLabel={S.confirm}
        cancelLabel={STRINGS.common.cancel}
        destructive
        onConfirm={remove}
      />
    </Panel>
  );
}
