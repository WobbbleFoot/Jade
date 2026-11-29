/**
 * Note types manager (P11.13, DESIGN_SYSTEM §5.7): master list (add from stock / duplicate,
 * rename, delete with note counts) + detail tabs Fields / Cards / Options. Edits are a draft;
 * Save warns when the change needs a full sync (ANALYSIS §23) and when cards would be deleted.
 */
import { useState } from "react";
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
} from "../../ipc/bindings";
import { useAsync } from "../maintenance/api";
import { ErrorView, Loading } from "./shared";
import { defaultApi, type NotetypesApi } from "./api";
import { CardsTab } from "./CardsTab";
import { FieldsTab } from "./FieldsTab";
import { isDirty, isSchemaChange } from "./logic";
import { OptionsTab } from "./OptionsTab";
import { STOCK_NAMES, STRINGS } from "./strings";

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
  const [list, reload] = useAsync(() => api.notetypesNames(), true);
  const [chosen, setChosen] = useState<NotetypeId | null>(initialId ?? null);
  const [pending, setPending] = useState<Pending>(null);
  const [version, setVersion] = useState(0);
  const items = list.state === "ok" ? list.data : [];
  const selected = items.some((n) => n.id === chosen) ? chosen : (items[0]?.id ?? null);

  const refresh = () => {
    void reload();
    setVersion((v) => v + 1);
  };
  const after = async (
    p: Promise<{ status: "ok"; data: { output: unknown } } | { status: "error" }>,
    done: string,
  ) => {
    const r = await p;
    toast.show(
      r.status === "ok"
        ? { title: done, kind: "success" }
        : { title: STRINGS.common.errorTitle, kind: "error" },
    );
    refresh();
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
                    className={`group flex items-center rounded-sm ${
                      nt.id === selected ? "bg-accent text-accent-fg" : "text-label hover:bg-fill-3"
                    }`}
                  >
                    <button
                      type="button"
                      aria-current={nt.id === selected ? "true" : undefined}
                      onClick={() => {
                        setChosen(nt.id);
                      }}
                      className="flex min-w-0 flex-1 flex-col items-start px-2 py-1.5 text-start focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <span className="w-full truncate text-body" title={nt.name}>
                        <bdi>{nt.name}</bdi>
                      </span>
                      <span
                        className={`text-footnote ${nt.id === selected ? "text-accent-fg" : "text-label-2"}`}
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
                          className={nt.id === selected ? "text-accent-fg" : "text-label-2"}
                        >
                          <MoreIcon />
                        </IconButton>
                      }
                    >
                      <MenuItem
                        onSelect={() => {
                          setPending({ kind: "rename", nt });
                        }}
                      >
                        {STRINGS.list.rename}
                      </MenuItem>
                      <MenuItem
                        onSelect={() => {
                          setPending({ kind: "add", cloneFrom: nt.id });
                        }}
                      >
                        {STRINGS.list.clone}
                      </MenuItem>
                      <MenuSeparator />
                      <MenuItem
                        destructive
                        disabled={items.length <= 1}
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
          </div>
          <Button
            fullWidth
            disabled={list.state !== "ok"}
            onClick={() => {
              setPending({ kind: "add", cloneFrom: null });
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
              setPending(null);
              if (from.startsWith("clone:")) {
                const r = await after(
                  api.notetypesClone(Number(from.slice(6)), name),
                  STRINGS.add.added,
                );
                if (r.status === "ok") setChosen(r.data.output as NotetypeId);
                return;
              }
              const stock = await api.notetypesStock(from as StockNotetypeKind);
              if (stock.status !== "ok") {
                toast.show({ title: STRINGS.common.errorTitle, kind: "error" });
                return;
              }
              const r = await after(api.notetypesAdd({ ...stock.data, name }), STRINGS.add.added);
              if (r.status === "ok") setChosen(r.data.output as NotetypeId);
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
              const id = pending.nt.id;
              setPending(null);
              const got = await api.notetypesGet(id);
              if (got.status !== "ok" || !got.data) {
                toast.show({ title: STRINGS.common.errorTitle, kind: "error" });
                return;
              }
              await after(api.notetypesUpdate({ ...got.data, name }), STRINGS.rename.done);
            }}
          />
        )}
        <Alert
          open={pending?.kind === "delete"}
          onOpenChange={(open) => {
            if (!open) setPending(null);
          }}
          title={STRINGS.remove.title(pending?.kind === "delete" ? pending.nt.name : "")}
          message={STRINGS.remove.body(pending?.kind === "delete" ? pending.nt.useCount : 0)}
          confirmLabel={STRINGS.remove.confirm}
          cancelLabel={STRINGS.common.cancel}
          destructive
          onConfirm={() => {
            if (pending?.kind === "delete")
              void after(api.notetypesRemove(pending.nt.id), STRINGS.remove.done);
            setPending(null);
          }}
        />
      </div>
    </div>
  );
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
  onAdd: (from: string, name: string) => Promise<void>;
}) {
  const initial = cloneFrom !== null ? `clone:${cloneFrom}` : "basic";
  const [from, setFrom] = useState(initial);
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
            onClick={() => {
              void onAdd(from, name.trim());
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
            }}
          />
        </FormField>
        <FormField label={STRINGS.add.name} error={taken ? STRINGS.name.duplicate : undefined}>
          <TextField value={name} onValueChange={setName} invalid={!valid} />
        </FormField>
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
  onRename: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState(nt.name);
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
            onClick={() => {
              void onRename(name.trim());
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
        onValueChange={setName}
        invalid={!valid}
      />
      {!valid && <p className="pt-1 text-footnote text-danger-text">{STRINGS.rename.invalid}</p>}
    </Dialog>
  );
}

/** The editing area for one note type: loads it, holds the draft, saves with confirmation. */
export function NotetypeDetail({
  api,
  id,
  onSaved,
}: {
  api: NotetypesApi;
  id: NotetypeId;
  onSaved: () => void;
}) {
  const [loaded, reload] = useAsync(() => api.notetypesGet(id), true);
  if (loaded.state === "loading" || loaded.state === "idle")
    return <Loading label={STRINGS.detail.loading} />;
  if (loaded.state === "error")
    return <ErrorView error={loaded.error} onRetry={() => void reload()} />;
  if (!loaded.data) return null;
  return <Editor api={api} saved={loaded.data} onSaved={onSaved} />;
}

function Editor({
  api,
  saved,
  onSaved,
}: {
  api: NotetypesApi;
  saved: Notetype;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState(saved);
  const [confirm, setConfirm] = useState<{ removals: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const dirty = isDirty(saved, draft);
  const schema = isSchemaChange(saved, draft);

  const commit = async () => {
    setSaving(true);
    setSaveError(null);
    const r = await api.notetypesUpdate(draft);
    setSaving(false);
    if (r.status === "ok") {
      toast.show({ title: STRINGS.detail.saved, kind: "success" });
      onSaved();
    } else {
      setSaveError(r.error.message);
    }
  };
  const save = async () => {
    if (!schema) {
      await commit();
      return;
    }
    const removals = await api.notetypesCardRemovals(draft);
    setConfirm({ removals: removals.status === "ok" ? removals.data : 0 });
  };

  return (
    <Tabs defaultValue="fields" className={PANEL}>
      <header className="flex flex-wrap items-center gap-3 border-b border-separator px-5 pt-3">
        <h2 className="text-title-3 text-label">{saved.name}</h2>
        <div className="flex-1" />
        {saveError !== null && (
          <span role="alert" className="text-footnote text-danger-text" title={saveError}>
            {STRINGS.common.saveFailed}
          </span>
        )}
        {dirty && (
          <span className="text-footnote text-label-2" role="status">
            {schema ? STRINGS.schema.badge : STRINGS.detail.unsaved}
          </span>
        )}
        <Button
          disabled={!dirty || saving}
          onClick={() => {
            setDraft(saved);
          }}
        >
          {STRINGS.detail.discard}
        </Button>
        <Button
          variant="primary"
          disabled={!dirty}
          loading={saving}
          onClick={() => {
            void save();
          }}
        >
          {STRINGS.detail.save}
        </Button>
        <div className="basis-full">
          <TabList label={STRINGS.detail.tabs}>
            <Tab value="fields">{STRINGS.detail.fields}</Tab>
            <Tab value="cards">{STRINGS.detail.cards}</Tab>
            <Tab value="options">{STRINGS.detail.options}</Tab>
          </TabList>
        </div>
      </header>
      <TabPanel value="fields" className={PANEL}>
        <FieldsTab draft={draft} onChange={setDraft} />
      </TabPanel>
      <TabPanel value="cards" className={PANEL}>
        <CardsTab api={api} saved={saved} draft={draft} onChange={setDraft} />
      </TabPanel>
      <TabPanel value="options" className={PANEL}>
        <OptionsTab draft={draft} onChange={setDraft} />
      </TabPanel>
      <Alert
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={STRINGS.schema.title}
        message={
          confirm && confirm.removals > 0
            ? `${STRINGS.schema.body} ${STRINGS.schema.removals(confirm.removals)}`
            : STRINGS.schema.body
        }
        confirmLabel={STRINGS.schema.confirm}
        cancelLabel={STRINGS.common.cancel}
        destructive={(confirm?.removals ?? 0) > 0}
        onConfirm={async () => {
          setConfirm(null);
          await commit();
        }}
      />
    </Tabs>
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
