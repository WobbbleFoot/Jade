import { describe, expect, it } from "vitest";
import type { Notetype } from "../../ipc/bindings";
import {
  fieldCompletions,
  freshFrontField,
  isDirty,
  moveItem,
  newField,
  newTemplate,
  removeField,
  reorderFields,
  sampleNote,
  uniqueName,
} from "./logic";

function nt(fields: string[], templates = ["Card 1"]): Notetype {
  return {
    id: 1,
    name: "Basic",
    mtime: 0,
    usn: 0,
    config: {
      kind: "normal",
      sortFieldIdx: 0,
      css: "",
      latexPre: "",
      latexPost: "",
      latexSvg: false,
      originalStockKind: null,
      originalId: null,
    },
    fields: fields.map((name, ord) => ({ ...newField(name), ord })),
    templates: templates.map((name, ord) => ({ ...newTemplate(name, fields[0] ?? ""), ord })),
  };
}

describe("moveItem", () => {
  it("moves forwards and backwards", () => {
    expect(moveItem(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(moveItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
  });
  it("ignores out-of-range moves", () => {
    expect(moveItem(["a"], 0, 5)).toEqual(["a"]);
  });
});

// The full-sync flag and the name rules moved to core (SCHEMA-CHECK-CORE): their cases live in
// `crates/core/src/notetype/check_tests.rs`. `isDirty` stays here.
describe("isDirty", () => {
  it("is true for renames and options", () => {
    const a = nt(["Front", "Back"]);
    const b = structuredClone(a);
    b.fields = b.fields.map((f, i) => (i === 0 ? { ...f, name: "Question" } : f));
    b.config.css = ".card{}";
    expect(isDirty(a, b)).toBe(true);
    expect(isDirty(a, structuredClone(a))).toBe(false);
  });
});

describe("field edits keep the sort field", () => {
  it("follows the field on reorder", () => {
    const a = { ...nt(["A", "B", "C"]), config: { ...nt([]).config, sortFieldIdx: 1 } };
    expect(reorderFields(a, 1, 2).config.sortFieldIdx).toBe(2);
    expect(reorderFields(a, 0, 2).config.sortFieldIdx).toBe(0);
  });
  it("adjusts on removal", () => {
    const a = { ...nt(["A", "B", "C"]), config: { ...nt([]).config, sortFieldIdx: 2 } };
    expect(removeField(a, 0).config.sortFieldIdx).toBe(1);
    expect(removeField(a, 2).config.sortFieldIdx).toBe(0);
  });
});

describe("uniqueName", () => {
  it("numbers duplicates", () => {
    expect(uniqueName("Field", [])).toBe("Field");
    expect(uniqueName("Field", ["field", "Field 2"])).toBe("Field 3");
  });
});

describe("fieldCompletions", () => {
  const names = ["Front", "Back", "FrontSide"];
  it("completes after {{", () => {
    expect(fieldCompletions("<b>{{Fr", names)).toEqual({
      from: 5,
      prefix: "Fr",
      options: ["Front", "FrontSide"],
    });
  });
  it("completes after filters and section sigils", () => {
    expect(fieldCompletions("{{type:B", names)?.options).toEqual(["Back"]);
    expect(fieldCompletions("{{#", names)?.options).toEqual(names);
  });
  it("is null outside a tag", () => {
    expect(fieldCompletions("{{Front}} and", names)).toBeNull();
    expect(fieldCompletions("plain", names)).toBeNull();
  });
});

// The template lint moved to core (NOTETYPE-LINT-CORE): its cases live in
// `crates/core/src/notetype/lint_tests.rs`; the banner wiring is in `cardsLint.test.tsx`.

describe("freshFrontField", () => {
  it("picks the first field whose plain replacement isn't already a front", () => {
    expect(freshFrontField(["Front", "Back"], ["{{Front}}"])).toBe("Back");
    expect(freshFrontField(["Front", "Back"], ["{{Back}}"])).toBe("Front");
    expect(freshFrontField(["Front", "Back"], ["<b>{{Front}}</b>"])).toBe("Front");
  });
  it("falls back to the first field when every one is used", () => {
    expect(freshFrontField(["Front", "Back"], ["{{Front}}", "{{Back}}"])).toBe("Front");
    expect(freshFrontField([], ["{{Front}}"])).toBe("");
  });
});

describe("sampleNote", () => {
  it("fills fields with their names, cloze-wrapped for cloze types", () => {
    const a = nt(["Text", "Extra"]);
    expect(sampleNote(a).fields).toEqual(["(Text)", "(Extra)"]);
    a.config.kind = "cloze";
    expect(sampleNote(a).fields[0]).toBe("{{c1::Text}}");
  });
});

describe("new fields and card types carry no id (CCR-FIELD-ID: the core assigns it)", () => {
  it("a new field drops the id of the field it copies its look from", () => {
    const sibling = { ...newField("Front"), ord: 0 };
    sibling.config.id = "9007199254740993";
    const added = newField("Extra", sibling);
    expect(added.config.id).toBeNull();
    expect(added.ord).toBeNull();
    expect(sibling.config.id).toBe("9007199254740993");
  });

  it("a new card type has no id", () => {
    expect(newTemplate("Card 2", "Front").config.id).toBeNull();
  });
});
