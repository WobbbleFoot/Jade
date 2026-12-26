/**
 * Loads an image-occlusion note, hosts `OcclusionEditor`, and saves through the notes commands
 * (P12.03b). The core owns the occlusion text format (P12.03a); this component only sends
 * `ImageOcclusionNote`. Default export so `OcclusionNoteEditorLazy` can `React.lazy` it.
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { commands, type ImageOcclusionNote, type NoteId, type DeckId } from "../../../ipc/bindings";
import { editorMediaUrl } from "../media";
import { Button } from "../../../design/primitives/Button";
import { EmptyState } from "../../../design/primitives/EmptyState";
import { FormField } from "../../../design/primitives/Field";
import { Spinner } from "../../../design/primitives/Spinner";
import { TextField } from "../../../design/primitives/TextField";
import { useLoad } from "../../import/shared";
import { focusIsLost } from "../../study/keys";
import { OcclusionEditor } from "./OcclusionEditor";
import type { ImageProblem, StoredImage } from "./host";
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
  /** Pasted/dropped/chosen file: the host stores it as media, or says why it can't. */
  onImage?: (file: File) => Promise<StoredImage>;
  onSaved?: () => void;
  /** Whether the note differs from what it opened with. Pass a stable function (a state setter). */
  onDirtyChange?: (dirty: boolean) => void;
  /** Whether a save is on its way. Pass a stable function. */
  onSavingChange?: (saving: boolean) => void;
  /** Takes the focus once the note is there, if nothing has it (the editor before it was saved). */
  focusOnMount?: boolean;
}

export function OcclusionNoteEditor({
  target,
  api = commands,
  imageUrl = editorMediaUrl,
  onImage,
  onSaved,
  onDirtyChange,
  onSavingChange,
  focusOnMount = false,
}: OcclusionNoteEditorProps) {
  const [attempt, setAttempt] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  /** Set by Try Again and `focusOnMount`: focus needs a new place once the load has an answer. */
  const placeFocus = useRef(focusOnMount);
  // Each press is a new key, so it loads again and shows the loading state, not the old error.
  const key = `${target.kind === "edit" ? `e${String(target.noteId)}` : "add"}:${String(attempt)}`;
  const loaded = useLoad<ImageOcclusionNote>(key, async () =>
    target.kind === "edit"
      ? api.notesGetImageOcclusion(target.noteId)
      : { status: "ok", data: target.note },
  );
  const state = loaded?.state ?? "loading";
  // The pressed button is gone by then: go to the picture, else to the first button (Choose Image…,
  // or the new Try Again if it failed again). Focus the user has moved elsewhere meanwhile stays there.
  useEffect(() => {
    if (!placeFocus.current || state === "loading") return;
    placeFocus.current = false;
    if (!focusIsLost()) return;
    const el = root.current;
    const next = el?.querySelector<SVGElement>("svg[tabindex]") ?? el?.querySelector("button");
    next?.focus({ preventScroll: true });
  }, [state]);
  if (!loaded || loaded.state === "loading") return <Spinner />;
  if (loaded.state === "error")
    return (
      <div ref={root} role="alert" className="flex w-full flex-1 flex-col justify-center">
        <EmptyState
          title={S.loadFailed}
          action={
            <Button
              onClick={() => {
                placeFocus.current = true;
                setAttempt(attempt + 1);
              }}
            >
              {S.retry}
            </Button>
          }
        />
      </div>
    );
  return (
    <Form
      key={key}
      rootRef={root}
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
  rootRef,
  note: initial,
  target,
  api,
  imageUrl,
  onImage,
  onSaved,
  onDirtyChange,
  onSavingChange,
}: {
  rootRef: RefObject<HTMLDivElement | null>;
  note: ImageOcclusionNote;
  target: OcclusionTarget;
  api: OcclusionApi;
  imageUrl: (f: string) => string;
  onImage: ((file: File) => Promise<StoredImage>) | undefined;
  onSaved: (() => void) | undefined;
  onDirtyChange: ((dirty: boolean) => void) | undefined;
  onSavingChange: ((saving: boolean) => void) | undefined;
}) {
  const [note, setNote] = useState(initial);
  const [busy, setBusy] = useState<"idle" | "saving" | "error" | "saved">("idle");
  const [imageError, setImageError] = useState<ImageProblem | null>(null);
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

  /** The note to save: a text not touched here stays as it is stored now, maybe by another window. */
  const toSave = async (noteId: number): Promise<ImageOcclusionNote> => {
    const now = await api.notesGetImageOcclusion(noteId);
    if (now.status !== "ok") return note; // the save tells what is wrong
    return {
      ...note,
      header: note.header === initial.header ? now.data.header : note.header,
      backExtra: note.backExtra === initial.backExtra ? now.data.backExtra : note.backExtra,
    };
  };

  const save = async () => {
    setBusy("saving");
    try {
      const r =
        target.kind === "edit"
          ? await api.notesUpdateImageOcclusion(target.noteId, await toSave(target.noteId))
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
    <div ref={rootRef} className="flex min-h-0 flex-col gap-3">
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
              // Cleared first: the same words for a second refusal are said again.
              setImageError(null);
              const r = await onImage?.(file);
              if (r?.status === "ok") setNote((n) => ({ ...n, image: r.filename }));
              else setImageError(r?.problem ?? "failed");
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
