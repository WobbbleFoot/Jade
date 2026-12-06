import { Suspense } from "react";
import { Sheet } from "../../design/primitives/Dialog";
import { Spinner } from "../../design/primitives/Spinner";
import type { CardId } from "../../ipc/bindings";
import type { EditNoteApi } from "../editor/EditNoteSheet";
import { useEditNoteSheet } from "../editor/useEditNoteSheet";
import { CardInfo } from "./CardInfo";
import { cardSearch } from "./search";
import { STRINGS } from "./strings";

export interface CardInfoSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The card to show; `null` shows the "no card" state. */
  cardId: CardId | null;
  /** Called after the note was edited from here (the host refreshes what it shows). */
  onNoteSaved?: (() => void) | undefined;
  /** Browse this card: gets its `cid:<id>` search. Without it the sheet has no Browse button. */
  onBrowse?: ((search: string) => void) | undefined;
  /** The Edit sheet's commands; the IPC ones by default (Study passes its own, see StudyScreen). */
  editApi?: EditNoteApi | undefined;
}

/** Card Info as a sheet over the current screen (the frame's overlay and the reviewer share it). */
export function CardInfoSheet({
  open,
  onOpenChange,
  cardId,
  onNoteSaved,
  onBrowse,
  editApi,
}: CardInfoSheetProps) {
  // Edit opens the edit sheet over the host; Card Info steps aside so only one modal is open,
  // and is back (re-fetched) when the edit sheet closes.
  const {
    open: editNote,
    sheet,
    noteId,
  } = useEditNoteSheet({
    onSaved: onNoteSaved,
    ...(editApi ? { api: editApi } : {}),
  });
  return (
    <>
      <Sheet
        open={open && noteId === null}
        onOpenChange={onOpenChange}
        title={STRINGS.title}
        size="lg"
        dismissible
      >
        <Suspense
          fallback={
            <p
              aria-busy="true"
              className="flex min-h-full items-center justify-center gap-2 p-8 text-reading text-label-2"
            >
              <Spinner />
              {STRINGS.loading}
            </p>
          }
        >
          <CardInfo
            cardId={cardId}
            host="sheet"
            onEdit={editNote}
            {...(onBrowse
              ? {
                  onBrowse: (id: CardId) => {
                    onBrowse(cardSearch(id));
                  },
                }
              : {})}
          />
        </Suspense>
      </Sheet>
      {sheet}
    </>
  );
}

export default CardInfoSheet;
