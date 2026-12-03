/**
 * Mock overrides for the `notetypes` feature. Owner: ui-authoring.
 * Typical commands: notetypes*. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 *
 * NOTETYPE-SAVE-ERROR-UI: add / update / clone refuse duplicate card type fronts the way the
 * core's `check_templates` does (crates/core/src/notetype/validate.rs, `fronts_unique`): same
 * raw front text as an earlier card type, unless the front
 * mentions `{{Card}}`. Only that check is mirrored; the others need the template parser.
 */
import type { AppError, Notetype } from "../../bindings";
import { fail, op } from "../base";
import type { Scenario } from "./types";

const MENTIONS_CARD = /\{\{\s*Card\s*\}\}/u;

/** Throws the core's `TemplateError` for the first card type whose front repeats an earlier one. */
function refuseDuplicateFronts(nt: Notetype): void {
  nt.templates.forEach((t, template) => {
    const front = t.config.qFormat;
    const duplicateOf = nt.templates
      .slice(0, template)
      .findLastIndex((e) => e.config.qFormat === front);
    if (duplicateOf < 0 || MENTIONS_CARD.test(front)) return;
    const error: AppError = {
      kind: "TemplateError",
      message: `Card template ${String(template + 1)} in note type '${nt.name}' has a problem. The front side is identical to card template ${String(duplicateOf + 1)}.`,
      details: { code: "cardType", reason: "duplicate", template, notetype: nt.name, duplicateOf },
    };
    // Same rejection shape as `fail` (tauri-specta treats it as a typed command error).
    // eslint-disable-next-line @typescript-eslint/only-throw-error
    throw error;
  });
}

export const notetypesScenario: Scenario = (store) => ({
  notetypesAdd: ({ notetype }) => {
    refuseDuplicateFronts(notetype);
    const id = ++store.nextId;
    store.notetypes.push({ ...notetype, id });
    return op(store, "addNotetype", id, "notetypes");
  },
  notetypesUpdate: ({ notetype }) => {
    refuseDuplicateFronts(notetype);
    store.notetypes = store.notetypes.map((n) => (n.id === notetype.id ? notetype : n));
    return op(store, "updateNotetype", null, "notetypes", "noteText", "cards");
  },
  notetypesClone: ({ id, newName }) => {
    const nt = store.notetypes.find((n) => n.id === id) ?? fail("NotFound", "note type not found");
    refuseDuplicateFronts(nt);
    const cloneId = ++store.nextId;
    store.notetypes.push({ ...structuredClone(nt), id: cloneId, name: newName });
    return op(store, "addNotetype", cloneId, "notetypes");
  },
});
