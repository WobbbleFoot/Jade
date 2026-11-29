import type { UseQueryResult } from "@tanstack/react-query";
import { type AppError, type InsightsPeriod, type InsightsTree } from "../../ipc/bindings";
import {
  CommandError,
  useStatsDeckMap,
  useStatsInsightsDeck,
  useStatsInsightsTree,
  useStatsTroubleSpots,
} from "../../ipc/queries";

/** A read as the screens show it: loading, a failure core reported, or the data. */
export type Load<T> =
  { state: "loading" } | { state: "error"; error: AppError } | { state: "ok"; data: T };

export type TreeLoad =
  { state: "loading" } | { state: "error"; error: AppError } | { state: "ok"; tree: InsightsTree };

export function toLoad<T>(query: UseQueryResult<T>): { load: Load<T>; reload: () => void } {
  const reload = () => {
    void query.refetch();
  };
  // A retry after a failure shows the loading state again (the query keeps its error until then).
  if (query.isPending || (query.isError && query.isFetching)) {
    return { load: { state: "loading" }, reload };
  }
  if (query.isError) {
    const error: AppError =
      query.error instanceof CommandError
        ? query.error.appError
        : { kind: "Internal", message: query.error.message };
    return { load: { state: "error", error }, reload };
  }
  return { load: { state: "ok", data: query.data }, reload };
}

/**
 * The Dashboard tree for `period`, through the shared read hook (`stats` prefix: refreshed when
 * cards change; a different period is a different query, so it shows loading again).
 */
export function useInsightsTree(period: InsightsPeriod): { load: TreeLoad; reload: () => void } {
  const { load, reload } = toLoad(useStatsInsightsTree(period));
  return {
    load: load.state === "ok" ? { state: "ok", tree: load.data } : load,
    reload,
  };
}

export const useDeckInsightsLoad = (
  deckId: number,
  period: InsightsPeriod,
  includeStreak: boolean,
) => toLoad(useStatsInsightsDeck(deckId, period, includeStreak));

export const useTroubleSpotsLoad = (deckId: number) => toLoad(useStatsTroubleSpots(deckId));

export const useDeckMapLoad = (deckId: number) => toLoad(useStatsDeckMap(deckId));
