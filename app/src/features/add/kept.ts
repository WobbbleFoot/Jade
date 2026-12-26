/**
 * Add's unsaved draft, kept in the profile's folder while the user types (QUIT-KEEPS, core
 * `notes/draft.rs`): a logout, a shutdown or a crash asks nobody. An image occlusion note isn't
 * kept: its shapes are not in the draft.
 *
 * Every call names the opening of the profile this window showed when it read the draft, so a late
 * one never reaches another profile. They go one after the other: a save must not overtake a removal.
 */
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { AddDraft } from "../../ipc/bindings";
import { collectionEpoch } from "../../ipc/collection-epoch";
import { closeAfter } from "../../platform/leave";
import { withTypedTags } from "../editor/tags";
import { type AddApi, type Draft, typed } from "./api";

/** How long after the first change the draft is saved. */
export const KEEP_MS = 500;

const toKeep = (d: Draft, tagText: string): AddDraft => ({
  notetypeId: d.notetype.id,
  notetypeName: d.notetype.name,
  fieldNames: d.notetype.fields.map((f) => f.name),
  fields: d.note.fields,
  tags: withTypedTags(d.note.tags, tagText),
  deckId: d.deckId,
  restoring: false,
});

/** `hold`: leave the file alone now (a note is being added, or the user is asked about the draft). */
export function useKeptDraft(api: AddApi, draft: Draft | null, tagText: string, hold: boolean) {
  const opening = useRef<number | null>(null);
  /** The collection this window was on when it asked for the draft. */
  const epoch = useRef(collectionEpoch());
  /** Whether the profile may have a draft file. */
  const kept = useRef(false);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ draft, tagText });
  useLayoutEffect(() => {
    latest.current = { draft, tagText };
  });

  const stop = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  /** A failure is for the console: Add still asks before a note is lost. */
  const run = useCallback((call: (opening: number) => ReturnType<AddApi["notesDraftClear"]>) => {
    chain.current = chain.current.then(async () => {
      // The shell would refuse it, and every command of this window for a while (`ipc/invoke.ts`).
      // The draft of a note added just before goes with the add itself (`notes_add`).
      if (opening.current === null || epoch.current !== collectionEpoch()) return;
      try {
        const r = await call(opening.current);
        if (r.status === "error") console.warn("add: the draft file", r.error.kind);
      } catch {
        console.warn("add: the draft file could not be reached");
      }
    });
    return chain.current;
  }, []);

  /** The draft left by an Add that never got to end; null when there is none. */
  const load = useCallback(async (): Promise<AddDraft | null> => {
    epoch.current = collectionEpoch();
    const r = await api.notesDraftLoad().catch(() => null);
    if (r?.status !== "ok") return null;
    opening.current = r.data.opening;
    kept.current = r.data.draft !== null;
    return r.data.draft;
  }, [api]);

  /** The note was added or discarded, or nothing is typed any more. A close waits for it. */
  const clear = useCallback(() => {
    stop();
    if (!kept.current) return;
    kept.current = false;
    const gone = run((n) => api.notesDraftClear(n));
    closeAfter(
      gone.then(() => true),
      () => undefined,
    );
  }, [api, run]);

  useEffect(() => {
    if (hold) {
      stop();
      return;
    }
    if (!draft) return;
    if (!typed(draft)) {
      clear();
      return;
    }
    // Not begun anew at every key: someone who never pauses is saved too.
    timer.current ??= setTimeout(() => {
      timer.current = null;
      const now = latest.current;
      if (!now.draft || opening.current === null) return;
      const next = toKeep(now.draft, now.tagText);
      kept.current = true;
      void run((n) => api.notesDraftSave(n, next));
    }, KEEP_MS);
  }, [api, draft, tagText, hold, clear, run]);
  useEffect(() => stop, []);

  return { load, clear };
}
