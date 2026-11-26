import { describe, expect, it } from "vitest";
import type { Notetype } from "../../ipc/bindings";
import {
  fieldCompletions,
  isDirty,
  isSchemaChange,
  lintTemplate,
  moveItem,
  nameProblem,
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

// ANALYSIS §23: field/template add, remove or reorder bumps the schema (full sync).
describe("isSchemaChange", () => {
  it("is false for renames and options", () => {
    const a = nt(["Front", "Back"]);
    const b = structuredClone(a);
    b.fields = b.fields.map((f, i) => (i === 0 ? { ...f, name: "Question" } : f));
    b.config.css = ".card{}";
    expect(isSchemaChange(a, b)).toBe(false);
    expect(isDirty(a, b)).toBe(true);
  });
  it("is true for added, removed and reordered fields", () => {
    const a = nt(["Front", "Back"]);
    expect(isSchemaChange(a, { ...a, fields: [...a.fields, newField("Extra")] })).toBe(true);
    expect(isSchemaChange(a, removeField(a, 1))).toBe(true);
    expect(isSchemaChange(a, reorderFields(a, 0, 1))).toBe(true);
  });
  it("is true for template changes", () => {
    const a = nt(["Front", "Back"], ["Card 1", "Card 2"]);
    expect(isSchemaChange(a, { ...a, templates: moveItem(a.templates, 0, 1) })).toBe(true);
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

describe("nameProblem / uniqueName", () => {
  it("flags empty, duplicate, reserved and bad characters", () => {
    expect(nameProblem(" ", [], "field")).toBe("empty");
    expect(nameProblem("front", ["Front"], "field")).toBe("duplicate");
    expect(nameProblem("Tags", [], "field")).toBe("reserved");
    expect(nameProblem("a:b", [], "field")).toBe("characters");
    expect(nameProblem("#x", [], "field")).toBe("characters");
    expect(nameProblem("Tags", [], "template")).toBeNull();
    expect(nameProblem("Back Extra", ["Text"], "field")).toBeNull();
  });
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

describe("sampleNote", () => {
  it("fills fields with their names, cloze-wrapped for cloze types", () => {
    const a = nt(["Text", "Extra"]);
    expect(sampleNote(a).fields).toEqual(["(Text)", "(Extra)"]);
    a.config.kind = "cloze";
    expect(sampleNote(a).fields[0]).toBe("{{c1::Text}}");
  });
});
