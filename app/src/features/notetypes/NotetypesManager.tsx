/**
 * Note types manager (P11.13, DESIGN_SYSTEM §5.7): master list (add from stock / duplicate,
 * rename, delete with note counts) + detail tabs Fields / Cards / Options. Edits are a draft;
 * Save confirms a schema change (ANALYSIS §23): it warns when cards would be deleted and, in a
 * build that ships sync, that the change needs a full sync (V1-HIDE-c, A-V1-HIDE-SCOPE).
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { Alert, Dialog, DialogClose } from "../../design/primitives/Dialog";
import { EmptyState } from "../../design/primitives/EmptyState";
import { FormField } from "../../design/primitives/Field";
import { IconButton } from "../../design/primitives/IconButton";
import { Menu, MenuItem, MenuSeparator } from "../../design/primitives/Menu";
import { Select } from "../../design/primitives/Select";
import { Tab, TabList, TabPanel, Tabs } from "../../design/primitives/Tabs";
import { TextField } from "../../design/primitives/TextField";
import { toast } from "../../design/primitives/toast-store";
import type {
  Notetype,
  NotetypeId,
  NotetypeNameIdUse,
  StockNotetypeKind,
  WindowKind,
} from "../../ipc/bindings";
import { errorSentence } from "../../i18n/errors";
import { UNDO_WINDOWS } from "../../app-frame/undo-fallback";
import { featureEnabled } from "../../platform/features";
import { currentWindowKind } from "../../platform/windows";
import { useAsync } from "../maintenance/api";
import { ErrorView, Loading } from "./shared";
import { defaultApi, type NotetypesApi } from "./api";
import { CardsTab } from "./CardsTab";
import { leaving, useCloseHold, useLeaveGuard, wouldLose } from "../../platform/leave";
import { FieldsTab } from "./FieldsTab";
import { isDirty } from "./logic";
import { OptionsTab } from "./OptionsTab";
import { isOutOfDate } from "./outOfDate";
import { saveErrorMessage } from "./saveError";
import { STOCK_NAMES, STRINGS } from "./strings";
import { type CheckName, checkName, useDraftCheck } from "./useDraftCheck";
import { useNotetypesChanged } from "./useNotetypesChanged";

/** Panels fill their container whatever they hold (P12.07b review). */
const PANEL = "@container flex min-h-0 w-full min-w-0 flex-1 flex-col";
const STOCK_KINDS = Object.keys(STOCK_NAMES) as StockNotetypeKind[];

type Pending =
  | { kind: "add"; cloneFrom: NotetypeId | null }
  | { kind: "rename"; nt: NotetypeNameIdUse }
  | { kind: "delete"; nt: NotetypeNameIdUse }
  | null;

export function NotetypesManager({
  api = defaultApi,
  initialId,
}: {
  api?: NotetypesApi;
  initialId?: NotetypeId;
}) {
  const [list, reload, , reread] = useAsync(() => api.notetypesNames(), true);
  const [chosen, setChosen] = useState<NotetypeId | null>(initialId ?? null);
  const [pending, setPendingState] = useState<Pending>(null);
  /** Bumped whenever a dialog opens or closes: a call that started under another dialog is stale. */
  const dialogSeq = useRef(0);
  const setPending = (next: Pending) => {
    dialogSeq.current++;
    setPendingState(next);
  };
  const [version, setVersion] = useState(0);
  const lastOneId = useId();
  // The editor is built anew after each save and for each note type.
  useCloseHold();
  useNotetypesChanged(() => void reread());
  const items = list.state === "ok" ? list.data : [];
  const selected = items.some((n) => n.id === chosen) ? chosen : (items[0]?.id ?? null);
  /** The open note type, for code that runs after a wait. */
  const selectedNow = useRef(selected);
  useLayoutEffect(() => {
    selectedNow.current = selected;
  }, [selected]);

  const refresh = () => {
    void reload();
    setVersion((v) => v + 1);
  };
  /**
   * After a change to `id`: another note type than the open one only changes the list (#64), and
   * so does any change while the open one has unsaved edits (begun after the change was sent).
   */
  const refreshFor = (id: NotetypeId) => {
    const open = selectedNow.current;
    if (id === open && !wouldLose()) {
      refresh();
      return;
    }
    // Chosen by default as the first in the list, which may be another one now.
    setChosen((c) => open ?? c);
    void reread();
  };
  const after = async (
    p: Promise<{ status: "ok"; data: { output: unknown } } | { status: "error" }>,
    done: string,
    id: NotetypeId,
  ) => {
    const r = await p;
    toast.show(
      r.status === "ok"
        ? { title: done, kind: "success" }
        : { title: STRINGS.common.errorTitle, kind: "error" },
    );
    refreshFor(id);
    return r;
  };

  return (
    <div className="@container h-full min-h-0 w-full min-w-0 flex-1">
      <div className="flex h-full min-h-0 w-full min-w-0 flex-col bg-window @2xl:flex-row">
        <nav
          aria-label={STRINGS.list.label}
          className="flex min-h-0 w-full shrink-0 flex-col gap-2 border-b border-separator bg-sidebar p-3 @2xl:w-64 @2xl:border-b-0 @2xl:border-e"
        >
          <div className="flex min-h-0 flex-1 flex-col">
            {list.state === "loading" && <Loading label={STRINGS.list.loading} />}
            {list.state === "error" && (
              <ErrorView error={list.error} onRetry={() => void reload()} />
            )}
            {list.state === "ok" && items.length === 0 && (
              <EmptyState
                size="inline"
                title={STRINGS.list.emptyTitle}
                description={STRINGS.list.emptyBody}
              />
            )}
            {items.length > 0 && (
              <ul
                aria-label={STRINGS.list.label}
                className="flex max-h-40 min-h-0 flex-col gap-0.5 overflow-y-auto @2xl:max-h-none"
              >
                {items.map((nt) => (
                  <li
                    key={nt.id}
                    className={`group flex min-h-(--row-list) shrink-0 items-center rounded-sm ${
                      nt.id === selected ? "bg-accent text-accent-fg" : "text-label hover:bg-fill-3"
                    }`}
                  >
                    <button
                      type="button"
                      aria-current={nt.id === selected ? "true" : undefined}
                      onClick={() => {
                        if (nt.id === selected) return;
                        leaving(() => {
                          setChosen(nt.id);
                        });
                      }}
                      className="flex min-w-0 flex-1 flex-col items-start px-2 py-1.5 text-start focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <span className="w-full truncate text-reading" title={nt.name}>
                        <bdi>{nt.name}</bdi>
                      </span>
                      <span
                        className={`text-fine ${nt.id === selected ? "text-accent-fg" : "text-label-2"}`}
                      >
                        {STRINGS.list.notes(nt.useCount)}
                      </span>
                    </button>
                    <Menu
                      trigger={
                        <IconButton
                          label={STRINGS.list.actionsFor(nt.name)}
                          size="sm"
                          variant="plain"
                          // `!`: cx joins classes without merging, and `plain` has its own colour.
                          className={
                            nt.id === selected
                              ? "text-accent-fg! focus-visible:outline-accent-fg focus-visible:-outline-offset-3"
                              : "text-label-2"
                          }
                        >
                          <MoreIcon />
                        </IconButton>
                      }
                    >
                      <MenuItem
                        onSelect={() => {
                          const rename = () => {
                            setPending({ kind: "rename", nt });
                          };
                          // Renaming the open one loads it again; another one stays as it is.
                          if (nt.id === selected) leaving(rename);
                          else rename();
                        }}
                      >
                        {STRINGS.list.rename}
                      </MenuItem>
                      <MenuItem
                        onSelect={() => {
                          leaving(() => {
                            setPending({ kind: "add", cloneFrom: nt.id });
                          });
                        }}
                      >
                        {STRINGS.list.clone}
                      </MenuItem>
                      <MenuSeparator />
                      <MenuItem
                        destructive
                        disabled={items.length <= 1}
                        aria-describedby={items.length === 1 ? lastOneId : undefined}
                        onSelect={() => {
                          setPending({ kind: "delete", nt });
                        }}
                      >
                        {STRINGS.list.delete}
                      </MenuItem>
                    </Menu>
                  </li>
                ))}
              </ul>
            )}
            {items.length === 1 && (
              <p id={lastOneId} className="text-fine text-label-2">
                {STRINGS.remove.lastOne}
              </p>
            )}
          </div>
          <Button
            fullWidth
            disabled={list.state !== "ok"}
            onClick={() => {
              leaving(() => {
                setPending({ kind: "add", cloneFrom: null });
              });
            }}
          >
            {STRINGS.list.add}
          </Button>
        </nav>

        <div className={PANEL}>
          {selected === null ? (
            list.state === "ok" && (
              <EmptyState
                size="page"
                title={STRINGS.list.selectTitle}
                description={STRINGS.list.selectBody}
              />
            )
          ) : (
            <NotetypeDetail
              key={`${selected}-${version}`}
              api={api}
              id={selected}
              name={items.find((n) => n.id === selected)?.name}
              onSaved={refresh}
            />
          )}
        </div>

        {pending?.kind === "add" && (
          <AddDialog
            items={items}
            cloneFrom={pending.cloneFrom}
            onClose={() => {
              setPending(null);
            }}
            onAdd={async (from, name) => {
              // The dialog stays open until the core accepts; a refusal is explained there.
              const mine = dialogSeq.current;
              let id: NotetypeId;
              if (from.startsWith("clone:")) {
                // The clone's card types aren't loaded here, so the sentence numbers them.
                const r = await api.notetypesClone(Number(from.slice(6)), name);
                if (r.status !== "ok") return saveErrorMessage(r.error);
                id = r.data.output;
              } else {
                const stock = await api.notetypesStock(from as StockNotetypeKind);
                if (stock.status !== "ok") return saveErrorMessage(stock.error);
                const r = await api.notetypesAdd({ ...stock.data, name });
                if (r.status !== "ok")
                  return saveErrorMessage(
                    r.error,
                    stock.data.templates.map((t) => t.name),
                  );
                id = r.data.output;
              }
              // The note type exists whatever the user did meanwhile, so say so and list it; but
              // once its dialog was closed, don't close the next dialog or move the selection.
              toast.show({ title: STRINGS.add.added, kind: "success" });
              if (dialogSeq.current !== mine) {
                refreshFor(id);
                return null;
              }
              refresh();
              setPending(null);
              setChosen(id);
              return null;
            }}
          />
        )}
        {pending?.kind === "rename" && (
          <RenameDialog
            nt={pending.nt}
            onClose={() => {
              setPending(null);
            }}
            onRename={async (name) => {
              const mine = dialogSeq.current;
              const got = await api.notetypesGet(pending.nt.id);
              if (got.status !== "ok") return saveErrorMessage(got.error);
              if (!got.data) return errorSentence("NotFound");
              const r = await api.notetypesUpdate({ ...got.data, name });
              if (r.status !== "ok")
                return saveErrorMessage(
                  r.error,
                  got.data.templates.map((t) => t.name),
                );
              toast.show({ title: STRINGS.rename.done, kind: "success" });
              refreshFor(pending.nt.id);
              if (dialogSeq.current === mine) setPending(null);
              return null;
            }}
          />
        )}
        <Alert
          open={pending?.kind === "delete"}
          onOpenChange={(open) => {
            if (!open) setPending(null);
          }}
          title={STRINGS.remove.title(pending?.kind === "delete" ? pending.nt.name : "")}
          message={(canUndoHere() ? STRINGS.remove.body : STRINGS.remove.bodyOwnWindow)(
            pending?.kind === "delete" ? pending.nt.useCount : 0,
          )}
          confirmLabel={STRINGS.remove.confirm}
          cancelLabel={STRINGS.common.cancel}
          destructive
          onConfirm={() => {
            if (pending?.kind === "delete")
              void after(api.notetypesRemove(pending.nt.id), STRINGS.remove.done, pending.nt.id);
            setPending(null);
          }}
        />
      </div>
    </div>
  );
}

/** Whether this window's Edit menu can undo (the Note Types window's can't). */
const canUndoHere = () => (UNDO_WINDOWS as readonly WindowKind[]).includes(currentWindowKind());

/**
 * A dialog's save call: `busy` while it runs, cleared however it ends, and the sentence it
 * resolves to. A call that throws (the IPC itself failed, not a refusal) reads as the Internal
 * sentence. `edited()` makes the call in flight stale, so a refusal of the old input never shows.
 */
function useDialogCall() {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const seq = useRef(0);
  const run = (call: () => Promise<string | null>) => {
    const mine = ++seq.current;
    setBusy(true);
    setRefused(null);
    void call()
      .catch(() => errorSentence("Internal"))
      .then((sentence) => {
        if (seq.current === mine) setRefused(sentence);
      })
      .finally(() => {
        setBusy(false);
      });
  };
  const edited = () => {
    seq.current++;
    setRefused(null);
  };
  return { busy, refused, run, edited };
}

function AddDialog({
  items,
  cloneFrom,
  onClose,
  onAdd,
}: {
  items: readonly NotetypeNameIdUse[];
  cloneFrom: NotetypeId | null;
  onClose: () => void;
  /** Resolves to the sentence explaining a refusal, or null once added. */
  onAdd: (from: string, name: string) => Promise<string | null>;
}) {
  const initial = cloneFrom !== null ? `clone:${cloneFrom}` : "basic";
  const [from, setFrom] = useState(initial);
  const { busy, refused, run, edited } = useDialogCall();
  const labelFor = (v: string) =>
    v.startsWith("clone:")
      ? STRINGS.add.copyName(items.find((n) => `clone:${n.id}` === v)?.name ?? "")
      : STOCK_NAMES[v as StockNotetypeKind];
  const [name, setName] = useState(labelFor(initial));
  const taken = items.some((n) => n.name.trim().toLowerCase() === name.trim().toLowerCase());
  const valid = name.trim() !== "" && !taken;
  const options: { value: string; label: string }[] = [
    ...STOCK_KINDS.map((k) => ({ value: k, label: STOCK_NAMES[k] })),
    ...items.map((n) => ({ value: `clone:${n.id}`, label: STRINGS.add.cloneOf(n.name) })),
  ];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={STRINGS.add.title}
      size="sm"
      footer={
        <>
          <DialogClose>
            <Button>{STRINGS.common.cancel}</Button>
          </DialogClose>
          <Button
            variant="primary"
            disabled={!valid}
            loading={busy}
            onClick={() => {
              run(() => onAdd(from, name.trim()));
            }}
          >
            {STRINGS.add.confirm}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <FormField label={STRINGS.add.from}>
          <Select
            options={options}
            value={from}
            onValueChange={(v) => {
              setFrom(v);
              setName(labelFor(v));
              edited();
            }}
          />
        </FormField>
        <FormField label={STRINGS.add.name} error={taken ? STRINGS.name.duplicate : undefined}>
          <TextField
            value={name}
            onValueChange={(v) => {
              setName(v);
              edited();
            }}
            invalid={!valid}
          />
        </FormField>
        {refused !== null && <SaveErrorText sentence={refused} />}
      </div>
    </Dialog>
  );
}

function RenameDialog({
  nt,
  onClose,
  onRename,
}: {
  nt: NotetypeNameIdUse;
  onClose: () => void;
  /** Resolves to the sentence explaining a refusal, or null once renamed. */
  onRename: (name: string) => Promise<string | null>;
}) {
  const [name, setName] = useState(nt.name);
  const { busy, refused, run, edited } = useDialogCall();
  const valid = name.trim() !== "";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={STRINGS.rename.title(nt.name)}
      size="sm"
      footer={
        <>
          <DialogClose>
            <Button>{STRINGS.common.cancel}</Button>
          </DialogClose>
          <Button
            variant="primary"
            disabled={!valid || name.trim() === nt.name}
            loading={busy}
            onClick={() => {
              run(() => onRename(name.trim()));
            }}
          >
            {STRINGS.rename.save}
          </Button>
        </>
      }
    >
      <TextField
        aria-label={STRINGS.rename.field}
        value={name}
        onValueChange={(v) => {
          setName(v);
          edited();
        }}
        invalid={!valid}
      />
      {!valid && <p className="pt-1 text-ui text-danger-text">{STRINGS.rename.invalid}</p>}
      {refused !== null && <SaveErrorText sentence={refused} className="pt-2" />}
    </Dialog>
  );
}

/** The editing area for one note type: loads it, holds the draft, saves with confirmation. */
export function NotetypeDetail({
  api,
  id,
  name,
  onSaved,
}: {
  api: NotetypesApi;
  id: NotetypeId;
  /** Its name in the list, which a rename can change while the editor is open. */
  name?: string | undefined;
  onSaved: () => void;
}) {
  const [loaded, reload, , reread] = useAsync(() => api.notetypesGet(id), true);
  useNotetypesChanged(() => void reread());
  // A rename from the list also makes the stored copy newer than the one being edited.
  const nameRead = useRef(name);
  useEffect(() => {
    if (nameRead.current === name) return;
    nameRead.current = name;
    void reread();
  }, [name, reread]);
  if (loaded.state === "loading" || loaded.state === "idle")
    return <Loading label={STRINGS.detail.loading} />;
  if (loaded.state === "error")
    return <ErrorView error={loaded.error} onRetry={() => void reload()} />;
  if (!loaded.data) return null;
  return (
    <Editor
      api={api}
      stored={loaded.data}
      name={name ?? loaded.data.name}
      onSaved={onSaved}
      onOutOfDate={() => void reread()}
    />
  );
}

function Editor({
  api,
  stored,
  name,
  onSaved,
  onOutOfDate,
}: {
  api: NotetypesApi;
  /** The newest copy read from core. */
  stored: Notetype;
  /** The name to show and save: the draft may still have the one from before a rename. */
  name: string;
  onSaved: () => void;
  /** Core refused a save because its copy is newer: read it. */
  onOutOfDate: () => void;
}) {
  /** The copy `draft` was made from: its `ord`s are only right for that one (NOTETYPE-SAFE). */
  const [saved, setSaved] = useState(stored);
  const [draft, setDraft] = useState(saved);
  const [confirm, setConfirm] = useState<{ removals: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const dirty = isDirty(saved, draft);
  const newer = isDirty(saved, stored);
  // Changed by Undo or another window: take it over, unless that would drop unsaved edits. A rename
  // moves no field or card type, so the edits go on top of it.
  const rename = { name: stored.name, mtime: stored.mtime, usn: stored.usn };
  if (newer && (!dirty || !isDirty({ ...saved, ...rename }, stored))) {
    setSaved(stored);
    setDraft(dirty ? { ...draft, ...rename } : stored);
  }
  const outOfDate = newer && !saving;
  // Core decides what forces a full sync (SCHEMA-CHECK-CORE); the badge shows its newest answer.
  const check = useDraftCheck(api, saved, draft);
  const schema = check.result?.schemaChange ?? false;
  const nameCheck: CheckName = (list, idx, name) => checkName(api, saved, draft, list, idx, name);
  // A full sync is only worth naming in a build that ships sync (A-V1-HIDE-SCOPE).
  const sync = featureEnabled("sync");
  /** Bumped by every save and every edit: a refusal that lands after an edit is stale. */
  const saveSeq = useRef(0);
  /** Any edit (or Discard) makes the last refusal stale. */
  const change = (next: Notetype) => {
    saveSeq.current++;
    setDraft(next);
    setSaveError(null);
  };
  const leave = useLeaveGuard(dirty, {
    // The save's own question is up: what to do about leaving depends on its answer.
    busy: saving || confirm !== null,
    onDiscard: () => {
      change(saved);
    },
  });

  const commit = async () => {
    const mine = ++saveSeq.current;
    const refuse = (sentence: string) => {
      if (saveSeq.current === mine) setSaveError(sentence);
    };
    setSaving(true);
    setSaveError(null);
    try {
      const r = await api.notetypesUpdate({ ...draft, name });
      if (r.status === "ok") {
        toast.show({ title: STRINGS.detail.saved, kind: "success" });
        onSaved();
        leave.saved();
      } else {
        if (isOutOfDate(r.error)) onOutOfDate();
        refuse(
          saveErrorMessage(
            r.error,
            draft.templates.map((t) => t.name),
          ),
        );
      }
    } catch {
      // The IPC call itself failed (a thrown Error, not a refusal).
      refuse(errorSentence("Internal"));
    } finally {
      setSaving(false);
    }
  };
  const save = async () => {
    // Ask core about exactly this draft: the badge's answer may be for an older one. A failed
    // check counts as a schema change, so the user still confirms and core's save explains any
    // refusal (master, SCHEMA-CHECK-CORE part b).
    const mine = saveSeq.current;
    setSaving(true);
    const fresh = await check.checkNow(draft);
    // An edit made while core was answering makes this Save stale; the user saves again.
    if (saveSeq.current !== mine) {
      setSaving(false);
      return;
    }
    if (fresh !== null && !fresh.schemaChange) {
      await commit();
      return;
    }
    try {
      const removals = await api.notetypesCardRemovals(draft);
      setConfirm({ removals: removals.status === "ok" ? removals.data : 0 });
    } catch {
      setSaveError(errorSentence("Internal"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Tabs defaultValue="fields" className={PANEL}>
      <header className="flex flex-wrap items-center gap-3 border-b border-separator px-5 pt-3">
        <h2 className="text-tile-title text-label">{name}</h2>
        <div className="flex-1" />
        {dirty && (
          <span className="text-fine text-label-2" role="status">
            {schema && sync ? STRINGS.schema.badge : STRINGS.detail.unsaved}
          </span>
        )}
        <Button
          disabled={!dirty || saving}
          onClick={() => {
            change(saved);
          }}
        >
          {STRINGS.detail.discard}
        </Button>
        <Button
          variant="primary"
          disabled={!dirty || outOfDate}
          loading={saving}
          onClick={() => {
            void save();
          }}
        >
          {STRINGS.detail.save}
        </Button>
        <div className="basis-full">
          {/* The header draws the one hairline, as in Settings. */}
          <TabList label={STRINGS.detail.tabs} className="border-b-0!">
            <Tab value="fields">{STRINGS.detail.fields}</Tab>
            <Tab value="cards">{STRINGS.detail.cards}</Tab>
            <Tab value="options">{STRINGS.detail.options}</Tab>
          </TabList>
        </div>
      </header>
      {outOfDate && (
        <SaveErrorText
          sentence={STRINGS.detail.changed}
          className="shrink-0 border-b border-separator px-5 py-2"
        />
      )}
      {saveError !== null && !outOfDate && (
        <SaveErrorText
          title={STRINGS.common.saveFailed}
          sentence={saveError}
          className="shrink-0 border-b border-separator px-5 py-2"
        />
      )}
      {/* Read-only during a save: core matches fields and card types by the place they had when
          loaded (`ord`), so a draft from before the save can't be saved on top of it. */}
      <div className="contents" inert={saving}>
        <TabPanel value="fields" className={PANEL}>
          <FieldsTab draft={draft} onChange={change} checkName={nameCheck} />
        </TabPanel>
        <TabPanel value="cards" className={PANEL}>
          <CardsTab
            api={api}
            saved={saved}
            draft={draft}
            onChange={change}
            checkName={nameCheck}
            templateIssues={check.templateIssues ?? []}
          />
        </TabPanel>
        <TabPanel value="options" className={PANEL}>
          <OptionsTab draft={draft} onChange={change} />
        </TabPanel>
      </div>
      <Alert
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={STRINGS.schema.title}
        // Without sync the sentence about the full sync goes; the title alone asks when no card
        // is deleted (master, V1-HIDE-c plan).
        message={
          [
            sync ? STRINGS.schema.body : null,
            confirm && confirm.removals > 0 ? STRINGS.schema.removals(confirm.removals) : null,
          ]
            .filter((part) => part !== null)
            .join(" ") || undefined
        }
        confirmLabel={sync ? STRINGS.schema.confirm : STRINGS.detail.save}
        cancelLabel={STRINGS.common.cancel}
        destructive={(confirm?.removals ?? 0) > 0}
        onConfirm={async () => {
          setConfirm(null);
          await commit();
        }}
      />
      <Alert
        open={leave.open}
        onOpenChange={(open) => {
          if (!open) leave.keep();
        }}
        destructive
        title={STRINGS.leave.title}
        message={STRINGS.leave.body}
        confirmLabel={STRINGS.leave.discard}
        cancelLabel={STRINGS.leave.keep}
        onConfirm={leave.discard}
      />
    </Tabs>
  );
}

/** A refused save, in plain words; wraps whatever the names hold. */
function SaveErrorText({
  title,
  sentence,
  className = "",
}: {
  title?: string;
  sentence: string;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={`min-w-0 text-ui text-danger-text [overflow-wrap:anywhere] ${className}`}
    >
      {title !== undefined && <p className="font-semibold">{title}</p>}
      <p>{sentence}</p>
    </div>
  );
}

function MoreIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="currentColor">
      <circle cx="3" cy="8" r="1.5" />
      <circle cx="8" cy="8" r="1.5" />
      <circle cx="13" cy="8" r="1.5" />
    </svg>
  );
}
