/**
 * SplitView (DESIGN_SYSTEM §4, §5.5): two panes with a draggable divider. One pane has a size in
 * CSS px (the sidebar, the inspector), the other takes the rest. Nest SplitViews for three panes.
 *
 *   <SplitView
 *     separatorLabel={t("sidebar.resize")}
 *     fixed="start" defaultSize={220} minSize={180} maxSize={320} collapsible
 *     persistKey="main.sidebar"
 *     start={<Sidebar … />}
 *     end={<Main />}
 *   />
 *
 * Divider: WAI-ARIA window splitter (role="separator", focusable, aria-valuenow in px).
 * ←/→ (↑/↓ when vertical) resize by 8 px (Shift: 40 px), Home/End jump to min/max, Enter
 * collapses/expands (when `collapsible`), double-click resets to the default size. Dragging far
 * below the minimum collapses (macOS sidebars). With `persistKey`, size and collapsed state are
 * saved to `storage` (localStorage by default) and restored on mount.
 *
 * `fold` (the main window's sidebar, SIDEBAR-FOLD): below the `fold` breakpoint the fixed pane
 * shows only as a peek. The stylesheet decides it (`foldState`, `FOLD_PANE`), so the pane folds in
 * the same layout as the resize instead of one change event later; `collapsed` keeps driving ARIA
 * and the divider.
 */
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useId,
  useRef,
  useState,
} from "react";
import { cx } from "./cx";
import { useControllableState } from "./useControllableState";

export type SplitOrientation = "horizontal" | "vertical";

export interface SplitViewStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

export interface SplitViewProps {
  start: ReactNode;
  end: ReactNode;
  /** Label of the divider (already translated), e.g. "Resize sidebar". */
  separatorLabel: string;
  /** `horizontal` (default): panes side by side. `vertical`: stacked. */
  orientation?: SplitOrientation | undefined;
  /** The pane with a fixed size. Default `start`. */
  fixed?: "start" | "end" | undefined;
  /** Size of the fixed pane in CSS px (controlled). */
  size?: number | undefined;
  /** Default 240. */
  defaultSize?: number | undefined;
  onSizeChange?: ((size: number) => void) | undefined;
  /** Default 120. */
  minSize?: number | undefined;
  /** Default 600. */
  maxSize?: number | undefined;
  /** Allow hiding the fixed pane (Enter on the divider, or dragging it far below `minSize`). */
  collapsible?: boolean | undefined;
  collapsed?: boolean | undefined;
  defaultCollapsed?: boolean | undefined;
  onCollapsedChange?: ((collapsed: boolean) => void) | undefined;
  /** Saves size and collapsed state under `athena.split.<persistKey>`. */
  persistKey?: string | undefined;
  /** Where to persist. Default `localStorage` (when available). */
  storage?: SplitViewStorage | undefined;
  /**
   * Fold the fixed pane by window width (the `fold` breakpoint): `showWide` above it, `showNarrow`
   * (a peek) below it. Without it, the pane follows `collapsed` alone.
   */
  fold?: FoldInput | undefined;
  className?: string | undefined;
}

/** Keyboard resize steps, in CSS px (2 and 10 steps of the 4-pt grid). */
export const SPLIT_STEP = 8;
export const SPLIT_STEP_LARGE = 40;

export const SPLIT_VIEW = "flex min-h-0 min-w-0 overflow-hidden";

/**
 * The divider: an 8 px hit area centred on a hairline. Highlighted (accent) while focused or
 * dragged. Negative margins keep the panes touching.
 */
export const SPLIT_DIVIDER =
  "relative z-10 shrink-0 touch-none select-none outline-none before:absolute before:bg-separator focus-visible:before:bg-accent data-dragging:before:bg-accent";
export const SPLIT_DIVIDER_ORIENTATION: Readonly<Record<SplitOrientation, string>> = {
  horizontal:
    "-mx-1 w-2 cursor-col-resize before:inset-y-0 before:start-1 before:w-(--hairline) focus-visible:before:w-0.5",
  vertical:
    "-my-1 h-2 cursor-row-resize before:inset-x-0 before:top-1 before:h-(--hairline) focus-visible:before:h-0.5",
};

export interface FoldInput {
  showWide: boolean;
  showNarrow: boolean;
}

/** Where a folding pane shows: at no width, above the `fold` breakpoint, below it, or at both. */
export type FoldState = "none" | "wide" | "narrow" | "both";

export function foldState({ showWide, showNarrow }: FoldInput): FoldState {
  if (showWide) return showNarrow ? "both" : "wide";
  return showNarrow ? "narrow" : "none";
}

/** The pane's classes per state (`none` uses the `hidden` attribute, so it hides without CSS too). */
export const FOLD_PANE: Readonly<Record<FoldState, string>> = {
  none: "",
  wide: "max-fold:hidden",
  narrow: "fold:hidden",
  both: "",
};

export interface ClampOptions {
  min: number;
  max: number;
  collapsible: boolean;
}

/** Clamps a dragged size; below half the minimum a collapsible pane collapses. */
export function clampSize(raw: number, { min, max, collapsible }: ClampOptions) {
  const size = Math.min(max, Math.max(min, raw));
  return { size, collapsed: collapsible && raw < min / 2 };
}

interface Persisted {
  size?: number;
  collapsed?: boolean;
}

function defaultStorage(): SplitViewStorage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

function readPersisted(storage: SplitViewStorage | undefined, key: string | undefined): Persisted {
  if (!storage || !key) return {};
  try {
    const raw = storage.getItem(`athena.split.${key}`);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (typeof parsed !== "object" || parsed === null) return {};
    const { size, collapsed } = parsed as Record<string, unknown>;
    return {
      ...(typeof size === "number" && Number.isFinite(size) ? { size } : {}),
      ...(typeof collapsed === "boolean" ? { collapsed } : {}),
    };
  } catch {
    return {};
  }
}

export function SplitView({
  start,
  end,
  separatorLabel,
  orientation = "horizontal",
  fixed = "start",
  size,
  defaultSize = 240,
  onSizeChange,
  minSize = 120,
  maxSize = 600,
  collapsible = false,
  collapsed,
  defaultCollapsed = false,
  onCollapsedChange,
  persistKey,
  storage,
  fold,
  className,
}: SplitViewProps) {
  const paneId = useId();
  const [store] = useState(() => storage ?? defaultStorage());
  const [initial] = useState(() => readPersisted(store, persistKey));
  const persisted = useRef(initial);

  const persist = (patch: Persisted) => {
    if (!store || !persistKey) return;
    persisted.current = { ...persisted.current, ...patch };
    try {
      store.setItem(`athena.split.${persistKey}`, JSON.stringify(persisted.current));
    } catch {
      // Storage full or unavailable: sizes just won't be remembered.
    }
  };

  const limits = { min: minSize, max: Math.max(minSize, maxSize), collapsible };
  const [current, setCurrent] = useControllableState(
    size,
    clampSize(initial.size ?? defaultSize, { ...limits, collapsible: false }).size,
    onSizeChange,
  );
  const [isCollapsed, setIsCollapsed] = useControllableState(
    collapsed,
    collapsible && (initial.collapsed ?? defaultCollapsed),
    onCollapsedChange,
  );
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ pointer: number; size: number; origin: number; sign: number } | null>(null);

  const horizontal = orientation === "horizontal";

  const commitSize = (next: number) => {
    if (next !== current) {
      setCurrent(next);
      persist({ size: next });
    }
  };
  const commitCollapsed = (next: boolean) => {
    if (next !== isCollapsed) {
      setIsCollapsed(next);
      persist({ collapsed: next });
    }
  };

  const resizeTo = (raw: number) => {
    const result = clampSize(raw, limits);
    if (result.collapsed) {
      commitCollapsed(true);
      return;
    }
    commitCollapsed(false);
    commitSize(result.size);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const rtl = horizontal && getComputedStyle(target).direction === "rtl";
    // Growing the start pane means moving the divider towards the end; the end pane, the reverse.
    const sign = (fixed === "start" ? 1 : -1) * (rtl ? -1 : 1);
    drag.current = {
      pointer: event.pointerId,
      size: isCollapsed ? 0 : current,
      origin: horizontal ? event.clientX : event.clientY,
      sign,
    };
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (state?.pointer !== event.pointerId) return;
    const delta = (horizontal ? event.clientX : event.clientY) - state.origin;
    resizeTo(state.size + delta * state.sign);
  };
  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? SPLIT_STEP_LARGE : SPLIT_STEP;
    const rtl = horizontal && getComputedStyle(event.currentTarget).direction === "rtl";
    const towardsEnd = horizontal ? (rtl ? "ArrowLeft" : "ArrowRight") : "ArrowDown";
    const towardsStart = horizontal ? (rtl ? "ArrowRight" : "ArrowLeft") : "ArrowUp";
    const grow = fixed === "start" ? towardsEnd : towardsStart;
    const shrink = fixed === "start" ? towardsStart : towardsEnd;
    const base = isCollapsed ? 0 : current;
    let handled = true;
    if (event.key === grow) resizeTo(Math.max(base + step, isCollapsed ? minSize : 0));
    else if (event.key === shrink) {
      if (!isCollapsed) commitSize(clampSize(base - step, limits).size);
    } else if (event.key === "Home") resizeTo(minSize);
    else if (event.key === "End") resizeTo(limits.max);
    else if (event.key === "Enter" && collapsible) commitCollapsed(!isCollapsed);
    else handled = false;
    if (handled) event.preventDefault();
  };

  const folded = fold ? foldState(fold) : null;
  const fixedPane = (
    <div
      id={paneId}
      hidden={folded ? folded === "none" : isCollapsed}
      data-pane="fixed"
      className={cx("min-h-0 min-w-0 shrink-0 overflow-hidden", folded && FOLD_PANE[folded])}
      style={horizontal ? { width: current } : { height: current }}
    >
      {fixed === "start" ? start : end}
    </div>
  );
  const flexiblePane = (
    <div data-pane="flexible" className="min-h-0 min-w-0 flex-1 overflow-hidden">
      {fixed === "start" ? end : start}
    </div>
  );
  const divider = (
    // A focusable window splitter is interactive by definition (WAI-ARIA APG window splitter).
    /* eslint-disable jsx-a11y/no-noninteractive-tabindex, jsx-a11y/no-noninteractive-element-interactions */
    <div
      role="separator"
      tabIndex={0}
      aria-label={separatorLabel}
      aria-controls={paneId}
      aria-orientation={horizontal ? "vertical" : "horizontal"}
      aria-valuenow={isCollapsed ? 0 : current}
      aria-valuemin={collapsible ? 0 : minSize}
      aria-valuemax={limits.max}
      data-dragging={dragging ? "" : undefined}
      className={cx(SPLIT_DIVIDER, SPLIT_DIVIDER_ORIENTATION[orientation])}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
      onDoubleClick={() => {
        commitCollapsed(false);
        commitSize(clampSize(defaultSize, { ...limits, collapsible: false }).size);
      }}
    />
    /* eslint-enable jsx-a11y/no-noninteractive-tabindex, jsx-a11y/no-noninteractive-element-interactions */
  );

  return (
    <div
      data-orientation={orientation}
      className={cx(SPLIT_VIEW, horizontal ? "flex-row" : "flex-col", className)}
    >
      {fixed === "start" ? fixedPane : flexiblePane}
      {divider}
      {fixed === "start" ? flexiblePane : fixedPane}
    </div>
  );
}
