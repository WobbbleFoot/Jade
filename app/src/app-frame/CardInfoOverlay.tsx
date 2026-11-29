import { Suspense } from "react";
import { Sheet } from "../design/primitives/Dialog";
import { Spinner } from "../design/primitives/Spinner";
import { CardInfo } from "../features/card-info/CardInfo";
import type { OverlayProps } from "./screens";
import { STRINGS } from "./strings";

/** Card Info over the current screen; shows its "no card" state until a card is selected. */
export default function CardInfoOverlay({ open, onOpenChange, cardId }: OverlayProps) {
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={STRINGS.cardInfo.title}
      size="lg"
      dismissible
    >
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
        <CardInfo cardId={cardId ?? null} />
      </Suspense>
    </Sheet>
  );
}
