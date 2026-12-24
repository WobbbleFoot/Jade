/**
 * Display-only helpers for the Insights Dashboard. Every figure comes from core; this module
 * only picks which rows are visible and formats numbers (CLAUDE.md: no logic in React).
 */
import type { InsightsNode, InsightsPeriod, InsightsTree } from "../../ipc/bindings";
import { STRINGS } from "./strings";
import { formatLocale } from "../../i18n/numbers";

export interface VisibleRow {
  node: InsightsNode;
  hasChildren: boolean;
  expanded: boolean;
}

/** Days in the selected window (core uses the same 7 and 30). */
export const PERIOD_DAYS: Readonly<Record<InsightsPeriod, number>> = { week: 7, month: 30 };

/**
 * Rows to show, in tree order: a node is visible when every ancestor is expanded. `nodes` is
 * depth-first with a parent before its children (the command's contract), so one pass suffices.
 */
export function visibleRows(
  nodes: readonly InsightsNode[],
  expanded: ReadonlySet<number>,
): VisibleRow[] {
  const rows: VisibleRow[] = [];
  let hiddenBelow: number | null = null;
  nodes.forEach((node, i) => {
    if (hiddenBelow !== null) {
      if (node.depth > hiddenBelow) return;
      hiddenBelow = null;
    }
    const hasChildren = (nodes[i + 1]?.depth ?? 0) > node.depth;
    const open = hasChildren && expanded.has(node.deckId);
    rows.push({ node, hasChildren, expanded: open });
    if (hasChildren && !open) hiddenBelow = node.depth;
  });
  return rows;
}

/** No deck has any card (the "No cards yet" state). */
export const isEmptyTree = (tree: InsightsTree): boolean =>
  tree.nodes.every((n) => n.cardCount === 0);

export function percent(value: number | null, locale?: string): string {
  if (value === null || !Number.isFinite(value)) return STRINGS.none;
  return new Intl.NumberFormat(formatLocale(locale), {
    style: "percent",
    maximumFractionDigits: 0,
  }).format(value);
}

export function secondsText(secs: number | null, locale?: string): string {
  if (secs === null || !Number.isFinite(secs)) return STRINGS.none;
  return STRINGS.seconds(
    new Intl.NumberFormat(formatLocale(locale), {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).format(secs),
  );
}

/** "< 1 min", "42 min", "3 h 5 min" (rounded to whole minutes; core gives milliseconds). */
export function durationText(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return STRINGS.shortTime();
  if (minutes < 60) return STRINGS.minutes(minutes);
  return STRINGS.hours(Math.floor(minutes / 60), minutes % 60);
}

/**
 * Retention changes under half a point read as neutral; at +0.5 or -0.5 they are better or worse
 * (plan M1, prompts/phase-18-insights.md). Active days is not covered by this (M8).
 */
export const RETENTION_DELTA_NEUTRAL_PP = 0.5;

/**
 * Retention from fewer reviews than this is shown dimmed with its count (plan M1,
 * prompts/phase-18-insights.md: "when reviews_current < 20 the UI dims the value").
 */
export const LOW_SAMPLE_REVIEWS = 20;

/** True when there is a figure but too few reviews behind it. No figure is never "low sample". */
export function isLowSample(retention: InsightsNode["retention"]): boolean {
  return retention.current !== null && retention.reviewsCurrent < LOW_SAMPLE_REVIEWS;
}

/** Status words next to the retention figure; none when there is no target or it is mixed. */
export function retentionStatus(node: InsightsNode): string | null {
  const { current, target, targetIsMixed } = node.retention;
  if (current === null || target === null || targetIsMixed) return null;
  return current >= target ? STRINGS.aboveTarget : STRINGS.belowTarget;
}

/** Plain count with grouping ("1,284"); null or non-finite shows "No data", never 0 or NaN. */
export function countText(value: number | null, locale?: string): string {
  if (value === null || !Number.isFinite(value)) return STRINGS.none;
  return new Intl.NumberFormat(formatLocale(locale)).format(value);
}

/**
 * The "About N min" estimate for today's reviews (A-P05.05, computed by core). Nothing at all
 * when core has none (no answers in the last 30 days), "< 1 min" below a minute.
 */
export function estimateText(minutes: number | null): string | null {
  if (minutes === null || !Number.isFinite(minutes)) return null;
  if (minutes < 1) return STRINGS.shortTime();
  return STRINGS.estimate(Math.round(minutes));
}

/**
 * The points of a daily series worth drawing: days without a figure are dropped (a retention gap
 * is not a 0 %). Fewer than two points is not a trend, so no sparkline.
 */
export function trendValues(series: { values: readonly (number | null)[] }): number[] | null {
  const kept = series.values.filter((v): v is number => v !== null && Number.isFinite(v));
  return kept.length >= 2 ? kept : null;
}
