/**
 * Editing a note in context (P11.08, DESIGN_SYSTEM §5.3/§5.4): a sheet over the reviewer that
 * edits the shown card's note with the same `NoteEditor` as the Add window. Save writes through
 * `notes_update` with the field names the sheet rendered and the note as it was read: core writes
 * what was edited since, on top of the note as it is by then (NOTE-BASE; nothing when unchanged),
 * but refuses with Conflict when the note type's fields were reordered, renamed, added or removed since it opened (crates/core/src/notes/mod.rs
 * `update_note_checked`, NOTE-UPDATE-LAYOUT-GUARD); the Conflict state below offers Reload. The host
 * then refreshes the card via `onSaved`. Undo in the toast reverts the
 * edit through core undo. No card HTML is rendered here: the reviewer's sandboxed frame shows
 * the result.
 */
import { isForAnotherCollection } from "../../app-frame/lost-edits";
import { refuseOpFor, showUndoRefused } from "../../app-frame/undo-refusal";
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "../../design/primitives/Button";
import { cx } from "../../design/primitives/cx";
import { Alert, Sheet } from "../../design/primitives/Dialog";
import { TILE_ON_SHEET } from "../../design/primitives/Tile";
import { toast } from "../../design/primitives/toast-store";
import { commands, type Note, type NoteId, type Notetype } from "../../ipc/bindings";
import { toastOp } from "../../ipc/undo-offer";
import { useLeaveGuard, leaving } from "../../platform/leave";
import { type Result, useAsync } from "../maintenance/api";
import { Loading } from "../maintenance/shared";
import { EDIT_STRINGS as S } from "./edit-strings";
import { NoteEditor } from "./NoteEditor";
import { withTypedTags } from "./tags";

export type EditNoteApi = Pick<
  typeof commands,
  "notesGet" | "notetypesGet" | "notesUpdate" | "tagsAll" | "collectionUndo" | "mediaAddFile"
>;

export interface EditNoteSheetProps {
  noteId: NoteId;
  /** Called after a save or an undo of it (the reviewer re-renders the card). */
  onSaved?: (() => void) | undefined;
  onClose: () => void;
  api?: EditNoteApi;
  /** The sheet is in a window other than main: its Undo leaves an answer alone. */
  secondary?: boolean;
}

interface Loaded {
  note: Note;
  notetype: Notetype;
  tags: string[];
}

async function load(api: EditNoteApi, id: NoteId, tries = 3): Promise<Result<Loaded>> {
  const note = await api.notesGet(id);
  if (note.status === "error") return note;
  if (!note.data) return { status: "error", error: { kind: "NotFound", message: "note" } };
  const [nt, tags] = await Promise.all([api.notetypesGet(note.data.notetypeId), api.tagsAll()]);
  if (nt.status === "error") return nt;
  if (!nt.data) return { status: "error", error: { kind: "NotFound", message: "note type" } };
  // A field reorder between the two reads rewrites the note: read it again, so the fields shown
  // match the layout read. A save against a stale layout is refused anyway (Conflict).
  const again = await api.notesGet(id);
  if (JSON.stringify(again) !== JSON.stringify(note)) {
    if (tries > 1) return load(api, id, tries - 1);
    return { status: "error", error: { kind: "Conflict", message: "note changed while loading" } };
  }
  return {
    status: "ok",
    data: {
      note: note.data,
      notetype: nt.data,
      tags: tags.status === "ok" ? tags.data.map((t) => t.name) : [],
    },
  };
}

export function EditNoteSheet({
  noteId,
  onSaved,
  onClose,
  api = commands,
  secondary = false,
}: EditNoteSheetProps) {
  const [loaded, reload] = useAsync(() => load(api, noteId), true);
  // Esc asks the form to close (it checks for unsaved edits); with no form listening, just close.
  const [closeRequests] = useState(() => new EventTarget());
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (open) return;
        if (closeRequests.dispatchEvent(new Event("close", { cancelable: true }))) onClose();
      }}
      title={S.title}
      size="lg"
    >
      {loaded.state === "loading" && <Loading label={S.loading} />}
      {loaded.state === "error" && (
        <div role="alert" className="flex flex-col items-start gap-2 text-reading text-label-2">
          <span>{S.loadFailed}</span>
          <div className="flex gap-2">
            <Button
              onClick={() => {
                void reload();
              }}
            >
              {S.retry}
            </Button>
            <Button variant="plain" onClick={onClose}>
              {S.cancel}
            </Button>
          </div>
        </div>
      )}
      {loaded.state === "ok" && (
        <Form
          key={String(loaded.data.note.mtime)}
          initial={loaded.data}
          api={api}
          onSaved={onSaved}
          secondary={secondary}
          onClose={onClose}
          closeRequests={closeRequests}
          onReload={() => {
            void reload();
          }}
        />
      )}
    </Sheet>
  );
}

const differs = (a: Pick<Note, "fields" | "tags">, b: Pick<Note, "fields" | "tags">): boolean =>
  a.fields.some((f, i) => f !== b.fields[i]) || a.tags.join(" ") !== b.tags.join(" ");

function Form({
  initial,
  api,
  onSaved,
  secondary,
  onClose,
  closeRequests,
  onReload,
}: {
  initial: Loaded;
  api: EditNoteApi;
  onSaved: (() => void) | undefined;
  secondary: boolean;
  onClose: () => void;
  /** Fires "close" when the sheet is dismissed (Esc); the form answers with `close`. */
  closeRequests: EventTarget;
  onReload: () => void;
}) {
  const [fields, setFields] = useState(initial.note.fields);
  const [tags, setTags] = useState(initial.note.tags);
  const [tagText, setTagText] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [status, setStatus] = useState<"idle" | "saving" | "failed" | "conflict">("idle");
  /** What core has: the note as loaded, or as last saved from here. */
  const [stored, setStored] = useState({ fields: initial.note.fields, tags: initial.note.tags });
  // With the tag still being typed: it is saved too, and closing asks about it.
  const finalTags = withTypedTags(tags, tagText);
  /** The latest text and tags, for code that runs after a save. */
  const latest = useRef({ fields, tags: finalTags });
  useLayoutEffect(() => {
    latest.current = { fields, tags: withTypedTags(tags, tagText) };
  }, [fields, tags, tagText]);

  const dirty = differs({ fields, tags: finalTags }, stored);
  // One question for the sheet (Cancel, Esc) and for its window (close, Quit).
  const leave = useLeaveGuard(dirty, { busy: status === "saving", onDiscard: onClose });

  const undo = async (step: number) => {
    const r = await api.collectionUndo(refuseOpFor(secondary), step);
    if (r.status === "ok") {
      onSaved?.();
      toast.show({ title: S.undone, kind: "success" });
    } else if (!showUndoRefused(r.error)) {
      toast.show({ title: S.undoFailed, kind: "error" });
    }
  };

  const save = async () => {
    if (status === "saving") return;
    if (!dirty) {
      onClose();
      return;
    }
    setStatus("saving");
    const sent = { fields, tags: finalTags };
    // A call that throws failed too: a close would wait for it for ever.
    const r = await api
      .notesUpdate(
        { ...initial.note, ...sent },
        initial.notetype.fields.map((f) => f.name),
        stored,
      )
      .catch(() => null);
    if (r?.status !== "ok") {
      const changed = r?.error.kind === "Conflict" && !isForAnotherCollection(r.error);
      setStatus(changed ? "conflict" : "failed");
      return;
    }
    onSaved?.();
    toastOp(
      r.data,
      S.saved,
      {
        label: S.undo,
        onUndo: (step) => {
          void undo(step);
        },
      },
      { id: "edit-note", kind: "success" },
    );
    if (differs(latest.current, sent)) {
      // Typed on during the save: that text isn't saved, so the sheet stays (and asks) with it.
      setStored(sent);
      setStatus("idle");
      return;
    }
    onClose();
    leave.saved();
  };

  const close = () => {
    // Discard closes the sheet (`onDiscard`); nothing else is asked for.
    if (dirty) leaving(() => undefined);
    else onClose();
  };
  useEffect(() => {
    const onRequest = (e: Event) => {
      e.preventDefault(); // handled here: do not close the sheet unasked
      close();
    };
    closeRequests.addEventListener("close", onRequest);
    return () => {
      closeRequests.removeEventListener("close", onRequest);
    };
  });

  const onKeyDown = (e: KeyboardEvent) => {
    // The question about leaving is up, or a field's own dialog: their keys bubble here through
    // React's tree.
    if (leave.open || dialogOpen) return;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void save();
    }
  };

  return (
    // ⌘↩ saves from anywhere in the sheet.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className="flex flex-col gap-3" onKeyDown={onKeyDown}>
      <NoteEditor
        fields={initial.notetype.fields.map((f) => ({
          name: f.name,
          description: f.config.description === "" ? undefined : f.config.description,
          plainText: f.config.plainText,
          rtl: f.config.rtl,
          font: f.config.fontName === "" ? undefined : f.config.fontName,
          collapsed: f.config.collapsed,
        }))}
        values={fields}
        onValuesChange={setFields}
        onDialogChange={setDialogOpen}
        tags={tags}
        onTagsChange={setTags}
        tagText={tagText}
        onTagTextChange={setTagText}
        allTags={initial.tags}
        mediaApi={api}
      />
      {status === "failed" && (
        <p role="alert" className="text-ui text-danger-text">
          {S.saveFailed}
        </p>
      )}
      {status === "conflict" && (
        <div
          role="alert"
          data-tile=""
          className={cx(
            TILE_ON_SHEET,
            "flex flex-wrap items-center justify-between gap-2 p-4 text-ui text-warning-text",
          )}
        >
          <span>
            <strong className="font-semibold">{S.conflictTitle}.</strong> {S.conflictBody}
          </span>
          <Button size="sm" onClick={onReload}>
            {S.reload}
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span role="status" className="text-fine text-label-2">
          {status === "saving" ? S.savingIndicator : dirty ? S.unsavedIndicator : ""}
        </span>
        <div className="flex gap-2">
          <Button variant="plain" onClick={close}>
            {S.cancel}
          </Button>
          <Button
            variant="primary"
            disabled={status === "saving" || status === "conflict"}
            onClick={() => {
              void save();
            }}
          >
            {S.save}
          </Button>
        </div>
      </div>
      <Alert
        open={leave.open}
        onOpenChange={(open) => {
          if (!open) leave.keep();
        }}
        destructive
        title={S.discardTitle}
        message={S.discardBody}
        confirmLabel={S.discard}
        cancelLabel={S.keepEditing}
        onConfirm={leave.discard}
      />
    </div>
  );
}

export { useEditNoteSheet } from "./useEditNoteSheet";
