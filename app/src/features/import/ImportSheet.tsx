/**
 * Import sheet (P11.16): pick a file → detected type with its options (P08.03 .apkg, P08.05
 * .colpkg, P08.06 CSV mapping + preview) → background job with progress and cancel → results
 * (added / updated / duplicates / skipped) with "Browse Imported" and the pre-import backup.
 */
import { FileUp, ShieldCheck, TriangleAlert } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Badge } from "../../design/primitives/Badge";
import { Button } from "../../design/primitives/Button";
import { Sheet } from "../../design/primitives/Dialog";
import { TILE_ON_SHEET } from "../../design/primitives/Tile";
import { cx } from "../../design/primitives/cx";
import { EmptyState } from "../../design/primitives/EmptyState";
import type {
  AppError,
  CsvMetadata,
  ImportAnkiPackageOptions,
  ImportLog,
  NoteId,
  UpdateCondition,
} from "../../ipc/bindings";
import { useJob } from "../maintenance/useJob";
import { defaultApi, type FileBridge, type TransferApi, tauriFiles } from "./api";
import { CsvOptions } from "./CsvOptions";
import { Group, SelectRow, ToggleRow } from "./controls";
import {
  baseName,
  idOutOfRange,
  isKindMergeConflict,
  DEFAULT_APKG_OPTIONS,
  detectKind,
  type ImportKind,
} from "./logic";
import { ImportResults } from "./ImportResults";
import { Footer, JobProgress, Problem, useLoad } from "./shared";
import { STRINGS } from "./strings";

const S = STRINGS.import;
const C = STRINGS.common;

export interface ImportProps {
  /** A file to start with (drag-and-drop, File → Import with a path, double-clicked file). */
  initialPath?: string | null;
  /** Whether `initialPath` can't fill the sheet: the user is choosing a file, or it has one. */
  onTaken?: (taken: boolean) => void;
  api?: TransferApi;
  files?: FileBridge;
  /** Opens the Browser on these notes. */
  onBrowse?: (noteIds: NoteId[]) => void;
  /** Closes the surrounding sheet. */
  onClose?: () => void;
  /** Called after another step replaced the one on screen, before paint. */
  onStep?: () => void;
}

/** What a finished import produced. */
export type ImportOutcome = { kind: "log"; log: ImportLog } | { kind: "replaced"; cards: number };

export function ImportSheet({
  open,
  onOpenChange,
  ...props
}: ImportProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const content = useRef<HTMLDivElement>(null);
  // Escape while an import runs would lose its result; the job's own Cancel ends it.
  const change = (next: boolean) => {
    if (next || !content.current?.querySelector("[data-job-running]")) onOpenChange(next);
  };
  return (
    <Sheet open={open} onOpenChange={change} title={S.title} size="lg">
      <div ref={content} className="contents">
        <ImportFlow
          {...props}
          onClose={() => {
            onOpenChange(false);
          }}
          // The pressed button left with its step: focus goes to the sheet, so Tab goes on inside
          // it, and a held Enter presses nothing in the new step (WCAG 2.4.3).
          onStep={() => {
            if (document.activeElement === document.body)
              content.current
                ?.closest<HTMLElement>('[role="dialog"]')
                ?.focus({ preventScroll: true });
          }}
        />
      </div>
    </Sheet>
  );
}

/** The sheet's content, usable on its own (tests, gallery). */
export function ImportFlow({
  initialPath = null,
  onTaken,
  api = defaultApi,
  files = tauriFiles,
  onBrowse,
  onClose,
  onStep,
}: ImportProps) {
  const [picked, setPath] = useState<string | null>(null);
  // A file handed over while the sheet waits for one (DEEPLINK-WIRE) fills it as a pick does.
  const path = picked ?? initialPath;
  const { job, run, cancel, reset } = useJob<ImportOutcome>(api);
  const step = `${job.state} ${path ?? ""}`;
  const shownStep = useRef(step);
  useLayoutEffect(() => {
    if (shownStep.current === step) return;
    shownStep.current = step;
    onStep?.();
  }, [step, onStep]);
  const kind = path ? detectKind(path) : null;
  /** A picker can outlive the sheet it was opened from: then its answer is nobody's. */
  const alive = useRef(true);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const choose = async () => {
    onTaken?.(true);
    let file: string | null = null;
    try {
      file = await files.pickImport(S.pickBody);
    } finally {
      if (alive.current) onTaken?.((file ?? path) !== null);
    }
    if (file && alive.current) {
      reset();
      setPath(file);
    }
  };
  const chooseButton = (primary: boolean) => (
    <Button variant={primary ? "primary" : "secondary"} onClick={() => void choose()}>
      {primary ? S.choose : S.chooseOther}
    </Button>
  );

  if (job.state === "running") {
    return (
      <JobProgress
        progress={job.progress}
        fallback={S.running}
        cancelling={job.cancelling}
        onCancel={() => void cancel()}
      />
    );
  }
  if (job.state === "ok") {
    return (
      <ImportResults
        outcome={job.data}
        api={api}
        files={files}
        onBrowse={onBrowse}
        onDone={onClose}
      />
    );
  }
  if (job.state === "error" || job.state === "cancelled") {
    const error = job.state === "error";
    return (
      <Problem
        title={error ? C.errorTitle : C.cancelledTitle}
        body={error ? errorBody(job.error) : S.cancelledBody}
        kind={error ? job.error.kind : undefined}
        actions={
          <>
            {chooseButton(false)}
            <Button variant="primary" onClick={reset}>
              {C.back}
            </Button>
          </>
        }
      />
    );
  }

  if (path === null) {
    return (
      <div className="flex flex-col gap-2">
        <EmptyState
          size="inline"
          icon={<FileUp />}
          title={S.pickTitle}
          description={S.pickBody}
          action={chooseButton(true)}
        />
        {onClose && (
          <Footer>
            <Button onClick={onClose}>{C.cancel}</Button>
          </Footer>
        )}
      </div>
    );
  }

  if (kind === null) {
    return (
      <Problem
        title={S.pickTitle}
        body={S.unsupported(baseName(path))}
        kind="InvalidInput"
        actions={
          <>
            {onClose && <Button onClick={onClose}>{C.cancel}</Button>}
            {chooseButton(true)}
          </>
        }
      />
    );
  }

  const header = <FileHeader kind={kind} path={path} />;
  const common = { path, api, onClose, choose: chooseButton(false), header };
  if (kind === "apkg") {
    return (
      <ApkgStep
        {...common}
        onImport={(options) =>
          void run(async (jobId) => {
            const r = await api.importApkg(path, options, jobId);
            return r.status === "ok"
              ? { status: "ok", data: { kind: "log", log: r.data.output } }
              : r;
          })
        }
      />
    );
  }
  if (kind === "csv") {
    return (
      <CsvStep
        {...common}
        onImport={(meta) =>
          void run(async (jobId) => {
            const r = await api.importCsv(path, meta, jobId);
            return r.status === "ok"
              ? { status: "ok", data: { kind: "log", log: r.data.output } }
              : r;
          })
        }
      />
    );
  }
  return (
    <ColpkgStep
      {...common}
      onImport={() =>
        void run(async (jobId) => {
          const r = await api.importColpkg(path, jobId);
          return r.status === "ok"
            ? { status: "ok", data: { kind: "replaced", cards: r.data } }
            : r;
        })
      }
    />
  );
}

function errorBody(error: AppError): string {
  if (isKindMergeConflict(error)) return S.kindMergeConflict;
  const object = idOutOfRange(error);
  if (object === null) return S.errorBody;
  return S.idOutOfRange(S.idObjects[object] ?? S.idObjectUnknown);
}

function FileHeader({ kind, path }: { kind: ImportKind; path: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Badge>{S.kind[kind]}</Badge>
      <span className="truncate text-reading text-label" title={path}>
        {baseName(path)}
      </span>
    </div>
  );
}

function BackupNotice() {
  return (
    <p className="flex items-start gap-2 text-fine text-label-2">
      <ShieldCheck aria-hidden="true" className="mt-px size-4 shrink-0 text-success-text" />
      {S.backupNotice}
    </p>
  );
}

interface StepProps {
  path: string;
  api: TransferApi;
  header: React.ReactNode;
  choose: React.ReactNode;
  onClose?: (() => void) | undefined;
}

function StepFooter({
  choose,
  onClose,
  primary,
}: Pick<StepProps, "choose" | "onClose"> & { primary: React.ReactNode }) {
  return (
    <Footer>
      <span className="me-auto">{choose}</span>
      {onClose && <Button onClick={onClose}>{C.cancel}</Button>}
      {primary}
    </Footer>
  );
}

const CONDITIONS: UpdateCondition[] = ["ifNewer", "always", "never"];
const conditionOptions = CONDITIONS.map((c) => ({ value: c, label: STRINGS.apkg.condition[c] }));

function ApkgStep({
  path,
  api,
  header,
  choose,
  onClose,
  onImport,
}: StepProps & { onImport: (o: ImportAnkiPackageOptions) => void }) {
  const A = STRINGS.apkg;
  const [opts, setOpts] = useState(DEFAULT_APKG_OPTIONS);
  const version = useLoad(path, () => api.importInspectPackage(path));
  const set = <K extends keyof ImportAnkiPackageOptions>(k: K, v: ImportAnkiPackageOptions[K]) => {
    setOpts((o) => ({ ...o, [k]: v }));
  };
  const legacy = version?.state === "ok" && version.data !== "latest";
  return (
    <div className="flex flex-col gap-4">
      {header}
      {legacy && (
        <p className="flex items-start gap-2 text-ui text-warning-text">
          <TriangleAlert aria-hidden="true" className="mt-px size-4 shrink-0" />
          {S.legacyPackage}
        </p>
      )}
      <Group title={A.section}>
        <ToggleRow
          label={A.withScheduling}
          hint={A.withSchedulingHint}
          checked={opts.withScheduling}
          onChange={(v) => {
            set("withScheduling", v);
          }}
        />
        <ToggleRow
          label={A.withDeckConfigs}
          checked={opts.withDeckConfigs}
          onChange={(v) => {
            set("withDeckConfigs", v);
          }}
        />
        <ToggleRow
          label={A.mergeNotetypes}
          hint={A.mergeNotetypesHint}
          checked={opts.mergeNotetypes}
          onChange={(v) => {
            set("mergeNotetypes", v);
          }}
        />
        <SelectRow
          label={A.updateNotes}
          value={opts.updateNotes}
          options={conditionOptions}
          onChange={(v) => {
            set("updateNotes", v);
          }}
        />
        <SelectRow
          label={A.updateNotetypes}
          value={opts.updateNotetypes}
          options={conditionOptions}
          onChange={(v) => {
            set("updateNotetypes", v);
          }}
        />
      </Group>
      <BackupNotice />
      <StepFooter
        choose={choose}
        onClose={onClose}
        primary={
          <Button
            variant="primary"
            onClick={() => {
              onImport(opts);
            }}
          >
            {S.start}
          </Button>
        }
      />
    </div>
  );
}

function CsvStep({
  path,
  api,
  header,
  choose,
  onClose,
  onImport,
}: StepProps & { onImport: (m: CsvMetadata) => void }) {
  return (
    <div className="flex max-h-[70vh] min-h-0 flex-col gap-4">
      {header}
      <CsvOptions
        path={path}
        api={api}
        footer={(meta) => (
          <>
            <BackupNotice />
            <StepFooter
              choose={choose}
              onClose={onClose}
              primary={
                <Button
                  variant="primary"
                  disabled={meta === null}
                  onClick={() => {
                    if (meta) onImport(meta);
                  }}
                >
                  {S.start}
                </Button>
              }
            />
          </>
        )}
      />
    </div>
  );
}

function ColpkgStep({ header, choose, onClose, onImport }: StepProps & { onImport: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      {header}
      <div role="alert" data-tile="" className={cx(TILE_ON_SHEET, "flex flex-col gap-1 p-4")}>
        <p className="flex items-center gap-2 text-reading font-semibold text-label">
          <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-danger-text" />
          {S.replaceWarningTitle}
        </p>
        <p className="text-reading text-label-2">{S.replaceWarning}</p>
      </div>
      <BackupNotice />
      <StepFooter
        choose={choose}
        onClose={onClose}
        primary={
          <Button variant="destructive" onClick={onImport}>
            {S.replace}
          </Button>
        }
      />
    </div>
  );
}
