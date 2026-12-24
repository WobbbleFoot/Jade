/** Restoring a backup of a profile that can't be opened (DAMAGED-WAY-OUT D). */
import { type ReactNode, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { Alert, Sheet } from "../../design/primitives/Dialog";
import { FormSection } from "../../design/primitives/Field";
import { ProgressBar } from "../../design/primitives/Progress";
import { Radio, RadioGroup } from "../../design/primitives/Radio";
import { toast } from "../../design/primitives/toast-store";
import { type BackupInfo, events, type OpenProblem } from "../../ipc/bindings";
import { newJobId, type ProfilesApi } from "./api";
import { changedMeanwhile, isNoCopy, isOpenFailure, opensAgain, restoreOutcome } from "./restore";
import { formatBytes, formatDate, STRINGS } from "./strings";

const s = STRINGS.recovery;

/** The backups of the profile, one to pick; then the question; then the work. */
export function RestoreSheet({
  problem,
  api,
  reveal,
  onClose,
  onOpened,
  onStillClosed,
}: {
  problem: OpenProblem;
  api: ProfilesApi;
  /** Shows a file in the file manager. */
  reveal: (path: string) => void;
  onClose: () => void;
  onOpened: () => void;
  /**
   * The profile didn't open with the backup. It may be open all the same, with a file that another
   * program put there meanwhile: the health knows.
   */
  onStillClosed: () => void;
}) {
  const { profile, reason } = problem;
  const backups = problem.backups ?? [];
  const [picked, setPicked] = useState(backups[0]?.path ?? "");
  const [asking, setAsking] = useState(false);
  const [working, setWorking] = useState<"copying" | "restoring" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const backup = backups.find((b) => b.path === picked) ?? backups[0];
  if (!backup) return null;
  const when = formatDate(backup.created);

  const restore = async (): Promise<void> => {
    setFailure(null);
    // The core copies the damaged file first, then reports its first progress.
    setWorking(reason === "damaged" ? "copying" : "restoring");
    const id = await newJobId(api);
    const stop =
      id.status === "ok"
        ? await onFirstProgress(id.data, () => {
            setWorking("restoring");
          })
        : () => undefined;
    const r =
      id.status === "ok"
        ? restoreOutcome(await api.importColpkg(backup.path, profile, id.data))
        : id;
    stop();
    const show = (copy: string | null) =>
      copy === null
        ? undefined
        : {
            label: STRINGS.backups.show,
            onAction: () => {
              reveal(copy);
            },
          };
    if (r.status === "ok" && r.data.opened) {
      const copy = r.data.rawCopyPath;
      // The question promised a copy of a damaged file, and none of a missing one.
      const asPromised = (copy !== null) === (reason === "damaged");
      const news = STRINGS.backups.repairs(r.data);
      if (!asPromised) news.push(copy === null ? s.noFileToCopy : STRINGS.backups.rawCopyKept);
      toast.show({
        title: STRINGS.backups.restored,
        kind: "success",
        // What it says is nowhere else.
        ...(news.length > 0 && { description: news.join(" "), duration: Infinity }),
        ...(!asPromised && { action: show(copy) }),
      });
      onOpened();
      return;
    }
    if (r.status === "error" && opensAgain(r.error)) {
      toast.show({ title: s.opensAgain(profile), kind: "info", duration: Infinity });
      onOpened();
      return;
    }
    setWorking(null);
    const changed = r.status === "error" && changedMeanwhile(r.error);
    if (changed)
      toast.show({ title: STRINGS.backups.changed(profile), kind: "info", duration: Infinity });
    // The file was replaced all the same, and what it was before is only in the copy.
    if (r.status === "ok") {
      const copy = r.data.rawCopyPath;
      const kept = reason === "damaged" ? s.copyKept : STRINGS.backups.rawCopyKept;
      toast.show({
        title: STRINGS.backups.notOpened(profile),
        description: [
          STRINGS.backups.restoredAnyway(when),
          ...STRINGS.backups.repairs(r.data),
          ...(copy === null ? [] : [kept]),
        ].join(" "),
        kind: "error",
        duration: Infinity,
        action: show(copy),
      });
    }
    if (r.status === "ok" || changed || isOpenFailure(r.error)) {
      onStillClosed();
      return;
    }
    setFailure(isNoCopy(r.error) ? s.copyFailed : s.restoreFailed(backups.length > 1));
  };

  return (
    <Sheet
      open
      title={s.restoreTitle}
      onOpenChange={(open) => {
        if (!open && working === null) onClose();
      }}
      footer={
        <>
          <Button disabled={working !== null} onClick={onClose}>
            {STRINGS.common.cancel}
          </Button>
          <Button
            variant="primary"
            disabled={working !== null}
            onClick={() => {
              setAsking(true);
            }}
          >
            {STRINGS.backups.restore}
          </Button>
        </>
      }
    >
      <div className="max-h-[50dvh] min-h-0 overflow-y-auto">
        <FormSection header={STRINGS.backups.list}>
          <RadioGroup
            variant="grouped"
            aria-label={STRINGS.backups.list}
            value={backup.path}
            onValueChange={setPicked}
            disabled={working !== null}
          >
            {backups.map((b) => (
              <Radio key={b.path} value={b.path} label={<BackupRow backup={b} />} />
            ))}
          </RadioGroup>
        </FormSection>
      </div>
      {working !== null && (
        <div className="flex flex-col gap-2">
          <p role="status" className="text-ui text-label-2">
            {s.working[working]}
          </p>
          <ProgressBar label={s.working[working]} value={null} />
        </div>
      )}
      {failure !== null && (
        <p role="alert" className="text-ui text-danger-text">
          {failure}
        </p>
      )}
      <Alert
        open={asking}
        onOpenChange={setAsking}
        destructive
        title={STRINGS.backups.restoreTitle(when)}
        message={
          reason === "damaged" ? s.confirmDamaged(profile, when) : s.confirmMissing(profile, when)
        }
        confirmLabel={s.confirm}
        cancelLabel={STRINGS.common.cancel}
        onConfirm={() => {
          void restore();
        }}
      />
    </Sheet>
  );
}

/** As in Profiles › Backups: the date, then the size. */
function BackupRow({ backup }: { backup: BackupInfo }): ReactNode {
  return (
    <span className="flex flex-wrap items-baseline gap-x-3" title={backup.path}>
      <span className="text-reading text-label">{formatDate(backup.created)}</span>
      <span className="text-ui text-label-2 tabular-nums">{formatBytes(backup.sizeBytes)}</span>
    </span>
  );
}

/** Calls `then` once job `id` reports; returns the way to stop listening. */
async function onFirstProgress(id: number, then: () => void): Promise<() => void> {
  try {
    return await events.progress.listen(({ payload }) => {
      if (payload.jobId === id) then();
    });
  } catch {
    // Not in Tauri (a plain browser): the text just doesn't change.
    return () => undefined;
  }
}
