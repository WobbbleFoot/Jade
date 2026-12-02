/**
 * True retention table (P10.06, ANALYSIS stats): pass / fail / retention for young, mature and
 * all cards per period. A real <table>, so it needs no chart fallback.
 *
 *   <RetentionTable title={t("stats.trueRetention")} table={graphs.trueRetention} labels={…} />
 */
import { cx } from "../primitives/cx";
import { retentionRows, type RetentionPeriod, type RetentionStat } from "./adapters";
import { chartMessages, type ChartMessages } from "./messages";
import type { TrueRetentionTable } from "../../ipc/bindings";

export interface RetentionTableLabels {
  periods: Record<RetentionPeriod, string>;
  young: string;
  mature: string;
  total: string;
  passed: string;
  failed: string;
  retention: string;
  /** Header of the period column. */
  period: string;
}

export interface RetentionTableProps {
  title: string;
  table: TrueRetentionTable;
  labels: RetentionTableLabels;
  messages?: Partial<ChartMessages> | undefined;
  headingLevel?: 2 | 3 | 4 | undefined;
  className?: string | undefined;
}

const GROUPS = ["young", "mature", "total"] as const;
const CELL = "px-2 py-1 text-end tabular-nums";

export function RetentionTable({
  title,
  table,
  labels,
  messages: messagesProp,
  headingLevel = 3,
  className,
}: RetentionTableProps) {
  const messages = chartMessages(messagesProp);
  const rows = retentionRows(table);
  const Heading = `h${String(headingLevel)}` as "h3";
  const rate = (s: RetentionStat) =>
    s.rate === null ? messages.notAvailable : messages.formatPercent(s.rate);

  return (
    <section className={cx("flex min-w-0 flex-col gap-2", className)}>
      <Heading className="text-tile-title font-semibold text-label">{title}</Heading>
      <div
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a narrow tile scrolls the table sideways; the scroll box must be keyboard reachable (axe scrollable-region-focusable)
        tabIndex={0}
        // The region is the box that scrolls, named by the table's title (one region, not two).
        role="region"
        aria-label={title}
        className="overflow-x-auto"
      >
        <table className="w-full text-ui text-label">
          <caption className="sr-only">{title}</caption>
          <thead className="text-label-2">
            <tr>
              <td />
              {GROUPS.map((g) => (
                <th
                  key={g}
                  scope="colgroup"
                  colSpan={3}
                  className="px-2 pb-0.5 text-center font-semibold"
                >
                  {labels[g]}
                </th>
              ))}
            </tr>
            <tr>
              <th scope="col" className="py-1 pe-2 text-start font-semibold">
                {labels.period}
              </th>
              {GROUPS.map((g) => [
                <th key={`${g}-p`} scope="col" className={cx(CELL, "font-normal")}>
                  {labels.passed}
                </th>,
                <th key={`${g}-f`} scope="col" className={cx(CELL, "font-normal")}>
                  {labels.failed}
                </th>,
                <th key={`${g}-r`} scope="col" className={cx(CELL, "font-semibold")}>
                  {labels.retention}
                </th>,
              ])}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.period} className="border-t border-separator">
                <th scope="row" className="py-1 pe-2 text-start font-normal">
                  {labels.periods[r.period]}
                </th>
                {GROUPS.map((g) => [
                  <td key={`${g}-p`} className={CELL}>
                    {messages.formatNumber(r[g].passed)}
                  </td>,
                  <td key={`${g}-f`} className={CELL}>
                    {messages.formatNumber(r[g].failed)}
                  </td>,
                  <td key={`${g}-r`} className={cx(CELL, "font-semibold")}>
                    {rate(r[g])}
                  </td>,
                ])}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
