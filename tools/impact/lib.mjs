// SHADOW-ONLY (owner A-TEST-OPT 3): nothing in tools/impact skips a test. CI runs every test and
// only reports what this selection would have picked; local use waits for zero misses in that
// report and the TEST-OPT-1c-USE fixes; shortening PR runs needs the owner's decision.
//
// Test-impact selection for the Playwright suite (TEST-OPT B; owner A-TEST-OPT 3). Pure logic, no
// git or file system: build-map.mjs and select.mjs do the I/O; select.test.mjs tests this file.
//
// The map (built from app/e2e/impact.ts records at one commit) says, per test, which app files its
// pages loaded and which source lines of their functions ran. A change picks:
//  - every test, for anything that shapes the whole run (manifests, Vite/Playwright config, the
//    HTML entry, public assets, the e2e global setup and recorder) or any app/ path not known;
//  - every test of a spec file that changed, or that imports (in Node) a changed file;
//  - for a change inside one function's body: the tests that ran a function overlapping it;
//  - for a new value of a top-level const that is plain data (no calls or names in it): the tests
//    that ran a function reading it, in its file or in a module importing it by name;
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
];

export const SCRIPT_RE = /\.[cm]?[jt]sx?$/;

/**
 * A parsed TS/JS source with parent links; .tsx/.jsx files parse as JSX. The last few parses are
 * kept, so one change parses each side once however many helpers read it.
 */
const parsed = new Map();
export function sourceFile(ts, fileName, source) {
  const key = `${fileName}\0${source}`;
  let sf = parsed.get(key);
  if (!sf) {
    const kind = /\.[cm]?tsx$|\.jsx$/.test(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
    if (parsed.size >= 8) parsed.delete(parsed.keys().next().value);
    parsed.set(key, sf);
  }
  return sf;
}

/** [first, last] line (1-based) of a node. */
export const lineSpan = (sf, node) => [sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1];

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
  const lines = new Set();
  for (const { first, last } of codeTokens(ts, fileName, source)) for (let l = first; l <= last; l++) lines.add(l);
  return lines;
}

/** The real tokens of a TS/JS source in order: { text, first, last } (1-based lines); no comments. */
function codeTokens(ts, fileName, source) {
  const sf = sourceFile(ts, fileName, source);
  const tokens = [];
  const visit = (node) => {
    // JSDoc comments come back as child nodes of what they document: they are comments.
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    const children = node.getChildren(sf);
    if (children.length === 0) {
      if (node.kind === ts.SyntaxKind.EndOfFileToken) return;
      const first = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      const last = sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1;
      tokens.push({ text: node.getText(sf), first, last });
      return;
    }
    for (const child of children) visit(child);
  };
  visit(sf);
  return tokens;
}

/**
 * True when the tokens outside the given hunks are the same on both sides. A diff only shows the
 * lines that changed; a line can keep its text and still change meaning when a hunk opens a block
 * comment or a template string around it (TEST-OPT-1c-USE finding 6: "/*" and "*\/" added in two
 * comment-only hunks hide the code between them). When this is false, the hunks don't describe the
 * change and the file counts as changed at module level.
 */
export function tokensMatchOutside(ts, fileName, oldSource, newSource, hunks) {
  const outside = (tokens, side) =>
    tokens
      .filter(({ first, last }) =>
        hunks.every((h) => {
          const [a, b] = side === "old" ? [h.start, h.end] : [h.newStart, h.newEnd];
          return b < a || last < a || first > b;
        }),
      )
      .map((t) => t.text);
  const a = outside(codeTokens(ts, fileName, oldSource), "old");
  const b = outside(codeTokens(ts, fileName, newSource), "new");
  return a.length === b.length && a.every((t, i) => t === b[i]);
}

/** True when neither side of a hunk touches a code line: only comments or blank lines changed. */
export function isTriviaHunk(hunk, oldCode, newCode) {
  for (let l = hunk.start; l <= hunk.end; l++) if (oldCode.has(l)) return false;
  for (let l = hunk.newStart; l <= hunk.newEnd; l++) if (newCode.has(l)) return false;
  return true;
}

/** [start, end] lines (1-based) of every function-like node in a TS/JS source. */
export function functionRanges(ts, fileName, source) {
  const sf = sourceFile(ts, fileName, source);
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

/** Line ranges of the functions named in `names` (declarations, and consts bound to a function). */
function serializedRanges(ts, sf, names) {
  const out = [];
  if (names.size === 0) return out;
  // "default": the module's default export, when another module serializes its default import.
  if (names.has("default")) {
    for (const stmt of sf.statements) {
      if (ts.isExportAssignment(stmt) && ts.isIdentifier(stmt.expression)) names = new Set([...names, stmt.expression.text]);
    }
  }
  const isDefault = (node) => node.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
  const visit = (node) => {
    if (ts.isFunctionDeclaration(node) && ((node.name && names.has(node.name.text)) || (names.has("default") && isDefault(node)))) out.push(lineSpan(sf, node));
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && names.has(node.name.text) && node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) out.push(lineSpan(sf, node));
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/**
 * The exported names a module turns into text through its imports (round 2 M3): `import { worker
 * as w }` then `${w}`, `w.toString()` or `String(w)` gives "worker"; a default import gives
 * "default". Local names are left out (analyzeChange checks a file's own serializations), and only
 * names in `functions` (or "default") are kept, so plain values (e, i, x) drop out.
 */
export function serializedUses(source, functions) {
  const local = new Map(); // local name -> exported name
  for (const m of source.matchAll(/import\s+(?:type\s+)?([A-Za-z_$][\w$]*)?\s*,?\s*(?:\{([^}]*)\})?\s*from\s*["'][^"']+["']/g)) {
    if (m[1] && m[1] !== "type") local.set(m[1], "default");
    for (const part of (m[2] ?? "").split(",")) {
      const [orig, alias] = part.trim().replace(/^type\s+/, "").split(/\s+as\s+/);
      if (orig) local.set(alias ?? orig, orig);
    }
  }
  const out = new Set();
  for (const m of source.matchAll(/\b([A-Za-z_$][\w$]*)\.toString\(\s*\)|\bString\(\s*([A-Za-z_$][\w$]*)\s*\)|\$\{\s*([A-Za-z_$][\w$]*)\s*\}/g)) {
    const name = m[1] ?? m[2] ?? m[3];
    if (!local.has(name)) continue;
    const exported = local.get(name);
    if (exported === "default" || functions.has(exported)) out.add(exported);
  }
  return out;
}

/**
 * Names a source turns into text: `x.toString()`, `String(x)` and `${x}` (round 1 MUST 5). A
 * function used this way runs where the recorder can't see it (custom scheduling's worker source).
 * Plain strings in `${}` show up too; callers only act on names that are functions.
 */
export function serializedNames(source) {
  const names = new Set();
  for (const m of source.matchAll(/\b([A-Za-z_$][\w$]*)\.toString\(\s*\)|\bString\(\s*([A-Za-z_$][\w$]*)\s*\)|\$\{\s*([A-Za-z_$][\w$]*)\s*\}/g)) {
    names.add(m[1] ?? m[2] ?? m[3]);
  }
  return names;
}

/**
 * What a module exports, as "exported<-local" pairs (declarations, export lists, default): a
 * rebinding (`export { a as X }` to `{ b as X }`) or a move to the default export changes the set
 * (round 2 M1, M2).
 */
export function exportedNames(ts, fileName, source) {
  const sf = sourceFile(ts, fileName, source);
  const names = new Set();
  const has = (node, kind) => node.modifiers?.some((m) => m.kind === kind);
  for (const stmt of sf.statements) {
    if (ts.isExportDeclaration(stmt) && stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
      const from = stmt.moduleSpecifier ? ` from ${stmt.moduleSpecifier.getText(sf)}` : "";
      for (const el of stmt.exportClause.elements) names.add(`${el.name.text}<-${(el.propertyName ?? el.name).text}${from}`);
    } else if (ts.isExportDeclaration(stmt)) names.add(`*<-${stmt.moduleSpecifier?.getText(sf)}`);
    else if (ts.isExportAssignment(stmt)) names.add(`default<-${stmt.expression.getText(sf)}`);
    else if (has(stmt, ts.SyntaxKind.ExportKeyword)) {
      const local = ts.isVariableStatement(stmt)
        ? stmt.declarationList.declarations.map((d) => d.name.getText(sf))
        : [stmt.name?.text ?? "(anonymous)"];
      const exported = has(stmt, ts.SyntaxKind.DefaultKeyword) ? ["default"] : local;
      local.forEach((name, i) => names.add(`${exported[i] ?? exported[0]}<-${name}`));
    }
  }
  return names;
}

/**
 * Resolves a relative import the way Vite does, to a repo path: the exact file first, then the
 * script extensions, then an index file; a ".js"-style specifier also names its ".ts" source
 * (TEST-OPT-1c-USE finding 8). "style" for a stylesheet; undefined for a package or no file.
 * `exists(path)` says whether a repo path is a file.
 */
export function resolveImport(from, spec, exists) {
  if (!spec.startsWith(".")) return undefined;
  const bare = spec.split("?")[0];
  const base = normalizePath(`${from.slice(0, from.lastIndexOf("/"))}/${bare}`);
  if (/\.(css|scss|sass|less)$/.test(base)) return "style";
  const stem = base.replace(/\.(m?js|jsx)$/, "");
  const swapped = stem === base ? [] : [".ts", ".tsx", ".mts"].map((x) => stem + x);
  const candidates = [base, ...VITE_EXTENSIONS.map((x) => base + x), ...swapped, ...VITE_EXTENSIONS.map((x) => `${base}/index${x}`)];
  return candidates.find(exists);
}

/** Vite's default resolve.extensions, in its order (round 1 MUST 3). */
export const VITE_EXTENSIONS = [".mjs", ".js", ".mts", ".ts", ".jsx", ".tsx", ".json"];

/**
 * Files an added file can take an import away from (round 1 MUST 3): "foo.ts" next to
 * "foo/index.ts", or "x.js" next to "x.ts" (Vite tries .js first), so `import "./foo"` or
 * "./x" now resolves to the new file. Returns those of `files` it can shadow.
 */
export function shadowedBy(files, added) {
  const ext = VITE_EXTENSIONS.find((x) => added.endsWith(x));
  if (!ext) return [];
  const stem = added.slice(0, -ext.length);
  const rank = (p) => VITE_EXTENSIONS.findIndex((x) => p.endsWith(x));
  const mine = rank(added);
  return files.filter((f) => {
    if (f === added) return false;
    if (f.startsWith(`${stem}/index.`)) return true; // the directory's index loses to the file
    const fe = VITE_EXTENSIONS.find((x) => f.endsWith(x));
    return fe !== undefined && f.slice(0, -fe.length) === stem && rank(f) > mine;
  });
}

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

/** The specs (in Node) that import `path`, directly or through helpers, in the e2e import graph. */
export function specsReaching(e2eGraph, path) {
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
}

/**
 * Every import global-setup.ts reaches, directly or through helpers, as e2eImports specifiers
 * (no extension). global-setup warm-imports every lazy module and throws on a failure, so a
 * change to anything it reaches can fail every test (round 1 MUST 1).
 */
export function reachableFrom(e2eGraph, start) {
  const out = new Set();
  const todo = [start];
  while (todo.length) {
    const file = todo.pop();
    for (const dep of e2eGraph.get(file) ?? []) {
      if (out.has(dep)) continue;
      out.add(dep);
      const key = [...e2eGraph.keys()].find((k) => importNames(dep, k));
      if (key) todo.push(key);
    }
  }
  return out;
}

/**
 * How an e2e file reads the app sources through node:fs (TEST-OPT-1c-USE finding 9): "content"
 * when it reads files or lists directories (lazy-modules.ts walks app/src for every screen module,
 * so any source change can matter), "presence" when it only checks that files exist
 * (gallery-helpers.ts: a gallery section per features/<dir>/gallery.tsx; only added or deleted
 * files matter), null when it doesn't touch app/src through node:fs.
 */
export function readsAppSrc(source) {
  const fs = /from\s*["'](node:)?fs(\/promises)?["']|require\(\s*["'](node:)?fs(\/promises)?["']\s*\)/.test(source);
  // "src" as a path part (join(root, "src"), resolve(APP, "src")), not getAttribute("src").
  if (!fs || !/\.\.\/src\b|app\/src\/|\b(?:join|resolve)\([^)]*["']src["']/.test(source)) return null;
  return /\b(readFileSync|readdirSync|readFile|readdir|opendir|opendirSync|globSync|createReadStream)\b/.test(source) ? "content" : "presence";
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

/** An expression that is plain data and runs no code: literals, and object and array literals of them. */
export function isPureLiteral(ts, node) {
  const e = unwrap(ts, node);
  if (!e) return false;
  const K = ts.SyntaxKind;
  if ([K.StringLiteral, K.NumericLiteral, K.BigIntLiteral, K.NoSubstitutionTemplateLiteral, K.TrueKeyword, K.FalseKeyword, K.NullKeyword].includes(e.kind)) return true;
  if (ts.isPrefixUnaryExpression(e)) return (e.operator === K.MinusToken || e.operator === K.PlusToken) && ts.isNumericLiteral(e.operand);
  if (ts.isArrayLiteralExpression(e)) return e.elements.every((x) => ts.isOmittedExpression(x) || isPureLiteral(ts, x));
  if (ts.isObjectLiteralExpression(e)) {
    return e.properties.every((p) => ts.isPropertyAssignment(p) && !ts.isComputedPropertyName(p.name) && isPureLiteral(ts, p.initializer));
  }
  return false;
}

/**
 * A top-level `const` statement whose every declaration is a plain name bound to a pure literal:
 * { names, exported }. Anything else (let/var, destructuring, declare, a call or a name in the
 * value) is undefined.
 */
export function literalConst(ts, stmt) {
  if (!ts.isVariableStatement(stmt) || !(stmt.declarationList.flags & ts.NodeFlags.Const)) return undefined;
  const mods = ts.getModifiers?.(stmt) ?? [];
  if (mods.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)) return undefined;
  const decls = stmt.declarationList.declarations;
  if (decls.length === 0 || !decls.every((d) => ts.isIdentifier(d.name) && isPureLiteral(ts, d.initializer))) return undefined;
  return { names: decls.map((d) => d.name.text), exported: mods.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) };
}

const FN_KINDS = (ts) =>
  new Set([
    ts.SyntaxKind.FunctionDeclaration,
    ts.SyntaxKind.FunctionExpression,
    ts.SyntaxKind.ArrowFunction,
    ts.SyntaxKind.MethodDeclaration,
    ts.SyntaxKind.Constructor,
    ts.SyntaxKind.GetAccessor,
    ts.SyntaxKind.SetAccessor,
  ]);

/**
 * Where a source reads any of `names` at run time: { top, ranges }. `ranges` are the lines of the
 * innermost function around each read (only a call runs it); `top` is true when a read sits outside
 * every function (it runs on load, or hands the value on: `export { A }`, `const B = { ...A }`).
 * Type positions, property names and the declarations themselves are not reads. A local of the same
 * name counts as a read too (more tests, never fewer).
 */
export function readsOf(ts, sf, names) {
  const fnKinds = FN_KINDS(ts);
  const out = { top: false, ranges: [] };
  const isRead = (id) => {
    const p = id.parent;
    if (ts.isVariableDeclaration(p) && p.name === id) return false;
    if ((ts.isPropertyAccessExpression(p) || ts.isQualifiedName(p)) && p.name === id) return false;
    if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p) || ts.isPropertySignature(p) || ts.isEnumMember(p)) && p.name === id) return false;
    if (ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) return false;
    for (let a = p; a && a !== sf; a = a.parent) if (ts.isTypeNode(a) && !ts.isExpressionWithTypeArguments(a)) return false;
    return true;
  };
  const visit = (node) => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    if (ts.isIdentifier(node) && names.has(node.text) && isRead(node)) {
      let fn = node.parent;
      while (fn && fn !== sf && !(fnKinds.has(fn.kind) && fn.body)) fn = fn.parent;
      if (!fn || fn === sf) out.top = true;
      else out.ranges.push([sf.getLineAndCharacterOfPosition(fn.getStart(sf)).line + 1, sf.getLineAndCharacterOfPosition(fn.getEnd()).line + 1]);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/**
 * How `source` (at `path`) imports names from `target`: { escapes, locals }. `locals` are the local
 * names bound to any of `names`; `escapes` is true when the module is reached in a way a name scan
 * can't follow: a namespace or default import, a re-export, a dynamic import, or a root-absolute
 * specifier ("/src/...") that mentions the target's file name. Bare specifiers are packages: the
 * caller checks that the app defines no import aliases (select.mjs).
 */
export function importsFrom(ts, path, source, target, names, resolveFrom) {
  const sf = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, /x$/.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const stem = target.replace(/\/index\.[cm]?[jt]sx?$/, "").replace(/^.*\//, "").replace(SCRIPT_RE, "");
  const hits = (spec) => {
    if (!spec.startsWith(".")) return spec.startsWith("/") && spec.includes(stem) ? "alias" : false;
    return resolveFrom(path, spec) === target;
  };
  const out = { escapes: false, locals: new Set() };
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const hit = node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) ? hits(node.moduleSpecifier.text) : false;
      if (hit === "alias") out.escapes = true;
      else if (hit && ts.isExportDeclaration(node)) {
        if (!node.isTypeOnly) out.escapes = true;
      } else if (hit && node.importClause && !node.importClause.isTypeOnly) {
        const clause = node.importClause;
        if (clause.name) out.escapes = true;
        const bound = clause.namedBindings;
        if (bound && ts.isNamespaceImport(bound)) out.escapes = true;
        else if (bound) for (const el of bound.elements) if (!el.isTypeOnly && names.has((el.propertyName ?? el.name).text)) out.locals.add(el.name.text);
      }
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const arg = node.arguments[0];
      if (!arg || !ts.isStringLiteralLike(arg) || hits(arg.text)) out.escapes = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { ...out, sf };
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
 * A changed top-level `const` bound to a pure literal (literalConst) runs nothing on load: it reaches
 * the tests that ran a function reading it (readsOf), in this file or, when exported, in the app
 * modules that import it by name (importsFrom over `importers(path)`, sources at the map's commit);
 * any read that can't be traced reaches every loader.
 * `resolve(spec)` -> repo path, "style", or undefined (a package); `serialized` -> names some
 * other module turns into text (serializedNames over app/src);
 * `importers(path)` -> [{ path, source }] or null (unknown: every loader); `resolveFrom(from, spec)`.
 * Returns [{ type: "fn", range, path?, why? } | { type: "loaders", why } | { type: "loadersWithout", module }
 *   | { type: "exports", why }].
 */
export function analyzeChange({ ts, path, oldSource, newSource, hunks, resolve, importers, resolveFrom, serialized: elsewhere = new Set() }) {
  const oldSf = sourceFile(ts, path, oldSource);
  const newSf = sourceFile(ts, path, newSource);
  const lines = lineSpan;
  const oldRanges = functionRanges(ts, path, oldSource);
  const newRanges = functionRanges(ts, path, newSource);
  // A function whose source is turned into text (here or in another module, on either side) runs
  // where the recorder can't see it: any change in this file reaches every loader (round 1 MUST 5).
  const effects = [];
  // Exports read by name through import.meta.glob (feature-sections MODULES[...][name]): a changed
  // export list is its own effect; selectTests gives it to the file's loaders and the glob
  // module's (MUST 4, round 2 S4).
  const exportsBefore = exportedNames(ts, path, oldSource);
  const exportsAfter = exportedNames(ts, path, newSource);
  const removed = [...exportsBefore].some((n) => !exportsAfter.has(n));
  if (removed || [...exportsAfter].some((n) => !exportsBefore.has(n))) {
    effects.push({ type: "exports", removed, why: `${path} changed what it exports` });
  }
  const names = new Set([...serializedNames(oldSource), ...serializedNames(newSource), ...elsewhere]);
  if (serializedRanges(ts, oldSf, names).length > 0 || serializedRanges(ts, newSf, names).length > 0) {
    // Kept together with the exports effect (round 2 S1).
    return [...effects, { type: "loaders", why: `${path} changed and serializes a function (.toString(), String(), \${}); its code runs elsewhere` }];
  }
  // Pure-literal consts whose value changed: name -> { exported, line }.
  const consts = new Map();
  for (const hunk of hunks) {
    const fn = enclosingFunction(oldRanges, hunk);
    // The shortcut needs the hunk inside a function on both sides: a hunk that closes a function
    // and adds top-level code is inside it only on the old side (TEST-OPT-1c-USE finding 7).
    const newFn = enclosingFunction(newRanges, { start: hunk.newStart, end: hunk.newEnd });
    if (fn && newFn) {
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
        const lit = kind === "module" ? literalConst(ts, stmt) : undefined;
        if (lit) {
          for (const name of lit.names) consts.set(name, { exported: lit.exported || consts.get(name)?.exported, line: hunk.start });
        } else if (kind === "module") module = true;
        else if (kind === "fn" && oldSide) effects.push({ type: "fn", range: [a, b] });
      }
    };
    touched(oldSf, hunk.start, hunk.end, true);
    touched(newSf, hunk.newStart, hunk.newEnd, false);
    if (module) effects.push({ type: "loaders", why: `${path}:${hunk.start} changed top-level code` });
  }
  // A pure literal runs no code on load: only the code that reads it sees the change. Pick the
  // tests that ran a function reading it, here or in a module that imports it by name; fall back to
  // every loader when a read can't be traced (top level, re-export, namespace import, alias).
  if (consts.size > 0) {
    const names = new Set(consts.keys());
    const first = [...consts.values()][0].line;
    const label = [...names].join(", ");
    const readers = [];
    let lost = readsOf(ts, oldSf, names).top || readsOf(ts, newSf, names).top;
    if (!lost) for (const range of readsOf(ts, oldSf, names).ranges) readers.push({ type: "fn", range, why: `${path}:${range[0]}-${range[1]} reads ${label}, whose value changed` });
    if (!lost && [...consts.values()].some((c) => c.exported)) {
      const files = importers?.(path);
      if (!files) lost = true;
      for (const file of files ?? []) {
        const got = importsFrom(ts, file.path, file.source, path, names, resolveFrom);
        if (got.escapes) lost = true;
        if (lost) break;
        if (got.locals.size === 0) continue;
        const reads = readsOf(ts, got.sf, got.locals);
        if (reads.top) lost = true;
        for (const range of reads.ranges) readers.push({ type: "fn", path: file.path, range, why: `${file.path}:${range[0]}-${range[1]} reads ${label} from ${path}, whose value changed` });
      }
    }
    if (lost) effects.push({ type: "loaders", why: `${path}:${first} changed ${label}, read in a way that can't be traced` });
    else effects.push(...readers);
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
    // Even when other modules still import it, a test that loaded this module may have got the
    // dropped one only through it (TEST-OPT-1c-USE finding 8): every loader.
    if (sideEffect || target === "style" || target) {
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
 * Returns { all: reason | null, tests: Set<index>, extra: Set<key>, reasons: Map<index, string[]>,
 * setupSmoke?: reason } (setupSmoke: add the setup smoke test, setupCheckTest, to the pick).
 */
export function selectTests({
  map,
  changes,
  e2eGraph = new Map(),
  globs = [],
  current,
  srcReaders = new Set(),
  srcPresence = new Set(),
  setupReach = new Set(),
  cssImported = new Set(),
}) {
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
  const specsImporting = (path) => specsReaching(e2eGraph, path);
  const pickSpecs = (specs, why) => {
    map.tests.forEach((test, i) => {
      if (specs.has(specOf(test))) pick(i, why);
    });
  };
  // What the e2e global setup loaded and ran (map.setup, TEST-OPT-1c-SETUP): it imports every lazy
  // module and walks the gallery before any test, and a failure there fails every test. It runs
  // before every Playwright run with at least one test and hands the tests no state (no
  // storageState, files or env; its own browser, closed; only the dev server's content-keyed
  // compile cache is shared), so a change there needs a non-empty pick: the smoke test is added
  // (out.setupSmoke; master's option (a'), 2026-12-03), not every test.
  const setupLoaded = new Set(map.setup?.loaded ?? []); // repo paths
  const setupRan = new Map(map.setup?.ran ?? []); // repo path -> spans | "all"
  const setupTouched = (path, why) => {
    out.setupSmoke ??= `${path} ${why} during the e2e global setup, which runs before any test`;
  };
  // Module-level change to `path`: every test whose pages loaded it (or ran any of it).
  const pickLoaders = (path, why) => {
    const idx = fileIndex.get(path);
    if (idx === undefined) return;
    if (setupLoaded.has(path)) setupTouched(path, "loads");
    map.tests.forEach((test, i) => {
      if (test.loaded.includes(idx) || test.ran.some(([f]) => f === idx)) pick(i, why);
    });
  };

  for (const change of changes) {
    if (out.all) return out;
    const kind = classifyPath(change.path);
    if (kind === "all") {
      out.all = `${change.path} shapes every test`;
      return out;
    }
    if (kind === "none") continue;
    if ([...setupReach].some((dep) => importNames(dep, change.path))) {
      out.all = `${change.path} is imported by the e2e global setup, which every test waits on`;
      return out;
    }
    // Node-side: a spec, or a file a spec imports (helpers, and app files such as section ids).
    const specs = specsImporting(change.path);
    if (kind === "e2e") {
      if (change.path === "app/e2e/global-setup.ts" || change.path === "app/e2e/impact.ts") {
        out.all = `${change.path} runs before or around every test`;
        return out;
      }
      // A screenshot baseline belongs to the spec named by its folder (playwright.config.ts
      // snapshotPathTemplate "{testDir}/__screenshots__/{testFileName}/{arg}{ext}"; round 1 MUST 2).
      // {testFileName} is the spec's base name (round 2 S3), so a folder names a spec only when
      // exactly one spec has that base name.
      const shot = /^app\/e2e\/__screenshots__\/([^/]+\.spec\.[cm]?[jt]sx?)\//.exec(change.path);
      if (change.path.startsWith("app/e2e/__screenshots__/")) {
        const owners = shot ? [...new Set(map.tests.map(specOf).filter((f) => f.split("/").pop() === shot[1]))] : [];
        if (owners.length !== 1) {
          out.all = `${change.path} is a baseline of ${owners.length ? "more than one spec" : "no known spec"}`;
          return out;
        }
        const [owner] = owners;
        pickSpecs(new Set([owner]), `${change.path} is a screenshot baseline of ${owner}`);
        continue;
      }
      if (change.path.endsWith(".spec.ts")) specs.add(change.path);
      pickSpecs(specs, `${change.path} changed (spec or a helper it imports)`);
      continue;
    }
    if (specs.size > 0) pickSpecs(specs, `${change.path} is imported by the spec in Node`);
    // Specs that read app/src through node:fs (lazy-modules: every screen module) depend on every
    // source file, not on imports (TEST-OPT-1c-USE finding 9).
    if (srcReaders.size > 0) pickSpecs(srcReaders, `${change.path} changed; the spec reads app/src through node:fs`);
    if (srcPresence.size > 0 && change.status !== "M") pickSpecs(srcPresence, `${change.path} was added or deleted; the spec checks app/src files exist`);
    // Browser-side (app/src).
    if (change.status === "A") {
      for (const { module, regexps } of globs) {
        if (regexps.some((re) => re.test(change.path))) pickLoaders(module, `new ${change.path} matches a glob in ${module}`);
      }
      // A new file can take an import away from an existing one (round 1 MUST 3).
      for (const target of shadowedBy(map.files, change.path)) {
        pickLoaders(target, `new ${change.path} can shadow ${target} in import resolution`);
      }
      continue;
    }
    if (change.status === "D") {
      // A deleted file a glob matched leaves the glob module's list (round 2 S2).
      for (const { module, regexps } of globs) {
        if (regexps.some((re) => re.test(change.path))) pickLoaders(module, `deleted ${change.path} matched a glob in ${module}`);
      }
    }
    // A stylesheet another stylesheet @imports loads without a record wherever that one loads
    // (round 1 SHOULD): its loaders in the map are not all of them. Checked before the map lookup so
    // the reason names this cause even when the file is missing from the map.
    if (cssImported.has(change.path)) {
      out.all = `${change.path} is @import-ed by another stylesheet`;
      return out;
    }
    const idx = fileIndex.get(change.path);
    if (idx === undefined) {
      // A script no test loaded can't affect one. Other files can load without a record: a
      // stylesheet through CSS @import (tokens, theme), a font through url() (finding 5).
      if (SCRIPT_RE.test(change.path)) continue;
      out.all = `${change.path} is not in the map (CSS @import, fonts and other assets load without a record)`;
      return out;
    }
    if (change.moduleLevel) {
      pickLoaders(change.path, change.moduleLevel);
      continue;
    }
    if (change.status === "D" || !SCRIPT_RE.test(change.path) || (!change.effects && (!change.oldRanges || !change.hunks))) {
      pickLoaders(change.path, `${change.path} changed (module level)`);
      continue;
    }
    const pickRan = (fn, file = idx, why = `${change.path}:${fn[0]}-${fn[1]} (a function it ran) changed`) => {
      if (file === null) return; // no test loaded that file
      const ran = setupRan.get(map.files[file]);
      if (ran === "all" || ran?.some((span) => overlaps(span, fn))) setupTouched(map.files[file], `has a function that runs`);
      map.tests.forEach((test, i) => {
        for (const [f, spans] of test.ran) {
          if (f !== file) continue;
          if (spans === "all" || spans.some((span) => overlaps(span, fn))) {
            pick(i, why);
            break;
          }
        }
      });
    };
    if (change.effects) {
      for (const effect of change.effects) {
        if (effect.type === "fn") pickRan(effect.range, effect.path ? (fileIndex.get(effect.path) ?? null) : idx, effect.why);
        else if (effect.type === "loaders") pickLoaders(change.path, effect.why);
        else if (effect.type === "exports") {
          // The file's loaders (an added export can collide in an `export *` barrel or show up in
          // a namespace loop; round 2 S4), and, when an import.meta.glob reads the module by
          // name, the glob module's loaders (round 1 MUST 4).
          pickLoaders(change.path, effect.why);
          for (const owner of change.globOwners ?? []) pickLoaders(owner, `${effect.why}; ${owner} reads it through import.meta.glob`);
        }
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
  if (out.all) return out;
  if (current) {
    const known = new Set(map.tests.map(testKey));
    for (const key of current) if (!known.has(key)) out.extra.add(key);
  }
  return out;
}

/**
 * An app source script changed and nothing was picked (TEST-OPT-1c-SETUP (b)): the global setup
 * still imports every lazy module, so one smoke test must run to exercise it. Stylesheets run no
 * setup code. `picked`: the size of the final pick, after tests that no longer exist are dropped
 * (round 2 S1: deleting the only spec that ran an edit must not leave an empty pick).
 */
export function needsSetupCheck(changes, picked) {
  if (picked > 0) return false;
  return changes.some((c) => classifyPath(c.path) === "src" && SCRIPT_RE.test(c.path));
}

/**
 * The smoke test for a setup check: the first test of the spec with the lowest weight, taken from
 * `current` (the tests that exist now, "project|file|titles" keys) when given, else from the map.
 */
export function setupCheckTest(map, weights, current) {
  // Never a whole-file "|*" key; sorted, so the choice doesn't depend on list order (round 2 nits).
  const keys = (current ?? map.tests.map(testKey)).filter((k) => !k.endsWith("|*")).sort();
  let best;
  for (const key of keys) {
    const w = weights[key.split("|")[1]] ?? Infinity;
    if (!best || w < best.w) best = { key, w };
  }
  return best?.key;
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

/**
 * Calls visit(key, test, spec) for every test in a Playwright JSON report (or a `--list` report),
 * in order; the key is keyOf(project, file, titles). Shared by select.mjs and probe.mjs.
 */
export function walkReport(report, visit) {
  const walk = (suite, titles) => {
    const here = suite.title && !suite.file?.endsWith(suite.title) ? [...titles, suite.title] : titles;
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) visit(keyOf(t.projectName, spec.file, [...here, spec.title]), t, spec);
    }
    for (const child of suite.suites ?? []) walk(child, here);
  };
  for (const suite of report.suites ?? []) walk(suite, []);
}

/** One --test-list line: "[project] › file › title › path" ("[project] › file" for a "*" key). */
export function testListLine(key) {
  const [project, file, titles] = key.split("|");
  if (titles === "*") return `[${project}] › ${file}`;
  return [`[${project}]`, file, ...titles.split("›")].join(" › ");
}
