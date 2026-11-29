import { lazy, Suspense, useState } from "react";
import type { NoteId } from "../../ipc/bindings";
import type { EditNoteApi } from "./EditNoteSheet";

// The sheet pulls in the rich-text engine (TipTap/ProseMirror); hosts load it on first open only.
// Kept in its own module so a host importing the hook does not import the sheet statically.
const LazyEditNoteSheet = lazy(() =>
  import("./EditNoteSheet").then((m) => ({ default: m.EditNoteSheet })),
);

/** For hosts: `const { open, sheet } = useEditNoteSheet({ onSaved })`; render `sheet`. */
export function useEditNoteSheet(options: {
  onSaved?: (() => void) | undefined;
  api?: EditNoteApi;
}) {
  const [noteId, setNoteId] = useState<NoteId | null>(null);
  const sheet =
    noteId === null ? null : (
      <Suspense fallback={null}>
        <LazyEditNoteSheet
          noteId={noteId}
          onSaved={options.onSaved}
          {...(options.api ? { api: options.api } : {})}
          onClose={() => {
            setNoteId(null);
          }}
        />
      </Suspense>
    );
  return { open: setNoteId, sheet, noteId };
}
