/**
 * Export sheet (P11.16): scope (all decks / a deck / selected notes from the Browser's "Export
 * Selection"), format (.apkg / .colpkg / notes as text) with its options, the save dialog, a
 * background job with progress and cancel, and "Show in Folder" when done.
 */
import { CircleCheck, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { useDelayedFlag } from "../../design/primitives/Skeleton";
import { RadioGroup, Radio } from "../../design/primitives/Radio";
import { TILE_ON_SHEET } from "../../design/primitives/Tile";
import type {
  DeckId,
  ExportAnkiPackageOptions,
  ExportNoteCsvOptions,
  ExportScope,
  NoteId,
} from "../../ipc/bindings";
import {
  defaultApi,
  type FileBridge,
  pickExportPath,
  type Result,
  type TransferApi,
  tauriFiles,
} from "./api";
import { Group, ToggleRow } from "./controls";
import { type ExportFormat, exportFileName, formatsFor } from "./logic";
import { FileNames, Loading } from "../maintenance/shared";
import { useJob } from "../maintenance/useJob";
import { Footer, JobProgress, Problem, StepSheet, useLoad, useStepFocus } from "./shared";
import { STRINGS } from "./strings";

const E = STRINGS.export;
const C = STRINGS.common;

/** What to offer as the narrow scope next to "All decks". */
export type ExportTarget =
  | { kind: "collection" }
  | { kind: "deck"; deckId: DeckId; name: string }
  | { kind: "notes"; noteIds: NoteId[] };

export interface ExportProps {
  target?: ExportTarget | undefined;
  /** The frame's current deck (`OverlayProps.deckId`): offered when no `target` is given. */
  deckId?: DeckId | undefined;
  api?: TransferApi;
  files?: FileBridge;
  onClose?: () => void;
  /** False while the sheet closes: it stays mounted until its exit animation ends. */
  open?: boolean;
}

type ScopeChoice = "collection" | "target";
interface Done {
  path: string;
  notes: number | null;
  /** Media files a package can't carry because of their names (full export only). */
  leftOut: string[];
}

type PackageOpts = Omit<ExportAnkiPackageOptions, "scope">;
type CsvOpts = Omit<ExportNoteCsvOptions, "scope">;

const DEFAULT_PACKAGE: PackageOpts = {
  withScheduling: true,
  withDeckConfigs: true,
  withMedia: true,
  legacy: false,
};
const DEFAULT_CSV: CsvOpts = {
  withHtml: true,
  withTags: true,
  withDeck: false,
  withNotetype: false,
  withGuid: false,
};

function scopeOf(target: ExportTarget, choice: ScopeChoice): ExportScope {
  if (choice === "collection" || target.kind === "collection") return "wholeCollection";
  return target.kind === "deck" ? { deck: target.deckId } : { notes: target.noteIds };
}

export function ExportSheet({
  open,
  onOpenChange,
  ...props
}: ExportProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <StepSheet open={open} onOpenChange={onOpenChange} title={E.title} size="md">
      <ExportFlow
        {...props}
        open={open}
        onClose={() => {
          onOpenChange(false);
        }}
      />
    </StepSheet>
  );
}

/** With a `deckId` and no `target`, offers that deck (read first, for its name). */
export function ExportFlow({ target, deckId, ...props }: ExportProps) {
  if (target === undefined && deckId !== undefined)
    return <DeckExport deckId={deckId} {...props} />;
  return <ExportForm target={target} {...props} />;
}

/** A failed or empty read offers all decks; the loading line waits 150 ms, so a quick read never flashes. */
function DeckExport({ deckId, ...props }: Omit<ExportProps, "target"> & { deckId: DeckId }) {
  const api = props.api ?? defaultApi;
  const deck = useLoad(String(deckId), () => api.decksGet(deckId));
  const loading = deck?.state === "loading";
  const slow = useDelayedFlag(loading);
  if (loading) return slow ? <Loading label={E.loading} /> : null;
  const target: ExportTarget | undefined =
    deck?.state === "ok" && deck.data !== null
      ? { kind: "deck", deckId, name: deck.data.name }
      : undefined;
  return <ExportForm target={target} {...props} />;
}

function ExportForm({
  target = { kind: "collection" },
  api = defaultApi,
  files = tauriFiles,
  onClose,
  open = true,
}: ExportProps) {
  const [choice, setChoice] = useState<ScopeChoice>(
    target.kind === "collection" ? "collection" : "target",
  );
  const scope = scopeOf(target, choice);
  const formats = formatsFor(scope);
  const [wanted, setWanted] = useState<ExportFormat>("apkg");
  const format = formats.includes(wanted) ? wanted : "apkg";
  const [pkg, setPkg] = useState(DEFAULT_PACKAGE);
  const [csv, setCsv] = useState(DEFAULT_CSV);
  const { job, run: runJob, cancel, reset } = useJob<Done>(api);
  useStepFocus(job.state);
  // Text export has no job id in the contract, so it can't report progress or be cancelled.
  const [cancellable, setCancellable] = useState(true);

  const baseName =
    scope === "wholeCollection"
      ? E.defaultName
      : target.kind === "deck"
        ? target.name
        : E.scopeNotes(target.kind === "notes" ? target.noteIds.length : 0);

  // From the click on Export… until the path is settled. Closing or unmounting drops the path.
  const picking = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => picking.current?.abort(), [open]);

  const run = async () => {
    if (picking.current) return;
    const { signal } = (picking.current = new AbortController());
    setBusy(true);
    const name = exportFileName(baseName, format);
    const path = await pickExportPath(files, api, E.saveTitle, name, format, signal).finally(() => {
      picking.current = null;
      setBusy(false);
    });
    if (!path) return;
    setCancellable(format !== "csv");
    void runJob(async (jobId): Promise<Result<Done>> => {
      if (format === "colpkg") {
        const r = await api.exportColpkg(path, pkg.withMedia, pkg.legacy, jobId);
        return r.status === "ok"
          ? { status: "ok", data: { path, notes: null, leftOut: r.data } }
          : r;
      }
      const r =
        format === "apkg"
          ? await api.exportApkg(path, { ...pkg, scope }, jobId)
          : await api.exportNoteCsv(path, { ...csv, scope }, jobId);
      return r.status === "ok" ? { status: "ok", data: { path, notes: r.data, leftOut: [] } } : r;
    });
  };

  if (job.state === "running") {
    return (
      <JobProgress
        progress={job.progress}
        fallback={E.running}
        cancelling={job.cancelling}
        onCancel={cancellable ? () => void cancel() : undefined}
      />
    );
  }
  if (job.state === "error" || job.state === "cancelled") {
    const error = job.state === "error";
    return (
      <Problem
        title={error ? C.errorTitle : C.cancelledTitle}
        body={error ? E.errorBody : E.cancelledBody}
        kind={error ? job.error.kind : undefined}
        actions={
          <>
            {onClose && <Button onClick={onClose}>{C.close}</Button>}
            <Button variant="primary" onClick={reset}>
              {C.back}
            </Button>
          </>
        }
      />
    );
  }
  if (job.state === "ok") {
    const { path, notes, leftOut } = job.data;
    const complete = leftOut.length === 0;
    return (
      <div className="flex flex-col gap-4" aria-live="polite">
        <h3 className="flex items-center gap-2 text-reading font-semibold text-label">
          {complete ? (
            <CircleCheck aria-hidden="true" className="size-5 text-success-text" />
          ) : (
            <TriangleAlert aria-hidden="true" className="size-5 text-warning-text" />
          )}
          {complete ? E.doneTitle : E.doneLeftOutTitle}
        </h3>
        <div data-tile="" className={`${TILE_ON_SHEET} flex flex-col gap-1 px-4 py-3`}>
          <p className="text-reading text-label">
            {notes === null ? E.doneCollection : E.doneNotes(notes)}
          </p>
          <p className="truncate text-fine text-label-2" title={path}>
            {path}
          </p>
        </div>
        {!complete && (
          <>
            <p className="text-ui text-label">{E.leftOut(leftOut.length)}</p>
            <div className="flex max-h-48 flex-col">
              <FileNames label={E.leftOutList} files={leftOut} />
            </div>
          </>
        )}
        <Footer>
          <Button
            onClick={() => {
              void files.reveal(path);
            }}
          >
            {E.reveal}
          </Button>
          {onClose && (
            <Button variant="primary" onClick={onClose}>
              {C.done}
            </Button>
          )}
        </Footer>
      </div>
    );
  }

  const setP = (k: keyof PackageOpts) => (v: boolean) => {
    setPkg((o) => ({ ...o, [k]: v }));
  };
  const setC = (k: keyof CsvOpts) => (v: boolean) => {
    setCsv((o) => ({ ...o, [k]: v }));
  };

  return (
    <div className="flex flex-col gap-4" aria-busy={busy || undefined}>
      {target.kind !== "collection" && (
        <Group title={E.scope}>
          <RadioGroup<ScopeChoice>
            aria-label={E.scope}
            value={choice}
            onValueChange={setChoice}
            variant="grouped"
          >
            <Radio
              value="collection"
              label={<span className="text-reading">{E.scopeCollection}</span>}
            />
            <Radio
              value="target"
              label={
                <span className="text-reading">
                  {target.kind === "deck"
                    ? E.scopeDeck(target.name)
                    : E.scopeNotes(target.noteIds.length)}
                </span>
              }
            />
          </RadioGroup>
        </Group>
      )}
      <Group title={E.format}>
        <RadioGroup<ExportFormat>
          aria-label={E.format}
          value={format}
          onValueChange={setWanted}
          variant="grouped"
        >
          {formats.map((f) => (
            <Radio
              key={f}
              value={f}
              label={
                <span className="flex flex-col">
                  <span className="text-reading">{E.formats[f]}</span>
                  <span className="text-fine text-label-2">{E.formatHint[f]}</span>
                </span>
              }
            />
          ))}
        </RadioGroup>
      </Group>
      <Group title={STRINGS.apkg.section}>
        {format === "csv" ? (
          <>
            <ToggleRow label={E.withHtml} checked={csv.withHtml} onChange={setC("withHtml")} />
            <ToggleRow label={E.withTags} checked={csv.withTags} onChange={setC("withTags")} />
            <ToggleRow label={E.withDeck} checked={csv.withDeck} onChange={setC("withDeck")} />
            <ToggleRow
              label={E.withNotetype}
              checked={csv.withNotetype}
              onChange={setC("withNotetype")}
            />
            <ToggleRow label={E.withGuid} checked={csv.withGuid} onChange={setC("withGuid")} />
          </>
        ) : (
          <>
            {format === "apkg" && (
              <>
                <ToggleRow
                  label={E.withScheduling}
                  checked={pkg.withScheduling}
                  onChange={setP("withScheduling")}
                />
                <ToggleRow
                  label={E.withDeckConfigs}
                  checked={pkg.withDeckConfigs}
                  onChange={setP("withDeckConfigs")}
                />
              </>
            )}
            <ToggleRow label={E.withMedia} checked={pkg.withMedia} onChange={setP("withMedia")} />
            <ToggleRow
              label={E.legacy}
              hint={E.legacyHint}
              checked={pkg.legacy}
              onChange={setP("legacy")}
            />
          </>
        )}
      </Group>
      <Footer>
        {onClose && <Button onClick={onClose}>{C.cancel}</Button>}
        <Button variant="primary" loading={busy} onClick={() => void run()}>
          {E.start}
        </Button>
      </Footer>
    </div>
  );
}
