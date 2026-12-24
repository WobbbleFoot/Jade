/**
 * Import sheet (P11.16): pick a file → detected type with its options (P08.03 .apkg, P08.05
 * .colpkg, P08.06 CSV mapping + preview) → background job with progress and cancel → results
 * (added / updated / duplicates / skipped) with "Browse Imported" and the pre-import backup.
 */
import { FileUp, ShieldCheck, TriangleAlert } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { Badge } from "../../design/primitives/Badge";
import { Button } from "../../design/primitives/Button";
import { Skeleton } from "../../design/primitives/Skeleton";
import { TILE_ON_SHEET } from "../../design/primitives/Tile";
import { cx } from "../../design/primitives/cx";
import { EmptyState } from "../../design/primitives/EmptyState";
import type {
  AppError,
  CsvMetadata,
  ImportAnkiPackageOptions,
  ImportLog,
  UpdateCondition,
} from "../../ipc/bindings";
import { collectionEpoch, useCollectionEpoch } from "../../ipc/collection-epoch";
import { interrupted } from "../maintenance/api";
import { useJob } from "../maintenance/useJob";
import {
  changedMeanwhile,
  isInUse,
  isOtherProfile,
  opensAgain,
  type Replaced,
  restoreOutcome,
} from "../profiles/restore";
import { defaultApi, type FileBridge, type Result, type TransferApi, tauriFiles } from "./api";
import { CsvOptions } from "./CsvOptions";
import { Group, SelectRow, ToggleRow } from "./controls";
import {
  baseName,
  idOutOfRange,
  isBackupFailure,
  isKindMergeConflict,
  isNotUtf8,
  isTooLarge,
  DEFAULT_APKG_OPTIONS,
  detectKind,
  type ImportKind,
  textLog,
} from "./logic";
import { ImportResults } from "./ImportResults";
import { Footer, JobProgress, Problem, StepSheet, useLoad, useStepFocus } from "./shared";
import { STRINGS } from "./strings";

const S = STRINGS.import;
const C = STRINGS.common;

export interface ImportProps {
  /** A file to start with (drag-and-drop, File → Import with a path, double-clicked file). */
  initialPath?: string | null | undefined;
  /** The name of something dropped that can't be imported (a photo, a folder): the sheet says so. */
  refused?: string | null | undefined;
  /** Whether `initialPath` can't fill the sheet: the user is choosing a file, or it has one. */
  onTaken?: ((taken: boolean) => void) | undefined;
  api?: TransferApi;
  files?: FileBridge;
  /** Opens Browse on this search (the imported notes). */
  onBrowse?: ((search: string) => void) | undefined;
  /** Closes the surrounding sheet. */
  onClose?: () => void;
}

/** What a finished import produced. */
export type ImportOutcome =
  | {
      kind: "log";
      log: ImportLog;
      /** The collection it went into (`collectionEpoch`). */ into: number;
    }
  | ({ kind: "replaced"; profile: string } & Replaced);

export function ImportSheet({
  open,
  onOpenChange,
  ...props
}: ImportProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <StepSheet open={open} onOpenChange={onOpenChange} title={S.title} size="lg">
      <ImportFlow
        {...props}
        onClose={() => {
          onOpenChange(false);
        }}
      />
    </StepSheet>
  );
}

/** The sheet's content, usable on its own (tests, gallery). */
export function ImportFlow({
  initialPath = null,
  refused = null,
  onTaken,
  api = defaultApi,
  files = tauriFiles,
  onBrowse,
  onClose,
}: ImportProps) {
  const [picked, setPath] = useState<string | null>(null);
  // A file handed over while the sheet waits for one (DEEPLINK-WIRE) fills it as a pick does.
  const path = picked ?? initialPath;
  const { job, run, cancel, reset } = useJob<ImportOutcome>(api);
  /** The profile whose collection the core was asked to replace. From then on it may have written media. */
  const [restoring, setRestoring] = useState<string | null>(null);
  useStepFocus(`${job.state} ${path ?? refused ?? ""}`);
  const kind = path ? detectKind(path) : null;
  /** A picker can outlive the sheet it was opened from: then its answer is nobody's. */
  const alive = useRef(true);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // Another profile or a restore. A running job stays, and so does a restore's result (the restore
  // is what opened the collection). Everything else goes: a finished log names notes of the closed
  // collection. The steps below are keyed on the epoch, so they read the new one's decks and types.
  const epoch = useCollectionEpoch();
  const shownEpoch = useRef(epoch);
  useLayoutEffect(() => {
    if (shownEpoch.current === epoch) return;
    shownEpoch.current = epoch;
    if (job.state === "running" || (job.state === "ok" && job.data.kind === "replaced")) return;
    reset();
    if (job.state !== "ok") return;
    // That file is done with: the sheet waits for another one.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- once per collection opened, before paint
    setPath(null);
    onTaken?.(false);
  }, [epoch, job, reset, onTaken]);
  /** Runs `send` in the collection the user pressed Import in, or not at all. */
  const start = (send: (jobId: number, into: number) => Promise<Result<ImportOutcome>>) => {
    const into = collectionEpoch();
    setRestoring(null);
    void run((jobId) =>
      collectionEpoch() === into
        ? send(jobId, into)
        : Promise.resolve(interrupted<ImportOutcome>("another collection was opened")),
    );
  };

  const choose = async () => {
    onTaken?.(true);
    let file: string | null = null;
    try {
      file = await files.pickImport(S.pickBody);
    } finally {
      if (alive.current) onTaken?.((file ?? path ?? refused) !== null);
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
        onBrowse={job.data.kind === "log" && job.data.into !== epoch ? undefined : onBrowse}
        onDone={onClose}
      />
    );
  }
  if (job.state === "error" || job.state === "cancelled") {
    const error = job.state === "error";
    return (
      <Problem
        title={error ? C.errorTitle : C.cancelledTitle}
        body={
          error
            ? errorBody(job.error, restoring)
            : restoring !== null
              ? S.restoreStopped
              : S.cancelledBody
        }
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

  if (path === null && refused === null) {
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

  if (path === null || kind === null) {
    return (
      <Problem
        title={S.pickTitle}
        body={path === null ? S.refused(refused ?? "") : S.unsupported(baseName(path))}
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
        key={epoch}
        {...common}
        onImport={(options) => {
          start(async (jobId, into) => {
            const r = await api.importApkg(path, options, jobId);
            return r.status === "ok"
              ? { status: "ok", data: { kind: "log", log: r.data.output, into } }
              : r;
          });
        }}
      />
    );
  }
  if (kind === "csv") {
    return (
      <CsvStep
        key={epoch}
        {...common}
        onImport={(meta) => {
          start(async (jobId, into) => {
            const r = await api.importCsv(path, meta, jobId);
            return r.status === "ok"
              ? {
                  status: "ok",
                  data: { kind: "log", log: textLog(r.data.output, meta.dupeResolution), into },
                }
              : r;
          });
        }}
      />
    );
  }
  return (
    <ColpkgStep
      key={epoch}
      {...common}
      onImport={(profile) => {
        start(async (jobId) => {
          setRestoring(profile);
          const r = restoreOutcome(await api.importColpkg(path, profile, jobId));
          return r.status === "ok"
            ? { status: "ok", data: { kind: "replaced", profile, ...r.data } }
            : r;
        });
      }}
    />
  );
}

/** `restoring`: this profile's collection was being replaced, which puts the media in place first. */
function errorBody(error: AppError, restoring: string | null): string {
  if (isBackupFailure(error)) return S.backupFailed;
  if (isOtherProfile(error)) return S.otherProfile;
  if (restoring !== null && isInUse(error)) return S.inUse(restoring);
  if (restoring !== null && opensAgain(error)) return S.opensAgain(restoring);
  if (restoring !== null && changedMeanwhile(error)) return S.changed(restoring);
  if (isNotUtf8(error)) return S.notUtf8;
  if (isTooLarge(error)) return S.tooLarge;
  if (isKindMergeConflict(error)) return S.kindMergeConflict;
  const object = idOutOfRange(error);
  if (object === null)
    return restoring !== null ? `${S.errorBody} ${S.restoreStopped}` : S.errorBody;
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
        // Another file starts from its own metadata, not from the last one's choices.
        key={path}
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

interface Target {
  profile: string;
  /** Which safety copy there is: a backup of an open collection, a copy of a damaged file, none. */
  state: "open" | "damaged" | "missing";
}

/**
 * The profile whose collection a package can replace: the open one, else the one that didn't open,
 * if a backup helps there. `null`: none.
 */
async function profileToReplace(api: TransferApi): Promise<Result<Target | null>> {
  const current = await api.profilesCurrent();
  if (current.status === "error") return current;
  if (current.data !== null)
    return { status: "ok", data: { profile: current.data, state: "open" } };
  const health = await api.profilesHealth();
  if (health.status === "error") return health;
  const { profile, reason } = health.data.openProblem ?? {};
  const target =
    profile !== undefined && (reason === "damaged" || reason === "missing")
      ? { profile, state: reason }
      : null;
  return { status: "ok", data: target };
}

function ColpkgStep({
  api,
  header,
  choose,
  onClose,
  onImport,
}: StepProps & { onImport: (profile: string) => void }) {
  // What is replaced is one profile's collection, so the question names it.
  const current = useLoad("profile", () => profileToReplace(api));
  const target = current?.state === "ok" ? current.data : null;
  return (
    <div className="flex flex-col gap-4">
      {header}
      {current?.state === "loading" ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <div role="alert" data-tile="" className={cx(TILE_ON_SHEET, "flex flex-col gap-1 p-4")}>
          {target === null ? (
            <p className="text-reading text-label-2">
              {current?.state === "ok" ? S.noneOpen : S.noProfile}
            </p>
          ) : (
            <>
              <p className="flex items-center gap-2 text-reading font-semibold text-label">
                <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-danger-text" />
                {S.replaceWarningTitle}
              </p>
              <p className="text-reading text-label-2">
                {S.replaceWarning[target.state](target.profile)}
              </p>
            </>
          )}
        </div>
      )}
      {/* No backup is made of a collection that didn't open. */}
      {(target === null || target.state === "open") && <BackupNotice />}
      <StepFooter
        choose={choose}
        onClose={onClose}
        primary={
          <Button
            variant="destructive"
            disabled={target === null}
            onClick={() => {
              if (target !== null) onImport(target.profile);
            }}
          >
            {S.replace}
          </Button>
        }
      />
    </div>
  );
}
