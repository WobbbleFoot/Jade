/**
 * KpiCard (P18.04, plan §8.3): one KPI tile on the Deck screen. A labelled region with the
 * value, a plain status line, the period delta and a sparkline. Generous whitespace, neutral
 * copy, no gamified visuals. It is a tile (DESIGN_SYSTEM §3): flat, in the tile colour, with
 * the numeral in the label colour.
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
import { TILE } from "../primitives/Tile";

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

/** The tile surface; whoever uses it on its own element also sets `data-tile`. */
export const KPI_CARD = cx(TILE, "@container flex min-w-0 flex-col gap-3 p-6 text-label");

/**
 * Size of the headline by how much text it holds (value plus unit): a number never wraps, so a
 * longer one is set smaller instead. A narrow tile steps down one size more.
 */
function valueSize(value: ReactNode, unit: string | undefined): string {
  const text = typeof value === "string" || typeof value === "number" ? String(value) : "";
  const length = text.length + (unit ? unit.length + 1 : 0);
  if (length <= 8) return "text-display @max-[15rem]:text-section-title";
  if (length <= 13) return "text-section-title @max-[15rem]:text-tile-title";
  return "text-tile-title @max-[15rem]:text-reading font-semibold";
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
      data-tile=""
      className={cx(KPI_CARD, className)}
    >
      <div className="flex items-center justify-between gap-2">
        <Heading id={headingId} className="text-ui font-semibold text-label-2">
          {label}
        </Heading>
        {help ? (
          // Taller than the title line: the negative margin keeps this row as tall as in a tile
          // without the button, and the button its full size.
          <IconButton label={help} size="sm" tooltipSide="top" className="-my-1">
            <Info aria-hidden="true" />
          </IconButton>
        ) : null}
      </div>
      {loading ? (
        <div className="flex flex-col gap-2">
          {/* As tall as the lines they stand for, so nothing shifts when the data arrives. */}
          <Skeleton className="h-[1lh] w-24 rounded-sm text-display" />
          <Skeleton className="h-[1lh] w-32 rounded-xs text-ui" />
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
                <span className="ms-1.5 text-ui font-normal text-label-2">{unit}</span>
              ) : null}
            </p>
            {sparkline ? <div className="shrink-0 pb-1">{sparkline}</div> : null}
          </div>
          {status || delta ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-ui">
              {status ? <span className="text-label-2">{status}</span> : null}
              {delta}
            </div>
          ) : null}
          {footer ? <div className="text-ui text-label-2">{footer}</div> : null}
        </>
      )}
    </div>
  );
}
