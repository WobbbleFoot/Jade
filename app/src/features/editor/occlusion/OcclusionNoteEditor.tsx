/**
 * Loads an image-occlusion note, hosts `OcclusionEditor`, and saves through the notes commands
 * (P12.03b). The core owns the occlusion text format (P12.03a); this component only sends
 * `ImageOcclusionNote`. Default export so `OcclusionNoteEditorLazy` can `React.lazy` it.
 */
import { useEffect, useState } from "react";
import { commands, type ImageOcclusionNote, type NoteId, type DeckId } from "../../../ipc/bindings";
import { editorMediaUrl } from "../media";
import { Button } from "../../../design/primitives/Button";
import { FormField } from "../../../design/primitives/Field";
import { Spinner } from "../../../design/primitives/Spinner";
import { TextField } from "../../../design/primitives/TextField";
import { useLoad } from "../../import/shared";
import { OcclusionEditor } from "./OcclusionEditor";
import { OCC_STRINGS as S } from "./strings";

export type OcclusionApi = Pick<
  typeof commands,
  "notesGetImageOcclusion" | "notesAddImageOcclusion" | "notesUpdateImageOcclusion"
>;

export type OcclusionTarget =
  { kind: "edit"; noteId: NoteId } | { kind: "add"; deckId: DeckId; note: ImageOcclusionNote };

export interface OcclusionNoteEditorProps {
  target: OcclusionTarget;
  api?: OcclusionApi;
  /** Media filename → URL for the image. Default: the media protocol. */
  imageUrl?: (filename: string) => string;
  /** Pasted/dropped/chosen file: the host stores it as media and returns its filename. */
  onImage?: (file: File) => Promise<string | null>;
  onSaved?: () => void;
  /** Whether the note differs from what it opened with. Pass a stable function (a state setter). */
  onDirtyChange?: (dirty: boolean) => void;
  /** Whether a save is on its way. Pass a stable function. */
  onSavingChange?: (saving: boolean) => void;
}

export function OcclusionNoteEditor({
  target,
  api = commands,
  imageUrl = editorMediaUrl,
  onImage,
  onSaved,
  onDirtyChange,
  onSavingChange,
}: OcclusionNoteEditorProps) {
  const key = target.kind === "edit" ? `e${String(target.noteId)}` : "add";
  const loaded = useLoad<ImageOcclusionNote>(key, async () =>
    target.kind === "edit"
      ? api.notesGetImageOcclusion(target.noteId)
      : { status: "ok", data: target.note },
  );
  const [attempt, setAttempt] = useState(0);
  if (!loaded || loaded.state === "loading") return <Spinner />;
  if (loaded.state === "error")
    return (
      <div role="alert" className="flex flex-col items-start gap-2 text-reading text-label-2">
        <p>{S.loadFailed}</p>
        <Button
          onClick={() => {
            setAttempt(attempt + 1);
          }}
        >
          {S.retry}
        </Button>
      </div>
    );
  return (
    <Form
      key={`${key}:${String(attempt)}`}
      note={loaded.data}
      target={target}
      api={api}
      imageUrl={imageUrl}
      onImage={onImage}
      onSaved={onSaved}
      onDirtyChange={onDirtyChange}
      onSavingChange={onSavingChange}
    />
  );
}

function Form({
  note: initial,
  target,
  api,
  imageUrl,
  onImage,
  onSaved,
  onDirtyChange,
  onSavingChange,
}: {
  note: ImageOcclusionNote;
  target: OcclusionTarget;
  api: OcclusionApi;
  imageUrl: (f: string) => string;
  onImage: ((file: File) => Promise<string | null>) | undefined;
  onSaved: (() => void) | undefined;
  onDirtyChange: ((dirty: boolean) => void) | undefined;
  onSavingChange: ((saving: boolean) => void) | undefined;
}) {
  const [note, setNote] = useState(initial);
  const [busy, setBusy] = useState<"idle" | "saving" | "error" | "saved">("idle");
  const [imageError, setImageError] = useState(false);
  const dirty = JSON.stringify(note) !== JSON.stringify(initial);
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  const saving = busy === "saving";
  useEffect(() => {
    onSavingChange?.(saving);
    return () => onSavingChange?.(false);
  }, [saving, onSavingChange]);

  const save = async () => {
    setBusy("saving");
    try {
      const r =
        target.kind === "edit"
          ? await api.notesUpdateImageOcclusion(target.noteId, note)
          : await api.notesAddImageOcclusion(note, target.deckId);
      if (r.status === "ok") {
        setBusy("saved");
        onSaved?.();
      } else setBusy("error");
    } catch {
      setBusy("error");
    }
  };

  return (
    <div className="flex min-h-0 flex-col gap-3">
      {/* Read-only during a save: what is drawn then would be in neither note. */}
      <div className="flex min-h-0 flex-col gap-3" inert={saving}>
        <OcclusionEditor
          imageSrc={note.image === "" ? null : imageUrl(note.image)}
          imageError={imageError}
          initial={note.occlusions}
          occludeInactive={note.occludeInactive}
          onOccludeInactiveChange={(v) => {
            setNote((n) => ({ ...n, occludeInactive: v }));
          }}
          onChange={(occlusions) => {
            setNote((n) => ({ ...n, occlusions }));
            // A change that still arrives during a save doesn't end the save.
            setBusy((b) => (b === "saving" ? b : "idle"));
          }}
          onImage={(file) => {
            void (async () => {
              const name = onImage ? await onImage(file) : null;
              setImageError(name === null);
              if (name !== null) setNote((n) => ({ ...n, image: name }));
            })();
          }}
        />
        <FormField label={S.header}>
          <TextField
            value={note.header}
            onValueChange={(v) => {
              setNote({ ...note, header: v });
            }}
          />
        </FormField>
        <FormField label={S.backExtra}>
          <TextField
            value={note.backExtra}
            onValueChange={(v) => {
              setNote({ ...note, backExtra: v });
            }}
          />
        </FormField>
      </div>
      <div className="flex items-center gap-3">
        <Button
          variant="primary"
          loading={busy === "saving"}
          disabled={note.image === ""}
          onClick={() => {
            void save();
          }}
        >
          {busy === "saving" ? S.saving : S.save}
        </Button>
        <span role="status" className="text-fine text-label-2">
          {busy === "saved" ? S.saved : ""}
        </span>
        {busy === "error" && (
          <span role="alert" className="text-ui text-danger-text">
            {S.saveFailed}
          </span>
        )}
      </div>
    </div>
  );
}

export default OcclusionNoteEditor;
