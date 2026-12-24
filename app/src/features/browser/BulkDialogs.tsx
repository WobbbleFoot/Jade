/** Dialogs for Browser bulk actions (P11.10). Each one collects input; `BulkActions` runs the op. */
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { Checkbox } from "../../design/primitives/Checkbox";
import { cx } from "../../design/primitives/cx";
import { Dialog } from "../../design/primitives/Dialog";
import {
  FIELD_LAYOUT,
  FORM_SECTION_BODY_SHEET,
  FORM_SECTION_HEADER,
} from "../../design/primitives/Field";
import { Select } from "../../design/primitives/Select";
import { Stepper } from "../../design/primitives/Stepper";
import { TextField } from "../../design/primitives/TextField";
import type {
  AppError,
  DuplicateGroup,
  Notetype,
  NotetypeId,
  RepositionOptions,
  TimestampMillis,
} from "../../ipc/bindings";
import { featureEnabled } from "../../platform/features";
import { useAsync } from "../maintenance/api";
import { EDIT_STRINGS } from "../editor/edit-strings";
import { Loading } from "../maintenance/shared";
import { isInvalidSearch } from "./api";
import { ACTIONS } from "./actions-strings";
import { type BulkApi, tagList, validDueDays } from "./bulk";
import { deckNames } from "./model";
import { STRINGS } from "./strings";
import { westernDigits } from "../../i18n/numbers";

interface Base {
  open: boolean;
  onClose: () => void;
  busy: boolean;
}

function Footer({
  onCancel,
  confirm,
  onConfirm,
  disabled,
  busy,
  destructive,
}: {
  onCancel: () => void;
  confirm: string;
  onConfirm: () => void;
  disabled?: boolean;
  busy: boolean;
  destructive?: boolean;
}) {
  return (
    <>
      <Button variant="secondary" onClick={onCancel}>
        {ACTIONS.cancel}
      </Button>
      <Button
        variant={destructive ? "destructive" : "primary"}
        loading={busy}
        disabled={disabled === true || busy}
        onClick={onConfirm}
      >
        {confirm}
      </Button>
    </>
  );
}

/** A label above a field (§3 Inputs): `ui` in the secondary label colour. */
const FIELD_LABEL = "text-ui text-label-2";
/** A row in a grouped list on the dialog (§3 grouped form): label `reading`, control right. */
const ROW = FIELD_LAYOUT.row;
/** A checkbox row in a group: the row height, its label in `reading` (CustomStudyDialog's list). */
const CHECK_ROW = "min-h-(--row-list) px-3 py-2";

/**
 * Grouped options on a dialog (§3 Tile, "On a sheet or dialog"): a tile on the quiet fill with
 * inset hairlines between rows. Never inside another tile.
 */
function SheetGroup({ children }: { children: ReactNode }) {
  return (
    <div data-tile="" className={FORM_SECTION_BODY_SHEET}>
      {children}
    </div>
  );
}

/** A checkbox as a row of a `SheetGroup`. */
function CheckRow({
  label,
  checked,
  onCheckedChange,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (on: boolean) => void;
}) {
  return (
    <Checkbox
      className={CHECK_ROW}
      label={<span className="text-reading">{label}</span>}
      checked={checked}
      onCheckedChange={onCheckedChange}
    />
  );
}

/** A visible label wrapping its control, so the accessible name is the visible text. */
function Labelled({
  label,
  help,
  children,
}: {
  label: string;
  help?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className={FIELD_LABEL}>{label}</span>
      {children}
      {help !== undefined && <span className="text-fine text-label-2">{help}</span>}
    </label>
  );
}

export function DeckDialog({
  api,
  open,
  onClose,
  busy,
  onConfirm,
}: Base & { api: BulkApi; onConfirm: (deckName: string) => void }) {
  const s = ACTIONS.deckDialog;
  const [tree] = useAsync(() => api.decksTree(), open);
  const names = tree.state === "ok" ? deckNames(tree.data, true) : [];
  const [deck, setDeck] = useState<string | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      size="sm"
      title={s.title}
      footer={
        <Footer
          onCancel={onClose}
          confirm={s.confirm}
          disabled={deck === null}
          busy={busy}
          onConfirm={() => {
            if (deck !== null) onConfirm(deck);
          }}
        />
      }
    >
      <div className="flex flex-col gap-1">
        <span id="bulk-deck-label" className={FIELD_LABEL}>
          {s.label}
        </span>
        <Select
          aria-labelledby="bulk-deck-label"
          options={names.map((n) => ({ value: n, label: n }))}
          value={deck}
          onValueChange={setDeck}
        />
      </div>
    </Dialog>
  );
}

export function TagsDialog({
  open,
  onClose,
  busy,
  remove,
  onConfirm,
}: Base & { remove: boolean; onConfirm: (tags: string) => void }) {
  const s = ACTIONS.tagsDialog;
  const [text, setText] = useState("");
  const tags = tagList(text);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      size="sm"
      title={remove ? s.removeTitle : s.addTitle}
      footer={
        <Footer
          onCancel={onClose}
          confirm={remove ? s.remove : s.add}
          disabled={tags === ""}
          busy={busy}
          onConfirm={() => {
            onConfirm(tags);
          }}
        />
      }
    >
      <Labelled label={s.label} help={s.help}>
        <TextField
          value={text}
          onValueChange={setText}
          spellCheck={false}
          onKeyDown={(e) => {
            if (e.key === "Enter" && tags !== "") onConfirm(tags);
          }}
        />
      </Labelled>
    </Dialog>
  );
}

export function ForgetDialog({
  open,
  onClose,
  busy,
  onConfirm,
}: Base & { onConfirm: (o: { restorePosition: boolean; resetCounts: boolean }) => void }) {
  const s = ACTIONS.forgetDialog;
  const [restorePosition, setRestore] = useState(true);
  const [resetCounts, setReset] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      size="sm"
      title={s.title}
      footer={
        <Footer
          onCancel={onClose}
          confirm={s.confirm}
          busy={busy}
          onConfirm={() => {
            onConfirm({ restorePosition, resetCounts });
          }}
        />
      }
    >
      <SheetGroup>
        <CheckRow label={s.restore} checked={restorePosition} onCheckedChange={setRestore} />
        <CheckRow label={s.reset} checked={resetCounts} onCheckedChange={setReset} />
      </SheetGroup>
    </Dialog>
  );
}

export function DueDialog({
  open,
  onClose,
  busy,
  onConfirm,
}: Base & { onConfirm: (days: string) => void }) {
  const s = ACTIONS.dueDialog;
  const [text, setText] = useState("0");
  const ok = validDueDays(text);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      size="sm"
      title={s.title}
      footer={
        <Footer
          onCancel={onClose}
          confirm={s.confirm}
          disabled={!ok}
          busy={busy}
          onConfirm={() => {
            onConfirm(text.replace(/\s+/g, ""));
          }}
        />
      }
    >
      <Labelled label={s.label} help={s.help}>
        <TextField
          value={text}
          onValueChange={(v) => {
            setText(westernDigits(v));
          }}
          invalid={!ok}
          spellCheck={false}
        />
      </Labelled>
      {!ok && (
        <p role="alert" className="pt-1 text-ui text-danger-text">
          {s.invalid}
        </p>
      )}
    </Dialog>
  );
}

export function RepositionDialog({
  open,
  onClose,
  busy,
  onConfirm,
}: Base & { onConfirm: (o: RepositionOptions) => void }) {
  const s = ACTIONS.repositionDialog;
  const [start, setStart] = useState(0);
  const [step, setStep] = useState(1);
  const [randomize, setRandomize] = useState(false);
  const [shiftExisting, setShift] = useState(false);
  // Ids come from the field, not its label: a space in an id ("Start position") splits
  // `aria-labelledby` into two ids that don't exist, and the field loses its name.
  const id = useId();
  const stepper = (
    field: "start" | "step",
    label: string,
    value: number,
    set: (n: number) => void,
    min: number,
  ) => (
    <div className={ROW}>
      <span id={`${id}-${field}`} className="text-reading text-label">
        {label}
      </span>
      <Stepper
        aria-labelledby={`${id}-${field}`}
        value={value}
        min={min}
        max={9_999_999}
        decrementLabel={`Decrease ${label}`}
        incrementLabel={`Increase ${label}`}
        onValueChange={(v) => {
          if (v !== null) set(v);
        }}
      />
    </div>
  );
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      size="sm"
      title={s.title}
      footer={
        <Footer
          onCancel={onClose}
          confirm={s.confirm}
          busy={busy}
          onConfirm={() => {
            onConfirm({ start, step, randomize, shiftExisting });
          }}
        />
      }
    >
      <SheetGroup>
        {stepper("start", s.start, start, setStart, 0)}
        {stepper("step", s.step, step, setStep, 1)}
        <CheckRow label={s.randomize} checked={randomize} onCheckedChange={setRandomize} />
        <CheckRow label={s.shift} checked={shiftExisting} onCheckedChange={setShift} />
      </SheetGroup>
    </Dialog>
  );
}

export interface ReplaceInput {
  search: string;
  replacement: string;
  fieldName: string | null;
  tags: boolean;
  regex: boolean;
  matchCase: boolean;
}

export function ReplaceDialog({
  open,
  onClose,
  busy,
  noteCount,
  fieldNames,
  onConfirm,
}: Base & {
  noteCount: number;
  fieldNames: readonly string[];
  onConfirm: (r: ReplaceInput) => void;
}) {
  const s = ACTIONS.replaceDialog;
  const [search, setSearch] = useState("");
  const [replacement, setReplacement] = useState("");
  const [target, setTarget] = useState("__all");
  const [regex, setRegex] = useState(false);
  const [matchCase, setMatchCase] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      size="md"
      title={s.title}
      description={s.selectedOnly(noteCount)}
      footer={
        <Footer
          onCancel={onClose}
          confirm={s.confirm}
          disabled={search === ""}
          busy={busy}
          onConfirm={() => {
            onConfirm({
              search,
              replacement,
              fieldName: target === "__all" || target === "__tags" ? null : target,
              tags: target === "__tags",
              regex,
              matchCase,
            });
          }}
        />
      }
    >
      <div className="flex flex-col gap-3">
        <Labelled label={s.find}>
          <TextField value={search} onValueChange={setSearch} spellCheck={false} />
        </Labelled>
        <Labelled label={s.replace}>
          <TextField value={replacement} onValueChange={setReplacement} spellCheck={false} />
        </Labelled>
        <div className="flex flex-col gap-1">
          <span id="bulk-replace-in" className={FIELD_LABEL}>
            {s.in}
          </span>
          <Select
            aria-labelledby="bulk-replace-in"
            options={[
              { value: "__all", label: s.allFields },
              { value: "__tags", label: s.tags },
              ...fieldNames.map((f) => ({ value: f, label: f })),
            ]}
            value={target}
            onValueChange={setTarget}
          />
        </div>
        <SheetGroup>
          <CheckRow label={s.regex} checked={regex} onCheckedChange={setRegex} />
          <CheckRow label={s.matchCase} checked={matchCase} onCheckedChange={setMatchCase} />
        </SheetGroup>
      </div>
    </Dialog>
  );
}

/** Field/template mapping for Change Note Type. Core does the change and the card removal. */
/** The selected notes' type, or why there is none: being read, not readable, or not one type. */
export type NotetypeSource = Notetype | "loading" | "failed" | "mixed";

export function NotetypeDialog({
  api,
  open,
  onClose,
  busy,
  from: opened,
  problem = null,
  onRetry,
  onConfirm: confirm,
}: Base & {
  api: BulkApi;
  /** The source type; a new object (it was read again) starts the dialog over. */
  from: Notetype | null;
  /** Why there is no source type. */
  problem?: Extract<NotetypeSource, string> | null;
  /** Reads it again, after "failed". */
  onRetry?: () => void;
  onConfirm: (
    to: NotetypeId,
    fields: (number | null)[],
    templates: (number | null)[] | null,
    currentSchema: TimestampMillis,
  ) => void;
}) {
  const s = ACTIONS.notetypeDialog;
  const [names] = useAsync(() => api.notetypesNames(), open);
  const [toId, setToId] = useState<NotetypeId | null>(null);
  const [to, setTo] = useState<Notetype | null>(null);
  const [fields, setFields] = useState<(number | null)[]>([]);
  const [templates, setTemplates] = useState<(number | null)[]>([]);
  /** The source type as read with the mapping, whose positions name its fields. */
  const [source, setSource] = useState<Notetype | null>(null);
  const from = source ?? opened;
  /** The schema the mapping was made for: core refuses it once that has moved on. */
  const [schema, setSchema] = useState<TimestampMillis>(0);
  const onConfirm = (id: NotetypeId, f: typeof fields, t: typeof templates | null) => {
    confirm(id, f, t, schema);
  };
  /** Counts choices, so a slow answer for an earlier one is dropped. */
  const request = useRef(0);

  // Each opening, and each reading of the source type, starts over: a kept mapping would name the
  // wrong fields. Set while rendering, so the old one is never on screen.
  const session = open ? (opened ?? "none") : null;
  const [lastSession, setLastSession] = useState(session);
  if (session !== lastSession) {
    setLastSession(session);
    if (session !== null) {
      setToId(null);
      setTo(null);
      setSource(null);
    }
  }
  useEffect(() => {
    request.current += 1;
  }, [session]);

  const choose = async (id: NotetypeId) => {
    if (!opened) return;
    const mine = ++request.current;
    setToId(id);
    // The mapping and its schema first, then the names to show with it: whatever changes from
    // here on moves the schema, so what is shown is what core will do.
    const map = await api.notetypesChangeDefaults(opened.id, id);
    const [was, r] = await Promise.all([api.notetypesGet(opened.id), api.notetypesGet(id)]);
    if (request.current !== mine) return;
    const old = was.status === "ok" ? was.data : null;
    const nt = r.status === "ok" && map.status === "ok" && old ? r.data : null;
    setTo(nt);
    if (!nt || !old || map.status !== "ok") return;
    setSource(old);
    setSchema(map.data.currentSchema);
    // Core's default mapping, same names first; the user can change it.
    setFields(map.data.newFields);
    // Core maps no card types for cloze and refuses any sent (BROWSE-WIRE sends none).
    setTemplates(
      map.data.newTemplates ?? nt.templates.map((_, i) => (i < old.templates.length ? i : null)),
    );
  };

  // Core maps card types only between two normal note types. With cloze on either side the cards
  // keep their numbers, and a normal target deletes the ones it has no card type for.
  const cloze = [from, to].some((nt) => nt?.config.kind === "cloze");
  const lostFields = from
    ? from.fields.filter((_, i) => !fields.includes(i)).map((f) => f.name)
    : [];
  const lostTemplates = from
    ? from.templates.filter((_, i) => !templates.includes(i)).map((t) => t.name)
    : [];
  const options = (src: readonly { name: string }[]) => [
    { value: "-1", label: s.nothing },
    ...src.map((x, i) => ({ value: String(i), label: x.name })),
  ];
  const mapRow = (
    key: string,
    label: string,
    value: number | null,
    src: readonly { name: string }[],
    set: (v: number | null) => void,
  ) => (
    <div key={key} className={ROW}>
      <span id={key} className="min-w-0 truncate text-reading text-label">
        {label}
      </span>
      <Select
        aria-labelledby={key}
        options={options(src)}
        value={String(value ?? -1)}
        onValueChange={(v) => {
          set(v === "-1" ? null : Number(v));
        }}
      />
    </div>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      size="md"
      title={s.title}
      description={from ? s.from(from.name) : problem === "mixed" ? s.mixed : undefined}
      footer={
        <Footer
          onCancel={onClose}
          confirm={s.confirm}
          disabled={!from || to?.id !== toId}
          busy={busy}
          onConfirm={() => {
            if (toId !== null) onConfirm(toId, fields, cloze ? null : templates);
          }}
        />
      }
    >
      {!from && problem === "loading" && <Loading label={EDIT_STRINGS.loading} />}
      {!from && problem === "failed" && (
        <div role="alert" className="flex flex-col items-start gap-2 text-reading text-label-2">
          <p>{STRINGS.inspector.loadFailed}</p>
          <Button onClick={onRetry}>{STRINGS.search.retry}</Button>
        </div>
      )}
      {from && (
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <span id="bulk-nt-to" className={FIELD_LABEL}>
              {s.to}
            </span>
            <Select
              aria-labelledby="bulk-nt-to"
              options={(names.state === "ok" ? names.data : []).map((n) => ({
                value: String(n.id),
                label: n.name,
              }))}
              value={toId === null ? null : String(toId)}
              onValueChange={(v) => {
                void choose(Number(v));
              }}
            />
          </div>
          {to && (
            <>
              <section aria-labelledby="bulk-nt-fields" className="flex flex-col">
                <h3 id="bulk-nt-fields" className={FORM_SECTION_HEADER}>
                  {s.fields}
                </h3>
                <SheetGroup>
                  {to.fields.map((f, i) =>
                    mapRow(`bulk-nt-f${String(i)}`, f.name, fields[i] ?? null, from.fields, (v) => {
                      setFields((a) => a.map((x, j) => (j === i ? v : x)));
                    }),
                  )}
                </SheetGroup>
              </section>
              {!cloze && (
                <section aria-labelledby="bulk-nt-templates" className="flex flex-col">
                  <h3 id="bulk-nt-templates" className={FORM_SECTION_HEADER}>
                    {s.templates}
                  </h3>
                  <SheetGroup>
                    {to.templates.map((t, i) =>
                      mapRow(
                        `bulk-nt-t${String(i)}`,
                        t.name,
                        templates[i] ?? null,
                        from.templates,
                        (v) => {
                          setTemplates((a) => a.map((x, j) => (j === i ? v : x)));
                        },
                      ),
                    )}
                  </SheetGroup>
                </section>
              )}
              <div role="status" className="flex flex-col gap-1 text-reading text-label-2">
                {cloze && to.config.kind !== "cloze" ? (
                  <p className="text-warning-text">{s.clozeAbove(to.templates.length)}</p>
                ) : (
                  <p
                    className={!cloze && lostTemplates.length > 0 ? "text-warning-text" : undefined}
                  >
                    {s.willDelete(cloze ? [] : lostTemplates)}
                  </p>
                )}
                {lostFields.length > 0 && (
                  <p className="text-warning-text">{s.fieldLost(lostFields)}</p>
                )}
                {/* A full sync is only worth naming in a build that ships sync (A-V1-HIDE-SCOPE). */}
                {featureEnabled("sync") && <p>{s.fullSync}</p>}
              </div>
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}

export function DuplicatesDialog({
  api,
  open,
  onClose,
  busy,
  onShow,
  onTag,
}: Base & {
  api: BulkApi;
  onShow: (noteIds: number[]) => void;
  onTag: (noteIds: number[]) => void;
}) {
  const s = ACTIONS.duplicatesDialog;
  const [names] = useAsync(() => api.notetypesNames(), open);
  const [ntId, setNtId] = useState<NotetypeId | null>(null);
  const [nt, setNt] = useState<Notetype | null>(null);
  const [field, setField] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [groups, setGroups] = useState<DuplicateGroup[] | null>(null);
  const [failed, setFailed] = useState<AppError | null>(null);

  const pick = async (id: NotetypeId) => {
    setNtId(id);
    setGroups(null);
    const r = await api.notetypesGet(id);
    const got = r.status === "ok" ? r.data : null;
    setNt(got);
    setField(got?.fields[0]?.name ?? null);
  };
  const runSearch = async () => {
    if (ntId === null || field === null) return;
    setFailed(null);
    const r = await api.notesFindDuplicates(ntId, field, search);
    if (r.status === "ok") setGroups(r.data.filter((g) => g.noteIds.length > 1));
    else setFailed(r.error);
  };
  const all = (groups ?? []).flatMap((g) => g.noteIds);

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
      size="lg"
      title={s.title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {ACTIONS.cancel}
          </Button>
          <Button
            variant="secondary"
            disabled={all.length === 0 || busy}
            loading={busy}
            onClick={() => {
              onTag(all);
            }}
          >
            {s.tag}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <span id="bulk-dup-nt" className={FIELD_LABEL}>
              {s.notetype}
            </span>
            <Select
              aria-labelledby="bulk-dup-nt"
              options={(names.state === "ok" ? names.data : []).map((n) => ({
                value: String(n.id),
                label: n.name,
              }))}
              value={ntId === null ? null : String(ntId)}
              onValueChange={(v) => {
                void pick(Number(v));
              }}
            />
          </div>
          <div className="flex flex-col gap-1">
            <span id="bulk-dup-field" className={FIELD_LABEL}>
              {s.field}
            </span>
            <Select
              aria-labelledby="bulk-dup-field"
              options={(nt?.fields ?? []).map((f) => ({ value: f.name, label: f.name }))}
              value={field}
              onValueChange={setField}
              disabled={!nt}
            />
          </div>
          <Labelled label={s.search}>
            <TextField value={search} onValueChange={setSearch} spellCheck={false} />
          </Labelled>
          <Button
            variant="primary"
            disabled={field === null}
            onClick={() => {
              void runSearch();
            }}
          >
            {s.run}
          </Button>
        </div>
        {failed && (
          <p role="alert" className="text-ui text-danger-text">
            {isInvalidSearch(failed) ? STRINGS.search.invalid : STRINGS.search.failed}
          </p>
        )}
        {groups !== null &&
          (groups.length === 0 ? (
            <p role="status" className="text-reading text-label-2">
              {s.none}
            </p>
          ) : (
            <ul
              aria-label={s.results}
              data-tile=""
              className={cx(FORM_SECTION_BODY_SHEET, "max-h-72 overflow-y-auto")}
            >
              {groups.map((g) => (
                <li key={g.text} className={cx(ROW, "flex-nowrap")}>
                  <span className="min-w-0 truncate text-reading text-label">
                    {s.group(g.text, g.noteIds.length)}
                  </span>
                  <Button
                    variant="plain"
                    size="sm"
                    aria-label={`${s.show(g.noteIds.length)}: ${g.text}`}
                    onClick={() => {
                      onShow(g.noteIds);
                    }}
                  >
                    {s.show(g.noteIds.length)}
                  </Button>
                </li>
              ))}
            </ul>
          ))}
      </div>
    </Dialog>
  );
}
