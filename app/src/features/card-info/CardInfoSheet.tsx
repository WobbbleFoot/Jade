import { Suspense } from "react";
import { Sheet } from "../../design/primitives/Dialog";
import { Spinner } from "../../design/primitives/Spinner";
import type { CardId } from "../../ipc/bindings";
import { CardInfo } from "./CardInfo";
import { STRINGS } from "./strings";

export interface CardInfoSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The card to show; `null` shows the "no card" state. */
  cardId: CardId | null;
}

/** Card Info as a sheet over the current screen (the frame's overlay and the reviewer share it). */
export function CardInfoSheet({ open, onOpenChange, cardId }: CardInfoSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title={STRINGS.title} size="lg" dismissible>
      <Suspense
        fallback={
          <p
            aria-busy="true"
            className="flex min-h-full items-center justify-center gap-2 p-8 text-body text-label-2"
          >
            <Spinner />
            {STRINGS.loading}
          </p>
        }
      >
        <CardInfo cardId={cardId} />
      </Suspense>
    </Sheet>
  );
}

export default CardInfoSheet;
