/**
 * The real tooltip, on Base UI's Tooltip. Loaded after first paint by the gate in `Tooltip.tsx`
 * (SIZE-2); import `Tooltip` from there, never this module.
 */
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import { TOOLTIP_DELAY_MS } from "../theme/ThemeProvider";
import { Kbd } from "./Kbd";
import { TOOLTIP_OFFSET, TOOLTIP_POPUP, type TooltipProps } from "./Tooltip";

export function TooltipPopup({
  content,
  shortcut,
  children,
  side = "bottom",
  disabled,
  open,
  defaultOpen,
  onOpenChange,
}: TooltipProps) {
  return (
    <BaseTooltip.Root
      disabled={disabled}
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={
        onOpenChange
          ? (next) => {
              onOpenChange(next);
            }
          : undefined
      }
    >
      <BaseTooltip.Trigger render={children} delay={TOOLTIP_DELAY_MS} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner side={side} sideOffset={TOOLTIP_OFFSET} className="z-50">
          <BaseTooltip.Popup className={TOOLTIP_POPUP}>
            <span>{content}</span>
            {shortcut && <Kbd shortcut={shortcut} variant="subtle" />}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
