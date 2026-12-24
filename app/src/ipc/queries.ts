// TanStack Query hooks over the generated IPC commands (P09.02b, ARCHITECTURE §5).
//
// - One hook per read command: `useDecksTree()`, `useStudyCounts(deckId)`, ...
//   Query keys are `[namespace, endpoint, ...args]` (see invalidation.ts).
// - Screen aggregates (SCREEN-DATA-WARM) are the other key kind: one key per screen,
//   `[namespace, endpoint, "<feature>:<screen>", ...args]`, holding that screen's whole answer
//   read from several commands. `SCREEN_AGGREGATES` in invalidation.ts names the other
//   namespaces each reads, so their invalidations reach it too.
// - `useMutationOp(run, { undoToast })` for mutations: applies `invalidateFor(changes)` to
//   this window and shows an undo toast.
// - Every change also comes back as an `op_changes` event, to the window that made it too
//   (`useOpChangesListener`, installed once by `IpcQueryProvider`), so a screen is right even when
//   nobody applied the change here. A read that must not hear of this window's own changes says
//   `meta: { ownOps: false }`; a screen with its own state listens with `useOpApplied`.
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryOptions,
  type UseQueryResult,
} from "@tanstack/react-query";
import { createElement, useEffect, useRef, useState, type ReactNode } from "react";
import { toastOp } from "./undo-offer";
import { tellOfLostEdits } from "../app-frame/lost-edits";
import { showUndoRefused } from "../app-frame/undo-refusal";
import { collectionEpoch, nextCollection } from "./collection-epoch";
import {
  commands,
  events,
  type AppError,
  type Op,
  type OpChanges,
  type OpOutput,
} from "./bindings";
import { broadcastFrom, invalidateFor, matchesPrefix, type QueryKeyPrefix } from "./invalidation";

type Commands = typeof commands;

/** Read commands and their query-key prefixes. Mutations and jobs are deliberately absent. */
export const READ_QUERIES = {
  appInfo: ["app", "info"],
  appLegal: ["app", "legal"],
  profilesList: ["profiles", "list"],
  profilesCurrent: ["profiles", "current"],
  collectionUndoStatus: ["collection", "undoStatus"],
  decksGet: ["decks", "get"],
  decksGetAll: ["decks", "getAll"],
  decksTree: ["decks", "tree"],
  decksConfigAll: ["deckConfig", "all"],
  decksConfigForDeck: ["deckConfig", "forDeck"],
  configGetPreferences: ["config", "preferences"],
  configGetBool: ["config", "bool"],
  configGetJson: ["config", "json"],
  tagsAll: ["tags", "all"],
  tagsTree: ["tags", "tree"],
  notesNew: ["notes", "new"],
  notesGet: ["notes", "get"],
  notesCardIds: ["notes", "cardIds"],
  notesFieldsCheck: ["notes", "fieldsCheck"],
  notesFindDuplicates: ["notes", "findDuplicates"],
  notesGetImageOcclusion: ["notes", "imageOcclusion"],
  notetypesGet: ["notetypes", "get"],
  notetypesNames: ["notetypes", "names"],
  notetypesStock: ["notetypes", "stock"],
  notetypesCardRemovals: ["notetypes", "cardRemovals"],
  renderCard: ["render", "card"],
  renderNotePreview: ["render", "notePreview"],
  renderTypedAnswer: ["render", "typedAnswer"],
  schedulerStates: ["scheduler", "states"],
  schedulerFilteredGet: ["scheduler", "filtered"],
  schedulerCustomStudyDefaults: ["scheduler", "customStudyDefaults"],
  schedulerCustomScriptGet: ["scheduler", "customScript"],
  studyQueuedCards: ["study", "queuedCards"],
  studyCounts: ["study", "counts"],
  studyDeckTree: ["study", "deckTree"],
  studyCongratsInfo: ["study", "congratsInfo"],
  searchNormalize: ["search", "normalize"],
  searchBuild: ["search", "build"],
  searchCards: ["search", "cards"],
  searchNotes: ["search", "notes"],
  browserColumns: ["browser", "columns"],
  browserSearch: ["browser", "search"],
  browserRows: ["browser", "rows"],
  statsGraphs: ["stats", "graphs"],
  statsCard: ["stats", "card"],
  statsInsightsTree: ["stats", "insightsTree"],
  statsInsightsDeck: ["stats", "insightsDeck"],
  statsTroubleSpots: ["stats", "troubleSpots"],
  statsDeckMap: ["stats", "deckMap"],
  statsCardInsights: ["stats", "cardInsights"],
  importInspectPackage: ["import", "inspectPackage"],
  importCsvMetadata: ["import", "csvMetadata"],
  exportListBackups: ["export", "backups"],
  syncStatus: ["sync", "status"],
  maintenanceEmptyCardsReport: ["maintenance", "emptyCardsReport"],
} as const satisfies Partial<Record<keyof Commands, QueryKeyPrefix>>;

export type ReadCommand = keyof typeof READ_QUERIES;
type Fn<N extends keyof Commands> = Commands[N] extends (...args: infer A) => infer R
  ? { args: A; ret: Awaited<R> }
  : never;
/** A command's arguments (the trailing `InvokeOptions` is accepted but never put in the key). */
export type CommandArgs<N extends keyof Commands> = Fn<N>["args"];
/** The `data` of a `Result` return, or the plain return value. */
type OkData<R> = R extends { status: "ok"; data: infer D }
  ? D
  : R extends { status: "error" }
    ? never
    : R;
export type CommandData<N extends keyof Commands> = OkData<Fn<N>["ret"]>;

/** Thrown by hooks for `{ status: "error" }` results, so TanStack sees a failed query. */
export class CommandError extends Error {
  constructor(readonly appError: AppError) {
    super(appError.message);
    this.name = "CommandError";
  }
}

/** Unwraps `{status, data|error}` results; passes plain values through. */
export function unwrap<T>(value: T): T extends { status: "ok"; data: infer D } ? D : T {
  if (value && typeof value === "object" && "status" in value) {
    const r = value as unknown as { status: string; data?: unknown; error: AppError };
    if (r.status === "error") throw new CommandError(r.error);
    if (r.status === "ok") return r.data as never;
  }
  return value as never;
}

/** Calls any command and unwraps its result. */
export async function call<N extends keyof Commands>(
  name: N,
  ...args: CommandArgs<N>
): Promise<CommandData<N>> {
  const fn = commands[name] as (...a: unknown[]) => Promise<unknown>;
  return unwrap(await fn(...args)) as CommandData<N>;
}

/** The query key of a read: `[namespace, endpoint, ...args]`. */
export function queryKey(name: ReadCommand, args: readonly unknown[]): unknown[] {
  return [...READ_QUERIES[name], ...args];
}

type ExtraOptions<N extends ReadCommand> = Omit<
  UseQueryOptions<CommandData<N>, CommandError>,
  "queryKey" | "queryFn"
>;

/** Generic read hook; prefer the named `useXxx` hooks below. */
export function useCommandQuery<N extends ReadCommand>(
  name: N,
  args: CommandArgs<N>,
  options?: ExtraOptions<N>,
): UseQueryResult<CommandData<N>, CommandError> {
  return useQuery({
    ...options,
    queryKey: queryKey(name, args),
    queryFn: () => call(name, ...args),
  });
}

function hook<N extends ReadCommand>(name: N) {
  return (...args: CommandArgs<N>) => useCommandQuery(name, args);
}

export const useAppInfo = hook("appInfo");
export const useAppLegal = hook("appLegal");
export const useProfilesList = hook("profilesList");
export const useProfilesCurrent = hook("profilesCurrent");
export const useCollectionUndoStatus = hook("collectionUndoStatus");
export const useDecksGet = hook("decksGet");
export const useDecksGetAll = hook("decksGetAll");
export const useDecksTree = hook("decksTree");
export const useDecksConfigAll = hook("decksConfigAll");
export const useDecksConfigForDeck = hook("decksConfigForDeck");
export const useConfigGetPreferences = hook("configGetPreferences");
export const useConfigGetBool = hook("configGetBool");
export const useConfigGetJson = hook("configGetJson");
export const useTagsAll = hook("tagsAll");
export const useTagsTree = hook("tagsTree");
export const useNotesNew = hook("notesNew");
export const useNotesGet = hook("notesGet");
export const useNotesCardIds = hook("notesCardIds");
export const useNotesFieldsCheck = hook("notesFieldsCheck");
export const useNotesFindDuplicates = hook("notesFindDuplicates");
export const useNotesGetImageOcclusion = hook("notesGetImageOcclusion");
export const useNotetypesGet = hook("notetypesGet");
export const useNotetypesNames = hook("notetypesNames");
export const useNotetypesStock = hook("notetypesStock");
export const useNotetypesCardRemovals = hook("notetypesCardRemovals");
export const useRenderCard = hook("renderCard");
export const useRenderNotePreview = hook("renderNotePreview");
export const useRenderTypedAnswer = hook("renderTypedAnswer");
export const useSchedulerStates = hook("schedulerStates");
export const useSchedulerFilteredGet = hook("schedulerFilteredGet");
export const useSchedulerCustomStudyDefaults = hook("schedulerCustomStudyDefaults");
export const useSchedulerCustomScriptGet = hook("schedulerCustomScriptGet");
export const useStudyQueuedCards = hook("studyQueuedCards");
export const useStudyCounts = hook("studyCounts");
export const useStudyDeckTree = hook("studyDeckTree");
export const useStudyCongratsInfo = hook("studyCongratsInfo");
export const useSearchNormalize = hook("searchNormalize");
export const useSearchBuild = hook("searchBuild");
export const useSearchCards = hook("searchCards");
export const useSearchNotes = hook("searchNotes");
export const useBrowserColumns = hook("browserColumns");
export const useBrowserSearch = hook("browserSearch");
export const useBrowserRows = hook("browserRows");
export const useStatsGraphs = hook("statsGraphs");
export const useStatsCard = hook("statsCard");
export const useStatsInsightsTree = hook("statsInsightsTree");
export const useStatsInsightsDeck = hook("statsInsightsDeck");
export const useStatsTroubleSpots = hook("statsTroubleSpots");
export const useStatsDeckMap = hook("statsDeckMap");
export const useStatsCardInsights = hook("statsCardInsights");
export const useImportInspectPackage = hook("importInspectPackage");
export const useImportCsvMetadata = hook("importCsvMetadata");
export const useExportListBackups = hook("exportListBackups");
export const useSyncStatus = hook("syncStatus");
export const useMaintenanceEmptyCardsReport = hook("maintenanceEmptyCardsReport");

/** Counts events and refreshes in the order they happen (never a time: two can share one). */
let order = 0;
/** When `applyChanges` last refreshed each prefix, per client. */
const refreshed = new WeakMap<QueryClient, Map<string, { prefix: QueryKeyPrefix; at: number }>>();

/** Invalidates every query made stale by `changes`. */
export async function applyChanges(client: QueryClient, changes: OpChanges): Promise<void> {
  const stale = invalidateFor(changes);
  const seen = refreshed.get(client) ?? new Map<string, { prefix: QueryKeyPrefix; at: number }>();
  refreshed.set(client, seen);
  const at = ++order;
  for (const prefix of stale) seen.set(prefix.join("/"), { prefix, at });
  await Promise.all(stale.map((prefix) => client.invalidateQueries({ queryKey: [...prefix] })));
}

/** How long a window collects its own `op_changes` before it applies them as one. */
export const OWN_OPS_MS = 50;

/**
 * Applies this window's own `op_changes`, merged. Whoever made a change usually refreshes what it
 * made stale once the command answers, just after the event: a prefix refreshed since the event
 * was read after the change was saved, so it is right and is not read again.
 */
function ownOps(client: QueryClient) {
  let waiting: { changes: OpChanges; at: number; collection: number }[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    timer = undefined;
    // A change to a collection closed since has nothing left to refresh.
    const events = waiting.filter((e) => e.collection === collectionEpoch());
    waiting = [];
    const since = [...(refreshed.get(client)?.values() ?? [])];
    const stale = events.flatMap(({ changes, at }) =>
      invalidateFor(changes).filter(
        (prefix) => !since.some((r) => r.at > at && matchesPrefix(prefix, r.prefix)),
      ),
    );
    if (stale.length === 0) return;
    // One pass over the cache, so a query under two of the prefixes is read once.
    void client.invalidateQueries({
      predicate: (query) =>
        query.meta?.["ownOps"] !== false &&
        stale.some((prefix) => matchesPrefix(query.queryKey, prefix)),
    });
  };
  return {
    add: (changes: OpChanges) => {
      waiting.push({ changes, at: ++order, collection: collectionEpoch() });
      timer ??= setTimeout(flush, OWN_OPS_MS);
    },
    drop: () => {
      clearTimeout(timer);
      timer = undefined;
      waiting = [];
    },
  };
}

type OpListener = (changes: OpChanges, op: Op, own: boolean) => void;
const opListeners = new Set<OpListener>();

/**
 * Calls `listener` for each change to the collection, whichever window made it (`own`: this one),
 * once per change and as soon as its event is here. For screens that keep their own state; what
 * they read through the query cache refreshes by itself.
 */
export function useOpApplied(listener: OpListener): void {
  const latest = useRef(listener);
  useEffect(() => {
    latest.current = listener;
  });
  useEffect(() => {
    const call: OpListener = (...args) => {
      latest.current(...args);
    };
    opListeners.add(call);
    return () => {
      opListeners.delete(call);
    };
  }, []);
}

/** Already-translated strings for the undo toast (the caller owns i18n). */
export interface UndoToast {
  title: string;
  undoLabel: string;
}

export interface MutationOpOptions<V> {
  /** Shown after success with an Undo action; omit for ops without a toast. */
  undoToast?: UndoToast | ((variables: V) => UndoToast | undefined);
}

/**
 * Runs a mutating command, unwraps its `OpOutput`, invalidates this window's stale queries
 * and offers Undo. Errors surface as `CommandError` on the mutation.
 */
export function useMutationOp<V, T>(
  run: (variables: V) => Promise<
    | OpOutput<T>
    | { status: "ok"; data: OpOutput<T> }
    | {
        status: "error";
        error: AppError;
      }
  >,
  options: MutationOpOptions<V> = {},
): UseMutationResult<OpOutput<T>, CommandError, V> {
  const client = useQueryClient();
  return useMutation<OpOutput<T>, CommandError, V>({
    mutationFn: async (variables) => unwrap(await run(variables)) as OpOutput<T>,
    onSuccess: async (out, variables) => {
      await applyChanges(client, out.changes);
      const spec =
        typeof options.undoToast === "function" ? options.undoToast(variables) : options.undoToast;
      if (!spec) return;
      toastOp(out, spec.title, {
        label: spec.undoLabel,
        onUndo: (step) => {
          call("collectionUndo", null, step).then(
            (undone) => applyChanges(client, undone.changes),
            (e: unknown) => {
              if (!(e instanceof CommandError && showUndoRefused(e.appError))) throw e;
            },
          );
        },
      });
    },
  });
}

/**
 * Another collection is open (all windows on `profile_switched`: a profile switch or a restore).
 * Every cached answer goes, and screens start again (`useCollectionEpoch`). `clear` tells no
 * mounted observer, so the ones that outlive their screens (the app's settings) are moved to the
 * new cache, where each reads the new collection.
 */
export function applyProfileSwitch(client: QueryClient): void {
  tellOfLostEdits();
  const mounted = client
    .getQueryCache()
    .getAll()
    .flatMap((query) => query.observers);
  client.clear();
  nextCollection();
  for (const observer of mounted) observer.setOptions(observer.options);
}

/** Queries made stale by a new study day (P09.07): counts, queues, due columns, stats. */
export const DAY_ROLLOVER_PREFIXES: readonly QueryKeyPrefix[] = [
  ["study"],
  ["scheduler"],
  ["decks"],
  ["stats"],
  ["browser", "rows"],
];

/** Invalidates everything that depends on "today". */
export async function applyDayRollover(client: QueryClient): Promise<void> {
  await Promise.all(
    DAY_ROLLOVER_PREFIXES.map((prefix) => client.invalidateQueries({ queryKey: [...prefix] })),
  );
}

/**
 * Switches profile. Every cached query belongs to the old collection, so on success the whole
 * cache is cleared (not just invalidated: stale data must never show for the new profile).
 */
export function useOpenProfile(): UseMutationResult<null, CommandError, string> {
  const client = useQueryClient();
  return useMutation<null, CommandError, string>({
    mutationFn: (name) => call("profilesOpen", name),
    onSuccess: () => {
      applyProfileSwitch(client);
    },
  });
}

/**
 * Refreshes this window when an op is committed, here or in another window, when the study day
 * rolls over and when another collection opens.
 * The window API loads on demand (SIZE-2: a static import put ~18 KB in the startup chunk); the
 * listeners were always registered asynchronously, so nothing can be missed that wasn't before.
 */
export function useOpChangesListener(client: QueryClient): void {
  useEffect(() => {
    let cancelled = false;
    const pending: Promise<() => void>[] = [];
    const own = ownOps(client);
    void import("@tauri-apps/api/webviewWindow").then(({ getCurrentWebviewWindow }) => {
      if (cancelled) return;
      let win: ReturnType<typeof getCurrentWebviewWindow>;
      let current: string;
      try {
        win = getCurrentWebviewWindow();
        current = win.label;
      } catch {
        return; // not running inside Tauri (tests, plain browser)
      }
      pending.push(
        events.opChanges(win).listen(({ payload: { changes, op, originWindow } }) => {
          const mine = broadcastFrom(originWindow, current) === "own";
          if (mine) own.add(changes);
          else void applyChanges(client, changes);
          for (const tell of [...opListeners]) tell(changes, op, mine);
        }),
        // P09.07: a new study day makes counts, queues and due dates stale.
        events.dayRolledOver(win).listen(() => {
          void applyDayRollover(client);
        }),
        // CCR-15: another profile is open; nothing cached belongs to it.
        events.profileSwitched(win).listen(() => {
          applyProfileSwitch(client);
        }),
      );
    });
    return () => {
      cancelled = true;
      own.drop();
      for (const p of pending) {
        void p.then((unlisten) => {
          try {
            unlisten();
          } catch {
            // The webview (or a test's IPC mock) is already gone: nothing left to unsubscribe.
          }
        });
      }
    };
  }, [client]);
}

/**
 * A client with app defaults: IPC is local, so no retries on failure, no focus refetch, and nothing
 * waits for a network ("always": the default holds every query and mutation back while offline).
 */
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnWindowFocus: false,
        staleTime: Infinity,
        networkMode: "always",
      },
      mutations: { retry: false, networkMode: "always" },
    },
  });
}

function OpChangesBridge({ client }: { client: QueryClient }): null {
  useOpChangesListener(client);
  return null;
}

/** Wrap the app root: provides the query client and the cross-window `op_changes` bridge. */
export function IpcQueryProvider({
  children,
  client: given,
}: {
  children: ReactNode;
  client?: QueryClient;
}) {
  const [client] = useState(() => given ?? createQueryClient());
  return createElement(
    QueryClientProvider,
    { client },
    createElement(OpChangesBridge, { client }),
    children,
  );
}
