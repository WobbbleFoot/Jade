/**
 * Tooltip (DESIGN_SYSTEM §3): 500 ms delay, instant while another tooltip is open, optional
 * shortcut hint. Built on Base UI's Tooltip (hover + keyboard focus, Escape to dismiss,
 * hoverable, collision-aware positioning, portal).
 *
 *   <Tooltip content={t("deck.add")} shortcut="Mod+N">
 *     <Button …/>
 *   </Tooltip>
 *
 * Tooltips are a visual hint for sighted users: the trigger must carry its own accessible name
 * (IconButton's `label` does). The child must accept a ref and spread props (all primitives do).
 * The group delay comes from <ThemeProvider> (Base UI's Tooltip.Provider).
 */
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import type { ReactElement, ReactNode } from "react";
import { TOOLTIP_DELAY_MS } from "../theme/ThemeProvider";
import { Kbd } from "./Kbd";

export type TooltipSide = "top" | "bottom" | "left" | "right";

export interface TooltipProps {
  /** Tooltip text (already translated). */
  content: ReactNode;
  /** Shortcut shown after the text ("Mod+N"). */
  shortcut?: string | undefined;
  /** The trigger element (one element that forwards ref and props). */
  children: ReactElement;
  /** Preferred side; flips on collision. Default `bottom` (macOS convention). */
  side?: TooltipSide | undefined;
  /** Suppress the tooltip (e.g. when the label is visible). */
  disabled?: boolean | undefined;
  open?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
}

/** Gap between trigger and tooltip, in CSS px (1.5 steps of the 4-pt grid). */
export const TOOLTIP_OFFSET = 6;

export const TOOLTIP_POPUP =
  "flex max-w-64 items-center gap-2 rounded-sm bg-elevated px-2 py-1 text-footnote text-label shadow-popover origin-(--transform-origin) transition-[opacity,scale] spring-snappy data-starting-style:scale-96 data-starting-style:opacity-0 data-ending-style:scale-96 data-ending-style:opacity-0 data-instant:transition-none motion-reduce:scale-100";

export function Tooltip({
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
