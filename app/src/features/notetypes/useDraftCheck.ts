/**
 * Core's opinion of the draft (SCHEMA-CHECK-CORE): whether saving forces a full sync, and what is
 * wrong with each field and card type name. The rules live in `crates/core/src/notetype/check.rs`;
 * this only asks and keeps the newest answer.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { CardTypeIssues, NameProblem, Notetype, NotetypeDraftCheck } from "../../ipc/bindings";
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
 * True when `templateIssues` given for `a` still point at the right card types and names in `b`:
 * same kind, same field names, and the same card types in the same order. A saved card type is
 * known by its `ord`; a new one (`ord` null) by its name, the only thing that tells two new ones
 * apart. Fronts, backs and a saved card type's name may differ: while the user types, the last
 * answer stays up until the new one arrives (the banner reads names from the current draft).
 */
export function sameCardTypes(a: Notetype, b: Notetype): boolean {
  if (a === b) return true;
  return (
    a.config.kind === b.config.kind &&
    a.fields.length === b.fields.length &&
    a.fields.every((f, i) => f.name === b.fields[i]?.name) &&
    a.templates.length === b.templates.length &&
    a.templates.every((t, i) => {
      const o = b.templates[i];
      return t.ord === o?.ord && (t.ord !== null || t.name === o.name);
    })
  );
}

/** The newest answer, the draft it was given for, and whether a later check failed. */
interface Answer {
  result: NotetypeDraftCheck;
  checked: Notetype;
  failed: boolean;
}

/**
 * Checks `draft` against `saved` whenever the draft changes. `result` is the newest good answer
 * and is kept while a newer check is in flight (no flicker). After a failed check, `result` still
 * holds the last good answer, but `templateIssues` does not: it becomes `null`.
 * `templateIssues` is that answer's lint, kept while a newer check is pending so the banner stays
 * mounted while the user types. It is `null` when the card types or fields changed since (an
 * index could point at the wrong card type) or when the newest check failed. `checkNow(d)` asks
 * for exactly `d` (Save uses it, so it never reads a stale flag) and returns `null` when the check
 * failed.
 */
export function useDraftCheck(api: CheckApi, saved: Notetype, draft: Notetype) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  /** Bumped by every check: only the newest one may publish its answer or its failure. */
  const seq = useRef(0);

  const publish = useCallback((r: NotetypeDraftCheck | null, checked: Notetype) => {
    setAnswer((a) =>
      r !== null ? { result: r, checked, failed: false } : a && { ...a, failed: true },
    );
  }, []);

  useEffect(() => {
    const mine = ++seq.current;
    let live = true;
    void ask(api, saved, draft).then((r) => {
      if (live && seq.current === mine) publish(r, draft);
    });
    return () => {
      live = false;
    };
  }, [api, saved, draft, publish]);

  const checkNow = useCallback(
    async (d: Notetype) => {
      const mine = ++seq.current;
      const r = await ask(api, saved, d);
      if (seq.current === mine) publish(r, d);
      return r;
    },
    [api, saved, publish],
  );

  const result = answer?.result ?? null;
  const templateIssues: readonly CardTypeIssues[] | null =
    answer !== null && !answer.failed && sameCardTypes(answer.checked, draft)
      ? answer.result.templateIssues
      : null;
  return { result, templateIssues, checkNow };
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
