/**
 * Job ids come from the core's registry (`jobs_new_id`, through `newJobId` in `api.ts`), never
 * from the UI (JOBID-UI). Fails when non-test code passes a made-up id to a job command, makes a
 * job id from a number, clock or random source, or declares a second id helper.
 *
 * The job commands and the position of their `jobId` parameter are read from the generated
 * bindings, so a new job command is covered without editing this file.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

const SRC = join(import.meta.dirname, "../..");
const SKIP =
  /(\.test\.tsx?$|\.d\.ts$|[\\/]ipc[\\/]bindings\.ts$|[\\/]ipc[\\/]mock[\\/]|[\\/]test[\\/])/;
/** The one file allowed to declare the id helper. */
const HELPER_HOME = join("features", "maintenance", "api.ts");

/** Every command in `bindings.ts` that takes a `jobId`, with that parameter's index. */
export function jobCommands(bindings: string): Map<string, number> {
  const sf = ts.createSourceFile("bindings.ts", bindings, ts.ScriptTarget.Latest, true);
  const out = new Map<string, number>();
  const visit = (n: ts.Node) => {
    if (
      ts.isVariableDeclaration(n) &&
      n.name.getText(sf) === "commands" &&
      n.initializer &&
      ts.isObjectLiteralExpression(n.initializer)
    ) {
      for (const p of n.initializer.properties) {
        if (!ts.isPropertyAssignment(p) || !ts.isArrowFunction(p.initializer)) continue;
        const i = p.initializer.parameters.findIndex((q) => q.name.getText(sf) === "jobId");
        if (i >= 0) out.set(p.name.getText(sf), i);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

const JOB_NAME = /(jobid|job_id)$|^nextjob/i;
/** The id helper's name; declared anywhere but `HELPER_HOME` it is a second helper. */
const HELPER_NAME = /^(new|next)JobId$/;
const MADE_CALLS = new Set(["Math.random", "Date.now", "performance.now"]);

/** A number made on this side: a literal, a clock or random value, or arithmetic over them. */
function made(n: ts.Expression, sf: ts.SourceFile): boolean {
  if (ts.isNumericLiteral(n)) return true;
  if (ts.isParenthesizedExpression(n)) return made(n.expression, sf);
  if (ts.isPrefixUnaryExpression(n)) return made(n.operand, sf);
  if (ts.isBinaryExpression(n)) return made(n.left, sf) || made(n.right, sf);
  if (ts.isCallExpression(n)) {
    const callee = n.expression.getText(sf);
    return (
      MADE_CALLS.has(callee) || (callee.startsWith("Math.") && n.arguments.some((a) => made(a, sf)))
    );
  }
  return false;
}

/** An argument computed in place instead of an issued id held in a variable or property. */
const computed = (n: ts.Expression) =>
  ts.isNumericLiteral(n) ||
  ts.isPrefixUnaryExpression(n) ||
  ts.isPostfixUnaryExpression(n) ||
  ts.isBinaryExpression(n) ||
  ts.isCallExpression(n);

const nameOf = (n: ts.Node, sf: ts.SourceFile) =>
  ts.isPropertyAccessExpression(n) ? n.name.getText(sf) : n.getText(sf);

/** The problems in one file, as `path:line: what`. */
export function findJobIdProblems(
  source: string,
  path: string,
  commands: ReadonlyMap<string, number>,
): string[] {
  const sf = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const at = (n: ts.Node, what: string) => {
    const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
    out.push(`${path}:${String(line)}: ${what}`);
  };
  const visit = (n: ts.Node) => {
    // (a) a job command given a computed id.
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const name = n.expression.name.getText(sf);
      const i = commands.get(name);
      const arg = i === undefined ? undefined : n.arguments[i];
      if (arg && computed(arg)) at(arg, `${name} gets a computed job id: ${arg.getText(sf)}`);
    }
    // (b) a job-id-like variable or property made on this side, or counted up.
    if (
      (ts.isVariableDeclaration(n) || ts.isPropertyAssignment(n)) &&
      JOB_NAME.test(n.name.getText(sf)) &&
      n.initializer &&
      made(n.initializer, sf)
    ) {
      at(n, `${n.name.getText(sf)} is made locally: ${n.initializer.getText(sf)}`);
    }
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      n.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
      JOB_NAME.test(nameOf(n.left, sf)) &&
      (n.operatorToken.kind !== ts.SyntaxKind.EqualsToken || made(n.right, sf))
    ) {
      at(n, `${nameOf(n.left, sf)} is made locally: ${n.getText(sf)}`);
    }
    if (
      (ts.isPostfixUnaryExpression(n) || ts.isPrefixUnaryExpression(n)) &&
      (n.operator === ts.SyntaxKind.PlusPlusToken ||
        n.operator === ts.SyntaxKind.MinusMinusToken) &&
      JOB_NAME.test(nameOf(n.operand, sf))
    ) {
      at(n, `${nameOf(n.operand, sf)} is counted locally`);
    }
    // (c) a second id helper.
    if (
      (ts.isFunctionDeclaration(n) || ts.isVariableDeclaration(n)) &&
      n.name &&
      HELPER_NAME.test(n.name.getText(sf)) &&
      path !== HELPER_HOME
    ) {
      at(n, `${n.name.getText(sf)} declared outside ${HELPER_HOME}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** A rule's name pattern as a search anywhere in the text (its anchors dropped). */
const anywhere = (pattern: RegExp) =>
  new RegExp(pattern.source.replace(/[$^]/g, ""), pattern.flags);
const NAME_WORDS = [anywhere(JOB_NAME), anywhere(HELPER_NAME)];

/**
 * Whether `source` can hold a problem at all: every rule needs a job command's name (a) or a
 * name its patterns match (b, c) in the text. The tree scan parses only these files
 * (FLAKE-UNDER-LOAD: parsing all of them took 9 s on a quarter of a core). The words come from the
 * rules' own patterns and the command list, so a new rule pattern or job command is searched too.
 */
export function mayHaveJobIdProblems(
  source: string,
  commands: ReadonlyMap<string, number>,
): boolean {
  if (NAME_WORDS.some((words) => words.test(source))) return true;
  for (const name of commands.keys()) if (source.includes(name)) return true;
  return false;
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.tsx?$/.test(p) && !SKIP.test(p) ? [p] : [];
  });
}

const COMMANDS = jobCommands(readFileSync(join(SRC, "ipc", "bindings.ts"), "utf8"));
const check = (source: string, path = "x.ts") => findJobIdProblems(source, path, COMMANDS);

describe("job ids come from the core", () => {
  it("reads every job command from the bindings", () => {
    expect([...COMMANDS.keys()].sort()).toEqual([
      "exportApkg",
      "exportColpkg",
      "exportNoteCsv",
      "importApkg",
      "importColpkg",
      "importCsv",
      "jobsCancel",
      "maintenanceCheckDatabase",
      "mediaCheck",
      "notesGenerateLatex",
      "schedulerFsrsComputeParams",
      "schedulerFsrsEvaluate",
      "schedulerFsrsRecompute",
      "schedulerFsrsReschedule",
      "schedulerFsrsSimulate",
      "syncCollection",
      "syncFull",
      "syncMedia",
    ]);
    expect(COMMANDS.get("schedulerFsrsSimulate")).toBe(1);
    expect(COMMANDS.get("exportColpkg")).toBe(3);
  });

  it("flags a literal, arithmetic or called id passed to a job command", () => {
    expect(check("api.schedulerFsrsSimulate(req, 0);")).toHaveLength(1);
    expect(check("commands.mediaCheck(base + 1);")).toHaveLength(1);
    expect(check("api.importColpkg(path, profile, newJobId());")).toHaveLength(1);
    expect(check("api.syncMedia(Date.now());")).toHaveLength(1);
    expect(check("api.jobsCancel(-1);")).toHaveLength(1);
  });

  it("accepts an issued id held in a variable or property", () => {
    expect(check("const id = await newJobId(api); api.mediaCheck(id.data);")).toEqual([]);
    expect(check("api.exportApkg(path, opts, jobId); api.jobsCancel(run.id);")).toEqual([]);
    expect(check("api.exportNoteCsv(path, opts, null);")).toEqual([]);
    // Not a job command, so its numbers are none of our business.
    expect(check("api.decksGet(0);")).toEqual([]);
  });

  it("flags a job id made from a number, clock or random value, or counted up", () => {
    expect(check("let nextJob = 1_000;")).toHaveLength(1);
    expect(check("const jobId = Math.floor(Math.random() * 1e9);")).toHaveLength(1);
    expect(check("const o = { jobId: Date.now() % 100000 };")).toHaveLength(1);
    expect(check("this.jobId = performance.now();")).toHaveLength(1);
    expect(check("nextJobId++;")).toHaveLength(1);
    expect(check("state.currentJobId += 1;")).toHaveLength(1);
    expect(check("const jobId = issued.data; job.jobId = jobId;")).toEqual([]);
  });

  it("flags a second id helper outside maintenance/api.ts", () => {
    expect(check("export function newJobId() { return 1; }", "features/sync/api.ts")).toHaveLength(
      1,
    );
    expect(check("const nextJobId = () => 7;", "features/x.ts")).toHaveLength(1);
    expect(check("export async function newJobId(api) {}", HELPER_HOME)).toEqual([]);
    expect(check('export { newJobId } from "../maintenance/api";')).toEqual([]);
  });

  // Every snippet the rules above flag. The tree scan only parses files the text filter lets
  // through (FLAKE-UNDER-LOAD: parsing every file took 9 s on a quarter of a core, past the 15 s
  // limit at the gate's load), so the filter must let each of these through.
  const FLAGGED: readonly (readonly [string, string])[] = [
    ["api.schedulerFsrsSimulate(req, 0);", "x.ts"],
    ["commands.mediaCheck(base + 1);", "x.ts"],
    ["api.importColpkg(path, profile, newJobId());", "x.ts"],
    ["api.syncMedia(Date.now());", "x.ts"],
    ["api.jobsCancel(-1);", "x.ts"],
    ["let nextJob = 1_000;", "x.ts"],
    ["const jobId = Math.floor(Math.random() * 1e9);", "x.ts"],
    ["const o = { jobId: Date.now() % 100000 };", "x.ts"],
    ["this.jobId = performance.now();", "x.ts"],
    ["nextJobId++;", "x.ts"],
    ["state.currentJobId += 1;", "x.ts"],
    ["export function newJobId() { return 1; }", "features/sync/api.ts"],
    ["const nextJobId = () => 7;", "features/x.ts"],
    // Each job command, given a literal id at its own position.
    ...[...COMMANDS].map(
      ([name, at]) =>
        [`api.${name}(${[...Array<string>(at).fill("a"), "0"].join(", ")});`, "x.ts"] as const,
    ),
  ];

  it("the scan's text filter lets through every snippet the rules flag", () => {
    for (const [source, path] of FLAGGED) {
      expect(check(source, path), source).not.toEqual([]);
      expect(mayHaveJobIdProblems(source, COMMANDS), source).toBe(true);
    }
  });

  it("the scan's text filter passes over a file with no job words", () => {
    expect(mayHaveJobIdProblems("const n = Math.random() * 10; api.decksGet(0);", COMMANDS)).toBe(
      false,
    );
  });

  it("no source file makes up a job id", () => {
    const problems = files(SRC).flatMap((p) => {
      const source = readFileSync(p, "utf8");
      return mayHaveJobIdProblems(source, COMMANDS)
        ? findJobIdProblems(source, relative(SRC, p), COMMANDS)
        : [];
    });
    // One id is fixed by the shell and never issued: the FSRS update that saving its switch starts
    // (A-HOOK-FSRS). `settings/fsrs-update.test.tsx` holds it to the shell's own constant.
    const fixed = `${join("features", "options", "useFsrsRecompute.ts")}: FSRS_RECOMPUTE_JOB_ID is made locally: 0xffff_fffe`;
    expect(problems.map((p) => p.replace(/:\d+:/, ":"))).toEqual([fixed]);
  });
});
