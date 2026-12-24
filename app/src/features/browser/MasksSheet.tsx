/**
 * "Edit Masks…" for an Image Occlusion note (BROWSE-WIRE #30): the mask editor Add uses, in a sheet
 * over Browse. Closing it, its window or the app with masks that aren't saved asks first.
 */
import { useState } from "react";
import { Alert, Sheet } from "../../design/primitives/Dialog";
import type { NoteId } from "../../ipc/bindings";
import { leaving, useLeaveGuard } from "../../platform/leave";
import { EDIT_STRINGS } from "../editor/edit-strings";
import { storeOcclusionImage } from "../editor/occlusion/host";
import { OcclusionNoteEditorLazy } from "../editor/occlusion/OcclusionNoteEditorLazy";
import type { BrowserApi } from "./api";
import { STRINGS } from "./strings";

export function MasksSheet({
  api,
  noteId,
  onClose,
  onSaved,
}: {
  api: BrowserApi;
  noteId: NoteId;
  onClose: () => void;
  /** The note was saved (the sheet closes too). */
  onSaved: () => void;
}) {
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const leave = useLeaveGuard(dirty, { busy: saving });
  return (
    <>
      <Sheet
        open
        onOpenChange={(open) => {
          if (!open) leaving(onClose);
        }}
        title={STRINGS.inspector.masksTitle}
        size="lg"
        initialFocus="surface"
      >
        <OcclusionNoteEditorLazy
          target={{ kind: "edit", noteId }}
          api={api}
          onImage={(file) => storeOcclusionImage(file, api)}
          onDirtyChange={setDirty}
          onSavingChange={setSaving}
          onSaved={() => {
            onSaved();
            onClose();
          }}
        />
      </Sheet>
      <Alert
        open={leave.open}
        onOpenChange={(open) => {
          if (!open) leave.keep();
        }}
        destructive
        title={EDIT_STRINGS.discardTitle}
        message={EDIT_STRINGS.discardBody}
        confirmLabel={EDIT_STRINGS.discard}
        cancelLabel={EDIT_STRINGS.keepEditing}
        onConfirm={leave.discard}
      />
    </>
  );
}
