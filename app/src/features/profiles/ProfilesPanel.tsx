/** Profiles tab: list, open (switch), create, rename, delete. */
import { TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Badge } from "../../design/primitives/Badge";
import { Button } from "../../design/primitives/Button";
import { Alert, DialogClose, Sheet } from "../../design/primitives/Dialog";
import { EmptyState } from "../../design/primitives/EmptyState";
import { FormSection } from "../../design/primitives/Field";
import { Skeleton } from "../../design/primitives/Skeleton";
import { cx } from "../../design/primitives/cx";
import { TextField } from "../../design/primitives/TextField";
import { TILE_ON_SHEET } from "../../design/primitives/Tile";
import type { AppError, OpenProblem, ProfileInfo } from "../../ipc/bindings";
import { type ProfilesApi, type Reveal, useAsync } from "./api";
import { validateName } from "./logic";
import { describe } from "./recovery";
import { isInUse } from "./restore";
import { RestoreSheet } from "./RestoreSheet";
import { formatDate, STRINGS } from "./strings";

const s = STRINGS.profiles;

type Dialogue =
  { kind: "create" } | { kind: "rename"; name: string } | { kind: "delete"; name: string } | null;

export function ProfilesPanel({
  api,
  reveal,
  failed,
  onSwitched,
}: {
  api: ProfilesApi;
  reveal: Reveal;
  /** The profile that can't be opened (the recovery screen): its files must stay where they are. */
  failed?: string | undefined;
  /** Called after another profile was opened, so callers can drop caches / reload. */
  onSwitched?: ((name: string) => void) | undefined;
}) {
  const [profiles, reload] = useAsync(async () => {
    const [list, cur] = await Promise.all([api.profilesList(), api.profilesCurrent()]);
    if (list.status === "error") return list;
    if (cur.status === "error") return cur;
    return { status: "ok" as const, data: { list: list.data, current: cur.data } };
  }, true);
  const [dialogue, setDialogue] = useState<Dialogue>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** The profile that could not be opened just now. If another one is open, it stays open. */
  const [problem, setProblem] = useState<OpenProblem | null>(null);
  const [restoring, setRestoring] = useState(false);

  /** `held`: another program has `name` open. */
  const run = async (
    name: string,
    call: () => Promise<{ status: "ok" } | { status: "error"; error: AppError }>,
    failure: string,
  ): Promise<"ok" | "held" | "failed"> => {
    setNotice(null);
    setProblem(null);
    const r = await call();
    if (r.status === "error") {
      const held = isInUse(r.error);
      setNotice(held ? STRINGS.backups.inUse(name) : failure);
      return held ? "held" : "failed";
    }
    await reload();
    return "ok";
  };

  const open = async (name: string) => {
    if ((await run(name, () => api.profilesOpen(name), s.switchFailed)) === "ok") {
      onSwitched?.(name);
      return;
    }
    const found = await problemOf(name);
    if (!found) return;
    setNotice(null);
    setProblem(found);
  };

  /**
   * Why `name` can't be opened, and its backups: this list is the only way to them then. `null`:
   * nothing keeps it from opening; `undefined`: nobody could say.
   */
  const problemOf = async (name: string): Promise<OpenProblem | null | undefined> => {
    const health = await api.profilesHealth().catch(() => null);
    if (health?.status !== "ok") return undefined;
    const { openProblem, switchProblem } = health.data;
    return [switchProblem, openProblem].find((p) => p?.profile === name) ?? null;
  };

  /** A restore ended, and `name` didn't open with the backup. */
  const lookAgain = async (name: string) => {
    const found = await problemOf(name);
    if (found !== null) {
      if (found) setProblem(found);
      setNotice(STRINGS.recovery.stillFails);
      return;
    }
    // Another program put a good file there, and the app opened it. Another restore from here would
    // replace that one.
    setProblem(null);
    await reload();
    const current = await api.profilesCurrent().catch(() => null);
    if (current?.status === "ok" && current.data === name) onSwitched?.(name);
  };

  const showFile = (path: string) => {
    reveal(path).catch(() => {
      setNotice(STRINGS.backups.showFailed);
    });
  };

  const names = profiles.state === "ok" ? profiles.data.list.map((p) => p.name) : [];

  return (
    <section className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 flex-1 basis-60 text-reading text-label-2">{s.intro}</p>
        <Button
          variant="secondary"
          onClick={() => {
            setDialogue({ kind: "create" });
          }}
        >
          {s.create}
        </Button>
      </div>
      {notice && (
        <p role="alert" className="text-ui text-danger-text">
          {notice}
        </p>
      )}
      {problem && (
        <ProblemTile
          problem={problem}
          onRestore={() => {
            setNotice(null);
            setRestoring(true);
          }}
          onShowFolder={() => {
            showFile(problem.folder);
          }}
        />
      )}
      {profiles.state === "loading" || profiles.state === "idle" ? (
        <FormSection header={s.list}>
          <div className="flex flex-col gap-2 py-2" aria-busy="true">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        </FormSection>
      ) : profiles.state === "error" ? (
        <EmptyState
          size="inline"
          title={STRINGS.common.loadError}
          action={
            <Button
              onClick={() => {
                void reload();
              }}
            >
              {STRINGS.common.retry}
            </Button>
          }
        />
      ) : profiles.data.list.length === 0 ? (
        <EmptyState size="inline" title={s.empty} description={s.emptyBody} />
      ) : (
        <FormSection header={s.list}>
          <ul aria-label={s.list} className="flex flex-col divide-y divide-separator">
            {profiles.data.list.map((p) => (
              <ProfileRow
                key={p.name}
                profile={p}
                isCurrent={p.name === profiles.data.current}
                isFailed={p.name === failed}
                onOpen={() => {
                  void open(p.name);
                }}
                onRename={() => {
                  setDialogue({ kind: "rename", name: p.name });
                }}
                onDelete={() => {
                  setDialogue({ kind: "delete", name: p.name });
                }}
              />
            ))}
          </ul>
        </FormSection>
      )}

      {problem && restoring && (
        <RestoreSheet
          problem={problem}
          api={api}
          reveal={showFile}
          onClose={() => {
            setRestoring(false);
          }}
          onOpened={() => {
            setRestoring(false);
            setProblem(null);
            void reload();
            onSwitched?.(problem.profile);
          }}
          onStillClosed={() => {
            setRestoring(false);
            void lookAgain(problem.profile);
          }}
        />
      )}
      {dialogue?.kind === "create" && (
        <NameSheet
          title={s.createTitle}
          confirm={s.createConfirm}
          initial=""
          others={names}
          onClose={() => {
            setDialogue(null);
          }}
          onSubmit={async (name) =>
            (await run(name, () => api.profilesCreate(name), s.actionFailed)) === "ok"
          }
        />
      )}
      {dialogue?.kind === "rename" && (
        <NameSheet
          title={s.renameTitle(dialogue.name)}
          confirm={s.renameConfirm}
          initial={dialogue.name}
          others={names.filter((n) => n !== dialogue.name)}
          onClose={() => {
            setDialogue(null);
          }}
          // Held: another name doesn't help, and the message is behind this sheet.
          onSubmit={async (name) =>
            (await run(
              dialogue.name,
              () => api.profilesRename(dialogue.name, name),
              s.actionFailed,
            )) !== "failed"
          }
        />
      )}
      {dialogue?.kind === "delete" && (
        <Alert
          open
          destructive
          onOpenChange={(o) => {
            if (!o) setDialogue(null);
          }}
          title={s.deleteTitle(dialogue.name)}
          message={s.deleteMessage}
          confirmLabel={s.deleteConfirm}
          cancelLabel={STRINGS.common.cancel}
          onConfirm={async () => {
            await run(dialogue.name, () => api.profilesRemove(dialogue.name), s.actionFailed);
          }}
        />
      )}
    </section>
  );
}

function ProblemTile({
  problem,
  onRestore,
  onShowFolder,
}: {
  problem: OpenProblem;
  onRestore: () => void;
  onShowFolder: () => void;
}) {
  const { title, body, canRestore } = describe(problem);
  return (
    <div
      role="alert"
      data-tile=""
      className={cx(TILE_ON_SHEET, "flex flex-col items-start gap-1 p-4")}
    >
      <p className="flex items-center gap-2 text-reading font-semibold text-label">
        <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-danger-text" />
        {title}
      </p>
      <p className="text-reading text-label-2">{body}</p>
      <div className="flex flex-wrap gap-2 pt-2">
        {canRestore && (
          <Button variant="secondary" onClick={onRestore}>
            {STRINGS.recovery.ways.restore}
          </Button>
        )}
        <Button variant="plain" onClick={onShowFolder}>
          {STRINGS.recovery.ways.showFolder}
        </Button>
      </div>
    </div>
  );
}

function ProfileRow({
  profile,
  isCurrent,
  isFailed,
  onOpen,
  onRename,
  onDelete,
}: {
  profile: ProfileInfo;
  isCurrent: boolean;
  isFailed: boolean;
  onOpen: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const hintId = `profile-del-${profile.name.replace(/\s+/g, "-")}`;
  const blocked = isCurrent ? s.deleteBlocked : isFailed ? s.failedBlocked : null;
  return (
    <li className="flex min-h-11 flex-wrap items-center justify-between gap-3 px-3 py-2">
      <div className="flex min-w-0 flex-col">
        <span className="flex items-center gap-2">
          <span className="min-w-0 truncate text-reading text-label" title={profile.name}>
            <bdi>{profile.name}</bdi>
          </span>
          {isCurrent && <Badge tone="accent">{s.current}</Badge>}
        </span>
        <span className="text-fine text-label-2">
          {profile.lastOpened === null
            ? s.neverOpened
            : s.lastOpened(formatDate(profile.lastOpened))}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {!isCurrent && (
          <Button size="sm" aria-label={s.openNamed(profile.name)} onClick={onOpen}>
            {s.open}
          </Button>
        )}
        <Button
          size="sm"
          variant="plain"
          disabled={isFailed}
          aria-label={s.renameNamed(profile.name)}
          aria-describedby={isFailed ? hintId : undefined}
          onClick={onRename}
        >
          {s.rename}
        </Button>
        <Button
          size="sm"
          variant="plain"
          disabled={blocked !== null}
          aria-label={s.deleteNamed(profile.name)}
          aria-describedby={blocked !== null ? hintId : undefined}
          onClick={onDelete}
        >
          {s.delete}
        </Button>
        {blocked !== null && (
          <span id={hintId} className="sr-only">
            {blocked}
          </span>
        )}
      </div>
    </li>
  );
}

function NameSheet({
  title,
  confirm,
  initial,
  others,
  onClose,
  onSubmit,
}: {
  title: string;
  confirm: string;
  initial: string;
  others: readonly string[];
  onClose: () => void;
  onSubmit: (name: string) => Promise<boolean>;
}) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const invalid = validateName(value, others);
  const error = value === "" ? null : invalid;
  const submit = async () => {
    if (invalid !== null || busy) return;
    setBusy(true);
    const ok = await onSubmit(value.trim());
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Sheet
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      title={title}
      size="sm"
      footer={
        <>
          <DialogClose>
            <Button>{STRINGS.common.cancel}</Button>
          </DialogClose>
          <Button
            variant="primary"
            loading={busy}
            disabled={invalid !== null}
            onClick={() => {
              void submit();
            }}
          >
            {confirm}
          </Button>
        </>
      }
    >
      <TextField
        aria-label={s.name}
        value={value}
        invalid={error !== null}
        aria-describedby={error ? "profile-name-error" : undefined}
        maxLength={80}
        onValueChange={setValue}
        onKeyDown={(e) => {
          if (e.key === "Enter") void submit();
        }}
      />
      {error && (
        <p id="profile-name-error" role="alert" className="text-ui text-danger-text">
          {error}
        </p>
      )}
    </Sheet>
  );
}
