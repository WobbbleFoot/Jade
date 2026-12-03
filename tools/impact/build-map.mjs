#!/usr/bin/env node
// SHADOW-ONLY (owner A-TEST-OPT 3): this tool never skips a test in CI or a gate; see tools/impact/lib.mjs.
// Builds the test-impact map (TEST-OPT B) from app/e2e/impact.ts records.
// Usage: node tools/impact/build-map.mjs --commit <sha> --out <map.json[.gz]> <records dir>...
// Per test it keeps the files its pages loaded and the source line spans of the functions that
// ran, counting a page's between-test runs for every test that page was open in, and a late page's
// (popup's) loaded scripts as fully run. See tools/impact/lib.mjs for how a change uses the map.
// The e2e global setup's record (setup-*.json, TEST-OPT-1c-SETUP) becomes map.setup = { loaded:
// [paths], ran: [[path, spans | "all"]] }, by path and apart from map.files; an incomplete one
// (complete: false) becomes map.setupBroken. Exit 3: no test records (a setup record alone is no
// map); exit 1: anything else wrong.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { SCRIPT_RE, keyOf } from "./lib.mjs";

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const [value] = args.splice(i, 2).slice(1);
  return value;
};
const commit = opt("--commit");
const out = opt("--out");
if (!commit || !out || args.length === 0) {
  console.error("usage: build-map.mjs --commit <sha> --out <map.json[.gz]> <records dir>...");
  process.exit(2);
}

/** Served pathname -> repo path, or undefined for Vite internals and dependencies. */
function repoPath(pathname) {
  if (pathname.startsWith("/src/")) return `app${pathname}`;
  if (pathname.startsWith("/@") || pathname.startsWith("/node_modules/") || pathname === "/") return undefined;
  return `app/public${pathname}`;
}

const files = [];
const fileIdx = new Map();
const idx = (path) => {
  let i = fileIdx.get(path);
  if (i === undefined) {
    i = files.length;
    files.push(path);
    fileIdx.set(path, i);
  }
  return i;
};

const tests = new Map(); // key -> { project, file, titlePath, loaded: Set, ran: Map<idx, spans[] | "all"> }
const addRan = (ran, path, spans) => {
  const i = idx(path);
  const prev = ran.get(i);
  if (prev === "all" || spans === "all") ran.set(i, "all");
  else ran.set(i, [...(prev ?? []), ...spans]);
};

let records = 0;
// The e2e global setup's own record (impact.ts flush with setup): its pages' loaded files and runs,
// by repo path.
const setup = { loaded: new Set(), ran: new Map(), seen: false, broken: false };
const addSetupRan = (path, spans) => {
  const prev = setup.ran.get(path);
  if (prev === "all" || spans === "all") setup.ran.set(path, "all");
  else setup.ran.set(path, [...(prev ?? []), ...spans]);
};
for (const dir of args) {
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
    const rec = JSON.parse(readFileSync(join(dir, name), "utf8"));
    if (rec.version !== 1) throw new Error(`${name}: unknown record version ${rec.version}`);
    if (rec.setup) {
      // An incomplete record (setup threw, or the recorder lost a page) says nothing about what
      // setup runs: flagged, never read as "setup touched nothing" (round 1 SHOULD 3).
      if (rec.complete === false) {
        setup.broken = true;
        continue;
      }
      setup.seen = true;
      // By path, apart from map.files: a file only setup loaded stays "never seen by a test", so
      // its fallback (every test) still applies (round 2 S4).
      for (const page of rec.pages) {
        for (const [path, spans] of Object.entries(page.between)) addSetupRan(path, spans);
        for (const pathname of page.loaded) {
          const path = repoPath(pathname);
          if (!path) continue;
          setup.loaded.add(path);
          if (page.late && SCRIPT_RE.test(path)) addSetupRan(path, "all"); // as for tests
        }
      }
      continue;
    }
    records++; // test records only: a setup record alone is no map
    const pages = new Map(rec.pages.map((p) => [p.id, p]));
    for (const t of rec.tests) {
      const key = keyOf(t.project, t.file, t.titlePath);
      const test = tests.get(key) ?? { project: t.project, file: t.file, titlePath: t.titlePath, loaded: new Set(), ran: new Map() };
      tests.set(key, test);
      for (const [path, spans] of Object.entries(t.ran)) addRan(test.ran, path, spans);
      for (const id of t.pages) {
        const page = pages.get(id);
        if (!page) continue;
        for (const [path, spans] of Object.entries(page.between)) addRan(test.ran, path, spans);
        for (const pathname of page.loaded) {
          const path = repoPath(pathname);
          if (!path) continue;
          test.loaded.add(idx(path));
          if (page.late && SCRIPT_RE.test(path)) addRan(test.ran, path, "all");
        }
      }
    }
  }
}
if (records === 0) {
  // Exit 3: "no test records", the expected case when no e2e test ran (CI's map step goes on).
  console.error(`build-map: no impact records in ${args.join(", ")}`);
  process.exit(3);
}

/** Sorted, merged line spans. */
const merge = (spans) => {
  if (spans === "all") return "all";
  const sorted = [...spans].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const outSpans = [];
  for (const span of sorted) {
    const last = outSpans[outSpans.length - 1];
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
    else outSpans.push([span[0], span[1]]);
  }
  return outSpans;
};

const map = {
  version: 1,
  commit,
  created: new Date().toISOString(),
  files,
  tests: [...tests.values()].map((t) => ({
    project: t.project,
    file: t.file,
    titlePath: t.titlePath,
    loaded: [...t.loaded].sort((a, b) => a - b),
    ran: [...t.ran].map(([f, spans]) => [f, merge(spans)]).sort((a, b) => a[0] - b[0]),
  })),
};
if (setup.broken) map.setupBroken = true;
else if (setup.seen) {
  map.setup = {
    loaded: [...setup.loaded].sort(),
    ran: [...setup.ran].map(([path, spans]) => [path, merge(spans)]).sort((a, b) => (a[0] < b[0] ? -1 : 1)),
  };
}
const json = JSON.stringify(map);
writeFileSync(out, out.endsWith(".gz") ? gzipSync(json) : json);
console.log(`build-map: ${map.tests.length} tests, ${files.length} files, ${records} records -> ${out} (${json.length} bytes)`);
