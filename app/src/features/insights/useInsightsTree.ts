import { useEffect, useState } from "react";
import {
  type AppError,
  type commands,
  type InsightsPeriod,
  type InsightsTree,
} from "../../ipc/bindings";

export type InsightsApi = Pick<typeof commands, "statsInsightsTree">;

export type TreeLoad =
  { state: "loading" } | { state: "error"; error: AppError } | { state: "ok"; tree: InsightsTree };

type Settled = { key: string } & Exclude<TreeLoad, { state: "loading" }>;

/**
 * Loads the Dashboard tree for `period`. A change of period or `reload()` shows the loading
 * state again; a result for an older request is ignored.
 * shortcut: no refresh on OpChanges or window focus yet (needs an Insights read-query key in
 * `ipc/queries.ts`, which this feature does not own); WIRE follow-up.
 */
export function useInsightsTree(
  api: InsightsApi,
  period: InsightsPeriod,
): { load: TreeLoad; reload: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [settled, setSettled] = useState<Settled | null>(null);
  const key = `${period}:${String(attempt)}`;

  useEffect(() => {
    let live = true;
    api
      .statsInsightsTree(period)
      .then((result) => {
        if (!live) return;
        setSettled(
          result.status === "ok"
            ? { key, state: "ok", tree: result.data }
            : { key, state: "error", error: result.error },
        );
      })
      .catch((error: unknown) => {
        if (!live) return;
        const message = error instanceof Error ? error.message : String(error);
        setSettled({ key, state: "error", error: { kind: "Internal", message } });
      });
    return () => {
      live = false;
    };
  }, [api, period, key]);

  const load: TreeLoad = settled?.key === key ? settled : { state: "loading" };
  return {
    load,
    reload: () => {
      setAttempt((n) => n + 1);
    },
  };
}
