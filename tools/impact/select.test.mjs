// Tests for tools/impact/lib.mjs (TEST-OPT B). Run: node --test tools/impact/
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  analyzeChange,
  classifyPath,
  codeLines,
  e2eImports,
  enclosingFunction,
  functionRanges,
  globPatterns,
  globToRegExp,
  importsFrom,
  isPureLiteral,
  isTriviaHunk,
  literalConst,
  keyOf,
  parseHunks,
  exportedNames,
  reachableFrom,
  readsAppSrc,
  readsOf,
  serializedNames,
  serializedUses,
  setupCheckTest,
  needsSetupCheck,
  resolveImport,
  selectTests,
  sourceFile,
  tokensMatchOutside,
  walkReport,
  statementKind,
  testKey,
  testListLine,
} from "./lib.mjs";

const ts = createRequire(fileURLToPath(new URL("../../app/package.json", import.meta.url)))("typescript");

test("classifyPath: whole-run files, irrelevant files, app sources, specs, unknown app files", () => {
  assert.equal(classifyPath("app/package.json"), "all");
  assert.equal(classifyPath("app/pnpm-lock.yaml"), "all");
  assert.equal(classifyPath("app/vite.config.ts"), "all");
  assert.equal(classifyPath("app/playwright.config.ts"), "all");
  assert.equal(classifyPath("app/index.html"), "all");
  assert.equal(classifyPath("app/public/fonts/x.woff2"), "all");
  assert.equal(classifyPath("app/something-new.txt"), "all", "unknown app files fail closed");
  assert.equal(classifyPath("app/src-tauri/src/lib.rs"), "none");
  assert.equal(classifyPath("app/src/features/a/a.test.tsx"), "none");
  assert.equal(classifyPath("app/src/vite-env.d.ts"), "none");
  assert.equal(classifyPath("crates/core/src/lib.rs"), "none");
  assert.equal(classifyPath("docs/x.md"), "none");
  assert.equal(classifyPath("app/src/features/a/A.tsx"), "src");
  assert.equal(classifyPath("app/src/styles/tokens.css"), "src");
  assert.equal(classifyPath("app/e2e/a11y/axe.screens.spec.ts"), "e2e");
});

test("parseHunks: changed lines, a one-line change, and an insertion", () => {
  const diff = "@@ -10,3 +10,4 @@\n-a\n@@ -20 +21 @@\n-b\n@@ -30,0 +32,2 @@\n+c\n";
  assert.deepEqual(parseHunks(diff), [
    { start: 10, end: 12, newStart: 10, newEnd: 13 },
    { start: 20, end: 20, newStart: 21, newEnd: 21 },
    { start: 30, end: 29, newStart: 32, newEnd: 33 },
  ]);
});

test("codeLines and isTriviaHunk: comment- and blank-only hunks change nothing; code, template and JSX text do", () => {
  const before = ["const a = {", "  /** old note */", "  n: 0,", "};", "const t = `x", "", "y`;", "const j = <p>", "  hi", "</p>;"].join("\n");
  const after = ["const a = {", "  /**", "   * new note", "   */", "  n: 0,", "};", "const t = `x", "", "y`;", "const j = <p>", "  hi", "</p>;"].join("\n");
  const oldCode = codeLines(ts, "a.tsx", before);
  const newCode = codeLines(ts, "a.tsx", after);
  assert.ok(!oldCode.has(2) && oldCode.has(3), "comment line vs code line");
  assert.ok(oldCode.has(6), "an empty line inside a template string is code");
  assert.ok(oldCode.has(9), "JSX text is code");
  assert.equal(isTriviaHunk({ start: 2, end: 2, newStart: 2, newEnd: 4 }, oldCode, newCode), true, "comment rewrite");
  assert.equal(isTriviaHunk({ start: 3, end: 3, newStart: 5, newEnd: 5 }, oldCode, newCode), false, "n: 0 changed");
  assert.equal(isTriviaHunk({ start: 6, end: 6, newStart: 8, newEnd: 8 }, oldCode, newCode), false, "inside a template");
  assert.equal(isTriviaHunk({ start: 2, end: 1, newStart: 2, newEnd: 2 }, oldCode, new Set([2])), false, "code inserted");
});

const SOURCE = [
  'import { x } from "./x";', //  1
  "const LIMIT = 3;", //          2
  "export function Outer() {", // 3
  "  const inner = () => {", //   4
  "    return x(LIMIT);", //      5
  "  };", //                      6
  "  return inner();", //         7
  "}", //                         8
  "export const other = () => 1;", // 9
].join("\n");

test("functionRanges and enclosingFunction: the innermost body that strictly holds a hunk", () => {
  const ranges = functionRanges(ts, "a.tsx", SOURCE);
  assert.deepEqual(ranges, [
    [3, 8],
    [4, 6],
    [9, 9],
  ]);
  assert.deepEqual(enclosingFunction(ranges, { start: 5, end: 5 }), [4, 6], "inside inner");
  assert.deepEqual(enclosingFunction(ranges, { start: 7, end: 7 }), [3, 8], "inside Outer only");
  assert.deepEqual(enclosingFunction(ranges, { start: 4, end: 4 }), [3, 8], "inner's first line: Outer's body");
  assert.equal(enclosingFunction(ranges, { start: 3, end: 3 }), undefined, "Outer's signature line: module level");
  assert.equal(enclosingFunction(ranges, { start: 2, end: 2 }), undefined, "a top-level const");
  assert.equal(enclosingFunction(ranges, { start: 1, end: 1 }), undefined, "an import");
  assert.equal(enclosingFunction(ranges, { start: 8, end: 9 }), undefined, "spans the end of Outer");
  assert.equal(enclosingFunction(ranges, { start: 9, end: 9 }), undefined, "a one-line function");
  assert.deepEqual(enclosingFunction(ranges, { start: 4, end: 3 }), [4, 6], "insertion after line 4");
  assert.equal(enclosingFunction(ranges, { start: 8, end: 7 }), undefined, "insertion after Outer");
});

// Map: files 0 a.tsx, 1 b.css, 2 c.tsx (glob owner), 3 section-ids.ts.
const MAP = {
  commit: "c0",
  files: ["app/src/a.tsx", "app/src/b.css", "app/src/c.tsx", "app/src/section-ids.ts"],
  tests: [
    { project: "chromium", file: "one.spec.ts", titlePath: ["ran inner"], loaded: [0], ran: [[0, [[4, 6]]]] },
    { project: "chromium", file: "one.spec.ts", titlePath: ["loaded a only"], loaded: [0, 1], ran: [] },
    { project: "chromium", file: "two.spec.ts", titlePath: ["css and globs"], loaded: [1, 2], ran: [] },
    { project: "chromium", file: "three.spec.ts", titlePath: ["ran all of c"], loaded: [2], ran: [[2, "all"]] },
  ],
};
const RANGES = functionRanges(ts, "a.tsx", SOURCE);
const pick = (changes, extra = {}) => {
  const out = selectTests({ map: MAP, changes, ...extra });
  return out.all ? `ALL` : [...out.tests].map((i) => MAP.tests[i].titlePath[0]).sort();
};

test("selectTests: a function body change picks only the tests that ran that function", () => {
  const change = { path: "app/src/a.tsx", status: "M", hunks: [{ start: 5, end: 5 }], oldRanges: RANGES };
  assert.deepEqual(pick([change]), ["ran inner"]);
});

test("selectTests: a change in a function no test ran picks nothing", () => {
  const change = { path: "app/src/a.tsx", status: "M", hunks: [{ start: 12, end: 12 }], oldRanges: [[3, 8], [4, 6], [10, 14]] };
  assert.deepEqual(pick([change]), []);
});

test("selectTests: a change in an outer function picks a test that ran a function nested in it", () => {
  // inner ran, so Outer ran too (it creates inner): the change in Outer's own body can matter.
  const change = { path: "app/src/a.tsx", status: "M", hunks: [{ start: 7, end: 7 }], oldRanges: RANGES };
  assert.deepEqual(pick([change]), ["ran inner"]);
});

test("selectTests: a module-level change picks every test that loaded the file", () => {
  const change = { path: "app/src/a.tsx", status: "M", hunks: [{ start: 2, end: 2 }], oldRanges: RANGES };
  assert.deepEqual(pick([change]), ["loaded a only", "ran inner"]);
  assert.deepEqual(pick([{ path: "app/src/a.tsx", status: "D" }]), ["loaded a only", "ran inner"]);
  assert.deepEqual(pick([{ path: "app/src/b.css", status: "M", hunks: [{ start: 1, end: 1 }] }]), [
    "css and globs",
    "loaded a only",
  ]);
});

test("selectTests: a file marked fully run is picked by any change in it", () => {
  const change = { path: "app/src/c.tsx", status: "M", hunks: [{ start: 5, end: 5 }], oldRanges: [[3, 8]] };
  assert.deepEqual(pick([change]), ["ran all of c"]);
});

test("selectTests: whole-run files and unknown app files pick everything", () => {
  assert.equal(pick([{ path: "app/package.json", status: "M" }]), "ALL");
  assert.equal(pick([{ path: "app/e2e/global-setup.ts", status: "M" }]), "ALL");
  assert.equal(pick([{ path: "app/e2e/impact.ts", status: "M" }]), "ALL");
  assert.equal(pick([{ path: "app/new-config.json", status: "A" }]), "ALL");
});

test("selectTests: Rust, docs and unit tests pick nothing", () => {
  assert.deepEqual(pick([{ path: "crates/core/src/lib.rs", status: "M" }, { path: "app/src/a.test.tsx", status: "M" }]), []);
});

test("selectTests: a spec, or a helper it imports in Node, picks the whole spec", () => {
  const graph = e2eImports([
    ["app/e2e/one.spec.ts", 'import { open } from "./helpers";\nimport { test } from "./impact";'],
    ["app/e2e/two.spec.ts", 'import { IDS } from "../src/section-ids";'],
    ["app/e2e/helpers.ts", 'import { x } from "./keys";'],
    ["app/e2e/keys.ts", ""],
  ]);
  assert.deepEqual(pick([{ path: "app/e2e/one.spec.ts", status: "M" }], { e2eGraph: graph }), ["loaded a only", "ran inner"]);
  assert.deepEqual(pick([{ path: "app/e2e/keys.ts", status: "M" }], { e2eGraph: graph }), ["loaded a only", "ran inner"]);
  // section-ids.ts runs in Node for two.spec.ts and in no page: the spec is picked anyway.
  const ids = { path: "app/src/section-ids.ts", status: "M", hunks: [{ start: 1, end: 1 }], oldRanges: [] };
  assert.deepEqual(pick([ids], { e2eGraph: graph }), ["css and globs"]);
});

test("selectTests: a new file picks the loaders of a glob that matches it, else nothing", () => {
  const globs = [{ module: "app/src/c.tsx", regexps: [globToRegExp("app/src/locales", "./*/*.json")] }];
  assert.deepEqual(pick([{ path: "app/src/locales/de/x.json", status: "A" }], { globs }), ["css and globs", "ran all of c"]);
  assert.deepEqual(pick([{ path: "app/src/features/New.tsx", status: "A" }], { globs }), []);
});

test("selectTests: tests the map has no record of are always picked", () => {
  const current = [testKey(MAP.tests[0]), "chromium|four.spec.ts|brand new"];
  const out = selectTests({ map: MAP, changes: [], current });
  assert.deepEqual([...out.extra], ["chromium|four.spec.ts|brand new"]);
});

test("keyOf and testListLine: titles with the list separator name the whole file", () => {
  assert.equal(testListLine(keyOf("chromium", "a/x.spec.ts", ["d", "t"])), "[chromium] › a/x.spec.ts › d › t");
  assert.equal(testListLine(keyOf("chromium", "a/x.spec.ts", ["Back › Home"])), "[chromium] › a/x.spec.ts");
});

test("globToRegExp and globPatterns", () => {
  const re = globToRegExp("app/src/i18n", "./locales/*/*.json");
  assert.ok(re.test("app/src/i18n/locales/en/app.json"));
  assert.ok(!re.test("app/src/i18n/locales/en/deep/app.json"));
  assert.ok(globToRegExp("app/src", "./**/*.{ts,tsx}").test("app/src/a/b/c.tsx"));
  assert.deepEqual(globPatterns('const m = import.meta.glob("./locales/*/*.json", { eager: true });'), [["./locales/*/*.json"]]);
  assert.deepEqual(globPatterns("import.meta.glob(['./a/*.ts', './b/*.ts'])"), [["./a/*.ts", "./b/*.ts"]]);
  assert.deepEqual(globPatterns("import.meta.glob(`./${dir}/*.ts`)"), [["**"]], "non-literal: everything");
});

test("statementKind: what each top-level statement can do at run time", () => {
  const sf = ts.createSourceFile(
    "k.ts",
    [
      'import type { A } from "./a";', // type
      'import { type B } from "./b";', // type (all specifiers type-only)
      'import { c } from "./c";', // import
      'import "./side.css";', // import
      "type T = number;", // type
      "interface I { x: number }", // type
      "export function f() { return 1; }", // fn
      "export const g = (x: number) => x, h = function () {};", // fn
      "const N = 3;", // module
      "register(f);", // module
      "export { g };", // export
      'export { d } from "./d";', // import
      "declare const W: number;", // type
    ].join("\n"),
    ts.ScriptTarget.Latest,
    true,
  );
  assert.deepEqual(
    sf.statements.map((s) => statementKind(ts, s)),
    ["type", "type", "import", "import", "type", "type", "fn", "fn", "module", "module", "export", "import", "type"],
  );
});

const analyze = (oldSource, newSource, hunks, { resolve = () => undefined, importers, resolveFrom } = {}) =>
  analyzeChange({ ts, path: "app/src/m.tsx", oldSource, newSource, hunks, resolve, importers, resolveFrom });

test("analyzeChange: types, added functions and exports are neutral; a signature reaches its callers' tests", () => {
  const oldSrc = ["type A = 1;", "export function f(x = 1) {", "  return x;", "}", "export { f as g };"].join("\n");
  const newSrc = ["type A = 2;", "export function f(x = 2) {", "  return x;", "}", "export function h() {", "  return 0;", "}", "export { f as g, h };"].join("\n");
  // These two sources also differ in their exports (h is new): that file-wide "exports" effect is
  // checked below; here only each hunk's own effect.
  const own = (effects) => effects.filter((e) => e.type !== "exports");
  assert.deepEqual(own(analyze(oldSrc, newSrc, [{ start: 1, end: 1, newStart: 1, newEnd: 1 }])), [], "type alias");
  assert.deepEqual(own(analyze(oldSrc, newSrc, [{ start: 2, end: 2, newStart: 2, newEnd: 2 }])), [{ type: "fn", range: [2, 4] }], "signature");
  // Round 1 MUST 4: a new export is now an "exports" effect, which selectTests ignores unless the
  // module is read through import.meta.glob (checked in the MUST 4 tests below).
  const added = analyze(oldSrc, newSrc, [{ start: 4, end: 3, newStart: 5, newEnd: 7 }]);
  assert.deepEqual(added.map((e) => [e.type, e.removed]), [["exports", false]], "a new function");
  assert.deepEqual(analyze(oldSrc, newSrc, [{ start: 5, end: 5, newStart: 8, newEnd: 8 }]).map((e) => [e.type, e.removed]), [["exports", false]], "export list");
  // Round 2 S4: an added export reaches the file's own loaders too (`export *` barrels with
  // duplicate names, namespace iteration).
  assert.deepEqual(pick([{ path: "app/src/a.tsx", status: "M", hunks: [], oldRanges: RANGES, effects: added }]), ["loaded a only", "ran inner"], "an added export");
  const removed = [{ type: "exports", removed: true, why: "x" }];
  assert.deepEqual(pick([{ path: "app/src/a.tsx", status: "M", hunks: [], oldRanges: RANGES, effects: removed }]), ["loaded a only", "ran inner"], "a removed export: its loaders");
});

test("analyzeChange: real top-level code reaches every loader", () => {
  const oldSrc = ["const CASES = { a: { n: 0 } };", "register(CASES);"].join("\n");
  const newSrc = ["const CASES = { a: { n: 1 } };", "register(CASES);"].join("\n");
  const effects = analyze(oldSrc, newSrc, [{ start: 1, end: 1, newStart: 1, newEnd: 1 }]);
  assert.equal(effects.length, 1);
  assert.equal(effects[0].type, "loaders");
});

test("analyzeChange: imports — a new module reaches loaders that lacked it; styles, side effects and dropped modules reach all", () => {
  const resolve = (spec) => ({ "./x": "app/src/x.ts", "./y": "app/src/y.ts", "./s.css": "style" })[spec];
  const added = analyze('import { a } from "./x";\n', 'import { a } from "./x";\nimport { b } from "./y";\n', [{ start: 1, end: 0, newStart: 2, newEnd: 2 }], { resolve });
  assert.deepEqual(added, [{ type: "loadersWithout", module: "app/src/y.ts" }]);
  const pkg = analyze("", 'import { flushSync } from "react-dom";\n', [{ start: 0, end: -1, newStart: 1, newEnd: 1 }], { resolve });
  assert.deepEqual(pkg, [], "a named import from a package");
  const style = analyze("", 'import "./s.css";\n', [{ start: 0, end: -1, newStart: 1, newEnd: 1 }], { resolve });
  assert.equal(style[0]?.type, "loaders");
  const sideEffect = analyze("", 'import "pkg/polyfill";\n', [{ start: 0, end: -1, newStart: 1, newEnd: 1 }], { resolve });
  assert.equal(sideEffect[0]?.type, "loaders");
  // TEST-OPT-1c-USE finding 8: a test that loaded m got x through m even when other modules (that
  // test may never load) still import x, so a dropped import reaches every loader of m.
  const dropped = analyze('import { a } from "./x";\n', "", [{ start: 1, end: 1, newStart: 1, newEnd: 0 }], { resolve });
  assert.equal(dropped[0]?.type, "loaders", "a dropped import");
  const typeOnly = analyze("", 'import type { T } from "./y";\n', [{ start: 0, end: -1, newStart: 1, newEnd: 1 }], { resolve });
  assert.deepEqual(typeOnly, [], "a type-only import");
});

test("selectTests with effects: loadersWithout picks only the loaders that had not loaded the module", () => {
  const map = {
    commit: "c0",
    files: ["app/src/m.tsx", "app/src/y.ts"],
    tests: [
      { project: "chromium", file: "a.spec.ts", titlePath: ["had y"], loaded: [0, 1], ran: [] },
      { project: "chromium", file: "a.spec.ts", titlePath: ["lacked y"], loaded: [0], ran: [] },
      { project: "chromium", file: "a.spec.ts", titlePath: ["no m"], loaded: [1], ran: [] },
    ],
  };
  const out = selectTests({ map, changes: [{ path: "app/src/m.tsx", status: "M", hunks: [], effects: [{ type: "loadersWithout", module: "app/src/y.ts" }] }] });
  assert.deepEqual([...out.tests].map((i) => map.tests[i].titlePath[0]), ["lacked y"]);
});

const expr = (src) => ts.createSourceFile("x.ts", `const v = ${src};`, ts.ScriptTarget.Latest, true).statements[0].declarationList.declarations[0].initializer;
const stmt = (src) => ts.createSourceFile("x.ts", src, ts.ScriptTarget.Latest, true).statements[0];

test("isPureLiteral and literalConst: plain data only, no calls, names or spreads", () => {
  for (const ok of ['"a"', "1", "-2", "true", "null", "`t`", "[1, , 2]", '{ a: { b: [1, "x"] }, "c-d": false }', "{ a: 1 } as const", "{ a: 1 } as const satisfies Record<string, number>"]) {
    assert.ok(isPureLiteral(ts, expr(ok)), ok);
  }
  for (const no of ['t("k")', "x", "{ ...x }", "{ a }", "{ [k]: 1 }", "{ f() { return 1; } }", "() => 1", "`${x}`", "[...x]", "-x", "new Map()", "{ a: x.y }"]) {
    assert.ok(!isPureLiteral(ts, expr(no)), no);
  }
  assert.deepEqual(literalConst(ts, stmt("export const A = { n: 1 }, B = [2];")), { names: ["A", "B"], exported: true });
  assert.deepEqual(literalConst(ts, stmt("const A = 1;")), { names: ["A"], exported: false });
  assert.equal(literalConst(ts, stmt("let A = 1;")), undefined, "let can be reassigned on load");
  assert.equal(literalConst(ts, stmt("const A = 1, B = f();")), undefined, "every declaration must be pure");
  assert.equal(literalConst(ts, stmt("const { a } = { a: 1 };")), undefined, "destructuring");
  assert.equal(literalConst(ts, stmt("declare const A: 1;")), undefined);
});

test("readsOf: reads in functions give their ranges; reads outside any function are top level; types and keys are not reads", () => {
  const src = [
    "const A = { x: 1 };", //                                    1 declaration
    "type K = keyof typeof A;", //                               2 type position
    "export function f() {", //                                  3
    "  return A.x;", //                                          4 read in f
    "}", //                                                      5
    "const g = () => ({ A: 1, b: o.A });", //                   6 a key and a property name
    "class C { m() { const h = () => A; return h; } }", //      7 read in h
  ].join("\n");
  const sf = ts.createSourceFile("m.ts", src, ts.ScriptTarget.Latest, true);
  assert.deepEqual(readsOf(ts, sf, new Set(["A"])), { top: false, ranges: [[3, 5], [7, 7]] });
  for (const top of ["export { A };", "const B = { ...A };", "register(A);", "export default A;", "class D { static s = A; }"]) {
    const sf2 = ts.createSourceFile("m.ts", `const A = 1;\n${top}`, ts.ScriptTarget.Latest, true);
    assert.equal(readsOf(ts, sf2, new Set(["A"])).top, true, top);
  }
});

test("importsFrom: named imports bind locals; namespace, default, re-export, dynamic and root-absolute imports escape", () => {
  const resolveFrom = (_from, spec) => (spec === "./m" || spec === "../src/m" ? "app/src/m.tsx" : undefined);
  const names = new Set(["A"]);
  const of = (src) => {
    const { escapes, locals } = importsFrom(ts, "app/src/u.tsx", src, "app/src/m.tsx", names, resolveFrom);
    return { escapes, locals: [...locals] };
  };
  assert.deepEqual(of('import { A as Cases, B } from "./m";'), { escapes: false, locals: ["Cases"] });
  assert.deepEqual(of('import { B } from "./m";\nimport { A } from "./other";'), { escapes: false, locals: [] });
  assert.deepEqual(of('import type { A } from "./m";'), { escapes: false, locals: [] }, "type-only");
  assert.deepEqual(of('import { type A } from "./m";'), { escapes: false, locals: [] }, "type-only element");
  assert.deepEqual(of('import { A } from "@tauri-apps/api/m";'), { escapes: false, locals: [] }, "a package");
  for (const esc of ['import * as M from "./m";', 'import D from "./m";', 'export * from "./m";', 'export { A } from "./m";', 'const l = () => import("./m");', "const l = (p: string) => import(p);", 'import { A } from "/src/m";']) {
    assert.equal(of(esc).escapes, true, esc);
  }
  assert.equal(of('export type { A } from "./m";').escapes, false, "a type-only re-export");
});

test("analyzeChange: a changed pure-literal const reaches only the functions that read it, here and in its importers", () => {
  const oldSrc = ["export const CASES = { a: { n: 0 } } as const;", "export type Name = keyof typeof CASES;", "export function get(n: Name) {", "  return CASES[n];", "}", "export function other() {", "  return 1;", "}"].join("\n");
  const newSrc = oldSrc.replace("n: 0", "n: 1");
  const hunk = [{ start: 1, end: 1, newStart: 1, newEnd: 1 }];
  const resolveFrom = (_from, spec) => (spec === "./m" ? "app/src/m.tsx" : undefined);
  const user = ["import { CASES as C } from \"./m\";", "export function show() {", "  return C.a.n;", "}"].join("\n");
  assert.deepEqual(analyze(oldSrc, newSrc, hunk, { importers: () => [{ path: "app/src/u.tsx", source: user }], resolveFrom }), [
    { type: "fn", range: [3, 5], why: "app/src/m.tsx:3-5 reads CASES, whose value changed" },
    { type: "fn", path: "app/src/u.tsx", range: [2, 4], why: "app/src/u.tsx:2-4 reads CASES from app/src/m.tsx, whose value changed" },
  ]);
  const loaders = (opts) => analyze(oldSrc, newSrc, hunk, { resolveFrom, ...opts }).map((e) => e.type);
  assert.deepEqual(loaders({ importers: () => null }), ["loaders"], "importers unknown (a glob, an alias)");
  assert.deepEqual(loaders({}), ["loaders"], "no importer scan");
  assert.deepEqual(loaders({ importers: () => [{ path: "app/src/u.tsx", source: 'import * as M from "./m";' }] }), ["loaders"], "a namespace import");
  assert.deepEqual(loaders({ importers: () => [{ path: "app/src/u.tsx", source: 'import { CASES } from "./m";\nconst X = { ...CASES };' }] }), ["loaders"], "read on load in the importer");
  // Not exported: no importer scan needed; a top-level read falls back.
  const local = ["const T = [1, 2];", "export const f = () => T.length;"].join("\n");
  assert.deepEqual(analyze(local, local.replace("1, 2", "1, 2, 3"), hunk), [{ type: "fn", range: [2, 2], why: "app/src/m.tsx:2-2 reads T, whose value changed" }]);
  assert.equal(analyze("const T = [1];\nexport { T };", "const T = [2];\nexport { T };", hunk)[0].type, "loaders");
  // A call in the value (i18n t(), a factory) runs on load: every loader, as before.
  assert.equal(analyze('const S = { a: t("a") };\nexport const f = () => S;', 'const S = { a: t("b") };\nexport const f = () => S;', hunk)[0].type, "loaders");
});

test("selectTests with effects: a reader in another file picks the tests that ran it there", () => {
  const map = {
    commit: "c0",
    files: ["app/src/m.tsx", "app/src/u.tsx"],
    tests: [
      { project: "chromium", file: "a.spec.ts", titlePath: ["ran show"], loaded: [0, 1], ran: [[1, [[2, 4]]]] },
      { project: "chromium", file: "a.spec.ts", titlePath: ["loaded only"], loaded: [0, 1], ran: [[0, [[6, 8]]]] },
    ],
  };
  const effect = (path) => ({ type: "fn", path, range: [2, 4], why: "reads" });
  const run = (effects) => [...selectTests({ map, changes: [{ path: "app/src/m.tsx", status: "M", hunks: [], effects }] }).tests].map((i) => map.tests[i].titlePath[0]);
  assert.deepEqual(run([effect("app/src/u.tsx")]), ["ran show"]);
  assert.deepEqual(run([effect("app/src/never-loaded.tsx")]), [], "a reader no test loaded");
});

// ---- TEST-OPT-1c-USE (review findings 5-14) ----

test("selectTests: a non-script app file the map never saw picks everything (CSS @import, fonts) [finding 5]", () => {
  assert.equal(pick([{ path: "app/src/design/tokens.css", status: "M", hunks: [{ start: 1, end: 1 }] }]), "ALL");
  assert.equal(pick([{ path: "app/src/fonts/inter.woff2", status: "M" }]), "ALL");
  assert.equal(pick([{ path: "app/src/design/theme.css", status: "D" }]), "ALL");
  assert.deepEqual(pick([{ path: "app/src/never-loaded.tsx", status: "M", hunks: [{ start: 1, end: 1 }], oldRanges: [] }]), [], "a script no test loaded");
});

test("tokensMatchOutside: a block comment opened and closed in separate trivia hunks hides code between them [finding 6]", () => {
  const oldSrc = ["export function f() {", "  a();", "  b();", "  c();", "}"].join("\n");
  const newSrc = ["export function f() {", "  a();", "  /*", "  b();", "  */", "  c();", "}"].join("\n");
  const hunks = [{ start: 2, end: 1, newStart: 3, newEnd: 3 }, { start: 3, end: 2, newStart: 5, newEnd: 5 }];
  const oldCode = codeLines(ts, "m.ts", oldSrc);
  const newCode = codeLines(ts, "m.ts", newSrc);
  assert.ok(hunks.every((h) => isTriviaHunk(h, oldCode, newCode)), "each hunk alone looks like a comment");
  assert.equal(tokensMatchOutside(ts, "m.ts", oldSrc, newSrc, []), false, "but b() no longer runs");
  // An ordinary edit, and a real comment-only edit, keep the tokens outside the kept hunks equal.
  const edit = ["export function f() {", "  a();", "  b(2);", "  c();", "}"].join("\n");
  assert.equal(tokensMatchOutside(ts, "m.ts", oldSrc, edit, [{ start: 3, end: 3, newStart: 3, newEnd: 3 }]), true);
  const note = ["export function f() {", "  a(); // why", "  b();", "  c();", "}"].join("\n");
  assert.equal(tokensMatchOutside(ts, "m.ts", oldSrc, note, []), true);
});

test("selectTests: a change marked module level picks every loader [finding 6]", () => {
  const change = { path: "app/src/a.tsx", status: "M", hunks: [], oldRanges: RANGES, moduleLevel: "a block comment hides code" };
  assert.deepEqual(pick([change]), ["loaded a only", "ran inner"]);
});

test("analyzeChange: a hunk inside a function on the old side that leaves it on the new side reaches the loaders [finding 7]", () => {
  const oldSrc = ["function f() {", "  a();", "  b();", "}"].join("\n");
  const newSrc = ["function f() {", "  a();", "}", "go();", "function g() {", "  b();", "}"].join("\n");
  const effects = analyze(oldSrc, newSrc, [{ start: 2, end: 1, newStart: 3, newEnd: 5 }]);
  assert.ok(effects.some((e) => e.type === "loaders"), JSON.stringify(effects));
});

test("analyzeChange: a function serialized with .toString() runs elsewhere, so a change in it reaches the loaders [finding 7]", () => {
  const src = (n) => ["export function worker() {", `  return ${n};`, "}", "export const SOURCE = `(${worker.toString()})()`;"].join("\n");
  const effects = analyze(src(1), src(2), [{ start: 2, end: 2, newStart: 2, newEnd: 2 }]);
  assert.deepEqual(effects.map((e) => e.type), ["loaders"], JSON.stringify(effects));
  const plain = ["export function worker() {", "  return 1;", "}"].join("\n");
  assert.deepEqual(analyze(plain, plain.replace("1", "2"), [{ start: 2, end: 2, newStart: 2, newEnd: 2 }]), [{ type: "fn", range: [1, 3] }], "no serialization");
});

test("resolveImport: relative paths, a .js specifier for a .ts file, the exact file first, styles and packages [finding 8]", () => {
  const files = new Set(["app/src/x.ts", "app/src/y.js", "app/src/y.ts", "app/src/d/index.tsx"]);
  const exists = (p) => files.has(p);
  assert.equal(resolveImport("app/src/a.ts", "./x", exists), "app/src/x.ts");
  assert.equal(resolveImport("app/src/a.ts", "./x.js", exists), "app/src/x.ts", "ESM-style .js names the .ts source");
  assert.equal(resolveImport("app/src/a.ts", "./y.js", exists), "app/src/y.js", "a real y.js wins over y.ts");
  assert.equal(resolveImport("app/src/a.ts", "./d", exists), "app/src/d/index.tsx");
  assert.equal(resolveImport("app/src/a.ts", "./s.css?inline", exists), "style");
  assert.equal(resolveImport("app/src/a.ts", "react", exists), undefined);
});

test("selectTests: a spec that reads app/src through node:fs is picked by any app source change [finding 9]", () => {
  const map = { commit: "c0", files: ["app/src/a.tsx"], tests: [
    { project: "chromium", file: "lazy-modules.spec.ts", titlePath: ["every screen is lazy"], loaded: [], ran: [] },
    { project: "chromium", file: "other.spec.ts", titlePath: ["other"], loaded: [], ran: [] },
  ] };
  const run = (changes) => [...selectTests({ map, changes, srcReaders: new Set(["app/e2e/lazy-modules.spec.ts"]) }).tests].map((i) => map.tests[i].titlePath[0]);
  assert.deepEqual(run([{ path: "app/src/features/new/Screen.tsx", status: "A" }]), ["every screen is lazy"]);
  assert.deepEqual(run([{ path: "app/src/a.tsx", status: "M", hunks: [], oldRanges: [] }]), ["every screen is lazy"]);
  assert.deepEqual(run([{ path: "docs/x.md", status: "M" }]), []);
  const helper = 'import { readdirSync } from "node:fs";\nconst SRC = fileURLToPath(new URL("../src/", import.meta.url));\n';
  assert.equal(readsAppSrc(helper), "content", "lazy-modules.ts lists ../src");
  const exists = 'import { existsSync } from "node:fs";\nexistsSync(fileURLToPath(new URL(`../src/features/${d}/gallery.tsx`, import.meta.url)));\n';
  assert.equal(readsAppSrc(exists), "presence", "gallery-helpers.ts checks files exist");
  assert.equal(readsAppSrc('import { writeFileSync } from "node:fs";\nwriteFileSync("out.json", "{}");\n'), null, "fs without app/src");
  assert.equal(readsAppSrc('const SRC = "../src/";\n'), null, "app/src without fs");
  const presence = (changes) => [...selectTests({ map, changes, srcPresence: new Set(["app/e2e/other.spec.ts"]) }).tests].map((i) => map.tests[i].titlePath[0]);
  assert.deepEqual(presence([{ path: "app/src/features/x/gallery.tsx", status: "A" }]), ["other"], "a new file");
  assert.deepEqual(presence([{ path: "app/src/features/x/gallery.tsx", status: "D" }]), ["other"], "a deleted file");
  assert.deepEqual(presence([{ path: "app/src/a.tsx", status: "M", hunks: [], oldRanges: [] }]), [], "an edit");
});

test("sourceFile and walkReport: shared helpers [finding 14]", () => {
  assert.equal(sourceFile(ts, "a.tsx", "const a = <b />;").languageVariant, ts.LanguageVariant.JSX);
  assert.equal(sourceFile(ts, "a.ts", "const a = 1;").languageVariant, ts.LanguageVariant.Standard);
  const report = { suites: [{ title: "x.spec.ts", file: "x.spec.ts", specs: [{ title: "t1", file: "x.spec.ts", tests: [{ projectName: "chromium", status: "expected" }] }],
    suites: [{ title: "group", file: "x.spec.ts", specs: [{ title: "t2", file: "x.spec.ts", tests: [{ projectName: "chromium", status: "unexpected" }] }] }] }] };
  const seen = [];
  walkReport(report, (key, test) => seen.push([key, test.status]));
  assert.deepEqual(seen, [["chromium|x.spec.ts|t1", "expected"], ["chromium|x.spec.ts|group›t2", "unexpected"]]);
});

test("every impact tool says it is shadow-only [finding 13]", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const tools = readdirSync(dir).filter((f) => !f.endsWith(".test.mjs")).map((f) => join(dir, f));
  tools.push(fileURLToPath(new URL("../../app/e2e/impact.ts", import.meta.url)));
  for (const file of tools) assert.match(readFileSync(file, "utf8").slice(0, 1500), /SHADOW-ONLY/, file);
});

// ---- TEST-OPT-1c-USE round 1 (master review) ----

test("reachableFrom + selectTests: anything global-setup reaches shapes every test [R1 MUST 1]", () => {
  const graph = e2eImports([
    ["app/e2e/global-setup.ts", 'import { GALLERY_PATH } from "./gallery-helpers";\nimport { lazyModuleUrls } from "./lazy-modules";\n'],
    ["app/e2e/gallery-helpers.ts", 'import { SECTION_IDS } from "../src/features/dev-gallery/section-ids";\n'],
    ["app/e2e/lazy-modules.ts", 'import { readdirSync } from "node:fs";\n'],
    ["app/e2e/other.spec.ts", 'import { x } from "./other-helper";\n'],
    ["app/e2e/other-helper.ts", ""],
  ]);
  const reach = reachableFrom(graph, "app/e2e/global-setup.ts");
  const all = (path) => selectTests({ map: MAP, changes: [{ path, status: "M" }], e2eGraph: graph, setupReach: reach }).all;
  assert.match(all("app/e2e/lazy-modules.ts") ?? "", /global setup/);
  assert.match(all("app/e2e/gallery-helpers.ts") ?? "", /global setup/);
  assert.match(all("app/src/features/dev-gallery/section-ids.ts") ?? "", /global setup/);
  assert.equal(all("app/e2e/other-helper.ts"), null, "a helper global-setup doesn't reach");
});

test("selectTests: a screenshot baseline picks the spec that owns it; an unknown folder picks everything [R1 MUST 2]", () => {
  const map = { commit: "c0", files: [], tests: [
    { project: "chromium", file: "gallery.visual.spec.ts", titlePath: ["shot"], loaded: [], ran: [] },
    { project: "chromium", file: "nav/a.spec.ts", titlePath: ["nav"], loaded: [], ran: [] },
    { project: "chromium", file: "other.spec.ts", titlePath: ["other"], loaded: [], ran: [] },
  ] };
  const run = (path, status = "M") => {
    const out = selectTests({ map, changes: [{ path, status }] });
    return out.all ? "ALL" : [...out.tests].map((i) => map.tests[i].titlePath[0]);
  };
  assert.deepEqual(run("app/e2e/__screenshots__/gallery.visual.spec.ts/home-light.png"), ["shot"]);
  assert.deepEqual(run("app/e2e/__screenshots__/gallery.visual.spec.ts/new.png", "A"), ["shot"]);
  // Round 2 S3: {testFileName} is the spec's base name, so a nested spec's baselines sit in a
  // folder named by its base name alone.
  assert.deepEqual(run("app/e2e/__screenshots__/a.spec.ts/x.png", "D"), ["nav"], "nav/a.spec.ts's baseline");
  assert.equal(run("app/e2e/__screenshots__/gone.spec.ts/x.png"), "ALL");
  const twin = { commit: "c0", files: [], tests: [...map.tests, { project: "chromium", file: "a.spec.ts", titlePath: ["root a"], loaded: [], ran: [] }] };
  assert.ok(selectTests({ map: twin, changes: [{ path: "app/e2e/__screenshots__/a.spec.ts/x.png", status: "M" }] }).all, "two specs share the base name: everything");
});

test("selectTests: an added file that can shadow an import target picks that target's loaders [R1 MUST 3]", () => {
  const map = { commit: "c0", files: ["app/src/foo/index.ts", "app/src/x.ts", "app/src/y.tsx"], tests: [
    { project: "chromium", file: "a.spec.ts", titlePath: ["foo"], loaded: [0], ran: [] },
    { project: "chromium", file: "a.spec.ts", titlePath: ["x"], loaded: [1], ran: [] },
    { project: "chromium", file: "a.spec.ts", titlePath: ["y"], loaded: [2], ran: [] },
  ] };
  const run = (path) => [...selectTests({ map, changes: [{ path, status: "A" }] }).tests].map((i) => map.tests[i].titlePath[0]).sort();
  assert.deepEqual(run("app/src/foo.ts"), ["foo"], "foo.ts now wins over foo/index.ts");
  assert.deepEqual(run("app/src/x.js"), ["x"], "x.js comes before x.ts in Vite's order");
  assert.deepEqual(run("app/src/y.ts"), ["y"], "y.ts comes before y.tsx");
  assert.deepEqual(run("app/src/z/index.ts"), [], "nothing to shadow");
});

test("resolveImport: Vite's extension order (.mjs .js .mts .ts .jsx .tsx .json) [R1 MUST 3]", () => {
  const has = (...files) => (p) => files.includes(p);
  assert.equal(resolveImport("app/src/a.ts", "./y", has("app/src/y.ts", "app/src/y.js")), "app/src/y.js");
  assert.equal(resolveImport("app/src/a.ts", "./y", has("app/src/y.js", "app/src/y.mjs")), "app/src/y.mjs");
  assert.equal(resolveImport("app/src/a.ts", "./y", has("app/src/y.tsx", "app/src/y.ts")), "app/src/y.ts");
  assert.equal(resolveImport("app/src/a.ts", "./y", has("app/src/y/index.tsx", "app/src/y.tsx")), "app/src/y.tsx");
});

test("exportedNames + analyzeChange: a changed export list is an effect of its own [R1 MUST 4]", () => {
  assert.deepEqual([...exportedNames(ts, "m.ts", "export function f() {}\nconst g = 1;\nexport { g as h };\nexport const k = 2;\nfunction q() {}\n")].sort(), ["f<-f", "h<-g", "k<-k"]);
  const effects = analyze("function f() {\n  return 1;\n}\n", "export function f() {\n  return 1;\n}\n", [{ start: 1, end: 1, newStart: 1, newEnd: 1 }]);
  assert.ok(effects.some((e) => e.type === "exports"), JSON.stringify(effects));
  const list = analyze("const x = 1;\nexport { x };\n", "const x = 1;\nexport { x, x as y };\n", [{ start: 2, end: 2, newStart: 2, newEnd: 2 }]);
  assert.ok(list.some((e) => e.type === "exports"), JSON.stringify(list));
  assert.deepEqual(analyze("export function f() {\n  return 1;\n}\n", "export function f() {\n  return 2;\n}\n", [{ start: 2, end: 2, newStart: 2, newEnd: 2 }]), [{ type: "fn", range: [1, 3] }], "same exports");
});

test("selectTests: an exports effect in a glob-loaded module picks the glob module's loaders [R1 MUST 4]", () => {
  const change = { path: "app/src/a.tsx", status: "M", hunks: [], oldRanges: [], effects: [{ type: "exports", removed: false, why: "exports changed" }], globOwners: ["app/src/c.tsx"] };
  assert.deepEqual(pick([change]), ["css and globs", "loaded a only", "ran all of c", "ran inner"]);
});

test("serializedNames + analyzeChange: any change in a file that serializes a function reaches its loaders [R1 MUST 5]", () => {
  assert.deepEqual([...serializedNames("const a = `(${worker})()`; String(other); third.toString(); `${not_fn}`;")].sort(), ["not_fn", "other", "third", "worker"]);
  const fn = (sig, use) => ["export function worker(" + sig + ") {", "  return 1;", "}", use].join("\n");
  const sigEdit = (use) => analyze(fn("a = 1", use), fn("a = 2", use), [{ start: 1, end: 1, newStart: 1, newEnd: 1 }]);
  for (const use of ["export const S = `(${worker.toString()})()`;", "export const S = String(worker);", "export const S = `(${worker})()`;"]) {
    assert.deepEqual(sigEdit(use).map((e) => e.type), ["loaders"], use);
  }
  const onlyNew = analyze(fn("a = 1", ""), fn("a = 2", "export const S = String(worker);"), [{ start: 1, end: 1, newStart: 1, newEnd: 1 }, { start: 4, end: 4, newStart: 4, newEnd: 4 }]);
  // The new side also exports S: round 2 S1 keeps that exports effect next to the loaders.
  assert.deepEqual(onlyNew.map((e) => e.type).sort(), ["exports", "loaders"], JSON.stringify(onlyNew));
  const crossModule = analyzeChange({ ts, path: "app/src/m.tsx", oldSource: fn("a = 1", ""), newSource: fn("a = 2", ""), hunks: [{ start: 1, end: 1, newStart: 1, newEnd: 1 }], resolve: () => undefined, serialized: new Set(["worker"]) });
  assert.deepEqual(crossModule.map((e) => e.type), ["loaders"], "serialized in another module");
});

test("readsAppSrc: join(..., \"src\") and require(\"fs\") count [R1 SHOULD]", () => {
  assert.equal(readsAppSrc('const fs = require("node:fs");\nfs.readFileSync(join(root, "src", "x.ts"));\n'), "content");
  assert.equal(readsAppSrc('import { readdirSync } from "node:fs";\nreaddirSync(join(APP, "src"));\n'), "content");
});

test("selectTests: a stylesheet another stylesheet @imports picks everything, even when it is in the map [R1 SHOULD]", () => {
  const change = { path: "app/src/b.css", status: "M", hunks: [{ start: 1, end: 1 }] };
  assert.equal(pick([change], { cssImported: new Set(["app/src/b.css"]) }), "ALL");
  assert.deepEqual(pick([change]), ["css and globs", "loaded a only"], "not @import-ed: its loaders");
});

test("selectTests: an @import-ed stylesheet missing from the map gives the @import reason (lib.mjs order nit)", () => {
  // The reason must name the cause the pick acts on: the stylesheet loads through another one's
  // @import, which the "not in the map" text only guesses at.
  const out = selectTests({ map: MAP, changes: [{ path: "app/src/new.css", status: "M", hunks: [{ start: 1, end: 1 }] }], cssImported: new Set(["app/src/new.css"]) });
  assert.equal(out.all, "app/src/new.css is @import-ed by another stylesheet");
  const plain = selectTests({ map: MAP, changes: [{ path: "app/src/new.css", status: "M", hunks: [{ start: 1, end: 1 }] }] });
  assert.match(plain.all, /^app\/src\/new\.css is not in the map/);
});

// ---- TEST-OPT-1c-USE round 2 ----

test("exportedNames: rebinding and named-to-default change the export list [R2 M1, M2]", () => {
  const ex = (src) => [...exportedNames(ts, "m.ts", src)].sort();
  assert.notDeepEqual(ex("const a = 1, b = 2;\nexport { a as X };\n"), ex("const a = 1, b = 2;\nexport { b as X };\n"), "X now names b");
  assert.notDeepEqual(ex("const a = 1, b = 2;\nexport { a as default };\n"), ex("const a = 1, b = 2;\nexport { b as default };\n"), "default now names b");
  assert.notDeepEqual(ex("export function f() {}\n"), ex("export default function f() {}\n"), "named to default");
  const effects = analyze("export function f() {\n  return 1;\n}\n", "export default function f() {\n  return 1;\n}\n", [{ start: 1, end: 1, newStart: 1, newEnd: 1 }]);
  assert.ok(effects.some((e) => e.type === "exports"), JSON.stringify(effects));
});

test("analyzeChange: a serializing file keeps its exports effect [R2 S1]", () => {
  const src = (n, ex) => [`${ex}function worker() {`, `  return ${n};`, "}", "export const S = String(worker);"].join("\n");
  const types = analyze(src(1, ""), src(2, "export "), [{ start: 1, end: 2, newStart: 1, newEnd: 2 }]).map((e) => e.type).sort();
  assert.deepEqual(types, ["exports", "loaders"]);
});

test("analyzeChange: a default export serialized in another module is matched [R2 M3]", () => {
  const src = (n) => ["export default function run() {", `  return ${n};`, "}"].join("\n");
  const effects = analyzeChange({ ts, path: "app/src/m.tsx", oldSource: src(1), newSource: src(2), hunks: [{ start: 2, end: 2, newStart: 2, newEnd: 2 }], resolve: () => undefined, serialized: new Set(["default"]) });
  assert.deepEqual(effects.map((e) => e.type), ["loaders"]);
});

test("serializedUses: aliases map back to the exported name; default imports count; only function names [R2 M3, nit]", () => {
  const uses = serializedUses('import { worker as w } from "./a";\nimport run from "./b";\nimport { plain } from "./c";\nconst s = `(${w})()` + String(run) + `${i}` + plain.toString();\n', new Set(["worker", "plain", "default", "run"]));
  assert.deepEqual([...uses].sort(), ["default", "plain", "worker"]);
});

test("selectTests: a deleted file a glob matches picks the glob module's loaders [R2 S2]", () => {
  const globs = [{ module: "app/src/c.tsx", regexps: [/^app\/src\/sections\/.*\.tsx$/] }];
  assert.deepEqual(pick([{ path: "app/src/sections/old.tsx", status: "D" }], { globs }), ["css and globs", "ran all of c"]);
});

test("readsAppSrc: getAttribute(\"src\") is not a path [R2 nit]", () => {
  assert.equal(readsAppSrc('import { readFileSync } from "node:fs";\nconst u = el.getAttribute("src");\nreadFileSync("out.json");\n'), null);
  assert.equal(readsAppSrc('import { readFileSync } from "node:fs";\nreadFileSync(join(root, "src", "a.ts"));\n'), "content");
});

// ---- TEST-OPT-1c-SETUP ----

test("selectTests: what the e2e global setup loaded or ran adds the setup smoke test to the pick [1c-SETUP (a')]", () => {
  // Global setup runs before every Playwright run with at least one test, and hands the tests no
  // state (no storageState, files, env; its own browser), so a non-empty pick that includes the
  // smoke test catches a change that breaks it (master's option (a'), 2026-12-03).
  const map = { commit: "c0", files: ["app/src/a.tsx", "app/src/s.tsx", "app/src/s.css"], setup: { loaded: ["app/src/s.tsx", "app/src/s.css"], ran: [["app/src/s.tsx", [[5, 8]]]] }, tests: [
    { project: "chromium", file: "a.spec.ts", titlePath: ["a"], loaded: [0], ran: [[0, [[1, 3]]]] },
    { project: "chromium", file: "b.spec.ts", titlePath: ["s"], loaded: [1], ran: [[1, [[20, 25]]]] },
  ] };
  const run = (change) => {
    const out = selectTests({ map, changes: [change] });
    return { all: out.all, tests: [...out.tests], smoke: out.setupSmoke ?? null };
  };
  const topLevel = run({ path: "app/src/s.tsx", status: "M", hunks: [{ start: 2, end: 2 }], oldRanges: [[5, 8], [20, 25]] });
  assert.equal(topLevel.all, null);
  assert.deepEqual(topLevel.tests, [1], "its loaders");
  assert.match(topLevel.smoke ?? "", /global setup/, "plus the smoke test");
  const setupFn = run({ path: "app/src/s.tsx", status: "M", hunks: [], oldRanges: [], effects: [{ type: "fn", range: [5, 8] }] });
  assert.deepEqual([setupFn.all, setupFn.tests], [null, []], "no test ran that function");
  assert.match(setupFn.smoke ?? "", /global setup/, "a function setup ran: the smoke test");
  assert.match(run({ path: "app/src/s.tsx", status: "D" }).smoke ?? "", /global setup/, "deleted");
  assert.match(run({ path: "app/src/s.css", status: "M", hunks: [{ start: 1, end: 1 }] }).smoke ?? "", /global setup/, "a stylesheet setup loaded");
  const plainFn = run({ path: "app/src/s.tsx", status: "M", hunks: [], oldRanges: [], effects: [{ type: "fn", range: [20, 25] }] });
  assert.deepEqual([plainFn.all, plainFn.tests, plainFn.smoke], [null, [1], null], "a function setup never ran: no smoke test");
  assert.equal(selectTests({ map: { ...map, setup: undefined }, changes: [{ path: "app/src/s.tsx", status: "D" }] }).setupSmoke ?? null, null, "a map without setup data");
});

test("needsSetupCheck and setupCheckTest: an app source change that picks nothing still runs one smoke test [1c-SETUP (b)]", () => {
  // Round 2 S1: decided on the final pick (after dropping tests that no longer exist).
  assert.equal(needsSetupCheck([{ path: "app/src/x.ts", status: "M" }], 0), true);
  assert.equal(needsSetupCheck([{ path: "app/src/x.css", status: "M" }], 0), false, "a stylesheet runs no setup code");
  assert.equal(needsSetupCheck([{ path: "docs/x.md", status: "M" }], 0), false);
  assert.equal(needsSetupCheck([{ path: "app/src/x.ts", status: "A" }], 1), false, "something was picked");
  const map = { tests: [
    { project: "chromium", file: "slow.spec.ts", titlePath: ["s"] },
    { project: "chromium", file: "fast.spec.ts", titlePath: ["f", "one"] },
  ] };
  assert.equal(setupCheckTest(map, { "slow.spec.ts": 30, "fast.spec.ts": 2 }), "chromium|fast.spec.ts|f›one");
  assert.equal(setupCheckTest(map, {}), "chromium|fast.spec.ts|f›one", "no weights: the first key in sorted order (round 2 nit)");
  // Round 1 SHOULD 2: with the current test list, the smoke test is one that exists now.
  assert.equal(setupCheckTest(map, { "fast.spec.ts": 2, "new.spec.ts": 1 }, ["chromium|new.spec.ts|n", "chromium|slow.spec.ts|s"]), "chromium|new.spec.ts|n");
  // Round 2 nits: never a whole-file "|*" key; deterministic without weights (sorted, not list order).
  assert.equal(setupCheckTest(map, { "star.spec.ts": 0 }, ["chromium|star.spec.ts|*", "chromium|b.spec.ts|t"]), "chromium|b.spec.ts|t");
  assert.equal(setupCheckTest(map, {}, ["chromium|z.spec.ts|t", "chromium|a.spec.ts|t"]), "chromium|a.spec.ts|t");
});
