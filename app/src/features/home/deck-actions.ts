/**
 * What Today and the Decks page both do with a deck: study it (or everything), and create one.
 * Moved out of `TodayScreen` unchanged in behaviour when the deck tree moved to the Decks page
 * (AW-REF-a).
 */
import { useState } from "react";
import { useCommandBus } from "../../app-frame/useActionHandlers";
import { toast } from "../../design/primitives/toast-store";
import type { DeckId, OpChanges } from "../../ipc/bindings";
import { openWindow } from "../../platform/windows";
import { requestStudyScope } from "../study/scope";
import type { HomeApi } from "./api";
import { STRINGS } from "./strings";

/**
 * Study one deck (made current first, current-deck scope) or the whole collection (A-P11.01:
 * core builds the queue, each deck keeps its own limits). `onStudy` replaces the default
 * `studyNow` dispatch (the frame wires it).
 */
export function useStudyDeck(
  api: Pick<HomeApi, "decksSetCurrent">,
  onStudy: ((id: DeckId | null) => void) | undefined,
) {
  const bus = useCommandBus();
  const go = (id: DeckId | null) => {
    if (onStudy) onStudy(id);
    else bus.dispatch("studyNow", "program");
  };
  return {
    deck: async (id: DeckId) => {
      requestStudyScope("currentDeck");
      const r = await api.decksSetCurrent(id);
      if (r.status === "error") {
        toast.show({ title: STRINGS.toast.studyFailed, kind: "error" });
        return;
      }
      go(id);
    },
    all: () => {
      requestStudyScope("collection");
      go(null);
    },
  };
}

/** Opens Add for `id` at once; `failed` is said when no window opens. See `openWindow`. */
export function openAddFor(id: DeckId, failed: string, suggested = false): void {
  openWindow("add", id, suggested).catch(() => {
    toast.show({ title: failed, kind: "error" });
  });
}

/**
 * "Add Cards" on a deck: Add opens for it. The deck is made current too, so a plain Add later goes
 * to it as well. Never waited for: a sync or an export can hold the collection for a minute.
 */
export function addCardsTo(
  api: Pick<HomeApi, "decksSetCurrent">,
  id: DeckId,
  failed: string,
): void {
  openAddFor(id, failed);
  void api.decksSetCurrent(id).catch(() => null);
}

/**
 * The New Deck dialog's state and its create action (⌘⇧N on either screen). `settle` refreshes
 * what the new deck made stale (the screen's `settleOp`).
 */
export function useNewDeck(
  api: Pick<HomeApi, "decksAdd" | "decksGet">,
  settle: (changes: OpChanges) => Promise<void>,
) {
  const [open, setOpen] = useState(false);
  const create = async (name: string) => {
    const r = await api.decksAdd(name);
    if (r.status === "error") {
      toast.show({ title: STRINGS.toast.createFailed, kind: "error" });
      return false;
    }
    // Core may have saved another name ("Spanish+" when Spanish exists): the toast says that one.
    const [saved] = await Promise.all([
      api.decksGet(r.data.output).catch(() => null),
      settle(r.data.changes),
    ]);
    const real = saved?.status === "ok" ? saved.data?.name : undefined;
    toast.show({ title: STRINGS.toast.created(real ?? name), kind: "success" });
    return true;
  };
  return { open, setOpen, create };
}
