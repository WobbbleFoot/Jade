/** Import results: four groups with counts and note previews, the backup, and next actions. */
import { CircleCheck, TriangleAlert } from "lucide-react";
import { Badge } from "../../design/primitives/Badge";
import { Button } from "../../design/primitives/Button";
import { Disclosure, DisclosureGroup } from "../../design/primitives/Disclosure";
import { TILE_ON_SHEET } from "../../design/primitives/Tile";
import { cx } from "../../design/primitives/cx";
import type { BackupInfo, ImportLog, LogNote } from "../../ipc/bindings";
import type { FileBridge, TransferApi } from "./api";
import type { Repairs as RepairCounts } from "../profiles/restore";
import type { ImportOutcome } from "./ImportSheet";
import { importedSearch, logExtras, type ImportSummary, summarize } from "./logic";
import { Footer, useLoad } from "./shared";
import { STRINGS } from "./strings";
import { formatLocale } from "../../i18n/numbers";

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
  onBrowse?: ((search: string) => void) | undefined;
  onDone?: (() => void) | undefined;
}) {
  const imported = outcome.kind === "log" ? importedSearch(outcome.log) : null;
  return (
    <div className="flex max-h-[70vh] min-h-0 flex-col gap-4" aria-live="polite">
      <h3 className="flex items-center gap-2 text-reading font-semibold text-label">
        {outcome.kind === "log" || outcome.opened ? (
          <CircleCheck aria-hidden="true" className="size-5 text-success-text" />
        ) : (
          <TriangleAlert aria-hidden="true" className="size-5 text-warning-text" />
        )}
        {outcome.kind === "log" ? S.resultTitle : S.replacedTitle}
      </h3>
      {outcome.kind === "log" ? (
        <LogView log={outcome.log} />
      ) : (
        <>
          <p className="text-reading text-label-2">
            {outcome.opened
              ? S.replacedBody(outcome.profile)
              : S.replacedNotOpened(outcome.profile)}
          </p>
          <Repairs {...outcome} />
        </>
      )}
      {outcome.kind === "replaced" && outcome.rawCopyPath !== null ? (
        <KeptFile text={S.rawCopyKept} path={outcome.rawCopyPath} files={files} />
      ) : (
        <ImportBackup
          path={outcome.kind === "log" ? outcome.log.backupPath : undefined}
          api={api}
          files={files}
        />
      )}
      <Footer>
        {onBrowse && imported !== null && (
          <Button
            onClick={() => {
              onBrowse(imported);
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

/** What was changed in the file's data, so that nothing changes silently (A-P08.02, A-P08.04). */
function Repairs({ fixedValues, droppedOther }: RepairCounts) {
  return (
    <>
      {fixedValues > 0 && <p className="text-fine text-label-2">{S.fixedValues(fixedValues)}</p>}
      {droppedOther > 0 && (
        <p role="alert" className="flex items-start gap-2 text-ui text-warning-text">
          <TriangleAlert aria-hidden="true" className="mt-px size-4 shrink-0" />
          {S.droppedExtra(droppedOther)}
        </p>
      )}
    </>
  );
}

function LogView({ log }: { log: ImportLog }) {
  const summary = summarize(log);
  const shown = GROUPS.filter((g) => summary[g] > 0);
  return (
    <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
      <p className="text-reading text-label-2">{S.resultFound(log.foundNotes)}</p>
      <Repairs {...logExtras(log)} />
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {GROUPS.map((g) => (
          <div key={g} data-tile="" className={cx(TILE_ON_SHEET, "flex flex-col px-4 py-3")}>
            <dt className="text-ui text-label-2">{S.groups[g]}</dt>
            <dd className="text-tile-title text-label tabular-nums">
              {summary[g].toLocaleString(formatLocale())}
            </dd>
          </div>
        ))}
      </dl>
      {shown.length > 0 && (
        // The groups' lists: one tile, the disclosures between its hairlines.
        <div data-tile="" className={cx(TILE_ON_SHEET, "px-4 py-1")}>
          <DisclosureGroup>
            {shown.map((g) => {
              const list = notesOf(log, g);
              return (
                <Disclosure
                  key={g}
                  title={S.groups[g]}
                  accessory={<Badge>{summary[g].toLocaleString(formatLocale())}</Badge>}
                >
                  <p className="pb-1 text-fine text-label-2">{S.groupHint[g]}</p>
                  <ul aria-label={S.groups[g]} className="flex flex-col">
                    {list.slice(0, MAX_PREVIEWS).map((n, i) => (
                      <li key={`${n.id}-${i}`} className="truncate py-0.5 text-reading text-label">
                        {n.preview || S.noPreview}
                      </li>
                    ))}
                  </ul>
                </Disclosure>
              );
            })}
          </DisclosureGroup>
        </div>
      )}
    </div>
  );
}

/**
 * The backup made before this import. `path` names it, and no other backup is ever shown in its
 * place; a replaced collection reports none (`undefined`), and its backup is the newest one.
 */
function ImportBackup({
  path,
  api,
  files,
}: {
  path: string | null | undefined;
  api: TransferApi;
  files: FileBridge;
}) {
  const backups = useLoad("backups", () => api.exportListBackups());
  if (backups?.state !== "ok") return null;
  const newest = () =>
    backups.data.reduce<BackupInfo | null>(
      (a, b) => (a === null || b.created > a.created ? b : a),
      null,
    );
  const backup = path === undefined ? newest() : backups.data.find((b) => b.path === path);
  if (!backup) return null;
  const when = new Date(backup.created * 1000).toLocaleString(formatLocale(), {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return <KeptFile text={S.lastBackup(when)} path={backup.path} files={files} />;
}

function KeptFile({ text, path, files }: { text: string; path: string; files: FileBridge }) {
  return (
    <div
      data-tile=""
      className={cx(TILE_ON_SHEET, "flex items-center justify-between gap-3 px-4 py-2")}
    >
      <p className="text-ui text-label-2">{text}</p>
      <Button
        size="sm"
        variant="plain"
        onClick={() => {
          void files.reveal(path);
        }}
      >
        {S.reveal}
      </Button>
    </div>
  );
}
