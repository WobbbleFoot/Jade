/**
 * Popover (DESIGN_SYSTEM §3): a floating panel anchored to a trigger, for small editors and
 * details (a deck's options summary, a colour picker). Built on Base UI's Popover: Escape and
 * outside click close it, focus moves in and returns to the trigger, collision-aware placement.
 *
 *   <Popover trigger={<IconButton label={t("info")}><Info /></IconButton>} title={t("deck.info")}>
 *     …content…
 *   </Popover>
 *
 * Not for actions lists (use Menu) or blocking questions (use Alert).
 */
import { Popover as BasePopover } from "@base-ui/react/popover";
import type { ReactElement, ReactNode } from "react";
import { cx } from "./cx";
import type { MenuAlign, MenuSide } from "./Menu";

/** Gap between a popover and its trigger, in CSS px (two steps of the 4-pt grid). */
export const POPOVER_OFFSET = 8;

export const POPOVER_POPUP =
  // eslint-disable-next-line jade/no-bare-outline-none -- popup surface: focus moves to a control inside
  "material max-w-(--available-width) max-h-(--available-height) overflow-y-auto rounded-lg bg-material-popover p-4 text-ui text-label shadow-popover outline-none origin-(--transform-origin) transition-[opacity,scale] spring-snappy data-starting-style:scale-96 data-starting-style:opacity-0 data-ending-style:scale-96 data-ending-style:opacity-0 motion-reduce:scale-100";

export const POPOVER_TITLE = "mb-2 text-ui font-semibold text-label";

export interface PopoverProps {
  /** The element that toggles the popover (forwards ref and props). */
  trigger: ReactElement;
  /** Panel content. */
  children: ReactNode;
  /** Optional heading; also names the dialog for assistive tech. */
  title?: ReactNode | undefined;
  /** Accessible name when there's no visible `title`. */
  label?: string | undefined;
  /** Preferred side; flips on collision. Default `bottom`. */
  side?: MenuSide | undefined;
  /** Default `center`. */
  align?: MenuAlign | undefined;
  open?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  /** Extra classes for the panel (e.g. a width: `w-72`). */
  className?: string | undefined;
}

export function Popover({
  trigger,
  children,
  title,
  label,
  side = "bottom",
  align = "center",
  open,
  defaultOpen,
  onOpenChange,
  className,
}: PopoverProps) {
  return (
    <BasePopover.Root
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
      <BasePopover.Trigger render={trigger} />
      <BasePopover.Portal>
        <BasePopover.Positioner
          side={side}
          align={align}
          sideOffset={POPOVER_OFFSET}
          className="z-50"
        >
          {/* data-popover: not a sheet, so it stops no keys (`modalOpen`, platform/bus.ts). */}
          <BasePopover.Popup
            data-popover=""
            className={cx(POPOVER_POPUP, className)}
            aria-label={label}
          >
            {title && <BasePopover.Title className={POPOVER_TITLE}>{title}</BasePopover.Title>}
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}

/** Wraps an element (e.g. a Button) so that pressing it closes the surrounding popover. */
export function PopoverClose({ children }: { children: ReactElement }) {
  return <BasePopover.Close render={children} />;
}
