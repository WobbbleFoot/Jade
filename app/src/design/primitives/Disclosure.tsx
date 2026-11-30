/**
 * Disclosure and DisclosureGroup (DESIGN_SYSTEM §3): a titled section that shows and hides its
 * content ("Advanced" in deck options, field groups in the inspector). The chevron turns on the
 * snappy spring (transform); the content fades in (opacity) and appears without animating its
 * height (layout properties are never animated, §2.5). Reduce Motion: no rotation animation.
 *
 *   <DisclosureGroup>
 *     <Disclosure title={t("options.advanced")} defaultOpen>…</Disclosure>
 *     <Disclosure title={t("options.burying")}>…</Disclosure>
 *   </DisclosureGroup>
 *
 * Semantics: Base UI Collapsible (a button with aria-expanded/aria-controls + a region).
 */
import { Collapsible } from "@base-ui/react/collapsible";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { cx } from "./cx";

export interface DisclosureProps {
  /** The heading text (already translated). */
  title: ReactNode;
  children: ReactNode;
  /** Trailing content in the header (a count, a badge). Not part of the button. */
  accessory?: ReactNode | undefined;
  open?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  disabled?: boolean | undefined;
  /** Keep the content mounted while closed (preserves state). Default false. */
  keepMounted?: boolean | undefined;
  className?: string | undefined;
}

export interface DisclosureGroupProps {
  children: ReactNode;
  className?: string | undefined;
}

export const DISCLOSURE_HEADER = "flex min-h-(--control-md) items-center gap-2";

export const DISCLOSURE_TRIGGER =
  "group/disclosure flex min-h-(--control-md) flex-1 cursor-default select-none items-center gap-1.5 rounded-sm text-start text-ui font-semibold text-label data-disabled:text-label-disabled";

/** Points to the inline end when closed (flipped in RTL), down when open. */
export const DISCLOSURE_CHEVRON =
  "size-4 shrink-0 text-label-2 transition-[rotate] spring-snappy rtl:rotate-180 group-data-panel-open/disclosure:rotate-90 motion-reduce:transition-none";

export const DISCLOSURE_PANEL =
  "pb-2 ps-5.5 text-reading text-label transition-opacity spring-smooth data-starting-style:opacity-0 data-ending-style:opacity-0";

export const DISCLOSURE_GROUP = "flex flex-col divide-y divide-separator";

export function Disclosure({
  title,
  children,
  accessory,
  open,
  defaultOpen,
  onOpenChange,
  disabled,
  keepMounted = false,
  className,
}: DisclosureProps) {
  return (
    <Collapsible.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={
        onOpenChange
          ? (next: boolean) => {
              onOpenChange(next);
            }
          : undefined
      }
      disabled={disabled}
      className={cx("py-0.5", className)}
    >
      <div className={DISCLOSURE_HEADER}>
        <Collapsible.Trigger className={DISCLOSURE_TRIGGER}>
          <ChevronRight aria-hidden className={DISCLOSURE_CHEVRON} />
          {title}
        </Collapsible.Trigger>
        {accessory}
      </div>
      <Collapsible.Panel keepMounted={keepMounted} className={DISCLOSURE_PANEL}>
        {children}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

export function DisclosureGroup({ children, className }: DisclosureGroupProps) {
  return <div className={cx(DISCLOSURE_GROUP, className)}>{children}</div>;
}
