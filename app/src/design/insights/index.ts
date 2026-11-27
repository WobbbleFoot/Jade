/**
 * Insights components (P18.04, plan §8): KPI tiles, sparklines, period deltas and the card map
 * (InsightsTile + the virtualised TileGrid). Token colours only (`--insights-*`); props are a
 * contract (additive changes only).
 *
 *   import { KpiCard, Sparkline, DeltaBadge, TileGrid } from "@/design/insights";
 */
export * from "./DeltaBadge";
export * from "./InsightsTile";
export * from "./KpiCard";
export * from "./messages";
export * from "./Sparkline";
export * from "./tile-logic";
export * from "./TileGrid";
