/**
 * Charts kit (P10.06, DESIGN_SYSTEM §5.8). SVG on d3-scale/d3-shape, token colours only, one
 * keyboard tab stop per chart with a crosshair tooltip, a screen-reader summary
 * (aria-describedby) and a data-table fallback. Props are a contract (additive changes only).
 *
 * App code imports the module (`design/charts/HeatmapCalendar`), not this barrel (SIZE-2: a barrel
 * import ships every chart and d3 with the first screen). Tests and the dev gallery may use it:
 *   import { BarChart, reviewData, REVIEW_KINDS } from "@/design/charts";
 */
export * from "./adapters";
export * from "./CartesianChart";
export * from "./ChartFrame";
export * from "./DonutChart";
export * from "./HeatmapCalendar";
export * from "./messages";
export * from "./palette";
export * from "./RetentionTable";
export * from "./scales";
