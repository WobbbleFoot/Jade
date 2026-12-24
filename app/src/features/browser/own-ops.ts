/**
 * Which `op_changes` are the Browser's own (FRESH-SCREENS c). After its own commands (a bulk
 * action, its undo, an inspector save) the Browser already refreshes itself, so their events must
 * not search again or reload the note being typed in. A change made elsewhere in this window (Edit
 * > Undo, an import, maintenance) carries the same window label, so each command claims exactly the
 * one event with its own op and changes, whichever of the event and the answer comes first.
 */
import type { Op, OpChanges } from "../../ipc/bindings";
import type { BrowserApi } from "./api";

/** How long after its answer a command still waits for its event (which normally came before). */
const CLAIM_MS = 250;

/** The Browser's commands that change the collection. */
const WRITES: ReadonlySet<string> = new Set([
  "notesUpdate",
  "notesRemove",
  "notetypesChange",
  "collectionUndo",
  "browserSetDeck",
  "browserAddTags",
  "browserRemoveTags",
  "browserClearTags",
  "browserToggleMark",
  "browserFindAndReplace",
  "browserFindReplaceTag",
  "schedulerSetFlag",
  "schedulerBuryOrSuspend",
  "schedulerUnsuspend",
  "schedulerForget",
  "schedulerSetDueDate",
  "schedulerReposition",
] satisfies (keyof BrowserApi)[]);

const keyOf = (op: Op, changes: OpChanges) =>
  JSON.stringify([
    op,
    Object.entries(changes)
      .filter(([, changed]) => changed)
      .map(([flag]) => flag)
      .sort(),
  ]);

/** The op and changes of a command's answer; null when it failed or changed nothing. */
function changeIn(result: unknown): string | null {
  const data = (result as { status?: string; data?: unknown } | undefined)?.data;
  if (typeof data !== "object" || data === null || !("changes" in data) || !("op" in data))
    return null;
  const { op, changes } = data as { op: Op; changes: OpChanges };
  return Object.values(changes).some(Boolean) ? keyOf(op, changes) : null;
}

export class OwnOps {
  private running = 0;
  /** Events heard while a command runs: its own, or someone else's to act on once it answers. */
  private held: { key: string; act: () => void }[] = [];
  /** Commands that answered before their event came. */
  private owed: { key: string; until: number }[] = [];

  /** An event from this window: runs `act` unless one of the Browser's own commands made it. */
  heard(changes: OpChanges, op: Op, act: () => void): void {
    const key = keyOf(op, changes);
    const now = performance.now();
    this.owed = this.owed.filter((o) => o.until > now);
    const mine = this.owed.findIndex((o) => o.key === key);
    if (mine >= 0) this.owed.splice(mine, 1);
    else if (this.running > 0) this.held.push({ key, act });
    else act();
  }

  async run<T>(send: () => Promise<T>): Promise<T> {
    this.running += 1;
    try {
      const result = await send();
      const key = changeIn(result);
      if (key !== null) {
        const mine = this.held.findIndex((h) => h.key === key);
        if (mine >= 0) this.held.splice(mine, 1);
        else this.owed.push({ key, until: performance.now() + CLAIM_MS });
      }
      return result;
    } finally {
      this.running -= 1;
      if (this.running === 0) {
        const rest = this.held;
        this.held = [];
        for (const { act } of rest) act();
      }
    }
  }
}

/** `api` whose writing commands are known to `own`. */
export function claimOps<A extends object>(api: A, own: OwnOps): A {
  return new Proxy(api, {
    get(target, name, receiver) {
      const value: unknown = Reflect.get(target, name, receiver);
      if (typeof name !== "string" || typeof value !== "function" || !WRITES.has(name))
        return value;
      return (...args: unknown[]) =>
        own.run(() => (value as (...a: unknown[]) => Promise<unknown>).apply(target, args));
    },
  });
}

/** Ops that can add or remove rows; `cards` says whether this one did. */
const ROW_OPS: ReadonlySet<unknown> = new Set<Op>([
  "addNote",
  // An edit can make cards (a new cloze number, a new mask).
  "updateNote",
  "findAndReplace",
  "removeNotes",
  "imageOcclusion",
  "import",
  "changeNotetype",
  "updateNotetype",
  "removeNotetype",
  "emptyCards",
  "removeDecks",
  "checkDatabase",
  "skipUndo",
]);

/** Rows may have come or gone, so the search must run again (an undo of such an op included). */
export const movesRows = (changes: OpChanges, op: Op): boolean => changes.cards && ROW_OPS.has(op);

/** The table's cells may show something else now. */
export const touchesRows = (c: OpChanges): boolean =>
  c.cards || c.notes || c.decks || c.notetypes || c.browserTable;
