/** Backups tab: list, back up now, restore (destructive; the core keeps a copy first), show in folder. */
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { Alert } from "../../design/primitives/Dialog";
import { EmptyState } from "../../design/primitives/EmptyState";
import { FormSection } from "../../design/primitives/Field";
import { Skeleton } from "../../design/primitives/Skeleton";
import { toast } from "../../design/primitives/toast-store";
import type { BackupInfo } from "../../ipc/bindings";
import { newJobId, type ProfilesApi, type Result, type Reveal, useAsync } from "./api";
import { changedMeanwhile, isInUse, isNoCopy, isOtherProfile, restoreOutcome } from "./restore";
import { formatBytes, formatDate, STRINGS } from "./strings";

const s = STRINGS.backups;

/**
 * How often an open list is read again: automatic backups are made and thinned in the background,
 * and core sends no event for them.
 */
export const LIST_EVERY_MS = 15_000;

type Notice = { tone: "ok" | "error"; text: string } | null;

/**
 * The open profile and its backups. The name comes first: if another profile opens in between, a
 * restore still names the profile it is for, or the core refuses it.
 */
async function readBackups(
  api: ProfilesApi,
): Promise<Result<{ profile: string; backups: BackupInfo[] }>> {
  const current = await api.profilesCurrent();
  if (current.status === "error") return current;
  if (current.data === null)
    return { status: "error", error: { kind: "NotFound", message: "no profile is open" } };
  const list = await api.exportListBackups();
  return list.status === "error"
    ? list
    : { status: "ok", data: { profile: current.data, backups: list.data } };
}

export function BackupsPanel({
  api,
  reveal,
  onRestored,
}: {
  api: ProfilesApi;
  reveal: Reveal;
  /** Called after a restore replaced the collection. */
  onRestored?: (() => void) | undefined;
}) {
  const [list, reloadList, , refreshList] = useAsync(() => readBackups(api), true);
  const restoring = useRef(false);
  useEffect(() => {
    const timer = setInterval(() => {
      // A restore reads the list itself, and needs that answer.
      if (!restoring.current) void refreshList();
    }, LIST_EVERY_MS);
    return () => {
      clearInterval(timer);
    };
  }, [refreshList]);
  const [busy, setBusy] = useState(false);
  const rowIds = useId();
  const [notice, setNotice] = useState<Notice>(null);
  const [pending, setPending] = useState<{ profile: string; backup: BackupInfo } | null>(null);

  const showFolder = async (path: string) => {
    try {
      await reveal(path);
    } catch {
      setNotice({ tone: "error", text: s.showFailed });
    }
  };

  const backUpNow = async () => {
    setBusy(true);
    setNotice(null);
    const r = await api.exportBackupNow();
    setBusy(false);
    if (r.status === "error") {
      setNotice({ tone: "error", text: s.failed });
      return;
    }
    setNotice({ tone: "ok", text: r.data === null ? s.skipped : s.backedUp });
    await reloadList();
  };

  /** The command makes the safety copy itself. Whatever it refuses leaves the collection alone. */
  const restore = async ({ profile, backup }: { profile: string; backup: BackupInfo }) => {
    setNotice(null);
    restoring.current = true;
    try {
      await replaceWith(profile, backup);
    } finally {
      restoring.current = false;
    }
  };

  const replaceWith = async (profile: string, backup: BackupInfo) => {
    const id = await newJobId(api);
    const r =
      id.status === "error"
        ? id
        : restoreOutcome(await api.importColpkg(backup.path, profile, id.data));
    if (r.status === "error") {
      // The backup may be gone: an automatic one can have thinned it away meanwhile.
      const now = await refreshList();
      const gone = now.status === "ok" && !now.data.backups.some((b) => b.path === backup.path);
      const text = isNoCopy(r.error)
        ? s.safetyFailed
        : isOtherProfile(r.error)
          ? s.otherProfile
          : isInUse(r.error)
            ? s.inUse(profile)
            : gone
              ? s.gone
              : changedMeanwhile(r.error)
                ? s.changed(profile)
                : s.restoreFailed;
      setNotice({ tone: "error", text });
      return;
    }
    const { opened, rawCopyPath: copy } = r.data;
    const when = formatDate(backup.created);
    // Of a profile that doesn't open, only what happened and where the copy is.
    const repairs = opened ? s.repairs(r.data) : [];
    toast.show({
      title: opened ? s.restored : s.notOpened(profile),
      description: [
        opened ? s.restoredInto(profile, when) : s.restoredAnyway(when),
        ...repairs,
        ...(copy === null ? [] : [s.rawCopyKept]),
      ].join(" "),
      kind: opened ? "success" : "error",
      // What it says is nowhere else.
      duration: opened && copy === null && repairs.length === 0 ? undefined : Infinity,
      action: copy === null ? undefined : { label: s.show, onAction: () => void showFolder(copy) },
    });
    onRestored?.();
    await reloadList();
  };

  const first = list.state === "ok" ? list.data.backups[0] : undefined;

  return (
    <section className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 flex-1 basis-60 text-reading text-label-2">{s.intro}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="plain"
            disabled={!first}
            onClick={() => {
              if (first) void showFolder(first.path);
            }}
          >
            {s.showFolder}
          </Button>
          <Button
            variant="secondary"
            loading={busy}
            onClick={() => {
              void backUpNow();
            }}
          >
            {s.backupNow}
          </Button>
        </div>
      </div>
      {notice && (
        <p
          role={notice.tone === "error" ? "alert" : "status"}
          className={notice.tone === "error" ? "text-ui text-danger-text" : "text-ui text-label-2"}
        >
          {notice.text}
        </p>
      )}
      {list.state === "loading" || list.state === "idle" ? (
        <FormSection header={s.list}>
          <div className="flex flex-col gap-2 py-2" aria-busy="true">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        </FormSection>
      ) : list.state === "error" ? (
        <EmptyState
          size="inline"
          title={STRINGS.common.loadError}
          action={
            <Button
              onClick={() => {
                void reloadList();
              }}
            >
              {STRINGS.common.retry}
            </Button>
          }
        />
      ) : list.data.backups.length === 0 ? (
        <EmptyState size="inline" title={s.empty} description={s.emptyBody} />
      ) : (
        <FormSection header={s.list}>
          <ul aria-label={s.list} className="flex flex-col divide-y divide-separator">
            {list.data.backups.map((b, i) => {
              const when = formatDate(b.created);
              // The row's date describes its buttons; "Show in Folder" keeps its visible name.
              const whenId = `${rowIds}-${i}`;
              return (
                <li
                  key={b.path}
                  className="flex min-h-11 flex-wrap items-center justify-between gap-3 px-3 py-2"
                >
                  <span
                    id={whenId}
                    className="min-w-0 truncate text-reading text-label"
                    title={b.path}
                  >
                    {when}
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    <span className="pe-2 text-ui text-label-2 tabular-nums">
                      {formatBytes(b.sizeBytes)}
                    </span>
                    <Button
                      size="sm"
                      variant="plain"
                      aria-describedby={whenId}
                      onClick={() => {
                        void showFolder(b.path);
                      }}
                    >
                      {s.show}
                    </Button>
                    <Button
                      size="sm"
                      aria-label={s.restoreNamed(when)}
                      onClick={() => {
                        setPending({ profile: list.data.profile, backup: b });
                      }}
                    >
                      {s.restore}
                    </Button>
                  </span>
                </li>
              );
            })}
          </ul>
        </FormSection>
      )}
      {pending && (
        <Alert
          open
          destructive
          onOpenChange={(o) => {
            if (!o) setPending(null);
          }}
          title={s.restoreTitle(formatDate(pending.backup.created))}
          message={s.restoreMessage(pending.profile, formatDate(pending.backup.created))}
          confirmLabel={s.restoreConfirm}
          cancelLabel={STRINGS.common.cancel}
          onConfirm={() => restore(pending)}
        />
      )}
    </section>
  );
}
