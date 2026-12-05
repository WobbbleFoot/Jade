/**
 * Core's opinion of the draft (SCHEMA-CHECK-CORE): whether saving forces a full sync, and what is
 * wrong with each field and card type name. The rules live in `crates/core/src/notetype/check.rs`;
 * this only asks and keeps the newest answer.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { NameProblem, Notetype, NotetypeDraftCheck } from "../../ipc/bindings";
import type { NotetypesApi } from "./api";

type CheckApi = Pick<NotetypesApi, "notetypesCheckDraft">;

/** `checkName` bound to the editor's api, saved note type and draft (what the tabs receive). */
export type CheckName = (
  list: "fields" | "templates",
  idx: number,
  name: string,
) => Promise<NameProblem | null>;

/** One call; `null` when the command refused or the IPC call itself failed. */
async function ask(
  api: CheckApi,
  saved: Notetype,
  draft: Notetype,
): Promise<NotetypeDraftCheck | null> {
  try {
    const r = await api.notetypesCheckDraft(saved, draft);
    return r.status === "ok" ? r.data : null;
  } catch {
    return null;
  }
}

/**
 * Checks `draft` against `saved` whenever the draft changes. `result` is the newest answer and is
 * kept while a newer check is in flight (no flicker); a failed check keeps the previous one.
 * `checkNow(d)` asks for exactly `d` (Save uses it, so it never reads a stale flag) and returns
 * `null` when the check failed.
 */
export function useDraftCheck(api: CheckApi, saved: Notetype, draft: Notetype) {
  const [result, setResult] = useState<NotetypeDraftCheck | null>(null);
  /** Bumped by every check: only the newest one may publish its answer. */
  const seq = useRef(0);

  useEffect(() => {
    const mine = ++seq.current;
    let live = true;
    void ask(api, saved, draft).then((r) => {
      if (live && r !== null && seq.current === mine) setResult(r);
    });
    return () => {
      live = false;
    };
  }, [api, saved, draft]);

  const checkNow = useCallback(
    async (d: Notetype) => {
      const mine = ++seq.current;
      const r = await ask(api, saved, d);
      if (r !== null && seq.current === mine) setResult(r);
      return r;
    },
    [api, saved],
  );

  return { result, checkNow };
}

/**
 * What core says about `name` as item `idx` of `list` in `draft`. A failed check answers `null`
 * (fine): the save is the authority and explains its own refusal.
 */
export async function checkName(
  api: CheckApi,
  saved: Notetype,
  draft: Notetype,
  list: "fields" | "templates",
  idx: number,
  name: string,
): Promise<NameProblem | null> {
  const probe: Notetype =
    list === "fields"
      ? { ...draft, fields: draft.fields.map((f, i) => (i === idx ? { ...f, name } : f)) }
      : { ...draft, templates: draft.templates.map((t, i) => (i === idx ? { ...t, name } : t)) };
  const r = await ask(api, saved, probe);
  return r?.[list][idx] ?? null;
}
