import type { AppError, Value } from "../../ipc/bindings";
import { errorSentence } from "../../i18n/errors";
import { saveErrorMessage } from "./saveError";

/** The core's English message: the UI must never show it. */
const RAW = "RAW-ENGLISH Card template 2 in note type 'Basic' has a problem.";
const tplError = (details: Value): AppError => ({ kind: "TemplateError", message: RAW, details });
const card = (reason: string, extra: Record<string, Value> = {}): AppError =>
  tplError({ code: "cardType", reason, template: 1, notetype: "Basic", ...extra });
/** Drops the bidi isolates (U+2068/U+2069) the names are wrapped in. */
const plain = (s: string) => s.replace(/[\u2068\u2069]/g, "");
const NAMES = ["Recognition", "Recall"] as const;

describe("saveErrorMessage", () => {
  it("explains a duplicate front with card names", () => {
    const msg = saveErrorMessage(card("duplicate", { duplicateOf: 0 }), NAMES);
    expect(plain(msg)).toBe(
      "The front of “Recall” is the same as the front of “Recognition”. Change one of them.",
    );
    expect(msg).toContain("\u2068Recall\u2069");
  });

  it("numbers the card types (1-based) when there are no names", () => {
    expect(saveErrorMessage(card("duplicate", { duplicateOf: 0 }))).toBe(
      "The front of card type 2 is the same as the front of card type 1. Change one of them.",
    );
    expect(saveErrorMessage(card("noFrontField"))).toBe(
      "The front of card type 2 doesn’t show any field. Add one.",
    );
  });

  it("falls back to a number when the name list is too short", () => {
    expect(saveErrorMessage(card("noFrontField"), ["Only one"])).toBe(
      "The front of card type 2 doesn’t show any field. Add one.",
    );
  });

  it("explains each reason", () => {
    expect(plain(saveErrorMessage(card("noFrontField"), NAMES))).toBe(
      "The front of “Recall” doesn’t show any field. Add one.",
    );
    expect(plain(saveErrorMessage(card("noSuchField", { field: "Extra" }), NAMES))).toBe(
      "“Recall” uses a field called “Extra”, but there’s no such field. Fix the name or add the field.",
    );
    expect(plain(saveErrorMessage(card("noSuchField", { field: "Extra" })))).toBe(
      "Card type 2 uses a field called “Extra”, but there’s no such field. Fix the name or add the field.",
    );
    expect(plain(saveErrorMessage(card("missingCloze", { template: 0 }), ["Cloze"]))).toBe(
      "The front and back of “Cloze” each need a cloze field, such as {{cloze:Text}}.",
    );
  });

  it("explains each template mistake", () => {
    const parse = (p: Record<string, Value>, names?: readonly string[]) =>
      plain(saveErrorMessage(card("templateParse", { parse: p }), names));
    expect(parse({ code: "conditionalNotClosed", missing: "Hint", sigil: "#" }, NAMES)).toBe(
      "“Recall” has a mistake: {{#Hint}} is missing its {{/Hint}}.",
    );
    // LINT-INVERTED-SIGIL: an inverted section is quoted as written.
    expect(parse({ code: "conditionalNotClosed", missing: "Hint", sigil: "^" }, NAMES)).toBe(
      "“Recall” has a mistake: {{^Hint}} is missing its {{/Hint}}.",
    );
    // No guessed sigil: a missing or unknown one gets the generic template sentence.
    for (const sigil of [undefined, "", "/", "#^", 1, null] as (Value | undefined)[]) {
      const details: Record<string, Value> = { code: "conditionalNotClosed", missing: "Hint" };
      if (sigil !== undefined) details["sigil"] = sigil;
      expect(parse(details, NAMES)).toBe(
        "The template for “Recall” has a mistake. Check the preview.",
      );
    }
    expect(parse({ code: "wrongConditionalClosed", found: "A", expected: "B" })).toBe(
      "Card type 2 has a mistake: Found {{/A}} where {{/B}} was expected.",
    );
    expect(parse({ code: "conditionalNotOpen", found: "A" }, NAMES)).toBe(
      "“Recall” has a mistake: {{/A}} doesn’t close an open section.",
    );
    expect(parse({ code: "sectionsTooDeep", limit: 100 }, NAMES)).toBe(
      "“Recall” has a mistake: Sections can be nested at most 100 deep.",
    );
    expect(parse({ code: "emptyFieldName" }, NAMES)).toBe(
      "“Recall” has a mistake: {{}} doesn’t name a field.",
    );
    expect(parse({ code: "noSuchField", found: "{{text:X}}", field: "X" }, NAMES)).toBe(
      "“Recall” has a mistake: There’s no field called “X”.",
    );
    // The isolates wrap whole tokens, so a token copied from the message is valid template text.
    expect(
      saveErrorMessage(
        card("templateParse", {
          parse: { code: "wrongConditionalClosed", found: "A", expected: "B" },
        }),
      ),
    ).toBe(
      "Card type 2 has a mistake: Found \u2068{{/A}}\u2069 where \u2068{{/B}}\u2069 was expected.",
    );
    expect(parse({ code: "somethingNew" }, NAMES)).toBe(
      "The template for “Recall” has a mistake. Check the preview.",
    );
    expect(plain(saveErrorMessage(card("templateParse"), NAMES))).toBe(
      "The template for “Recall” has a mistake. Check the preview.",
    );
  });

  it("uses the generic sentence for an unknown reason or malformed details", () => {
    const generic =
      "A card type has a problem, so the note type wasn’t saved. Check each card type and try again.";
    for (const details of [
      null,
      "x",
      [],
      { code: "other" },
      { code: "cardType", reason: "brandNew", template: 0, notetype: "B" },
      { code: "cardType", reason: "duplicate", template: "0", notetype: "B" },
      { code: "cardType", reason: "duplicate", template: -1, notetype: "B", duplicateOf: 0 },
      { code: "cardType", reason: "duplicate", template: 1, notetype: "B" },
      { code: "cardType", reason: "noSuchField", template: 1, notetype: "B", field: 3 },
    ] as Value[]) {
      expect(saveErrorMessage(tplError(details), NAMES)).toBe(generic);
    }
    expect(saveErrorMessage({ kind: "TemplateError", message: RAW })).toBe(generic);
  });

  it("uses the plain sentence for other error kinds", () => {
    const err: AppError = { kind: "Db", message: RAW };
    expect(saveErrorMessage(err, NAMES)).toBe(errorSentence("Db"));
  });

  it("never shows the core's English message", () => {
    const errors: AppError[] = [
      card("duplicate", { duplicateOf: 0 }),
      card("noFrontField"),
      card("templateParse", { parse: { code: "x" } }),
      card("unknown"),
      { kind: "Internal", message: RAW },
    ];
    for (const e of errors) expect(saveErrorMessage(e, NAMES)).not.toContain("RAW-ENGLISH");
  });
});
