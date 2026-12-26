/**
 * Add window (P11.07, DESIGN_SYSTEM §5.4): note type and deck pickers, the field editor with
 * sticky fields and tags, inline warnings from core (duplicate with "Show Duplicates"), a
 * preview panel (⌘P) rendering each card in the sandboxed card frame, Add (⌘↩) with an
 * Undo / Edit toast, and a History menu of the last 30 notes added.
 */
import type { Editor } from "@tiptap/core";
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CardFrame } from "../../card-frame/CardFrame";
import { openPreviewLink } from "../../card-frame/open-link";
import { Button } from "../../design/primitives/Button";
import { Alert } from "../../design/primitives/Dialog";
import { Combobox } from "../../design/primitives/Combobox";
import { EmptyState } from "../../design/primitives/EmptyState";
import { Menu, MenuItem } from "../../design/primitives/Menu";
import { SegmentedControl } from "../../design/primitives/SegmentedControl";
import { keepToastsClear } from "../../design/primitives/toast-room";
import { toast } from "../../design/primitives/toast-store";
import { useAppearance } from "../../design/theme";
import type { AddDraft, Note, NoteFieldsState, NoteId, Notetype } from "../../ipc/bindings";
import { toastOp } from "../../ipc/undo-offer";
import { isForAnotherCollection, showNotSaved } from "../../app-frame/lost-edits";
import { refuseOpFor, showUndoRefused } from "../../app-frame/undo-refusal";
import { useActionHandlers } from "../../app-frame/useActionHandlers";
import { currentWindowKind, openBrowseOn } from "../../platform";
import { commitField, leaving, useLeaveGuard } from "../../platform/leave";
import { Loading } from "../maintenance/shared";
import { type Result, useAsync } from "../maintenance/api";
import { focusEnd } from "../editor/engine";
import { NoteEditor } from "../editor/NoteEditor";
import { useEditNoteSheet } from "../editor/useEditNoteSheet";
import { isOcclusionNotetype, storeOcclusionImage } from "../editor/occlusion/host";
import { OcclusionNoteEditorLazy } from "../editor/occlusion/OcclusionNoteEditorLazy";
import { type AddApi, defaultApi, duplicatesSearch, typed, useAddNote } from "./api";
import { useKeptDraft } from "./kept";
import { STRINGS } from "./strings";

const WARNING_KEYS: Readonly<Partial<Record<NoteFieldsState, keyof typeof STRINGS.warnings>>> = {
  duplicate: "duplicate",
  missingCloze: "missingCloze",
  notetypeNotCloze: "notetypeNotCloze",
  fieldNotCloze: "fieldNotCloze",
};

/** The cards the note can have: one per template, or one per cloze number. */
export function previewOrdinals(notetype: Notetype, note: Note): number[] {
  if (notetype.config.kind !== "cloze") return notetype.templates.map((_, i) => i);
  const nums = new Set<number>();
  for (const f of note.fields) for (const m of f.matchAll(/\{\{c(\d+)::/g)) nums.add(Number(m[1]));
  return [...nums].sort((a, b) => a - b).map((n) => n - 1);
}

/**
 * The cards adding `note` makes. Core skips a card whose front shows no filled-in field, and says so
 * (`empty`) when it renders the note as it is; when every front is empty it still makes the first.
 */
async function cardsToMake(api: AddApi, note: Note, ords: number[]): Promise<Result<number[]>> {
  const cards = await Promise.all(
    ords.map((o) =>
      api.renderNotePreview(note, o, { browser: false, partial: true, fillEmpty: false }),
    ),
  );
  const made: number[] = [];
  for (const [i, card] of cards.entries()) {
    if (card.status === "error") return card;
    if (!card.data.empty) made.push(ords[i] ?? 0);
  }
  return { status: "ok", data: made.length > 0 ? made : ords.slice(0, 1) };
}

function Preview({ api, notetype, note }: { api: AddApi; notetype: Notetype; note: Note }) {
  const { resolved } = useAppearance();
  const possible = previewOrdinals(notetype, note);
  // Several card types: core says which of them this text fills.
  const ask = notetype.config.kind !== "cloze" && possible.length > 1;
  const [made, , setMade, refreshMade] = useAsync(() => cardsToMake(api, note, possible), false);
  useEffect(() => {
    if (!ask) return;
    void refreshMade((r) => {
      if (r.status === "error") setMade({ state: "error", error: r.error });
    });
  }, [ask, note, refreshMade, setMade]);
  const known = !ask || made.state === "ok";
  const ords = !ask ? possible : made.state === "ok" ? made.data : [];
  const [pick, setPick] = useState(0);
  const ord = ords[Math.min(pick, ords.length - 1)] ?? 0;
  const [card, , setCard, refresh] = useAsync(
    () => api.renderNotePreview(note, ord, { browser: false, partial: false, fillEmpty: true }),
    false,
  );
  // MATHJAX: one frame while the note is typed, given each new card. A new frame per change would
  // load MathJax again at every key press. Another note type gets a new one (G2): `<Preview key>`.
  useEffect(() => {
    void refresh((r) => {
      if (r.status === "error") setCard({ state: "error", error: r.error });
    });
  }, [note, ord, refresh, setCard]);
  const nameFor = (o: number) =>
    notetype.config.kind === "cloze"
      ? STRINGS.previewCloze(o + 1)
      : (notetype.templates[o]?.name ?? "");

  return (
    <section aria-label={STRINGS.preview} className="flex min-h-0 w-full flex-1 flex-col gap-3 p-4">
      <p className="text-ui text-label-2">
        {!known
          ? "\u00a0"
          : ords.length === 0
            ? STRINGS.previewNone
            : STRINGS.previewTitle(ords.length)}
      </p>
      {ords.length > 1 && (
        <SegmentedControl
          aria-label={STRINGS.previewCards}
          size="sm"
          options={ords.map((o, i) => ({ value: String(i), label: nameFor(o) }))}
          value={String(Math.min(pick, ords.length - 1))}
          onValueChange={(v) => {
            setPick(Number(v));
          }}
        />
      )}
      {(ords.length > 0 || !known) &&
        (card.state === "error" || (ask && made.state === "error") ? (
          <p role="alert" className="text-ui text-danger-text">
            {STRINGS.previewFailed}
          </p>
        ) : card.state === "ok" ? (
          <CardFrame
            card={card.data}
            keepPrevious
            side="answer"
            theme={resolved.scheme}
            platform={resolved.platform}
            autoplay={false}
            title={STRINGS.previewFrame(nameFor(ord))}
            className="min-h-64 w-full flex-1 rounded-md"
            onLinkOpen={openPreviewLink}
          />
        ) : (
          <Loading label={STRINGS.loading} />
        ))}
    </section>
  );
}

/**
 * Focuses field `index`, else the first field that takes focus (a collapsed one doesn't), with the
 * caret after its text; else a field's button, so the focus always stays in the window.
 */
function focusFieldBox(root: HTMLElement, index: number) {
  const boxes = (field: string) =>
    root.querySelectorAll<HTMLElement>(`${field} [role="textbox"], ${field} textarea`);
  for (const box of [
    ...boxes(`[data-field-index="${String(index)}"]`),
    ...boxes("[data-field-index]"),
    ...root.querySelectorAll<HTMLElement>("[data-field-index] button"),
  ]) {
    box.focus();
    if (document.activeElement !== box) continue;
    if (box instanceof HTMLTextAreaElement)
      box.setSelectionRange(box.value.length, box.value.length);
    else {
      const { editor } = box as HTMLElement & { editor?: Editor };
      if (editor) focusEnd(editor);
    }
    return;
  }
}

export interface AddWindowProps {
  api?: AddApi;
  /** Open a note in the editor (toast Edit, History). Default: History opens the Edit sheet here. */
  onEdit?: (noteId: NoteId) => void;
  /** Open the Browser with a search (Show Duplicates). Default: the Browse window. */
  onShowDuplicates?: (search: string) => void;
}

const showInBrowse = (search: string) => {
  openBrowseOn(search).catch(() => {
    toast.show({ title: STRINGS.browseFailed, kind: "error" });
  });
};

export function AddWindow({
  api = defaultApi,
  onEdit,
  onShowDuplicates = showInBrowse,
}: AddWindowProps) {
  const a = useAddNote(api);
  const edit = useEditNoteSheet({ api, secondary: currentWindowKind() !== "main" });
  // Already here. The current deck needn't be the one on show, so a blank note stays where it is.
  useActionHandlers({ openAdd: () => undefined });
  const [preview, setPreview] = useState(false);
  const [focusField, setFocusField] = useState<number | undefined>(0);
  const [generation, setGeneration] = useState(0);
  const [tagText, setTagText] = useState("");

  const [occlusionEdited, setOcclusionEdited] = useState(false);
  const [occlusionSaving, setOcclusionSaving] = useState(false);
  /** The occlusion editor on show replaces one whose Save button had the focus. */
  const [occlusionNext, setOcclusionNext] = useState(false);
  const saving = a.adding || occlusionSaving;
  const [dialogOpen, setDialogOpen] = useState(false);
  // What the user has on hand that isn't in the draft.
  const pending = useRef(false);
  useLayoutEffect(() => {
    pending.current = occlusionEdited || dialogOpen;
  }, [occlusionEdited, dialogOpen]);

  // Shows what the window was opened for, once note types and decks are known and each time they
  // are read again (it was opened again). A note being added is left alone until that is over.
  const base = a.base.state === "ok" ? a.base.data : null;
  const shownFor = useRef<typeof base>(null);
  // The draft an earlier Add left: read once, before the first note. One that may have frozen that
  // Add is asked about first.
  const [suspect, setSuspect] = useState<AddDraft | null>(null);
  const [looked, setLooked] = useState(false);
  const asked = useRef<AddDraft | null>(null);
  const kept = useKeptDraft(api, a.draft, tagText, saving || suspect !== null || !looked);
  /** The question about `suspect` is answered; the alert reports that it closed after either answer. */
  const answerSuspect = (openIt: boolean) => {
    const draft = asked.current;
    asked.current = null;
    if (!draft) return;
    setSuspect(null);
    if (!openIt) {
      kept.clear();
      return;
    }
    // The file is left alone until the note is on screen.
    setLooked(false);
    void a
      .open(() => pending.current, draft)
      .then(() => {
        setGeneration((g) => g + 1);
        setLooked(true);
      });
  };
  const looking = useRef<Promise<AddDraft | null> | null>(null);
  useEffect(() => {
    if (!base || saving || shownFor.current === base) return;
    shownFor.current = base;
    const first = looking.current === null;
    looking.current ??= kept.load();
    void looking.current.then(async (found) => {
      const draft = first ? found : null;
      if (draft?.restoring) {
        asked.current = draft;
        setSuspect(draft);
      }
      await a.open(() => pending.current, draft?.restoring ? null : draft);
      if (first) setLooked(true);
    });
    // Only for new base data, or data that waited for a save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, saving]);

  // Where the fields are, and the field the user was last in (its index in the draft).
  const fieldsRef = useRef<HTMLDivElement>(null);
  const lastField = useRef<number | null>(null);
  // The draft moved to changed fields: only the field editors remount (`fieldsKey`), so a
  // half-typed tag survives. Focus goes to the user's field at its new place, so ⌘↩ still
  // reaches this window.
  useEffect(() => {
    const from = a.draft?.movedFrom;
    const root = fieldsRef.current;
    if (!from || !root) return;
    const at = from.findIndex((i) => i !== undefined && i === lastField.current);
    lastField.current = at < 0 ? null : at;
    // Still typing in the tag field or a picker (field editors are not inputs).
    if (document.activeElement instanceof HTMLInputElement) return;
    focusFieldBox(root, at);
    // Only when the layout changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.layoutRevision]);

  const occlusion = a.draft !== null && isOcclusionNotetype(a.draft.notetype);
  // Closing the window (or quitting) with a note that isn't added yet asks first.
  const leave = useLeaveGuard(
    (occlusion && occlusionEdited) || (a.draft !== null && typed(a.draft)),
    {
      busy: saving,
      onDiscard: kept.clear,
    },
  );
  // In every view: whatever is on screen, a close that is held must be able to ask.
  const question = (
    <>
      <Alert
        open={suspect !== null && !leave.open}
        onOpenChange={(open) => {
          if (!open) answerSuspect(true);
        }}
        destructive
        title={STRINGS.kept.title}
        message={STRINGS.kept.body}
        confirmLabel={STRINGS.kept.discard}
        cancelLabel={STRINGS.kept.open}
        onConfirm={() => {
          answerSuspect(false);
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
    </>
  );

  const pickNotetype = (id: number) => {
    const pick = () => {
      setOcclusionNext(false);
      a.pickNotetype(id, () => {
        toast.show({ title: STRINGS.notetypeFailed, kind: "error" });
      });
    };
    // Typed text goes along to the other note type; an image and its shapes can't.
    if (occlusion && occlusionEdited && id !== a.draft?.notetype.id) leaving(pick);
    else pick();
  };

  const add = async () => {
    if (occlusion) return;
    const sticky = a.draft?.sticky ?? [];
    const r = await a.add(tagText, kept.clear);
    if (!r) return;
    if (r === "layoutChanged") {
      toast.show({ title: STRINGS.layoutChanged, kind: "error" });
      return;
    }
    if (r.status === "error") {
      if (isForAnotherCollection(r.error)) showNotSaved();
      else toast.show({ title: STRINGS.addFailed, kind: "error" });
      return;
    }
    // It is one of the next note's tags now, unless the user typed on.
    setTagText((now) => (now === tagText ? "" : now));
    if (onEdit) {
      const id = r.data.output;
      toast.show({
        title: STRINGS.added,
        kind: "success",
        action: {
          label: STRINGS.edit,
          onAction: () => {
            onEdit(id);
          },
        },
      });
    } else {
      toastOp(
        r.data,
        STRINGS.added,
        {
          label: STRINGS.undo,
          onUndo: (step) => {
            void api.collectionUndo(refuseOpFor(currentWindowKind() !== "main"), step).then((r) => {
              if (r.status === "error") showUndoRefused(r.error);
            });
          },
        },
        { kind: "success" },
      );
    }
    // A half-typed tag would go with the old fields: it becomes one of the next note's.
    commitField();
    // Focus returns to the first non-sticky field (DESIGN_SYSTEM §5.4).
    const next = sticky.findIndex((s) => !s);
    setFocusField(next < 0 ? 0 : next);
    setGeneration((g) => g + 1);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // The question about leaving is up: its keys bubble here through React's tree.
    if (leave.open) return;
    const mod = e.metaKey || e.ctrlKey;
    // The Edit sheet's keys bubble here through React's tree.
    if (edit.noteId !== null) return;
    // So do those of a field's own dialog (a formula, a link, a recording).
    if (dialogOpen) return;
    if (mod && e.key === "Enter" && occlusion) return;
    if (mod && e.key === "Enter") {
      e.preventDefault();
      void add();
    } else if (mod && !e.shiftKey && e.key.toLowerCase() === "p") {
      e.preventDefault();
      setPreview((p) => !p);
    }
  };

  if (a.base.state === "error" || a.draftError) {
    return (
      <div role="alert" className="flex h-full w-full flex-1 flex-col justify-center bg-window">
        <EmptyState
          title={STRINGS.loadFailed}
          action={
            <Button
              onClick={() => {
                void a.reloadBase();
              }}
            >
              {STRINGS.retry}
            </Button>
          }
        />
        {question}
      </div>
    );
  }
  if (!base || !a.draft) {
    return (
      <div className="flex h-full w-full flex-1 flex-col bg-window">
        <Loading label={STRINGS.loading} />
        {question}
      </div>
    );
  }

  const d = a.draft;
  const warningKey = WARNING_KEYS[a.check];

  return (
    // ⌘↩ adds, ⌘P toggles the preview, anywhere in the window.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 bg-window" onKeyDown={onKeyDown}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-separator px-4 py-3">
          <div className="flex min-w-48 flex-1 flex-col gap-1">
            <span id="add-notetype" className="text-ui text-label-2">
              {STRINGS.notetype}
            </span>
            <Combobox
              aria-labelledby="add-notetype"
              triggerLabel={STRINGS.notetype}
              emptyLabel={STRINGS.noMatch}
              options={base.notetypes.map((n) => ({ value: String(n.id), label: n.name }))}
              value={String(d.notetype.id)}
              onValueChange={(v) => {
                if (v !== null) pickNotetype(Number(v));
              }}
            />
          </div>
          <div className="flex min-w-48 flex-1 flex-col gap-1">
            <span id="add-deck" className="text-ui text-label-2">
              {STRINGS.deck}
            </span>
            <Combobox
              aria-labelledby="add-deck"
              triggerLabel={STRINGS.deck}
              emptyLabel={STRINGS.noMatch}
              options={base.decks.map((x) => ({ value: String(x.id), label: x.name }))}
              value={d.deckId === null ? null : String(d.deckId)}
              onValueChange={(v) => {
                if (v !== null) a.setDeck(Number(v));
              }}
            />
          </div>
          <div className="flex items-end gap-2 self-end">
            <Menu
              label={STRINGS.history}
              align="end"
              trigger={<Button variant="secondary">{STRINGS.history}</Button>}
            >
              {a.history.length === 0 ? (
                <MenuItem disabled>{STRINGS.historyEmpty}</MenuItem>
              ) : (
                a.history.map((h) => (
                  <MenuItem
                    key={h.id}
                    onSelect={() => {
                      (onEdit ?? edit.open)(h.id);
                    }}
                  >
                    {h.label === "" ? `#${String(h.id)}` : h.label}
                  </MenuItem>
                ))
              )}
            </Menu>
            {!occlusion && (
              <Button
                variant="secondary"
                aria-pressed={preview}
                onClick={() => {
                  setPreview((p) => !p);
                }}
              >
                {preview ? STRINGS.hidePreview : STRINGS.preview}
              </Button>
            )}
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div
            ref={fieldsRef}
            // The occlusion editor's Save is the last thing in this list, not a bar: the space under
            // it lets it scroll clear of a message at the bottom of the window.
            className={`mx-auto flex w-full max-w-measure flex-col gap-3 p-4 ${occlusion ? "pb-28" : ""}`}
            onFocusCapture={(e) => {
              const field = e.target.closest<HTMLElement>("[data-field-index]");
              if (field) lastField.current = Number(field.dataset["fieldIndex"]);
            }}
          >
            {occlusion ? (
              d.deckId === null ? null : (
                <OcclusionNoteEditorLazy
                  key={`io-${String(d.notetype.id)}-${String(generation)}`}
                  target={{
                    kind: "add",
                    deckId: d.deckId,
                    note: {
                      image: "",
                      occlusions: [],
                      header: "",
                      backExtra: "",
                      tags: d.note.tags,
                      occludeInactive: true,
                    },
                  }}
                  onImage={(file) => storeOcclusionImage(file, api)}
                  onDirtyChange={setOcclusionEdited}
                  onSavingChange={setOcclusionSaving}
                  focusOnMount={occlusionNext}
                  onSaved={() => {
                    toast.show({ title: STRINGS.added, kind: "success" });
                    setOcclusionNext(true);
                    setGeneration((g) => g + 1);
                  }}
                />
              )
            ) : (
              <NoteEditor
                key={`${String(d.notetype.id)}-${String(generation)}`}
                fields={d.notetype.fields.map((f, i) => ({
                  name: f.name,
                  description: f.config.description === "" ? undefined : f.config.description,
                  plainText: f.config.plainText,
                  rtl: f.config.rtl,
                  font: f.config.fontName === "" ? undefined : f.config.fontName,
                  // Read when the fields are built: text that just moved in is never hidden.
                  collapsed: f.config.collapsed && d.note.fields[i] === d.started[i],
                }))}
                values={d.note.fields}
                onValuesChange={a.setFields}
                tags={d.note.tags}
                onTagsChange={a.setTags}
                tagText={tagText}
                onTagTextChange={setTagText}
                allTags={base.tags}
                sticky={d.sticky}
                onStickyChange={a.setSticky}
                mediaApi={api}
                onDialogChange={setDialogOpen}
                fieldsKey={a.layoutRevision}
                // After a move to changed fields the effect above places the focus.
                focusField={d.movedFrom ? undefined : focusField}
              />
            )}
            {!occlusion && warningKey && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-2 text-ui text-warning-text"
              >
                <span>{STRINGS.warnings[warningKey]}</span>
                {a.check === "duplicate" && (
                  <Button
                    variant="plain"
                    size="sm"
                    onClick={() => {
                      onShowDuplicates(duplicatesSearch(d.notetype.id, d.note.fields[0] ?? ""));
                    }}
                  >
                    {STRINGS.warnings.showDuplicates}
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
        {!occlusion && (
          <div
            ref={keepToastsClear}
            className="flex items-center justify-end gap-2 border-t border-separator px-4 py-3"
          >
            <Button
              variant="primary"
              loading={a.adding}
              disabled={a.check === "empty" || d.deckId === null}
              onClick={() => {
                void add();
              }}
            >
              {STRINGS.add}
            </Button>
          </div>
        )}
      </div>
      {preview && !occlusion && (
        <aside
          aria-label={STRINGS.preview}
          className="flex min-h-0 w-[clamp(18rem,40%,32rem)] shrink-0 flex-col border-s border-separator bg-content"
        >
          <Preview
            key={`${String(d.notetype.id)}-${String(a.layoutRevision)}`}
            api={api}
            notetype={d.notetype}
            note={d.note}
          />
        </aside>
      )}
      {question}
      {edit.sheet}
    </div>
  );
}
