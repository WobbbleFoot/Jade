/**
 * What the main window shows instead of the app when a profile's collection can't be opened
 * (DAMAGED-WAY-OUT D): why, and the ways on. Loaded only then, by `app-frame/RecoveryGate.tsx`.
 *
 * Which ways on depends on the reason: a backup is offered only when the collection file is
 * damaged or missing. In every other case the collection may be fine, and replacing it would lose
 * what isn't in the backup. Nothing is replaced from the first press: Restore Backup… opens the
 * list, and that asks once more.
 */
import { type ReactNode, type Ref, useEffect, useRef, useState } from "react";
import { useActionHandlers } from "../../app-frame/useActionHandlers";
import { SrH1 } from "../../app-frame/SrH1";
import { STRINGS as FRAME } from "../../app-frame/strings";
import { Button } from "../../design/primitives/Button";
import { Alert, Sheet } from "../../design/primitives/Dialog";
import { EmptyState } from "../../design/primitives/EmptyState";
import { FormSection } from "../../design/primitives/Field";
import { ProgressBar } from "../../design/primitives/Progress";
import { Radio, RadioGroup } from "../../design/primitives/Radio";
import { ToastViewport } from "../../design/primitives/Toast";
import { toast } from "../../design/primitives/toast-store";
import { detectPlatform, isTauriRuntime, useOptionalAppearance } from "../../design/theme";
import { type BackupInfo, events, type OpenProblem } from "../../ipc/bindings";
import { defaultApi, defaultReveal, newJobId, type ProfilesApi, type Reveal } from "./api";
import { ProfilesPanel } from "./ProfilesPanel";
import { changedMeanwhile, isNoCopy, isOpenFailure, opensAgain, restoreOutcome } from "./restore";
import { formatBytes, formatDate, STRINGS } from "./strings";

const s = STRINGS.recovery;

type Way = "restore" | "tryAgain" | "openAnother" | "showFolder";
const WAYS: readonly Way[] = ["restore", "tryAgain", "openAnother", "showFolder"];

/** The one primary button when there is nothing to restore, by reason. */
const PRIMARY = {
  damaged: "openAnother",
  missing: "tryAgain",
  inUse: "tryAgain",
  newer: "openAnother",
  unreadable: "tryAgain",
} as const satisfies Record<OpenProblem["reason"], Way>;

function describe({ profile, reason, backups }: OpenProblem) {
  const helps = reason === "damaged" || reason === "missing";
  const canRestore = helps && backups !== null && backups.length > 0;
  // Trying again reads the backups folder again too.
  const unreadable = helps && backups === null;
  const primary: Way = canRestore ? "restore" : unreadable ? "tryAgain" : PRIMARY[reason];
  return {
    title:
      reason === "inUse"
        ? s.inUseTitle(profile)
        : reason === "newer"
          ? s.newerTitle(profile)
          : s.title(profile),
    body:
      !helps || canRestore
        ? s.body[reason]
        : (unreadable ? s.bodyBackupsUnreadable : s.bodyNoBackups)[reason],
    canRestore,
    primary,
    others: WAYS.filter(
      (way) =>
        way !== primary &&
        (way !== "restore" || canRestore) &&
        // A newer app's file doesn't become older.
        (way !== "tryAgain" || reason !== "newer"),
    ),
  };
}

export interface RecoveryScreenProps {
  problem: OpenProblem;
  /** A profile is open now. */
  onOpened: () => void;
  api?: ProfilesApi | undefined;
  reveal?: Reveal | undefined;
  /** Whether the app runs in Tauri (default: detected); on macOS the title bar is then ours. */
  tauri?: boolean | undefined;
}

export default function RecoveryScreen({
  problem,
  onOpened,
  api = defaultApi,
  reveal = defaultReveal,
  tauri,
}: RecoveryScreenProps) {
  const [sheet, setSheet] = useState<"restore" | "profiles" | null>(null);
  const [trying, setTrying] = useState(false);
  /** What came of the last press, under the buttons. */
  const [note, setNote] = useState("");
  const primary = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    primary.current?.focus();
  }, []);
  // Another reason has other buttons, so the pressed one may be gone.
  useEffect(() => {
    if (document.activeElement === document.body) primary.current?.focus();
  }, [problem]);
  // Nor may a backup be put in place any more, if it isn't the damage or the missing file now.
  if (sheet === "restore" && !describe(problem).canRestore) setSheet(null);
  const appearance = useOptionalAppearance();
  const platform = appearance?.resolved.platform ?? detectPlatform();
  const showFile = (path: string) => {
    reveal(path).catch(() => {
      setNote(STRINGS.backups.showFailed);
    });
  };
  const openAnother = () => {
    setSheet("profiles");
  };
  // The menu bar still works: its Switch Profile… is this.
  useActionHandlers({ switchProfile: openAnother });

  const run: Record<Way, () => void> = {
    restore: () => {
      setSheet("restore");
    },
    openAnother,
    tryAgain: () => {
      setTrying(true);
      setNote("");
      void api.profilesOpen(problem.profile).then((r) => {
        if (r.status === "ok") {
          onOpened();
          return;
        }
        setTrying(false);
        setNote(s.stillFails);
      });
    },
    showFolder: () => {
      setNote("");
      showFile(problem.folder);
    },
  };

  return (
    <main className="flex h-dvh flex-col bg-window">
      {(tauri ?? isTauriRuntime()) && platform === "mac" && (
        <div data-tauri-drag-region="" className="h-12 shrink-0" />
      )}
      <SrH1>{describe(problem).title}</SrH1>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <RecoveryMessage problem={problem} trying={trying} note={note} run={run} first={primary} />
      </div>
      {sheet === "restore" && (
        <RestoreSheet
          problem={problem}
          api={api}
          onClose={() => {
            setSheet(null);
          }}
          reveal={showFile}
          onOpened={onOpened}
          onStillClosed={() => {
            setSheet(null);
            setNote(s.stillFails);
          }}
        />
      )}
      {sheet === "profiles" && (
        <Sheet
          open
          dismissible
          size="lg"
          title={STRINGS.tabs.profiles}
          onOpenChange={(open) => {
            if (!open) setSheet(null);
          }}
        >
          <div className="flex h-[70dvh] min-h-0 flex-col">
            <ProfilesPanel api={api} failed={problem.profile} onSwitched={onOpened} />
          </div>
        </Sheet>
      )}
      <ToastViewport label={FRAME.toast.region} closeLabel={FRAME.toast.close} />
    </main>
  );
}

/** Why, and the ways on. The page around it is the caller's (the gallery shows every reason). */
export function RecoveryMessage({
  problem,
  trying = false,
  note = "",
  run,
  first,
}: {
  problem: OpenProblem;
  trying?: boolean;
  /** What came of the last press. */
  note?: string;
  run: Readonly<Record<Way, () => void>>;
  /** The primary button. */
  first?: Ref<HTMLButtonElement>;
}) {
  const { title, body, primary, others } = describe(problem);
  const button = (way: Way) => ({
    loading: way === "tryAgain" && trying,
    onClick: run[way],
    children: s.ways[way],
  });
  return (
    <div className="my-auto flex flex-col items-center py-12">
      <div role="alert">
        <EmptyState
          className="min-h-0! py-0!"
          title={title}
          description={body}
          action={<Button ref={first} variant="primary" {...button(primary)} />}
          secondaryAction={
            <div className="flex flex-wrap justify-center gap-2">
              {others.map((way) => (
                <Button key={way} variant="plain" {...button(way)} />
              ))}
            </div>
          }
        />
      </div>
      {/* Always there, so what appears in it is announced; it never moves the buttons. */}
      <p role="status" className="mt-3 min-h-6 px-8 text-center text-ui text-label-2">
        {note}
      </p>
    </div>
  );
}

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
  /** The backup is in place (or was not needed), but the profile still doesn't open. */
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
    if (r.status === "ok" && r.data.opened) {
      const copy = r.data.rawCopyPath;
      // The question promised a copy of a damaged file, and none of a missing one.
      const asPromised = (copy !== null) === (reason === "damaged");
      toast.show({
        title: STRINGS.backups.restored,
        kind: "success",
        ...(!asPromised && {
          description: copy === null ? s.noFileToCopy : STRINGS.backups.rawCopyKept,
          duration: Infinity,
          action:
            copy === null
              ? undefined
              : {
                  label: STRINGS.backups.show,
                  onAction: () => {
                    reveal(copy);
                  },
                },
        }),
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
    // If the profile is open with that file, the health has said so and this screen is gone.
    if (changed)
      toast.show({ title: STRINGS.backups.changed(profile), kind: "info", duration: Infinity });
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
