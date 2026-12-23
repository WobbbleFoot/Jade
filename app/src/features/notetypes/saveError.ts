/**
 * Plain-language sentence for a note type save the core refused (NOTETYPE-SAVE-ERROR-UI).
 * The core's `check_templates` (crates/core/src/notetype/validate.rs) returns
 * `TemplateError` with `details = { code: "cardType", reason, template, notetype, … }`; this reads
 * those details and never shows `error.message` (developer English). Anything it can't read
 * safely gets a generic sentence.
 */
import { errorSentence } from "../../i18n/errors";
import type { AppError, SectionSigil, Value } from "../../ipc/bindings";
import { isolate, lintMessage, SAVE_ERROR, STRINGS } from "./strings";

type Obj = Readonly<Record<string, Value>>;

const isObj = (v: Value | undefined): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: Value | undefined): string | null => (typeof v === "string" ? v : null);
/** A section opener's sigil; anything else is unreadable (no guessed `#`). */
const sectionSigil = (v: Value | undefined): SectionSigil | null =>
  v === "#" || v === "^" ? v : null;
const index = (v: Value | undefined): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null;

/** The sentence about one template mistake, or null when the parse details aren't readable. */
function parseProblem(parse: Value | undefined): string | null {
  if (!isObj(parse)) return null;
  /** Raw: `lintMessage` isolates the names it puts in a sentence. */
  const name = (key: string) => str(parse[key]);
  switch (parse["code"]) {
    case "conditionalNotClosed": {
      const missing = name("missing");
      const sigil = sectionSigil(parse["sigil"]);
      return missing === null || sigil === null
        ? null
        : lintMessage({ kind: "unclosedSection", name: missing, sigil });
    }
    case "wrongConditionalClosed": {
      const found = name("found");
      const expected = name("expected");
      return found === null || expected === null
        ? null
        : lintMessage({ kind: "unexpectedClose", name: found, expected });
    }
    case "conditionalNotOpen": {
      const found = name("found");
      return found === null
        ? null
        : lintMessage({ kind: "unexpectedClose", name: found, expected: null });
    }
    case "emptyFieldName":
      return SAVE_ERROR.emptyName();
    case "noSuchField": {
      const field = name("field");
      return field === null ? null : lintMessage({ kind: "unknownField", name: field });
    }
    default:
      return null;
  }
}

/** The card-type sentence, or null when the details don't hold what the reason needs. */
function cardTypeSentence(details: Obj, cardNames?: readonly string[]): string | null {
  if (details["code"] !== "cardType") return null;
  const template = index(details["template"]);
  if (template === null) return null;
  const nameAt = (i: number) => cardNames?.[i] ?? null;
  const card = (i: number) => {
    const name = nameAt(i);
    return name === null ? SAVE_ERROR.cardNumber(i + 1) : SAVE_ERROR.cardName(isolate(name));
  };
  const named = nameAt(template) !== null;
  switch (details["reason"]) {
    case "duplicate": {
      const other = index(details["duplicateOf"]);
      return other === null ? null : SAVE_ERROR.duplicate(card(template), card(other));
    }
    case "noFrontField":
      return SAVE_ERROR.noFrontField(card(template));
    case "noSuchField": {
      const field = str(details["field"]);
      if (field === null) return null;
      return named
        ? SAVE_ERROR.noSuchField(card(template), isolate(field))
        : SAVE_ERROR.noSuchFieldNumbered(template + 1, isolate(field));
    }
    case "missingCloze":
      return SAVE_ERROR.missingCloze(card(template));
    case "templateParse": {
      const problem = parseProblem(details["parse"]);
      if (problem === null) return SAVE_ERROR.templateParseGeneric(card(template));
      return named
        ? SAVE_ERROR.templateParse(card(template), problem)
        : SAVE_ERROR.templateParseNumbered(template + 1, problem);
    }
    default:
      return null;
  }
}

/** The stored note type changed after the refused copy was loaded (core `update_notetype`). */
export function isOutOfDate(error: AppError): boolean {
  const details = error.details ?? null;
  return error.kind === "Conflict" && isObj(details) && details["code"] === "notetypeChanged";
}

/**
 * What to tell the user about a refused save. `cardNames` are the card type names of the note
 * type that was sent (by position); without them card types are numbered from 1.
 */
export function saveErrorMessage(error: AppError, cardNames?: readonly string[]): string {
  if (isOutOfDate(error)) return STRINGS.detail.changed;
  if (error.kind !== "TemplateError") return errorSentence(error.kind);
  const details = error.details ?? null;
  return (isObj(details) ? cardTypeSentence(details, cardNames) : null) ?? SAVE_ERROR.generic();
}
