/** Import results: four groups with counts and note previews, the backup, and next actions. */
import { CircleCheck, TriangleAlert } from "lucide-react";
import { Badge } from "../../design/primitives/Badge";
import { Button } from "../../design/primitives/Button";
import { Disclosure, DisclosureGroup } from "../../design/primitives/Disclosure";
import type { BackupInfo, ImportLog, LogNote, NoteId } from "../../ipc/bindings";
import type { FileBridge, TransferApi } from "./api";
import type { ImportOutcome } from "./ImportSheet";
import { importedNoteIds, logExtras, type ImportSummary, summarize } from "./logic";
import { Footer, useLoad } from "./shared";
import { STRINGS } from "./strings";

const S = STRINGS.import;
/** Previews shown per group; the rest is reachable through "Browse Imported". */
const MAX_PREVIEWS = 200;

type Group = keyof ImportSummary;
const GROUPS: Group[] = ["added", "updated", "duplicates", "skipped"];

function notesOf(log: ImportLog, g: Group): LogNote[] {
  switch (g) {
    case "added":
      return log.new;
    case "updated":
      return log.updated;
    case "duplicates":
      return [...log.duplicate, ...log.firstFieldMatch];
    case "skipped":
      return [
        ...log.conflicting,
        ...log.missingNotetype,
        ...log.missingDeck,
        ...log.emptyFirstField,
      ];
  }
}

export function ImportResults({
  outcome,
  api,
  files,
  onBrowse,
  onDone,
}: {
  outcome: ImportOutcome;
  api: TransferApi;
  files: FileBridge;
  onBrowse?: ((ids: NoteId[]) => void) | undefined;
  onDone?: (() => void) | undefined;
}) {
  const ids = outcome.kind === "log" ? importedNoteIds(outcome.log) : [];
  return (
    <div className="flex max-h-[70vh] min-h-0 flex-col gap-4" aria-live="polite">
      <h3 className="flex items-center gap-2 text-headline text-label">
        <CircleCheck aria-hidden="true" className="size-5 text-success-text" />
        {outcome.kind === "log" ? S.resultTitle : S.replacedTitle}
      </h3>
      {outcome.kind === "log" ? (
        <LogView log={outcome.log} />
      ) : (
        <p className="text-body text-label-2">{S.replacedBody(outcome.cards)}</p>
      )}
      <LastBackup api={api} files={files} />
      <Footer>
        {onBrowse && ids.length > 0 && (
          <Button
            onClick={() => {
              onBrowse(ids);
            }}
          >
            {S.browse}
          </Button>
        )}
        {onDone && (
          <Button variant="primary" onClick={onDone}>
            {STRINGS.common.done}
          </Button>
        )}
      </Footer>
    </div>
  );
}

function LogView({ log }: { log: ImportLog }) {
  const summary = summarize(log);
  const extras = logExtras(log);
  return (
    <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
      <p className="text-body text-label-2">{S.resultFound(log.foundNotes)}</p>
      {extras.fixedValues > 0 && (
        <p className="text-footnote text-label-2">{S.fixedValues(extras.fixedValues)}</p>
      )}
      {extras.droppedOther > 0 && (
        <p role="alert" className="flex items-start gap-2 text-footnote text-warning-text">
          <TriangleAlert aria-hidden="true" className="mt-px size-4 shrink-0" />
          {S.droppedExtra(extras.droppedOther)}
        </p>
      )}
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {GROUPS.map((g) => (
          <div key={g} className="flex flex-col rounded-md bg-fill-3 px-3 py-2">
            <dt className="text-footnote text-label-2">{S.groups[g]}</dt>
            <dd className="text-title-2 text-label tabular-nums">{summary[g].toLocaleString()}</dd>
          </div>
        ))}
      </dl>
      <DisclosureGroup>
        {GROUPS.filter((g) => summary[g] > 0).map((g) => {
          const list = notesOf(log, g);
          return (
            <Disclosure
              key={g}
              title={S.groups[g]}
              accessory={<Badge>{summary[g].toLocaleString()}</Badge>}
            >
              <p className="pb-1 text-footnote text-label-2">{S.groupHint[g]}</p>
              <ul aria-label={S.groups[g]} className="flex flex-col">
                {list.slice(0, MAX_PREVIEWS).map((n, i) => (
                  <li key={`${n.id}-${i}`} className="truncate py-0.5 text-callout text-label">
                    {n.preview || S.noPreview}
                  </li>
                ))}
              </ul>
            </Disclosure>
          );
        })}
      </DisclosureGroup>
    </div>
  );
}

function LastBackup({ api, files }: { api: TransferApi; files: FileBridge }) {
  const backups = useLoad("backups", () => api.exportListBackups());
  if (backups?.state !== "ok") return null;
  const latest = backups.data.reduce<BackupInfo | null>(
    (a, b) => (a === null || b.created > a.created ? b : a),
    null,
  );
  if (!latest) return null;
  const when = new Date(latest.created * 1000).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return (
    <div className="flex items-center justify-between gap-3 rounded-md bg-fill-3 px-3 py-2">
      <p className="text-footnote text-label-2">{S.lastBackup(when)}</p>
      <Button
        size="sm"
        variant="plain"
        onClick={() => {
          void files.reveal(latest.path);
        }}
      >
        {S.reveal}
      </Button>
    </div>
  );
}
