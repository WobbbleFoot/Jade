import { CardInfoSheet } from "../features/card-info/CardInfoSheet";
import type { OverlayProps } from "./screens";

/** Card Info over the current screen; shows its "no card" state until a card is selected. */
export default function CardInfoOverlay({ open, onOpenChange, cardId, onBrowse }: OverlayProps) {
  return (
    <CardInfoSheet
      open={open}
      onOpenChange={onOpenChange}
      cardId={cardId ?? null}
      onBrowse={onBrowse}
    />
  );
}
