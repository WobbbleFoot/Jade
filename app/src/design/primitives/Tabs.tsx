/**
 * Tabs (DESIGN_SYSTEM §3; the inspector's Editor | Preview, Stats sections): text tabs with an
 * accent underline that slides between them on the snappy spring (Motion shared layout,
 * transform only); Reduce Motion crossfades it instead.
 *
 *   <Tabs defaultValue="editor">
 *     <TabList label={t("inspector.tabs")}>
 *       <Tab value="editor">{t("inspector.editor")}</Tab>
 *       <Tab value="preview">{t("inspector.preview")}</Tab>
 *     </TabList>
 *     <TabPanel value="editor">…</TabPanel>
 *     <TabPanel value="preview">…</TabPanel>
 *   </Tabs>
 *
 * Semantics: Base UI Tabs (tablist/tab/tabpanel, one tab stop, ←/→ move focus, Enter/Space
 * activate; `activateOnFocus` activates on arrow keys).
 */
import { Tabs as BaseTabs } from "@base-ui/react/tabs";
import { AnimatePresence, motion } from "motion/react";
import { createContext, type ReactNode, useContext, useId, useState } from "react";
import { crossfade, spring, useReducedMotion } from "../motion";
import { cx } from "./cx";

interface TabsContextValue {
  value: string | null;
  layoutId: string;
  reduced: boolean;
}

const TabsContext = createContext<TabsContextValue | null>(null);

export interface TabsProps {
  children: ReactNode;
  value?: string | undefined;
  /** Uncontrolled initial tab. Default: the first tab. */
  defaultValue?: string | undefined;
  onValueChange?: ((value: string) => void) | undefined;
  orientation?: "horizontal" | "vertical" | undefined;
  className?: string | undefined;
}

export interface TabListProps {
  children: ReactNode;
  /** Accessible name of the tab list (already translated). */
  label?: string | undefined;
  /** Activate tabs as arrow keys move focus. Default false. */
  activateOnFocus?: boolean | undefined;
  className?: string | undefined;
}

export interface TabProps {
  value: string;
  /** The label (already translated). */
  children: ReactNode;
  icon?: ReactNode | undefined;
  disabled?: boolean | undefined;
  className?: string | undefined;
}

export interface TabPanelProps {
  value: string;
  children: ReactNode;
  /** Keep the panel mounted while hidden (preserves editor state). Default false. */
  keepMounted?: boolean | undefined;
  className?: string | undefined;
}

export const TAB_LIST =
  "relative flex items-stretch gap-4 border-b border-separator data-[orientation=vertical]:flex-col data-[orientation=vertical]:gap-0 data-[orientation=vertical]:border-b-0 data-[orientation=vertical]:border-e";

/** 32 px tall; the selected tab is primary text, the rest secondary. */
export const TAB =
  "relative inline-flex min-h-8 cursor-default select-none items-center gap-1.5 px-1 text-body text-label-2 outline-none transition-colors hover:text-label data-active:text-label data-disabled:text-label-disabled [&_svg]:size-4 [&_svg]:shrink-0 focus-visible:rounded-xs";

/** The underline (2 px, accent). Vertical tabs show it on the inline-end edge. */
export const TAB_INDICATOR =
  "pointer-events-none absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-accent in-data-[orientation=vertical]:inset-x-auto in-data-[orientation=vertical]:inset-y-1 in-data-[orientation=vertical]:-end-px in-data-[orientation=vertical]:bottom-auto in-data-[orientation=vertical]:h-auto in-data-[orientation=vertical]:w-0.5";

export const TAB_PANEL = "min-h-0 outline-none";

export function Tabs({
  children,
  value,
  defaultValue,
  onValueChange,
  orientation = "horizontal",
  className,
}: TabsProps) {
  const layoutId = useId();
  const reduced = useReducedMotion();
  // Base UI owns the uncontrolled state (and picks the first enabled tab when there's no default);
  // we mirror the active value for the indicator.
  const [tracked, setTracked] = useState<string | null>(defaultValue ?? null);
  const current = value ?? tracked;
  return (
    <TabsContext.Provider value={{ value: current, layoutId, reduced }}>
      <BaseTabs.Root
        {...(value === undefined ? { defaultValue } : { value })}
        onValueChange={(next: unknown) => {
          if (typeof next !== "string") return;
          setTracked(next);
          onValueChange?.(next);
        }}
        orientation={orientation}
        className={className}
      >
        {children}
      </BaseTabs.Root>
    </TabsContext.Provider>
  );
}

export function TabList({ children, label, activateOnFocus = false, className }: TabListProps) {
  return (
    <BaseTabs.List
      aria-label={label}
      activateOnFocus={activateOnFocus}
      className={cx(TAB_LIST, className)}
    >
      {children}
    </BaseTabs.List>
  );
}

function Indicator({ selected }: { selected: boolean }) {
  const context = useContext(TabsContext);
  if (!context) return null;
  if (context.reduced) {
    return (
      <AnimatePresence initial={false}>
        {selected && (
          <motion.span
            key="indicator"
            data-indicator=""
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={crossfade}
            className={TAB_INDICATOR}
          />
        )}
      </AnimatePresence>
    );
  }
  return selected ? (
    <motion.span
      data-indicator=""
      aria-hidden="true"
      layoutId={`tabs-${context.layoutId}`}
      transition={spring.snappy}
      className={TAB_INDICATOR}
    />
  ) : null;
}

export function Tab({ value, children, icon, disabled, className }: TabProps) {
  const context = useContext(TabsContext);
  return (
    <BaseTabs.Tab value={value} disabled={disabled} className={cx(TAB, className)}>
      {icon}
      <span>{children}</span>
      <Indicator selected={context?.value === value} />
    </BaseTabs.Tab>
  );
}

export function TabPanel({ value, children, keepMounted = false, className }: TabPanelProps) {
  return (
    <BaseTabs.Panel value={value} keepMounted={keepMounted} className={cx(TAB_PANEL, className)}>
      {children}
    </BaseTabs.Panel>
  );
}
