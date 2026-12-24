/**
 * Dashboard columns in plan §8.2 order. On narrow widths columns drop, last dropped first kept:
 * Time total, Active days, Average time per card, Well-known cards. The remaining three data
 * columns (retention, due, time today) never drop. Widths are container queries on the grid, so
 * the Dashboard adapts to its own width (sidebar open or closed), not the window's.
 */
import type { ReactNode } from "react";
import { DeltaBadge } from "../../design/insights/DeltaBadge";
import type { InsightsNode, InsightsPeriod, MasteryMethod } from "../../ipc/bindings";
import {
  countText,
  durationText,
  PERIOD_DAYS,
  percent,
  RETENTION_DELTA_NEUTRAL_PP,
  retentionStatus,
  secondsText,
} from "./model";
import { RetentionValue } from "./RetentionValue";
import { STRINGS } from "./strings";

export interface Column {
  id: "retention" | "mastery" | "due" | "avg" | "timeToday" | "timeTotal" | "activeDays";
  header: (method: MasteryMethod) => string;
  /** Width and visibility classes (full strings so Tailwind sees them). */
  className: string;
  /** Column drops below this container width (rem); null = never. */
  dropsBelowRem: number | null;
  cell: (node: InsightsNode, period: InsightsPeriod) => ReactNode;
}

/** A figure's second line: information, not needed to operate (§2.2: `fine`). */
const SUB = "text-fine text-label-2";

export const COLUMNS: readonly Column[] = [
  {
    id: "retention",
    header: () => STRINGS.col.retention,
    className: "flex w-40",
    dropsBelowRem: null,
    cell: (node) => {
      const { current, deltaPp } = node.retention;
      const status = retentionStatus(node);
      return (
        <>
          <span className="flex items-center gap-2">
            <RetentionValue retention={node.retention} />
            {current !== null && deltaPp !== null && (
              <DeltaBadge
                delta={deltaPp}
                unit={STRINGS.pointsUnit}
                neutralBelow={RETENTION_DELTA_NEUTRAL_PP}
              />
            )}
          </span>
          {status !== null && <span className={SUB}>{status}</span>}
        </>
      );
    },
  },
  {
    id: "mastery",
    header: (method) => (method === "fsrs" ? STRINGS.col.masteryFsrs : STRINGS.col.masteryMaturity),
    className: "hidden @min-[53rem]:flex w-28",
    dropsBelowRem: 53,
    cell: (node) => <span>{percent(node.mastery)}</span>,
  },
  {
    id: "due",
    header: () => STRINGS.col.due,
    className: "flex w-32",
    dropsBelowRem: null,
    cell: (node) => (
      <>
        <span className="flex items-center gap-2">
          <span>{countText(node.dueToday)}</span>
          {node.overdue > 0 && <span className={SUB}>{STRINGS.overdue(node.overdue)}</span>}
        </span>
        <span className={SUB}>{STRINGS.nextSeven(node.forecast7)}</span>
      </>
    ),
  },
  {
    id: "avg",
    header: () => STRINGS.col.avg,
    className: "hidden @min-[60rem]:flex w-28",
    dropsBelowRem: 60,
    cell: (node) => <span>{secondsText(node.avgSecs)}</span>,
  },
  {
    id: "timeToday",
    header: () => STRINGS.col.timeToday,
    className: "flex w-24",
    dropsBelowRem: null,
    cell: (node) => <span>{durationText(node.timeTodayMs)}</span>,
  },
  {
    id: "timeTotal",
    header: () => STRINGS.col.timeTotal,
    className: "hidden @min-[76rem]:flex w-28",
    dropsBelowRem: 76,
    cell: (node) => <span>{durationText(node.timeTotalMs)}</span>,
  },
  {
    id: "activeDays",
    header: () => STRINGS.col.activeDays,
    className: "hidden @min-[68rem]:flex w-28",
    dropsBelowRem: 68,
    cell: (node, period) => <span>{STRINGS.activeDays(node.activeDays, PERIOD_DAYS[period])}</span>,
  },
];
