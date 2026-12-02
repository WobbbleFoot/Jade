// Test-impact selection for the Playwright suite (TEST-OPT B; owner A-TEST-OPT 3). Pure logic, no
// git or file system: build-map.mjs and select.mjs do the I/O; select.test.mjs tests this file.
//
// The map (built from app/e2e/impact.ts records at one commit) says, per test, which app files its
// pages loaded and which source lines of their functions ran. A change picks:
//  - every test, for anything that shapes the whole run (manifests, Vite/Playwright config, the
//    HTML entry, public assets, the e2e global setup and recorder) or any app/ path not known;
//  - every test of a spec file that changed, or that imports (in Node) a changed file;
//  - for a change inside one function's body: the tests that ran a function overlapping it;
//  - for any other change to a module (top level, imports, CSS, JSON, a deleted file): the tests
//    whose pages loaded it;
//  - for a new file that an import.meta.glob picks up: the tests that loaded the glob's module;
//  - every current test the map has no record of.
// Everything else (Rust, docs, unit tests, type declarations, lint config) picks nothing.

/** App paths that shape every test: any change runs all of them. */
const ALL_PATTERNS = [
  /^app\/package\.json$/,
  /^app\/pnpm-lock\.yaml$/,
  /^app\/pnpm-workspace\.yaml$/,
  /^app\/\.npmrc$/,
  /^app\/vite\.config\.[cm]?[jt]s$/,
  /^app\/playwright\.config\.[cm]?[jt]s$/,
  /^app\/tsconfig[^/]*\.json$/,
  /^app\/index\.html$/,
  /^app\/public\//,
  /^\.nvmrc$/,
];

/** App paths that cannot change a browser test (mock IPC; lint, unit-test and docs files). */
const NONE_PATTERNS = [
  /^app\/src-tauri\//,
  /^app\/eslint\.config\.[cm]?[jt]s$/,
  /^app\/eslint-rules\//,
  /^app\/vitest\.config\.[cm]?[jt]s$/,
  /^app\/\.prettier/,
  /^app\/[^/]*\.md$/,
  /^app\/src\/.*\.test\.[cm]?[jt]sx?$/,
  /^app\/src\/.*\.d\.ts$/,
  /^app\/src\/test\//,
  /^app\/e2e\/__screenshots__\//,
];

export const SCRIPT_RE = /\.[cm]?[jt]sx?$/;

/** "all" | "none" | "src" | "e2e" for a repo-relative path. */
export function classifyPath(path) {
  if (ALL_PATTERNS.some((re) => re.test(path))) return "all";
  if (NONE_PATTERNS.some((re) => re.test(path))) return "none";
  if (path.startsWith("app/e2e/")) return "e2e";
  if (path.startsWith("app/src/")) return "src";
  if (path.startsWith("app/")) return "all"; // unknown app file: fail closed
  return "none";
}

/**
 * Line spans of a unified diff with -U0: [{ start, end, newStart, newEnd }], old side then new
 * side (end < start: nothing on that side, an insertion or deletion after `start`).
 */
export function parseHunks(diffText) {
  const hunks = [];
  for (const m of diffText.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    const start = Number(m[1]);
    const count = m[2] === undefined ? 1 : Number(m[2]);
    const newStart = Number(m[3]);
    const newCount = m[4] === undefined ? 1 : Number(m[4]);
    hunks.push({ start, end: start + count - 1, newStart, newEnd: newStart + newCount - 1 });
  }
  return hunks;
}

/**
 * Lines (1-based) that hold part of a real token of a TS/JS source; comments and blank lines are
 * not in it. Tokens come from the parsed tree, so template strings and JSX text count as code.
 */
export function codeLines(ts, fileName, source) {
  const kind = /\.[cm]?tsx$|\.jsx$/.test(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const lines = new Set();
  const visit = (node) => {
    // JSDoc comments come back as child nodes of what they document: they are comments.
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    const children = node.getChildren(sf);
    if (children.length === 0) {
      if (node.kind === ts.SyntaxKind.EndOfFileToken) return;
      const first = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      const last = sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
      for (let l = first; l <= last; l++) lines.add(l);
      return;
    }
    for (const child of children) visit(child);
  };
  visit(sf);
  return lines;
}

/** True when neither side of a hunk touches a code line: only comments or blank lines changed. */
export function isTriviaHunk(hunk, oldCode, newCode) {
  for (let l = hunk.start; l <= hunk.end; l++) if (oldCode.has(l)) return false;
  for (let l = hunk.newStart; l <= hunk.newEnd; l++) if (newCode.has(l)) return false;
  return true;
}

/** [start, end] lines (1-based) of every function-like node in a TS/JS source. */
export function functionRanges(ts, fileName, source) {
  const kind = /\.[cm]?tsx$|\.jsx$/.test(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const fnKinds = new Set([
    ts.SyntaxKind.FunctionDeclaration,
    ts.SyntaxKind.FunctionExpression,
    ts.SyntaxKind.ArrowFunction,
    ts.SyntaxKind.MethodDeclaration,
    ts.SyntaxKind.Constructor,
    ts.SyntaxKind.GetAccessor,
    ts.SyntaxKind.SetAccessor,
  ]);
  const ranges = [];
  const visit = (node) => {
    if (fnKinds.has(node.kind) && node.body) {
      const start = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      const end = sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
      ranges.push([start, end]);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return ranges;
}

/**
 * The innermost function whose body strictly contains a hunk (the function's first and last line
 * untouched), or undefined when any part of the hunk is outside every function body.
 */
export function enclosingFunction(ranges, hunk) {
  let best;
  for (const [start, end] of ranges) {
    const inside =
      hunk.end < hunk.start
        ? start <= hunk.start && hunk.start < end // insertion between lines start..end
        : start < hunk.start && hunk.end < end;
    if (inside && (!best || end - start < best[1] - best[0])) best = [start, end];
  }
  return best;
}

const overlaps = (a, b) => a[0] <= b[1] && b[0] <= a[1];

/** Converts an import.meta.glob pattern (relative to `dir`) to a RegExp over repo paths. */
export function globToRegExp(dir, pattern) {
  const joined = normalizePath(`${dir}/${pattern}`);
  let re = "";
  for (let i = 0; i < joined.length; i++) {
    const ch = joined[i];
    if (ch === "*" && joined[i + 1] === "*") {
      re += ".*";
      i++;
      if (joined[i + 1] === "/") i++;
    } else if (ch === "*") re += "[^/]*";
    else if (ch === "?") re += "[^/]";
    else if (ch === "{") {
      const close = joined.indexOf("}", i);
      const alts = joined.slice(i + 1, close).split(",").map(escapeRe);
      re += `(?:${alts.join("|")})`;
      i = close;
    } else re += escapeRe(ch);
  }
  return new RegExp(`^${re}$`);
}

const escapeRe = (s) => s.replace(/[.+^${}()|[\]\\/]/g, "\\$&");

export function normalizePath(path) {
  const out = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

/** Literal glob patterns in a module: [{ patterns: string[] }] (non-literal globs match "**"). */
export function globPatterns(source) {
  const found = [];
  for (const m of source.matchAll(/import\.meta\.glob(?:<[^>]*>)?\(\s*(\[[^\]]*\]|["'`][^"'`]*["'`]|[^,)]*)/g)) {
    const arg = m[1].trim();
    const literals = [...arg.matchAll(/["'`]([^"'`]*)["'`]/g)].map((x) => x[1]);
    found.push(literals.length > 0 && !/\$\{/.test(arg) ? literals.filter((p) => !p.startsWith("!")) : ["**"]);
  }
  return found;
}

/** Spec and helper imports in the e2e folder: file -> resolved repo paths it imports. */
export function e2eImports(files) {
  const graph = new Map();
  for (const [path, source] of files) {
    const dir = path.slice(0, path.lastIndexOf("/"));
    const deps = [];
    for (const m of source.matchAll(/(?:import|export)\s[^"'`]*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
      const spec = m[1] ?? m[2];
      if (!spec.startsWith(".")) continue;
      deps.push(normalizePath(`${dir}/${spec}`));
    }
    graph.set(path, deps);
  }
  return graph;
}

/** Does `dep` (an import specifier without extension) name `path`? */
const importNames = (dep, path) =>
  path === dep || path.replace(SCRIPT_RE, "") === dep || path === `${dep}/index.ts` || path === `${dep}/index.tsx`;

const unwrap = (ts, e) => {
  while (e && (ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isParenthesizedExpression(e) || ts.isTypeAssertionExpression(e))) e = e.expression;
  return e;
};

/**
 * What a top-level statement can do at run time: "type" (erased: types, interfaces, type-only
 * imports and exports, declare), "import" (loads a module: value imports, re-exports with from),
 * "export" (export { a, b } of local names), "fn" (a function declaration, or consts that are all
 * arrow or function expressions: only a call runs it), or "module" (anything else runs on load).
 */
export function statementKind(ts, stmt) {
  const declare = ts.getModifiers?.(stmt)?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword);
  if (declare || ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt)) return "type";
  if (ts.isImportDeclaration(stmt)) {
    const clause = stmt.importClause;
    if (clause?.isTypeOnly) return "type";
    const named = clause?.namedBindings;
    if (clause && !clause.name && named && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly)) return "type";
    return "import";
  }
  if (ts.isExportDeclaration(stmt)) return stmt.isTypeOnly ? "type" : stmt.moduleSpecifier ? "import" : "export";
  if (ts.isFunctionDeclaration(stmt)) return stmt.body ? "fn" : "type";
  if (ts.isVariableStatement(stmt)) {
    const decls = stmt.declarationList.declarations;
    const fnLike = (d) => {
      const init = unwrap(ts, d.initializer);
      return init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init));
    };
    if (decls.length > 0 && decls.every(fnLike)) return "fn";
  }
  if (ts.isEmptyStatement(stmt)) return "type";
  return "module";
}

/** Module specifiers a source loads at run time: { spec -> sideEffectOnly } (type-only ones left out). */
export function valueImports(ts, fileName, source) {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, /x$/.test(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = new Map();
  for (const stmt of sf.statements) {
    if (statementKind(ts, stmt) !== "import") continue;
    const spec = stmt.moduleSpecifier?.text;
    if (spec) out.set(spec, ts.isImportDeclaration(stmt) && !stmt.importClause);
  }
  return out;
}

/**
 * Effects of one changed script on the tests (TEST-OPT B refinement): only code that runs counts.
 * A hunk inside a function body, or on a top-level function's own lines (its signature included),
 * reaches only the tests that ran that function. Type-only code, newly added functions and local
 * export lists change nothing at run time. Real top-level code ("module") reaches every test that
 * loaded the file. Value imports are compared for the whole file: a module newly imported reaches
 * the loaders that did not load it yet; a stylesheet, a side-effect import, or a module that loses
 * its last importer reaches every loader.
 * `resolve(spec)` -> repo path, "style", or undefined (a package); `stillImported(path)` -> bool.
 * Returns [{ type: "fn", range } | { type: "loaders", why } | { type: "loadersWithout", module }].
 */
export function analyzeChange({ ts, path, oldSource, newSource, hunks, resolve, stillImported }) {
  const kindOf = /\.[cm]?tsx$|\.jsx$/.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const parse = (src) => ts.createSourceFile(path, src, ts.ScriptTarget.Latest, true, kindOf);
  const oldSf = parse(oldSource);
  const newSf = parse(newSource);
  const lines = (sf, node) => [sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1];
  const oldRanges = functionRanges(ts, path, oldSource);
  const effects = [];
  for (const hunk of hunks) {
    const fn = enclosingFunction(oldRanges, hunk);
    if (fn) {
      effects.push({ type: "fn", range: fn });
      continue;
    }
    let module = false;
    const touched = (sf, from, to, oldSide) => {
      if (to < from) return;
      for (const stmt of sf.statements) {
        const [a, b] = lines(sf, stmt);
        if (b < from || a > to) continue;
        const kind = statementKind(ts, stmt);
        if (kind === "module") module = true;
        else if (kind === "fn" && oldSide) effects.push({ type: "fn", range: [a, b] });
      }
    };
    touched(oldSf, hunk.start, hunk.end, true);
    touched(newSf, hunk.newStart, hunk.newEnd, false);
    if (module) effects.push({ type: "loaders", why: `${path}:${hunk.start} changed top-level code` });
  }
  const before = valueImports(ts, path, oldSource);
  const after = valueImports(ts, path, newSource);
  for (const [spec, sideEffect] of after) {
    if (before.has(spec)) continue;
    const target = resolve(spec);
    if (sideEffect || target === "style") effects.push({ type: "loaders", why: `${path} now imports ${spec} for its effects` });
    else if (target) effects.push({ type: "loadersWithout", module: target });
  }
  for (const [spec, sideEffect] of before) {
    if (after.has(spec)) continue;
    const target = resolve(spec);
    if (sideEffect || target === "style" || (target && !stillImported(target))) {
      effects.push({ type: "loaders", why: `${path} no longer imports ${spec}` });
    }
  }
  return effects;
}

/**
 * Picks tests. `map` is build-map.mjs's output; `changes` is [{ path, status: "A"|"M"|"D",
 * hunks?, oldRanges? }] (oldRanges: functionRanges of the file at the map's commit); `e2eGraph`
 * comes from e2eImports over app/e2e at HEAD; `globs` is [{ module, regexps }] at HEAD;
 * `current` (optional) lists the tests that exist now as "project|file|title›path" keys.
 * Returns { all: reason | null, tests: Set<index>, extra: Set<key>, reasons: Map<index, string[]> }.
 */
export function selectTests({ map, changes, e2eGraph = new Map(), globs = [], current }) {
  const out = { all: null, tests: new Set(), extra: new Set(), reasons: new Map() };
  const fileIndex = new Map(map.files.map((f, i) => [f, i]));
  const pick = (i, why) => {
    out.tests.add(i);
    const list = out.reasons.get(i) ?? [];
    if (list.length < 5) list.push(why);
    out.reasons.set(i, list);
  };
  const specOf = (test) => `app/e2e/${test.file}`;

  // Specs reached (in Node) from each changed path, through the e2e import graph.
  const specsImporting = (path) => {
    const hit = new Set();
    for (const [spec] of e2eGraph) {
      if (!spec.endsWith(".spec.ts")) continue;
      const seen = new Set([spec]);
      const todo = [spec];
      while (todo.length) {
        const file = todo.pop();
        if (file === path) {
          hit.add(spec);
          break;
        }
        for (const dep of e2eGraph.get(file) ?? []) {
          const target = [...e2eGraph.keys()].find((k) => importNames(dep, k)) ?? (importNames(dep, path) ? path : dep);
          if (!seen.has(target)) {
            seen.add(target);
            todo.push(target);
          }
        }
      }
    }
    return hit;
  };
  const pickSpecs = (specs, why) => {
    map.tests.forEach((test, i) => {
      if (specs.has(specOf(test))) pick(i, why);
    });
  };
  // Module-level change to `path`: every test whose pages loaded it (or ran any of it).
  const pickLoaders = (path, why) => {
    const idx = fileIndex.get(path);
    if (idx === undefined) return;
    map.tests.forEach((test, i) => {
      if (test.loaded.includes(idx) || test.ran.some(([f]) => f === idx)) pick(i, why);
    });
  };

  for (const change of changes) {
    const kind = classifyPath(change.path);
    if (kind === "all") {
      out.all = `${change.path} shapes every test`;
      return out;
    }
    if (kind === "none") continue;
    // Node-side: a spec, or a file a spec imports (helpers, and app files such as section ids).
    const specs = specsImporting(change.path);
    if (kind === "e2e") {
      if (change.path === "app/e2e/global-setup.ts" || change.path === "app/e2e/impact.ts") {
        out.all = `${change.path} runs before or around every test`;
        return out;
      }
      if (change.path.endsWith(".spec.ts")) specs.add(change.path);
      pickSpecs(specs, `${change.path} changed (spec or a helper it imports)`);
      continue;
    }
    if (specs.size > 0) pickSpecs(specs, `${change.path} is imported by the spec in Node`);
    // Browser-side (app/src).
    if (change.status === "A") {
      for (const { module, regexps } of globs) {
        if (regexps.some((re) => re.test(change.path))) pickLoaders(module, `new ${change.path} matches a glob in ${module}`);
      }
      continue;
    }
    const idx = fileIndex.get(change.path);
    if (idx === undefined) continue; // no test loaded it at the map's commit
    if (change.status === "D" || !SCRIPT_RE.test(change.path) || (!change.effects && (!change.oldRanges || !change.hunks))) {
      pickLoaders(change.path, `${change.path} changed (module level)`);
      continue;
    }
    const pickRan = (fn) => {
      map.tests.forEach((test, i) => {
        for (const [f, spans] of test.ran) {
          if (f !== idx) continue;
          if (spans === "all" || spans.some((span) => overlaps(span, fn))) {
            pick(i, `${change.path}:${fn[0]}-${fn[1]} (a function it ran) changed`);
            break;
          }
        }
      });
    };
    if (change.effects) {
      for (const effect of change.effects) {
        if (effect.type === "fn") pickRan(effect.range);
        else if (effect.type === "loaders") pickLoaders(change.path, effect.why);
        else if (effect.type === "loadersWithout") {
          const other = fileIndex.get(effect.module);
          map.tests.forEach((test, i) => {
            if (test.loaded.includes(idx) && (other === undefined || !test.loaded.includes(other))) {
              pick(i, `${change.path} now imports ${effect.module}, which this test had not loaded`);
            }
          });
        }
      }
      continue;
    }
    for (const hunk of change.hunks) {
      const fn = enclosingFunction(change.oldRanges, hunk);
      if (!fn) {
        pickLoaders(change.path, `${change.path}:${hunk.start} changed outside any function`);
        continue;
      }
      pickRan(fn);
    }
  }
  if (current) {
    const known = new Set(map.tests.map(testKey));
    for (const key of current) if (!known.has(key)) out.extra.add(key);
  }
  return out;
}

/**
 * A test's key: "project|file|title›path". Playwright's --test-list splits a line on "›", so a
 * test whose title contains "›" (or "|") can't be named exactly: its key is "project|file|*",
 * which names the whole file (more tests, never fewer).
 */
export function keyOf(project, file, titlePath) {
  if (titlePath.some((t) => t.includes("›") || t.includes("|"))) return `${project}|${file}|*`;
  return `${project}|${file}|${titlePath.join("›")}`;
}

export const testKey = (test) => keyOf(test.project, test.file, test.titlePath);

/** One --test-list line: "[project] › file › title › path" ("[project] › file" for a "*" key). */
export function testListLine(key) {
  const [project, file, titles] = key.split("|");
  if (titles === "*") return `[${project}] › ${file}`;
  return [`[${project}]`, file, ...titles.split("›")].join(" › ");
}
