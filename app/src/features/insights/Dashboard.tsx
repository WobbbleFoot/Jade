/**
 * Insights Dashboard (P18.05a, plan §8.2): the deck tree as a virtualised treegrid.
 *
 * - Chevron = one hit target (expand/collapse); the rest of the row = the "open deck" button,
 *   stretched over the row with a pseudo-element so the whole row is clickable.
 * - Roving tabindex (one stop in the grid, plus the chevron of that row); arrows move between
 *   rows, Right/Left expand/collapse, Home/End/PageUp/PageDown jump. Rows outside the rendered
 *   window are only reachable this way, so the keys are required, not a nicety.
 * - Expanded rows and scroll position live in the parent so Back restores them.
 */
import { ChevronRight, Info } from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent,
  type FocusEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { cx } from "../../design/primitives/cx";
import { EmptyState } from "../../design/primitives/EmptyState";
import { IconButton } from "../../design/primitives/IconButton";
import { observeResize } from "../../design/primitives/resize";
import { Skeleton } from "../../design/primitives/Skeleton";
import { Tooltip } from "../../design/primitives/Tooltip";
import { useVirtualRows } from "../../design/primitives/virtual";
import type { InsightsNode, InsightsPeriod, InsightsTree } from "../../ipc/bindings";
import { COLUMNS } from "./columns";
import { LoadError } from "./LoadError";
import { isEmptyTree, visibleRows } from "./model";
import { STRINGS } from "./strings";
import type { TreeLoad } from "./useInsightsTree";

/** Row height before the first row has been measured (`h-16` = 4 rem at the 14 px root). */
const ROW_HEIGHT_FALLBACK = 56;
const PAGE_FALLBACK = 10;
const SKELETON_ROWS = 8;

/**
 * A row (§2.2, §2.3): the deck name in `reading` (the button carries it), the figures in `ui`
 * like the Stats tables (§5.8), so the column widths below hold them. Rows are apart by a hairline
 * inset to the text edge; the first row has none (`SEPARATED` marks the others).
 */
const ROW =
  "relative flex h-16 items-center gap-3 rounded-sm px-3 text-ui text-label hover:bg-fill-1";
const HAIRLINE =
  "before:pointer-events-none before:absolute before:inset-x-3 before:h-(--hairline) before:bg-separator";
const SEPARATED = `${HAIRLINE} before:top-0`;
// outline-none is deliberate: the focus ring is drawn on the stretched ::after (the whole row).
const OPEN_BUTTON =
  "min-w-0 truncate text-start text-reading outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-focus-ring";
const NAME_CELL = "flex min-w-24 flex-1 items-center gap-1";

export interface DashboardProps {
  load: TreeLoad;
  period: InsightsPeriod;
  onRetry: () => void;
  expanded: ReadonlySet<number>;
  onExpandedChange: (next: ReadonlySet<number>) => void;
  onOpenDeck: (node: InsightsNode) => void;
  /** Where the list was scrolled to; read once on mount, written on every scroll. */
  scroll: { get: () => number; set: (top: number) => void };
  /** The deck that was opened last: focused again after Back. */
  restoreFocusDeckId: number | null;
}

export function Dashboard(props: DashboardProps) {
  const { load } = props;
  if (load.state === "loading") {
    return (
      <div role="status" aria-busy="true" aria-label={STRINGS.loading} className="flex flex-col">
        {Array.from({ length: SKELETON_ROWS }, (_, i) => (
          <div key={i} className={cx(ROW, i > 0 && SEPARATED)}>
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="ms-auto h-4 w-24" />
          </div>
        ))}
      </div>
    );
  }
  if (load.state === "error") return <LoadError error={load.error} onRetry={props.onRetry} />;
  if (isEmptyTree(load.tree)) {
    return <EmptyState size="inline" title={STRINGS.empty} />;
  }
  return <DashboardTree {...props} tree={load.tree} />;
}

/** Height of `element`, observed; `fallback` until measured (first paint, jsdom). */
function useMeasuredHeight(fallback: number) {
  const [height, setHeight] = useState<number | null>(null);
  const [element, setElement] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!element) return;
    const stop = observeResize([element], () => {
      const measured = element.getBoundingClientRect().height;
      setHeight(measured > 0 ? measured : null);
    });
    return () => {
      stop?.();
    };
  }, [element]);
  return [height ?? fallback, setElement] as const;
}

const rowIndexOf = (target: EventTarget): number | undefined => {
  const raw = (target as HTMLElement).closest<HTMLElement>("[data-row-index]")?.dataset["rowIndex"];
  return raw === undefined ? undefined : Number(raw);
};

function DashboardTree({
  tree,
  period,
  expanded,
  onExpandedChange,
  onOpenDeck,
  scroll,
  restoreFocusDeckId,
}: DashboardProps & { tree: InsightsTree }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<number | null>(null);
  const [active, setActive] = useState(() =>
    Math.max(
      0,
      visibleRows(tree.nodes, expanded).findIndex((r) => r.node.deckId === restoreFocusDeckId),
    ),
  );
  const [rowHeight, measureRow] = useMeasuredHeight(ROW_HEIGHT_FALLBACK);
  const [headerHeight, measureHeader] = useMeasuredHeight(0);

  const rows = visibleRows(tree.nodes, expanded);
  const virtual = useVirtualRows({
    count: rows.length,
    rowHeight,
    scrollRef,
    inset: headerHeight,
  });
  const { start, end } = virtual.range;
  const current = Math.min(active, rows.length - 1);

  // Back from a deck: same scroll position, and focus on the row that was opened.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = scroll.get();
    // Once, when the list first appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (restoreFocusDeckId !== null) pendingFocus.current = active;
    // Once, when the list first appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Moves DOM focus once the target row is rendered (it may need a scroll first).
  useEffect(() => {
    const index = pendingFocus.current;
    if (index === null) return;
    const target = scrollRef.current?.querySelector<HTMLElement>(
      `[data-row-index="${String(index)}"] [data-open]`,
    );
    if (target) {
      target.focus({ preventScroll: true });
      pendingFocus.current = null;
    }
  }, [start, end, active, rows.length]);

  const go = (index: number) => {
    const next = Math.max(0, Math.min(rows.length - 1, index));
    pendingFocus.current = next;
    setActive(next);
    virtual.scrollToIndex(next);
  };

  const toggle = (id: number) => {
    const next = new Set(expanded);
    if (!next.delete(id)) next.add(id);
    onExpandedChange(next);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const index = rowIndexOf(e.target);
    const row = index === undefined ? undefined : rows[index];
    if (index === undefined || !row || e.altKey || e.ctrlKey || e.metaKey) return;
    const el = scrollRef.current;
    const page = Math.max(
      1,
      el && el.clientHeight > 0 ? Math.floor(el.clientHeight / rowHeight) : PAGE_FALLBACK,
    );
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const grow = rtl ? "ArrowLeft" : "ArrowRight";
    let handled = true;
    switch (e.key) {
      case "ArrowDown":
        go(index + 1);
        break;
      case "ArrowUp":
        go(index - 1);
        break;
      case "PageDown":
        go(index + page);
        break;
      case "PageUp":
        go(index - page);
        break;
      case "Home":
        go(0);
        break;
      case "End":
        go(rows.length - 1);
        break;
      case grow:
        if (row.hasChildren && !row.expanded) toggle(row.node.deckId);
        else handled = false;
        break;
      default:
        if (e.key === (rtl ? "ArrowRight" : "ArrowLeft")) {
          if (row.expanded) toggle(row.node.deckId);
          else if (row.node.parentId !== null) {
            const parent = rows.findIndex((r) => r.node.deckId === row.node.parentId);
            if (parent >= 0) go(parent);
          } else handled = false;
        } else handled = false;
    }
    if (handled) e.preventDefault();
  };

  const onFocus = (e: FocusEvent<HTMLDivElement>) => {
    const index = rowIndexOf(e.target);
    if (index !== undefined) setActive(index);
  };

  return (
    <div
      ref={scrollRef}
      data-screen-scroller=""
      role="treegrid"
      tabIndex={-1}
      aria-label={STRINGS.treeLabel}
      aria-rowcount={rows.length + 1}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onScroll={(e) => {
        scroll.set(e.currentTarget.scrollTop);
      }}
      className="@container relative min-h-0 shrink overflow-auto"
    >
      <div
        ref={measureHeader}
        role="row"
        aria-rowindex={1}
        className={cx(
          "sticky top-0 z-10 flex h-12 items-center gap-3 bg-content px-3 text-ui font-semibold text-label-2",
          HAIRLINE,
          "before:bottom-0",
        )}
      >
        <div role="columnheader" className={NAME_CELL}>
          {STRINGS.col.deck}
        </div>
        {COLUMNS.map((c) => (
          <div
            key={c.id}
            role="columnheader"
            className={cx(c.className, "shrink-0 items-center gap-1")}
          >
            <span className="line-clamp-2 leading-tight">{c.header(tree.masteryMethod)}</span>
            {c.id === "retention" && (
              <Tooltip content={STRINGS.retentionHelp}>
                <button
                  type="button"
                  aria-label={STRINGS.retentionHelpLabel}
                  className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-label-2"
                >
                  <Info aria-hidden="true" size={14} />
                </button>
              </Tooltip>
            )}
          </div>
        ))}
      </div>
      <div role="rowgroup" className="relative" style={{ height: virtual.totalHeight }}>
        <div className="absolute inset-x-0" style={{ top: virtual.offset }}>
          {rows.slice(start, end).map((row, i) => {
            const index = start + i;
            const { node } = row;
            const stop = index === current ? 0 : -1;
            return (
              <div
                key={node.deckId}
                ref={i === 0 ? measureRow : undefined}
                role="row"
                aria-rowindex={index + 2}
                aria-level={node.depth + 1}
                aria-expanded={row.hasChildren ? row.expanded : undefined}
                data-row-index={index}
                className={cx(ROW, index > 0 && SEPARATED, "group/row")}
              >
                <div
                  role="gridcell"
                  className={cx(NAME_CELL, "ps-[calc(var(--depth)*var(--spacing)*4)]")}
                  style={{ "--depth": node.depth } as CSSProperties}
                >
                  {row.hasChildren ? (
                    <IconButton
                      label={(row.expanded ? STRINGS.collapse : STRINGS.expand)(node.name)}
                      tooltip={false}
                      size="sm"
                      tabIndex={stop}
                      onClick={() => {
                        toggle(node.deckId);
                      }}
                      className="relative z-10"
                    >
                      <ChevronRight
                        aria-hidden="true"
                        className="transition-[rotate] spring-snappy motion-reduce:transition-none rtl:rotate-180 group-aria-expanded/row:rotate-90"
                      />
                    </IconButton>
                  ) : (
                    <span aria-hidden="true" className="size-7 shrink-0" />
                  )}
                  <button
                    type="button"
                    data-open=""
                    data-deck-id={node.deckId}
                    tabIndex={stop}
                    title={node.fullName}
                    aria-label={STRINGS.openDeck(node.name)}
                    onClick={() => {
                      onOpenDeck(node);
                    }}
                    className={OPEN_BUTTON}
                  >
                    <bdi>{node.name}</bdi>
                  </button>
                </div>
                {COLUMNS.map((c) => (
                  <div
                    key={c.id}
                    role="gridcell"
                    className={cx(
                      c.className,
                      "shrink-0 flex-col justify-center overflow-hidden whitespace-nowrap tabular-nums",
                    )}
                  >
                    {c.cell(node, period)}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
