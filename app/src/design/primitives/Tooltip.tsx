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
 *
 * This module is the gate (SIZE-2, see lazy-popup.ts): the Base UI tooltip lives in
 * `TooltipPopup.tsx` and loads after first paint. Until then the child renders alone. The child
 * may be rebuilt once when the tooltip code arrives, so it must not hold state of its own.
 */
import { cloneElement, type ReactElement, type ReactNode, useEffect } from "react";
import { lazyModule, useLazyTrigger } from "./lazy-popup";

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

/** The tooltip code, in its own chunk. */
export const tooltipPopup = lazyModule(() => import("./TooltipPopup"));

export function Tooltip(props: TooltipProps) {
  const { impl, marker, force } = useLazyTrigger(tooltipPopup);
  // Asked to be open before the code is here: fetch it now.
  const wantsOpen = props.open === true || props.defaultOpen === true;
  useEffect(() => {
    if (wantsOpen && impl === null) force();
    // `force` is stable in effect (it only starts the load).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantsOpen, impl]);
  const child = cloneElement(props.children as ReactElement<Record<string, unknown>>, marker);
  if (impl === null) return child;
  return <impl.TooltipPopup {...props}>{child}</impl.TooltipPopup>;
}
