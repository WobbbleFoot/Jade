/**
 * Autosave on the reference editor's model (BROWSE-EDIT): one editor, one `saveNow()`, and every
 * mutation waits for it. A change saves `delay` ms after the last one (ts/lib/editable/
 * change-timer.ts:13-34, 600 ms in ts/routes/editor/NoteEditor.svelte:417-437); `saveNow` saves
 * at once (blur, leaving the note, before an op: NoteEditor.svelte:439-452). At most one save is
 * in flight; a second `saveNow` waits for it, then writes whatever is newer. A failed save keeps
 * its value for the next `saveNow` (the user's Try Again, or leaving): nothing is retried in the
 * background.
 */
import { useEffect, useState } from "react";
import { collectionEpoch } from "../../ipc/collection-epoch";

export const AUTOSAVE_DELAY_MS = 600;

/** "none": nothing needed writing; "saved": something landed; "failed": it did not. */
export type SaveNowResult = "none" | "saved" | "failed";

export interface Autosave<T> {
  /** The value changed: save it after the delay (restarts the timer). */
  schedule: (value: T) => void;
  /** Writes the waiting value now; resolves once core has answered. */
  saveNow: () => Promise<SaveNowResult>;
  /** `finishTyping`, then `saveNow`: before an op, and when the note goes. */
  saveAll: () => Promise<SaveNowResult>;
  /** Forgets the waiting value (the user left a note whose save failed twice). */
  discard: () => void;
}

/** The open editors' `saveAll`s in this window (the Browser inspector registers its own). */
const open = new Set<() => Promise<SaveNowResult>>();

/**
 * Saves every open editor in this window and resolves once core has answered. Call it before
 * any op that may change a note being edited, e.g. a menu Undo (UNDO-MENU-GLOBAL).
 */
export async function saveOpenEditors(): Promise<SaveNowResult> {
  const results = await Promise.all([...open].map((saveAll) => saveAll()));
  if (results.includes("failed")) return "failed";
  return results.includes("saved") ? "saved" : "none";
}

/**
 * One editor's autosave. `save` writes a value (and says whether anything was written). The
 * editor is registered for `saveOpenEditors`; hiding the window, unloading the page or
 * unmounting saves what is waiting, unless another collection has opened since (a profile switch,
 * a restore): the edit belongs to the closed one and is dropped. `finishTyping` passes on (to
 * `schedule`) what the editor holds back until it is whole, like a tag still being typed; the
 * delay's own save leaves it alone.
 */
export function useAutosave<T>(
  save: (value: T) => Promise<SaveNowResult>,
  finishTyping: () => void = () => undefined,
  delay = AUTOSAVE_DELAY_MS,
): Autosave<T> {
  const [saveRef] = useState(() => ({ current: save, finishTyping }));
  useEffect(() => {
    saveRef.current = save;
    saveRef.finishTyping = finishTyping;
  });
  const [autosave] = useState(() => {
    const collection = collectionEpoch();
    let pending: { value: T } | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inflight: Promise<SaveNowResult> | null = null;
    /** Nothing is waiting (a function, so it is read again after an await). */
    const idle = () => pending === null;
    const stopTimer = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
    const writeOne = async (): Promise<SaveNowResult> => {
      const next = pending;
      if (next === null) return "none";
      pending = null;
      if (collectionEpoch() !== collection) return "none";
      const r = await saveRef.current(next.value).catch((): SaveNowResult => "failed");
      // Kept for the next saveNow, unless a newer value replaced it meanwhile.
      if (r === "failed" && idle()) pending = next;
      return r;
    };
    const saveNow = async (): Promise<SaveNowResult> => {
      stopTimer();
      let result: SaveNowResult = "none";
      for (;;) {
        if (inflight) {
          const r = await inflight;
          if (r === "failed") return "failed";
          if (r === "saved") result = "saved";
          continue;
        }
        if (idle()) return result;
        const run = writeOne();
        inflight = run;
        const r = await run;
        if (inflight === run) inflight = null;
        if (r === "failed") return "failed";
        if (r === "saved") result = "saved";
      }
    };
    return {
      schedule: (value: T) => {
        pending = { value };
        stopTimer();
        timer = setTimeout(() => {
          timer = null;
          void saveNow();
        }, delay);
      },
      saveNow,
      saveAll: () => {
        saveRef.finishTyping();
        return saveNow();
      },
      discard: () => {
        stopTimer();
        pending = null;
      },
    } satisfies Autosave<T>;
  });

  useEffect(() => {
    const { saveAll } = autosave;
    const onHide = () => {
      if (document.visibilityState === "hidden") void saveAll();
    };
    const onLeave = () => {
      void saveAll();
    };
    open.add(saveAll);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onLeave);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      open.delete(saveAll);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onLeave);
      window.removeEventListener("beforeunload", onLeave);
      // The host waits for saveNow before it unmounts an editor with edits; this is the last
      // chance when it could not (the window itself is going away).
      void saveAll();
    };
  }, [autosave]);

  return autosave;
}
