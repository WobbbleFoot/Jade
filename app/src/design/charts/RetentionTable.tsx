/**
 * True retention table (P10.06, ANALYSIS stats): pass / fail / retention for young, mature and
 * all cards per period. A real <table>, so it needs no chart fallback.
 *
 *   <RetentionTable title={t("stats.trueRetention")} table={graphs.trueRetention} labels={…} />
 */
import { useId } from "react";
import { cx } from "../primitives/cx";
import { Tooltip } from "../primitives/Tooltip";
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
  /**
   * A short note for some periods (already translated), e.g. "Counts reviews in the selected
   * range." The period label text is unchanged; it becomes a focusable hint target (dotted
   * underline) whose tooltip shows the note, and the note is its accessible description.
   */
  periodHints?: Partial<Record<RetentionPeriod, string>> | undefined;
}

const GROUPS = ["young", "mature", "total"] as const;
const CELL = "px-1.5 py-1 text-end tabular-nums";
/** A label with a tooltip hint: dotted underline in the tertiary label colour, help cursor. */
const HINT =
  "cursor-help rounded-xs underline decoration-label-3 decoration-dotted underline-offset-4";

export function RetentionTable({
  title,
  table,
  labels,
  messages: messagesProp,
  headingLevel = 3,
  className,
  periodHints,
}: RetentionTableProps) {
  const messages = chartMessages(messagesProp);
  const hintId = useId();
  const rows = retentionRows(table);
  const Heading = `h${String(headingLevel)}` as "h3";
  const rate = (s: RetentionStat) =>
    s.rate === null ? messages.notAvailable : messages.formatPercent(s.rate);
  const hints = rows.flatMap((r) => {
    const hint = periodHints?.[r.period];
    return hint === undefined ? [] : [{ period: r.period, hint }];
  });

  return (
    <section className={cx("flex min-w-0 flex-col gap-2", className)}>
      <Heading className="text-tile-title font-semibold text-label">{title}</Heading>
      <div
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a narrow tile scrolls the table sideways; the scroll box must be keyboard reachable (axe scrollable-region-focusable)
        tabIndex={0}
        // The region is the box that scrolls, named by the table's title (one region, not two).
        role="region"
        aria-label={title}
        // Pads 6 px on every side and pulls back by the same, so the table stays put but a
        // focused hint label's ring (3 px + 2 px offset) is not clipped by the scroll box.
        className="-m-1.5 overflow-x-auto p-1.5"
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
            {rows.map((r) => {
              const hint = periodHints?.[r.period];
              return (
                <tr key={r.period} className="border-t border-separator">
                  <th scope="row" className="py-1 pe-2 text-start font-normal">
                    {hint === undefined ? (
                      labels.periods[r.period]
                    ) : (
                      <Tooltip content={hint}>
                        <span
                          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a hint target: keyboard focus must open its tooltip (WCAG 2.1.1, 1.4.13)
                          tabIndex={0}
                          aria-describedby={`${hintId}-${r.period}`}
                          className={HINT}
                        >
                          {labels.periods[r.period]}
                        </span>
                      </Tooltip>
                    )}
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
              );
            })}
          </tbody>
        </table>
      </div>
      {/* The hints' text, referenced by id from each label; `hidden` keeps it out of the reading
          order (a description is read on focus, not again after the table). */}
      {hints.map(({ period, hint }) => (
        <span key={period} id={`${hintId}-${period}`} hidden>
          {hint}
        </span>
      ))}
    </section>
  );
}
