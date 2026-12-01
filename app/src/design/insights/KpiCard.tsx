/**
 * KpiCard (P18.04, plan §8.3): one KPI tile on the Deck screen. A labelled region with the
 * value, a plain status line, the period delta and a sparkline. Generous whitespace, neutral
 * copy, no gamified visuals.
 *
 *   <KpiCard
 *     label={t("trueRetention")}  help={t("trueRetention.help")}
 *     value="92.4%"  status="Above target"  delta={<DeltaBadge delta={1.2} unit="pts" />}
 *     sparkline={<Sparkline label="…" values={daily} timeAxis />}
 *     footer="Target 90%" />
 *
 * Slots are ReactNodes so the screens own formatting and i18n. `loading` shows skeletons (shown
 * only after 150 ms) and sets `aria-busy`. The heading level is the screen's choice (default 3).
 */
import { Info } from "lucide-react";
import { type ReactNode, useId } from "react";
import { IconButton } from "../primitives/IconButton";
import { cx } from "../primitives/cx";
import { Skeleton } from "../primitives/Skeleton";

export interface KpiCardProps {
  /** Title of the tile ("True retention"). */
  label: string;
  /** The headline number, already formatted. */
  value: ReactNode;
  /** Smaller text after the value ("of 7 days", "s"). */
  unit?: string | undefined;
  /** Plain status text under the value ("Above target"). */
  status?: ReactNode;
  /** Typically a <DeltaBadge>. */
  delta?: ReactNode;
  /** Typically a <Sparkline>. */
  sparkline?: ReactNode;
  /** Extra detail rows (target, due counts …). */
  footer?: ReactNode;
  /** Explanation shown as a tooltip on an info button (also its accessible name). */
  help?: string | undefined;
  loading?: boolean | undefined;
  headingLevel?: 2 | 3 | 4 | undefined;
  className?: string | undefined;
}

export const KPI_CARD =
  "@container flex min-w-0 flex-col gap-3 rounded-lg border border-separator bg-grouped-row p-4 text-label";

/**
 * Size of the headline by how much text it holds (value plus unit): a number never wraps, so a
 * longer one is set smaller instead. A narrow tile steps down one size more.
 */
function valueSize(value: ReactNode, unit: string | undefined): string {
  const text = typeof value === "string" || typeof value === "number" ? String(value) : "";
  const length = text.length + (unit ? unit.length + 1 : 0);
  if (length <= 8) return "text-numeral-xl @max-[15rem]:text-title-1";
  if (length <= 13) return "text-title-1 @max-[15rem]:text-title-2";
  return "text-title-2 @max-[15rem]:text-title-3";
}

export function KpiCard({
  label,
  value,
  unit,
  status,
  delta,
  sparkline,
  footer,
  help,
  loading = false,
  headingLevel = 3,
  className,
}: KpiCardProps) {
  const headingId = useId();
  const Heading = `h${String(headingLevel)}` as "h2" | "h3" | "h4";
  return (
    <div
      role="group"
      aria-labelledby={headingId}
      aria-busy={loading || undefined}
      className={cx(KPI_CARD, className)}
    >
      <div className="flex items-center justify-between gap-2">
        <Heading id={headingId} className="text-subheadline font-medium text-label-2">
          {label}
        </Heading>
        {help ? (
          <IconButton label={help} size="sm" tooltipSide="top">
            <Info aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
      {loading ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-8 w-24 rounded-sm" />
          <Skeleton className="h-4 w-32 rounded-xs" />
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
            <p
              className={cx("max-w-full whitespace-nowrap tabular-nums", valueSize(value, unit))}
              data-part="value"
            >
              {value}
              {unit ? (
                <span className="ms-1.5 text-body font-normal text-label-2">{unit}</span>
              ) : null}
            </p>
            {sparkline ? <div className="shrink-0 pb-1">{sparkline}</div> : null}
          </div>
          {status || delta ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-footnote">
              {status ? <span className="text-label-2">{status}</span> : null}
              {delta}
            </div>
          ) : null}
          {footer ? <div className="text-footnote text-label-2">{footer}</div> : null}
        </>
      )}
    </div>
  );
}
