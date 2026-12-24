import csvGuid from "../../../../crates/testkit/fixtures/parity/csv_guid.json";
import type { CsvMetadata, ImportLog } from "../../ipc/bindings";
import { expectLinear } from "../../test/linear";
import {
  baseName,
  csvReady,
  detectKind,
  exportFileName,
  formatsFor,
  fraction,
  idOutOfRange,
  isKindMergeConflict,
  logExtras,
  importedNoteIds,
  importedSearch,
  keepChoices,
  keptColumns,
  mapField,
  mapRole,
  sanitizeFileName,
  summarize,
  textLog,
  withExportExtension,
} from "./logic";

const META: CsvMetadata = {
  delimiter: "tab",
  isHtml: false,
  columnLabels: ["Front", "Back", "Tags"],
  preview: [["a", "b", "t"]],
  notetypeId: 1,
  notetypeColumn: null,
  deckId: 1,
  deckColumn: null,
  tagsColumn: 3,
  guidColumn: null,
  fieldColumns: [1, 2],
  globalTags: [],
  dupeResolution: "update",
  matchScope: "notetype",
  deckName: null,
};

const note = (id: number) => ({ id, preview: `n${id}` });

describe("detectKind", () => {
  it.each([
    ["/a/Spanish.apkg", "apkg"],
    ["C:\\x\\backup.COLPKG", "colpkg"],
    ["words.csv", "csv"],
    ["words.tsv", "csv"],
    ["notes.txt", "csv"],
    ["image.png", null],
    ["noext", null],
    ["/dir.apkg/file", null],
  ])("%s → %s", (path, kind) => {
    expect(detectKind(path)).toBe(kind);
  });
});

it("baseName handles both separators", () => {
  expect(baseName("/a/b/c.apkg")).toBe("c.apkg");
  expect(baseName("C:\\a\\d.csv")).toBe("d.csv");
});

describe("CSV mapping", () => {
  it("maps a field and frees the column from any other target", () => {
    const m = mapField(META, 0, 3);
    expect(m.fieldColumns).toEqual([3, 2]);
    expect(m.tagsColumn).toBeNull();
  });

  it("maps a role and frees the column from fields", () => {
    const m = mapRole(META, "deckColumn", 2);
    expect(m.deckColumn).toBe(2);
    expect(m.fieldColumns).toEqual([1, null]);
  });

  it("unmapping leaves others alone", () => {
    const m = mapField(META, 1, null);
    expect(m.fieldColumns).toEqual([1, null]);
    expect(m.tagsColumn).toBe(3);
  });

  it("is ready only with the first field mapped", () => {
    expect(csvReady(META)).toBe(true);
    expect(csvReady(mapField(META, 0, null))).toBe(false);
  });

  it("is ready without a mapping when a column names each row's note type", () => {
    expect(csvReady({ ...META, notetypeId: null, notetypeColumn: 3, fieldColumns: [] })).toBe(true);
  });

  it("keeps the user's file choices over fresh metadata, and core's answer for the rest", () => {
    const chosen: CsvMetadata = {
      ...mapRole(META, "tagsColumn", 2),
      deckId: 7,
      dupeResolution: "preserve",
      globalTags: ["x"],
    };
    const fresh: CsvMetadata = { ...META, notetypeId: 9, isHtml: true, fieldColumns: [1, 2, null] };
    expect(keepChoices(fresh, { offered: META, chosen })).toEqual({
      ...fresh,
      deckId: 7,
      dupeResolution: "preserve",
      globalTags: ["x"],
    });
  });
});

describe("special columns kept for another note type", () => {
  const kept = (chosen: CsvMetadata) => keptColumns({ offered: META, chosen });

  it("are the user's own", () => {
    expect(kept(mapRole(META, "tagsColumn", 2)).tagsColumn).toBe(2);
    expect(kept(mapRole(META, "tagsColumn", null)).tagsColumn).toBeNull();
    const moved = kept(mapRole(META, "deckColumn", 3));
    expect([moved.deckColumn, moved.tagsColumn]).toEqual([3, null]);
  });

  it("don't lose the Tags column to a field mapping that isn't kept", () => {
    const chosen = mapField(META, 1, 3);
    expect(chosen.tagsColumn).toBeNull();
    expect(kept(chosen).tagsColumn).toBe(3);
  });
});

describe("import log", () => {
  const log: ImportLog = {
    new: [note(1), note(2)],
    updated: [note(3)],
    duplicate: [note(4)],
    firstFieldMatch: [note(5)],
    conflicting: [note(6)],
    missingNotetype: [note(7)],
    missingDeck: [],
    emptyFirstField: [note(8)],
    foundNotes: 8,
    fixedValues: 0,
    droppedOther: 0,
    backupPath: null,
  };

  it("summarizes into added/updated/duplicates/skipped", () => {
    expect(summarize(log)).toEqual({ added: 2, updated: 1, duplicates: 2, skipped: 3 });
  });

  it("counts rows with a missing deck as skipped", () => {
    expect(summarize({ ...log, missingDeck: [note(9), note(10)] }).skipped).toBe(5);
  });

  // The logs real Anki gives for one row each; core's test `csv_guid_matches_real_anki` checks that
  // core gives the same ones.
  it.each([
    ["update", { added: 0, updated: 1, duplicates: 0, skipped: 0 }, "nid:42"],
    ["duplicate", { added: 1, updated: 0, duplicates: 0, skipped: 0 }, "nid:42"],
    ["preserve", { added: 0, updated: 0, duplicates: 1, skipped: 0 }, null],
  ] as const)("a first-field match under %s is what happened to it (G25)", (how, want, search) => {
    const row = csvGuid.cases.emptyGuidFirstFieldHit.options[how];
    const real: ImportLog = {
      ...log,
      new: [],
      updated: [],
      duplicate: [],
      conflicting: [],
      missingNotetype: [],
      emptyFirstField: [],
      firstFieldMatch: row.firstFieldMatch.map((preview) => ({ id: 42, preview })),
    };
    expect(real.firstFieldMatch).toHaveLength(1);
    const told = textLog(real, how);
    expect(summarize(told)).toEqual(want);
    expect(importedSearch(told)).toBe(search);
  });

  it("browses added and updated notes", () => {
    expect(importedNoteIds(log)).toEqual([1, 2, 3]);
  });
});

it("fraction clamps and handles unknown totals", () => {
  expect(fraction(5, 10)).toBe(0.5);
  expect(fraction(20, 10)).toBe(1);
  expect(fraction(1, null)).toBeNull();
  expect(fraction(0, 0)).toBeNull();
});

it("colpkg is only offered for the whole collection", () => {
  expect(formatsFor("wholeCollection")).toContain("colpkg");
  expect(formatsFor({ deck: 1 })).toEqual(["apkg", "csv"]);
  expect(formatsFor({ notes: [1] })).toEqual(["apkg", "csv"]);
});

describe("file names", () => {
  it("turns deck paths and illegal characters into safe names", () => {
    expect(sanitizeFileName("Spanish::Verbs")).toBe("Spanish - Verbs");
    expect(sanitizeFileName('a/b:c*?"<>|')).toBe("a_b_c______");
    expect(sanitizeFileName("  ... ")).toBe("Export");
    expect(sanitizeFileName("x".repeat(300))).toHaveLength(120);
  });

  it("drops dots and spaces at the end only, in linear time (DESC-CAP)", () => {
    expect(sanitizeFileName("a. .b. . ")).toBe("a. .b");
    expectLinear((n) => `a${".".repeat(n)}b`, sanitizeFileName, 12_000);
  });

  it("adds the format extension", () => {
    expect(exportFileName("Spanish::Verbs", "apkg")).toBe("Spanish - Verbs.apkg");
    expect(exportFileName("All", "csv")).toBe("All.txt");
  });

  it.each([
    ["/out/deck", "apkg", "/out/deck.apkg"],
    ["/out/deck", "colpkg", "/out/deck.colpkg"],
    ["/out/deck", "csv", "/out/deck.txt"],
    ["/out/my.deck", "apkg", "/out/my.deck.apkg"],
    ["/out.apkg/deck", "apkg", "/out.apkg/deck.apkg"],
    ["C:\\Users\\me\\my.deck", "apkg", "C:\\Users\\me\\my.deck.apkg"],
    ["C:\\out.apkg\\deck", "apkg", "C:\\out.apkg\\deck.apkg"],
    ["/out/deck.apkg", "colpkg", "/out/deck.apkg.colpkg"],
    ["/out/deckapkg", "apkg", "/out/deckapkg.apkg"],
  ] as const)("withExportExtension adds a missing extension: %s as %s", (path, format, want) => {
    expect(withExportExtension(path, format)).toBe(want);
  });

  it.each([
    ["/out/deck.apkg", "apkg"],
    ["C:\\out\\Deck.APKG", "apkg"],
    ["/out/All.ColPkg", "colpkg"],
    ["/out/notes.TXT", "csv"],
  ] as const)("withExportExtension keeps %s as it is", (path, format) => {
    expect(withExportExtension(path, format)).toBe(path);
  });
});

describe("owner answers", () => {
  it("reads optional A-P08.02/A-P08.04 counters", () => {
    const log = {
      new: [],
      updated: [],
      duplicate: [],
      conflicting: [],
      firstFieldMatch: [],
      missingNotetype: [],
      missingDeck: [],
      emptyFirstField: [],
      foundNotes: 0,
      fixedValues: 0,
      droppedOther: 0,
      backupPath: null,
    };
    expect(logExtras(log)).toEqual({ fixedValues: 0, droppedOther: 0 });
    expect(logExtras({ ...log, ...{ fixedValues: 2, droppedOther: 1 } })).toEqual({
      fixedValues: 2,
      droppedOther: 1,
    });
  });

  // The shapes core sends are in id-contract.test.tsx.
  it("recognises A-Q6 id-range errors", () => {
    const outOfRange = (object: string) =>
      idOutOfRange({
        kind: "ImportFailed",
        message: "",
        details: { reason: "idOutOfRange", object },
      });
    expect(outOfRange("deck 5")).toBe("deck");
    expect(outOfRange("deletion record 5 (type 1)")).toBe("");
    expect(idOutOfRange({ kind: "ImportFailed", message: "" })).toBeNull();
    expect(idOutOfRange({ kind: "Io", message: "", details: ["x"] })).toBeNull();
  });

  it("recognises a cloze/normal merge conflict (MERGE-NOTETYPES)", () => {
    expect(
      isKindMergeConflict({
        kind: "ImportFailed",
        message: "",
        details: { reason: "notetypeKindMergeConflict" },
      }),
    ).toBe(true);
    expect(isKindMergeConflict({ kind: "ImportFailed", message: "" })).toBe(false);
    expect(
      isKindMergeConflict({
        kind: "ImportFailed",
        message: "",
        details: { reason: "idOutOfRange" },
      }),
    ).toBe(false);
  });
});
