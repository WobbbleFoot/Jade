/**
 * Toolbar (DESIGN_SYSTEM §2.4 in-app bar material, §2.6, §4): a translucent bar with a leading
 * slot, a title, actions and a trailing slot (search field). Actions that don't fit move, from
 * the end, into a "More" menu. Icon-only actions show their label as a tooltip; `showLabels`
 * shows icon + label (the first-run preference, §2.6).
 *
 *   <Toolbar
 *     label={t("browse.toolbar")}
 *     overflowLabel={t("common.more")}
 *     title={t("browse.title")}
 *     actions={[{ id: "add", label: t("note.add"), icon: <Plus />, shortcut: "Mod+N", onSelect: add }]}
 *     trailing={<SearchField … />}
 *   />
 *
 * Semantics: Base UI Toolbar (role="toolbar", one tab stop, arrow keys move between actions).
 * Actions are data so the same list can feed the overflow menu (and the action registry, P10.08).
 */
import { Toolbar as BaseToolbar } from "@base-ui/react/toolbar";
import { Ellipsis } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { cx } from "./cx";
import { Menu, MenuCheckboxItem, MenuItem } from "./Menu";
import { Tooltip } from "./Tooltip";

export interface ToolbarAction {
  /** Stable id (React key, measurement cache). */
  id: string;
  /** Visible or tooltip label (already translated); also the accessible name. */
  label: string;
  /** Lucide icon. Actions without an icon always show their label. */
  icon?: ReactNode | undefined;
  /** Shortcut shown in the tooltip and the overflow menu ("Mod+N"); display only. */
  shortcut?: string | undefined;
  onSelect: () => void;
  disabled?: boolean | undefined;
  /** A toggle action (`aria-pressed`; a checkbox item in the overflow menu). */
  pressed?: boolean | undefined;
  /** Danger styling in the overflow menu. */
  destructive?: boolean | undefined;
}

export interface ToolbarProps {
  /** Accessible name of the toolbar (already translated). */
  label: string;
  actions?: readonly ToolbarAction[] | undefined;
  /** Label of the overflow ("More") button. */
  overflowLabel: string;
  /** Before the title (e.g. back/forward buttons). */
  leading?: ReactNode | undefined;
  /** The window/section title. */
  title?: ReactNode | undefined;
  /** After the actions (e.g. a search field). Never moves into the overflow menu. */
  trailing?: ReactNode | undefined;
  /** Show labels next to icons. Default false (icon-only with tooltips). */
  showLabels?: boolean | undefined;
  /** Drags the window (Tauri `data-tauri-drag-region`), for toolbars under a macOS overlay title bar. */
  dragRegion?: boolean | undefined;
  className?: string | undefined;
}

/** The bar: in-app bar material (opaque under Reduce Transparency), 48 px tall, hairline below. */
export const TOOLBAR =
  "material relative flex min-h-12 shrink-0 items-center gap-2 border-b border-separator bg-material-bar px-3 text-label";

export const TOOLBAR_TITLE = "min-w-0 shrink truncate text-headline text-label";

/** Action zone: takes the free space; overflow is clipped while measuring. */
export const TOOLBAR_ACTIONS = "flex min-w-0 flex-1 items-center justify-end gap-1 overflow-hidden";

/** One action: 32 px tall, ≥ 32 px wide, plain style like IconButton. */
export const TOOLBAR_ITEM =
  "press inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-sm px-2 text-body text-label-2 cursor-default select-none [&_svg]:size-4 [&_svg]:shrink-0 aria-pressed:bg-fill-2 aria-pressed:text-label data-disabled:text-label-disabled";

/**
 * How many leading items fit in `available` px: all of them when they fit, otherwise as many as
 * fit next to the overflow button. `gap` is the flex gap between items.
 */
export function fitCount(
  widths: readonly number[],
  available: number,
  overflowWidth: number,
  gap: number,
): number {
  const total = widths.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, widths.length - 1);
  if (total <= available) return widths.length;
  let used = overflowWidth;
  let count = 0;
  for (const width of widths) {
    if (used + width + gap > available) break;
    used += width + gap;
    count += 1;
  }
  return count;
}

function ActionContent({ action, showLabel }: { action: ToolbarAction; showLabel: boolean }) {
  return (
    <>
      {action.icon}
      {(showLabel || !action.icon) && <span className="whitespace-nowrap">{action.label}</span>}
    </>
  );
}

export function Toolbar({
  label,
  actions = [],
  overflowLabel,
  leading,
  title,
  trailing,
  showLabels = false,
  dragRegion = false,
  className,
}: ToolbarProps) {
  const zoneRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [visibleCount, setVisibleCount] = useState(Number.POSITIVE_INFINITY);

  // Measure an invisible copy of every action, then fit them into the zone. Runs from the
  // ResizeObserver callback (initial call + every size change of the zone or the copy).
  useEffect(() => {
    const zone = zoneRef.current;
    const measurer = measureRef.current;
    if (!zone || !measurer || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const items = [...measurer.querySelectorAll<HTMLElement>("[data-measure-item]")];
      const overflow = measurer.querySelector<HTMLElement>("[data-measure-overflow]");
      const gap = Number.parseFloat(getComputedStyle(zone).columnGap) || 0;
      const count = fitCount(
        items.map((el) => el.getBoundingClientRect().width),
        zone.clientWidth,
        overflow?.getBoundingClientRect().width ?? 0,
        gap,
      );
      setVisibleCount(count);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(zone);
    observer.observe(measurer);
    return () => {
      observer.disconnect();
    };
  }, [actions, showLabels]);

  const visible = actions.slice(0, visibleCount);
  const hidden = actions.slice(visibleCount);

  return (
    <BaseToolbar.Root
      aria-label={label}
      data-tauri-drag-region={dragRegion ? "" : undefined}
      className={cx(TOOLBAR, className)}
    >
      {leading}
      {title !== undefined && <span className={TOOLBAR_TITLE}>{title}</span>}
      <div ref={zoneRef} className={TOOLBAR_ACTIONS}>
        {visible.map((action) => {
          const iconOnly = !showLabels && action.icon !== undefined;
          return (
            <Tooltip
              key={action.id}
              content={action.label}
              shortcut={action.shortcut}
              disabled={!iconOnly || action.disabled === true}
            >
              <BaseToolbar.Button
                aria-label={iconOnly ? action.label : undefined}
                aria-pressed={action.pressed}
                disabled={action.disabled}
                focusableWhenDisabled
                onClick={() => {
                  action.onSelect();
                }}
                className={TOOLBAR_ITEM}
              >
                <ActionContent action={action} showLabel={showLabels} />
              </BaseToolbar.Button>
            </Tooltip>
          );
        })}
        {hidden.length > 0 && (
          <Menu
            align="end"
            trigger={
              <BaseToolbar.Button aria-label={overflowLabel} className={TOOLBAR_ITEM}>
                <Ellipsis aria-hidden />
              </BaseToolbar.Button>
            }
          >
            {hidden.map((action) =>
              action.pressed === undefined ? (
                <MenuItem
                  key={action.id}
                  icon={action.icon}
                  shortcut={action.shortcut}
                  disabled={action.disabled}
                  destructive={action.destructive}
                  onSelect={action.onSelect}
                >
                  {action.label}
                </MenuItem>
              ) : (
                <MenuCheckboxItem
                  key={action.id}
                  icon={action.icon}
                  shortcut={action.shortcut}
                  disabled={action.disabled}
                  checked={action.pressed}
                  onCheckedChange={() => {
                    action.onSelect();
                  }}
                >
                  {action.label}
                </MenuCheckboxItem>
              ),
            )}
          </Menu>
        )}
      </div>
      {trailing}
      {/* Off-screen measuring copy (no semantics, no focus). */}
      <div
        ref={measureRef}
        aria-hidden
        inert
        className="pointer-events-none invisible absolute start-0 top-0 flex w-max gap-1"
      >
        {actions.map((action) => (
          <span key={action.id} data-measure-item="" className={TOOLBAR_ITEM}>
            <ActionContent action={action} showLabel={showLabels} />
          </span>
        ))}
        <span data-measure-overflow="" className={TOOLBAR_ITEM}>
          <Ellipsis />
        </span>
      </div>
    </BaseToolbar.Root>
  );
}
