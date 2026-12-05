import { describe, expect, it } from "vitest";
import type { Notetype } from "../../ipc/bindings";
import {
  fieldCompletions,
  freshFrontField,
  isDirty,
  lintTemplate,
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

describe("lintTemplate", () => {
  const fields = ["Front", "Back"];
  it("accepts a valid template", () => {
    expect(
      lintTemplate("{{Front}}{{#Back}}{{Back}}{{/Back}}", fields, { side: "front", cloze: false }),
    ).toEqual([]);
    expect(
      lintTemplate("{{FrontSide}}<hr id=answer>{{tts en_US:Back}}", fields, {
        side: "back",
        cloze: false,
      }),
    ).toEqual([]);
  });
  it("reports unknown fields and section errors", () => {
    expect(lintTemplate("{{Frnt}}", fields, { side: "back", cloze: false })).toContainEqual({
      kind: "unknownField",
      name: "Frnt",
    });
    expect(lintTemplate("{{#Front}}x", fields, { side: "back", cloze: false })).toContainEqual({
      kind: "unclosedSection",
      name: "Front",
    });
    expect(lintTemplate("{{/Front}}", fields, { side: "back", cloze: false })).toContainEqual({
      kind: "unexpectedClose",
      name: "Front",
    });
    expect(lintTemplate("{{Front", fields, { side: "back", cloze: false })).toContainEqual({
      kind: "unclosedTag",
    });
  });
  it("requires a field on a normal front and cloze on a cloze front", () => {
    expect(lintTemplate("hello", fields, { side: "front", cloze: false })).toContainEqual({
      kind: "noFrontField",
    });
    expect(lintTemplate("{{Front}}", fields, { side: "front", cloze: true })).toContainEqual({
      kind: "noCloze",
    });
    expect(lintTemplate("{{cloze:Front}}", fields, { side: "front", cloze: true })).toEqual([]);
  });
});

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

describe("lintTemplate duplicate fronts and cloze", () => {
  const fields = ["Front", "Back"];
  const others = [{ name: "Card 1", front: "{{Front}}" }];
  it("flags a front identical to another card type's front", () => {
    expect(
      lintTemplate("{{Front}}", fields, { side: "front", cloze: false, otherFronts: others }),
    ).toContainEqual({ kind: "duplicateFront", name: "Card 1" });
  });
  it("compares the raw text, exempts {{Card}} and never flags the back", () => {
    const lint = (src: string, side: "front" | "back") =>
      lintTemplate(src, fields, { side, cloze: false, otherFronts: others });
    expect(lint("{{Front}} ", "front")).toEqual([]);
    expect(lint("{{Back}}", "front")).toEqual([]);
    expect(lint("{{Front}}", "back")).toEqual([]);
    const withCard = [{ name: "Card 1", front: "{{Front}}{{ Card }}" }];
    expect(
      lintTemplate("{{Front}}{{ Card }}", fields, {
        side: "front",
        cloze: false,
        otherFronts: withCard,
      }),
    ).toEqual([]);
  });
  it("needs a cloze replacement on the back too", () => {
    expect(lintTemplate("{{Front}}", fields, { side: "back", cloze: true })).toContainEqual({
      kind: "noCloze",
    });
    expect(
      lintTemplate("{{cloze:Front}}<br>{{Back}}", fields, { side: "back", cloze: true }),
    ).toEqual([]);
  });
  it("reveals bug: checks cloze only on the first card type, as the core does", () => {
    // crates/core/src/notetype/validate.rs (NOTETYPE-SAVE-VALIDATION): only template 0 needs cloze.
    for (const side of ["front", "back"] as const) {
      expect(lintTemplate("{{Front}}", fields, { side, cloze: true, template: 1 })).toEqual([]);
      expect(lintTemplate("{{Front}}", fields, { side, cloze: true, template: 0 })).toContainEqual({
        kind: "noCloze",
      });
    }
  });
  it("knows {{CardID}}", () => {
    expect(lintTemplate("{{Front}}{{CardID}}", fields, { side: "front", cloze: false })).toEqual(
      [],
    );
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
