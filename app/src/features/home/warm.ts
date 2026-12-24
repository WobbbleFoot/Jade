/**
 * SCREEN-DATA-WARM: Today, Decks and the deck overview keep their last answer in the app's query
 * client. A return visit shows it on the first frame and refreshes it at once behind it
 * (stale-while-revalidate, Q1). Each key is a screen aggregate (see `SCREEN_AGGREGATES` in
 * `ipc/invalidation.ts`): it sits under ["study", "deckTree"], so the invalidations that already
 * exist (deck and card changes, the day rollover, a profile switch) reach it, and the other
 * namespaces it reads (stats, config) reach it through that table.
 */
import {
  hashKey,
  QueryClientContext,
  useQuery,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "../../design/primitives/toast-store";
import { commands, type OpChanges } from "../../ipc/bindings";
import { invalidateFor, matchesPrefix, SCREEN_AGGREGATES } from "../../ipc/invalidation";
import { takeDecksAhead } from "../../ipc/first-read";
import { applyChanges, CommandError, createQueryClient } from "../../ipc/queries";
import type { HomeApi } from "./api";
import type { TodayData } from "./model";
import { STRINGS } from "./strings";

const tags = new WeakMap<object, number>();
let lastTag = 0;

/** 0 for the real backend; each injected one (tests, gallery) gets its own number. */
export function apiTag(api: object): number {
  if (api === commands) return 0;
  let tag = tags.get(api);
  if (tag === undefined) {
    tag = lastTag += 1;
    tags.set(api, tag);
  }
  return tag;
}

export const todayKey = (api: object) => [...SCREEN_AGGREGATES.today.key, apiTag(api)];
export const decksKey = (api: object) => [...SCREEN_AGGREGATES.decks.key, apiTag(api)];
export const deckOverviewKey = (deckId: number, api: object) => [
  ...SCREEN_AGGREGATES.deckOverview.key,
  deckId,
  apiTag(api),
];

/** Days of review history Today's heatmap needs (12 weeks). */
export const HEATMAP_DAYS = 84;

/**
 * Today's data: the tree, and (best effort) today's stats and the streak. Throws a `CommandError`
 * when the tree cannot be read. The Study end screen reads the ring the same way.
 *
 * The stats are asked for last: they take 20 times as long as the rest on a big collection
 * (PERF-START), and core answers one read at a time. `onDecks` gets the rest before them.
 */
export async function loadToday(
  api: Pick<HomeApi, "studyDeckTree" | "statsGraphs" | "statsStudyStreak">,
  onDecks?: (decks: Omit<TodayData, "graphs">) => void,
): Promise<TodayData> {
  const ahead = api === commands ? takeDecksAhead() : null;
  const [tree, streak] = await Promise.all([
    ahead?.tree ?? api.studyDeckTree(),
    (ahead?.streak ?? api.statsStudyStreak()).catch(() => null),
  ]);
  if (tree.status === "error") throw new CommandError(tree.error);
  const decks = { tree: tree.data, streak: streak?.status === "ok" ? streak.data.days : 0 };
  onDecks?.(decks);
  const graphs = await api.statsGraphs("", HEATMAP_DAYS).catch(() => null);
  return { ...decks, graphs: graphs?.status === "ok" ? graphs.data : null };
}

/** One toast for any screen whose refresh failed: a second failure replaces it. */
const REFRESH_FAILED_TOAST = "warm-refresh-failed";

export interface WarmOptions<T> {
  /** How long an answer stays after its screen leaves (ms). Default: for the session. */
  gcTime?: number | undefined;
  /**
   * An answer shown while the screen is mounted but never kept for a later visit (a deck found
   * missing: by the next visit it may be back). Must be a stable function (module level).
   */
  forget?: ((data: T) => boolean) | undefined;
}

export interface WarmQuery<T> {
  /** The last answer, also while it refreshes or after a refresh failed. */
  data: T | undefined;
  /**
   * The answer was read during this visit (not only kept from an earlier one). Any write to the
   * entry during the visit counts, a `setQueryData` included (no screen does that today).
   */
  fresh: boolean;
  /** Set only while there is no data; it stays while Try again is working. */
  error: CommandError | null;
  refetch: () => Promise<unknown>;
  /** The client the answer lives in (the app's, or this mount's own without a provider). */
  client: QueryClient;
}

/**
 * A screen's data, kept across visits. Without a provider (tests, gallery) each mount has its own
 * client, so nothing is shared. `load` throws a `CommandError` for a backend error; anything
 * else it throws becomes an `Internal` one. A refresh that fails over kept data keeps it and says
 * so once, in a toast (owner, "Show last data, refresh").
 */
export function useWarmQuery<T>(
  key: QueryKey,
  load: () => Promise<T>,
  { gcTime = Infinity, forget }: WarmOptions<T> = {},
): WarmQuery<T> {
  const shared = useContext(QueryClientContext);
  // Without a provider this mount makes its own client (once); with one, it is never made.
  const [fallback] = useState(() => shared ?? createQueryClient());
  const client = shared ?? fallback;
  const result = useQuery<T, CommandError>(
    {
      queryKey: key,
      queryFn: async () => {
        try {
          return await load();
        } catch (e) {
          if (e instanceof CommandError) throw e;
          throw new CommandError({ kind: "Internal", message: String(e) });
        }
      },
      refetchOnMount: "always",
      gcTime,
      // What this hook reads (`fresh` has its own subscription, below).
      notifyOnChangeProps: ["data", "error", "errorUpdateCount"],
    },
    client,
  );
  const hash = hashKey(key);
  // `fresh` reads the entry's write count, so every write re-renders, also a read that lands equal
  // to the last answer (structurally shared, same object). The observer would not report that one
  // when it lands in the same millisecond as the last write: its `dataUpdatedAt` is then unchanged.
  const cache = client.getQueryCache();
  useSyncExternalStore(
    useCallback(
      (onChange: () => void) =>
        cache.subscribe((event) => {
          if (event.type === "updated" && event.query.queryHash === hash) onChange();
        }),
      [cache, hash],
    ),
    () => cache.get(hash)?.state.dataUpdateCount ?? 0,
  );
  // Where this key's answer and failures stood when it came on screen (this mount, or the key
  // change that brought it): what came after was read for this visit. The counts belong to one
  // Query instance: when the cache is cleared under a mounted screen (a profile switch), the
  // rebuilt one starts again at 0 and was made during this visit, so all of it counts.
  const entry = cache.get(hash);
  const counts = () => ({
    data: entry?.state.dataUpdateCount ?? 0,
    errors: entry?.state.errorUpdateCount ?? 0,
  });
  const [base, setBase] = useState(() => ({ hash, query: entry, ...counts() }));
  if (base.hash !== hash) setBase({ hash, query: entry, ...counts() });
  else if (base.query !== entry) setBase({ hash, query: entry, data: 0, errors: 0 });
  const fresh = base.hash === hash && base.query === entry && counts().data > base.data;

  // A forgettable answer from before this visit is not shown, and a failed refresh does not make
  // it trusted: the first frame waits for an answer read now (a deck deleted, then restored by
  // Undo, must not open on "no longer exists"); a failure shows the error view with Try again.
  const data =
    result.data !== undefined && forget?.(result.data) && !fresh ? undefined : result.data;

  // TanStack clears a query's error when it fetches again with no data. Hold the last one, so the
  // error view stays (nothing blinks) until Try again has its answer.
  const [held, setHeld] = useState<CommandError | null>(null);
  const empty = data === undefined;
  if (empty && result.error && result.error !== held) setHeld(result.error);
  if (!empty && held !== null) setHeld(null);

  // A failed refresh over kept data: say so once per failure (not for one from before this visit).
  // It resets with the baseline (a new key, or a new Query instance under the same key).
  const seenFailure = useRef({ base, count: base.errors });
  const failures = result.errorUpdateCount;
  const failedOverData = result.error !== null && !empty;
  useEffect(() => {
    if (seenFailure.current.base !== base) seenFailure.current = { base, count: base.errors };
    if (failures <= seenFailure.current.count) return;
    seenFailure.current.count = failures;
    if (failedOverData)
      toast.show({ id: REFRESH_FAILED_TOAST, title: STRINGS.toast.refreshFailed, kind: "info" });
  }, [base, failures, failedOverData]);

  // A forgettable answer leaves the cache with the last screen that showed it: when the screen
  // leaves, and when its key changes (the previous key's observer has moved by this effect).
  const shown = useRef(hash);
  useEffect(() => {
    const previous = shown.current;
    shown.current = hash;
    if (previous !== hash) dropForgotten(client, previous, forget);
  }, [client, hash, forget]);
  useEffect(
    () => () => {
      dropForgotten(client, shown.current, forget);
    },
    [client, forget],
  );

  return {
    data,
    fresh,
    error: empty ? (result.error ?? held) : null,
    refetch: result.refetch,
    client,
  };
}

/** Removes the entry at `hash` when no screen shows it and its answer is one to forget. */
function dropForgotten(
  client: QueryClient,
  hash: string,
  forget: ((data: never) => boolean) | undefined,
): void {
  if (!forget) return;
  const cache = client.getQueryCache();
  const query = cache.get(hash);
  if (!query || query.getObserversCount() > 0) return;
  const kept = query.state.data;
  // The entry belongs to the hook that passed `forget`, so its data has that hook's type.
  if (kept !== undefined && forget(kept as never)) cache.remove(query);
}

/** The screens a later visit reaches in one step; their kept answers refresh in the background. */
const BACKGROUND = [SCREEN_AGGREGATES.today.key, SCREEN_AGGREGATES.decks.key];

/**
 * After a screen's own op (delete, rename, move, create, undo…): everything its changes make
 * stale refreshes as after any op, this screen's answer always (even when the changes name
 * nothing it reads), and Today's and Decks' kept answers also when they are not on screen.
 * Deck overviews kept for other decks are only marked stale: they refresh on their visit (there
 * can be many).
 *
 * Resolves once this screen's answer is in. Today's and Decks' background refresh is started but
 * not awaited (a slow stats read must never hold back an Undo toast or a dialog), and its failure
 * is left to the next visit, which refreshes again. A visit made before that read lands shows the
 * kept answer (it can still list a deleted deck) and refreshes it in place.
 */
export async function settleOp(
  client: QueryClient,
  changes: OpChanges,
  own: QueryKey,
): Promise<void> {
  const reachesOwn = invalidateFor(changes).some((p) => matchesPrefix(own, p));
  await Promise.all([
    applyChanges(client, changes),
    reachesOwn ? undefined : client.refetchQueries({ queryKey: own, exact: true }),
  ]);
  void client
    .refetchQueries({
      type: "inactive",
      predicate: (q) =>
        q.state.isInvalidated && BACKGROUND.some((k) => matchesPrefix(q.queryKey, k)),
    })
    .catch(() => undefined);
}
