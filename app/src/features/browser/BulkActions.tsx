/**
 * Browser bulk actions (P11.10, DESIGN_SYSTEM §5.5): one action list rendered in the toolbar
 * Actions menu and the row context menu, the shortcuts, and the dialogs. Every op is a core
 * command (P06.04 ops) with an undo toast; the Browser re-runs its search afterwards.
 */
import { type KeyboardEvent, type ReactNode, useRef, useState } from "react";
import { Alert } from "../../design/primitives/Dialog";
import { MenuItem, MenuSeparator, Submenu } from "../../design/primitives/Menu";
import type { BrowserMode, Flag, NoteId } from "../../ipc/bindings";
import { isEditableTarget, modalOpen } from "../../platform/bus";
import { ACTIONS } from "./actions-strings";
import {
  DeckDialog,
  DueDialog,
  DuplicatesDialog,
  ForgetDialog,
  NotetypeDialog,
  ReplaceDialog,
  type NotetypeSource,
  RepositionDialog,
  TagsDialog,
} from "./BulkDialogs";
import { toast } from "../../design/primitives/toast-store";
import { isOutOfDate } from "../notetypes/outOfDate";
import type { Result } from "../maintenance/api";
import { type BulkApi, useBulkOp } from "./bulk";
import { FLAGS } from "./model";
import type { Stale } from "./pages";
import { FLAG_NAMES } from "./strings";

type DialogKind =
  | null
  | "deck"
  | "addTags"
  | "removeTags"
  | "forget"
  | "due"
  | "reposition"
  | "replace"
  | "notetype"
  | "duplicates"
  | "remove";

export interface BulkActionsProps {
  api: BulkApi;
  mode: BrowserMode;
  /** How many rows are selected (the ids are resolved only when an action runs). */
  selectedCount: number;
  /** The search generation the selection was made in (and the actions will be run against). */
  generation: number;
  /**
   * The selected ids as cards or notes, resolved against `generation`; `stale` when the results
   * moved since (the action must then do nothing).
   */
  resolve: (generation: number, want: "cards" | "notes") => Promise<Result<number[]> | Stale>;
  /** The active row's card or note (by `mode`): Toggle Suspend follows whether it is suspended. */
  activeId: number | null;
  /**
   * The active row's state is unknown (its cells failed to load): Toggle Suspend is disabled and
   * its shortcut does nothing, rather than guessing a direction.
   */
  activeUnknown?: boolean;
  /** Re-run the search after a change (or an undo). */
  onChanged: () => void;
  /** Replace the search text (Find Duplicates → Show). */
  onSearch: (text: string) => void;
  /** Export the selected notes (P11.16); hidden when absent. */
  onExport?: ((noteIds: NoteId[]) => void) | undefined;
}

export function useBulkActions({
  api,
  mode,
  selectedCount,
  generation,
  resolve,
  activeId,
  activeUnknown = false,
  onChanged,
  onSearch,
  onExport,
}: BulkActionsProps) {
  const op = useBulkOp(api, onChanged);
  const [dialog, setDialog] = useState<DialogKind>(null);
  /** The notes the open dialog is about: rows can be cards of one note. */
  const [noteCount, setNoteCount] = useState(0);
  const [source, setSource] = useState<NotetypeSource>("loading");
  /** Counts the readings of `source`: a slow one for an earlier dialog is dropped. */
  const loads = useRef(0);
  const notetype = typeof source === "string" ? null : source;
  const none = selectedCount === 0;
  const close = () => {
    setDialog(null);
  };

  /** Resolves the selection against the generation it was made in; says so when that moved. */
  const resolveIds = async (want: "cards" | "notes"): Promise<Result<number[]> | Stale> => {
    let r = await resolve(generation, want);
    // Dropped behind an open dialog, as the results changed: nothing here runs on no rows.
    if (r.status === "ok" && r.data.length === 0) r = { status: "stale" };
    if (r.status === "stale") toast.show({ title: ACTIONS.stale, kind: "error" });
    return r;
  };
  const cards = () => resolveIds("cards");
  const notes = () => resolveIds("notes");

  /** Runs `fn` with converted ids; closes the dialog on success. */
  const withIds = async (
    want: "cards" | "notes",
    fn: (ids: number[]) => Parameters<typeof op.run>[0] extends () => infer R ? R : never,
    title: (n: number) => string,
  ) => {
    const ids = await (want === "cards" ? cards() : notes());
    if (ids.status === "stale") close();
    if (ids.status !== "ok") return;
    const ok = await op.run(() => fn(ids.data), title);
    if (ok) close();
  };

  /** The selected notes' type (Change Note Type), or the first one's (Find and Replace). */
  const loadNotetype = async (oneType: boolean, known?: readonly number[]) => {
    setSource("loading");
    const read = async (): Promise<NotetypeSource> => {
      let ids = known;
      if (!ids) {
        const r = await notes();
        if (r.status === "stale") close();
        if (r.status !== "ok") return "failed";
        ids = r.data;
      }
      const note = await api.notesGet(ids[0] ?? 0);
      if (note.status !== "ok" || !note.data) return "failed";
      const type = note.data.notetypeId;
      if (oneType && ids.length > 1) {
        const others = await api.searchNotes(`nid:${ids.join(",")} -mid:${String(type)}`, "none");
        if (others.status !== "ok") return "failed";
        if (others.data.length > 0) return "mixed";
      }
      const nt = await api.notetypesGet(type);
      return nt.status === "ok" && nt.data ? nt.data : "failed";
    };
    const mine = ++loads.current;
    const got = await read().catch((): NotetypeSource => "failed");
    if (mine === loads.current) setSource(got);
  };

  const open = (kind: Exclude<DialogKind, null>) => {
    if (kind !== "notetype" && kind !== "replace" && kind !== "remove") {
      setDialog(kind);
      return;
    }
    // These speak of notes: they open once it is known how many there are.
    void notes().then((r) => {
      if (r.status === "error") toast.show({ title: ACTIONS.failed, kind: "error" });
      if (r.status !== "ok") return;
      setNoteCount(r.data.length);
      if (kind !== "remove") void loadNotetype(kind === "notetype", r.data);
      setDialog(kind);
    });
  };

  const setFlag = (flag: Flag) => {
    void withIds(
      "cards",
      (ids) => api.schedulerSetFlag(ids, flag),
      flag === "none" ? ACTIONS.done.unflag : ACTIONS.done.flag,
    );
  };
  /**
   * The active row decides the direction, and core says whether it is suspended: the row's tint
   * can't, since a flag or a mark hides it. A note is suspended when all its cards are. A row that
   * another window deleted has no cards either way, so it is stale and nothing changes.
   */
  const toggleSuspend = () => {
    let suspended = false;
    void withIds(
      "cards",
      async (ids) => {
        if (activeId !== null) {
          const key = mode === "cards" ? "cid" : "nid";
          const row = `${key}:${String(activeId)}`;
          const live = await api.searchCards(`${row} -is:suspended`, "none");
          if (live.status === "error") return live;
          if (live.data.length === 0) {
            const held = await api.searchCards(`${row} is:suspended`, "none");
            if (held.status === "error") return held;
            if (held.data.length === 0) return { status: "stale" };
            suspended = true;
          }
        }
        return suspended ? api.schedulerUnsuspend(ids) : api.schedulerBuryOrSuspend(ids, "suspend");
      },
      (n) => (suspended ? ACTIONS.done.unsuspend(n) : ACTIONS.done.suspend(n)),
    );
  };
  const toggleMark = () => {
    void withIds("notes", (ids) => api.browserToggleMark(ids), ACTIONS.done.mark);
  };
  const bury = () => {
    void withIds("cards", (ids) => api.schedulerBuryOrSuspend(ids, "buryUser"), ACTIONS.done.bury);
  };
  const clearTags = () => {
    void withIds("notes", (ids) => api.browserClearTags(ids), ACTIONS.done.tagsCleared);
  };

  /** Menu items, shared by the toolbar Actions menu and the row context menu. */
  const items: ReactNode = (
    <>
      <MenuItem
        disabled={none}
        shortcut="Mod+D"
        onSelect={() => {
          open("deck");
        }}
      >
        {ACTIONS.changeDeck}
      </MenuItem>
      <MenuItem
        disabled={none}
        onSelect={() => {
          open("notetype");
        }}
      >
        {ACTIONS.changeNotetype}
      </MenuItem>
      <MenuSeparator />
      <MenuItem
        disabled={none}
        shortcut="Mod+Shift+A"
        onSelect={() => {
          open("addTags");
        }}
      >
        {ACTIONS.addTags}
      </MenuItem>
      <MenuItem
        disabled={none}
        shortcut="Mod+Alt+Shift+A"
        onSelect={() => {
          open("removeTags");
        }}
      >
        {ACTIONS.removeTags}
      </MenuItem>
      <MenuItem disabled={none} onSelect={clearTags}>
        {ACTIONS.clearTags}
      </MenuItem>
      <MenuItem disabled={none} shortcut="Mod+Shift+K" onSelect={toggleMark}>
        {ACTIONS.toggleMark}
      </MenuItem>
      <Submenu label={ACTIONS.flag} disabled={none}>
        {FLAGS.map((f, i) => (
          <MenuItem
            key={f}
            shortcut={`Mod+${String(i + 1)}`}
            onSelect={() => {
              setFlag(f);
            }}
          >
            {FLAG_NAMES[f]}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem
          onSelect={() => {
            setFlag("none");
          }}
        >
          {ACTIONS.flagNone}
        </MenuItem>
      </Submenu>
      <MenuSeparator />
      <MenuItem disabled={none || activeUnknown} shortcut="Mod+J" onSelect={toggleSuspend}>
        {ACTIONS.suspend}
      </MenuItem>
      <MenuItem disabled={none} onSelect={bury}>
        {ACTIONS.bury}
      </MenuItem>
      <MenuItem
        disabled={none}
        onSelect={() => {
          open("forget");
        }}
      >
        {ACTIONS.forget}
      </MenuItem>
      <MenuItem
        disabled={none}
        shortcut="Mod+Shift+D"
        onSelect={() => {
          open("due");
        }}
      >
        {ACTIONS.setDueDate}
      </MenuItem>
      <MenuItem
        disabled={none}
        onSelect={() => {
          open("reposition");
        }}
      >
        {ACTIONS.reposition}
      </MenuItem>
      <MenuSeparator />
      <MenuItem
        disabled={none}
        shortcut="Mod+Alt+F"
        onSelect={() => {
          open("replace");
        }}
      >
        {ACTIONS.findReplace}
      </MenuItem>
      <MenuItem
        onSelect={() => {
          open("duplicates");
        }}
      >
        {ACTIONS.findDuplicates}
      </MenuItem>
      {onExport && (
        <MenuItem
          disabled={none}
          onSelect={() => {
            void notes().then((r) => {
              if (r.status === "ok" && r.data.length > 0) onExport(r.data);
            });
          }}
        >
          {ACTIONS.exportSelection}
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem
        disabled={none}
        destructive
        shortcut="Mod+Backspace"
        onSelect={() => {
          open("remove");
        }}
      >
        {ACTIONS.remove}
      </MenuItem>
    </>
  );

  /** Shortcuts (DESIGN_SYSTEM §5.5). Returns true when handled. */
  const onKeyDown = (e: KeyboardEvent): boolean => {
    const mod = e.metaKey || e.ctrlKey;
    if (!mod || none) return false;
    // Text being edited, or a dialog over the list, has its own use for the key (KEYS-GUARD). Keys
    // pressed in this component's dialogs get here too, and those from the inspector's popovers:
    // React bubbles them out of the portal.
    if (e.defaultPrevented || isEditableTarget(e.target) || modalOpen()) return false;
    if (!e.currentTarget.contains(e.target as Node)) return false;
    const key = e.key.toLowerCase();
    const code = e.code;
    const run = (fn: () => void) => {
      e.preventDefault();
      fn();
      return true;
    };
    if (!e.shiftKey && !e.altKey && key === "d")
      return run(() => {
        open("deck");
      });
    if (e.shiftKey && e.altKey && (key === "a" || code === "KeyA"))
      return run(() => {
        open("removeTags");
      });
    if (e.shiftKey && !e.altKey && key === "a")
      return run(() => {
        open("addTags");
      });
    if (e.shiftKey && !e.altKey && key === "k") return run(toggleMark);
    if (!e.shiftKey && !e.altKey && key === "j")
      return run(() => {
        if (!activeUnknown) toggleSuspend();
      });
    if (e.shiftKey && !e.altKey && key === "d")
      return run(() => {
        open("due");
      });
    if (e.altKey && !e.shiftKey && (key === "f" || code === "KeyF"))
      return run(() => {
        open("replace");
      });
    if (!e.shiftKey && !e.altKey && key === "backspace")
      return run(() => {
        open("remove");
      });
    const digit = /^Digit([1-7])$/.exec(code)?.[1] ?? (/^[1-7]$/.test(key) ? key : undefined);
    if (!e.shiftKey && !e.altKey && digit !== undefined) {
      const flag = FLAGS[Number(digit) - 1];
      if (flag)
        return run(() => {
          setFlag(flag);
        });
    }
    return false;
  };

  const dialogs = (
    <>
      <DeckDialog
        api={api}
        open={dialog === "deck"}
        onClose={close}
        busy={op.busy}
        onConfirm={(deckName) => {
          void (async () => {
            const tree = await api.decksTree();
            const id = tree.status === "ok" ? findDeckId(tree.data, deckName) : null;
            if (id === null) return;
            await withIds("cards", (ids) => api.browserSetDeck(ids, id), ACTIONS.done.deck);
          })();
        }}
      />
      <TagsDialog
        key={`add-${String(dialog === "addTags")}`}
        open={dialog === "addTags"}
        onClose={close}
        busy={op.busy}
        remove={false}
        onConfirm={(tags) => {
          void withIds("notes", (ids) => api.browserAddTags(ids, tags), ACTIONS.done.tagsAdded);
        }}
      />
      <TagsDialog
        key={`rm-${String(dialog === "removeTags")}`}
        open={dialog === "removeTags"}
        onClose={close}
        busy={op.busy}
        remove
        onConfirm={(tags) => {
          void withIds(
            "notes",
            (ids) => api.browserRemoveTags(ids, tags),
            ACTIONS.done.tagsRemoved,
          );
        }}
      />
      <ForgetDialog
        open={dialog === "forget"}
        onClose={close}
        busy={op.busy}
        onConfirm={(options) => {
          void withIds("cards", (ids) => api.schedulerForget(ids, options), ACTIONS.done.forget);
        }}
      />
      <DueDialog
        open={dialog === "due"}
        onClose={close}
        busy={op.busy}
        onConfirm={(days) => {
          void withIds("cards", (ids) => api.schedulerSetDueDate(ids, days), ACTIONS.done.due);
        }}
      />
      <RepositionDialog
        open={dialog === "reposition"}
        onClose={close}
        busy={op.busy}
        onConfirm={(options) => {
          void withIds(
            "cards",
            (ids) => api.schedulerReposition(ids, options),
            ACTIONS.done.reposition,
          );
        }}
      />
      <ReplaceDialog
        open={dialog === "replace"}
        onClose={close}
        busy={op.busy}
        noteCount={noteCount}
        fieldNames={notetype?.fields.map((f) => f.name) ?? []}
        onConfirm={(r) => {
          void withIds(
            "notes",
            (ids) =>
              r.tags
                ? api.browserFindReplaceTag(ids, r.search, r.replacement, r.regex, r.matchCase)
                : api.browserFindAndReplace({
                    noteIds: ids,
                    search: r.search,
                    replacement: r.replacement,
                    regex: r.regex,
                    matchCase: r.matchCase,
                    fieldName: r.fieldName,
                  }),
            ACTIONS.done.replace,
          );
        }}
      />
      <NotetypeDialog
        api={api}
        open={dialog === "notetype"}
        onClose={close}
        busy={op.busy}
        from={notetype}
        problem={typeof source === "string" ? source : null}
        onRetry={() => void loadNotetype(true)}
        onConfirm={(to, fields, templates, currentSchema) => {
          const from = notetype;
          if (!from) return;
          let changed = 0;
          void withIds(
            "notes",
            async (ids) => {
              changed = ids.length;
              const r = await api.notetypesChange({
                currentSchema,
                noteIds: ids,
                oldNotetypeId: from.id,
                newNotetypeId: to,
                newFields: fields,
                newTemplates: templates,
              });
              // Made for a layout that is gone: the dialog starts over from the stored one.
              if (r.status === "error" && isOutOfDate(r.error)) void loadNotetype(true);
              return r;
            },
            () => ACTIONS.done.notetype(changed),
          );
        }}
      />
      <DuplicatesDialog
        api={api}
        open={dialog === "duplicates"}
        onClose={close}
        busy={op.busy}
        onShow={(ids) => {
          close();
          onSearch(`nid:${ids.join(",")}`);
        }}
        onTag={(ids) => {
          void op
            .run(() => api.browserAddTags(ids, "duplicate"), ACTIONS.done.duplicates)
            .then((ok) => {
              if (ok) close();
            });
        }}
      />
      <Alert
        open={dialog === "remove"}
        onOpenChange={(o) => {
          if (!o) close();
        }}
        destructive
        title={ACTIONS.removeDialog.title(noteCount)}
        message={ACTIONS.removeDialog.body}
        confirmLabel={ACTIONS.removeDialog.confirm}
        cancelLabel={ACTIONS.cancel}
        onConfirm={async () => {
          await withIds("notes", (ids) => api.notesRemove(ids), ACTIONS.done.remove);
        }}
      />
    </>
  );

  return { items, dialogs, onKeyDown, busy: op.busy };
}

import type { DeckTreeNode } from "../../ipc/bindings";

/** Deck id for a full `A::B` name in the deck tree. */
export function findDeckId(root: DeckTreeNode, name: string): number | null {
  const walk = (node: DeckTreeNode, path: string): number | null => {
    for (const c of node.children) {
      const full = path === "" ? c.name : `${path}::${c.name}`;
      if (full === name) return c.deckId;
      const hit = walk(c, full);
      if (hit !== null) return hit;
    }
    return null;
  };
  return walk(root, "");
}
