// Measures every speed budget of docs/ARCHITECTURE.md §7 once, on the finished app (PERF-PASS).
// How to use it and what it leaves out: README.md.
//
// The app runs on the walk's private desktop (tools/smoke/session.mjs): its own home, data and
// display, so the owner's profile is never opened. It fills no form and reads no private state: the
// times come from the page's own marks, from the app's commands and from /proc.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { App, soon } from "../smoke/page.mjs";
import { APP_ID, Session } from "../smoke/session.mjs";
import { sleep } from "../smoke/webdriver.mjs";
import { exitCode, judge, objections, ROWS, table } from "./budgets.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const FULL = { cards: 200_000, notes: 30_000 };

const flag = (name) => process.argv.includes(`--${name}`);
const option = (name, or) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? or : process.argv[i + 1];
};
const small = flag("dry-run");
const cards = Number(option("cards", small ? 10_000 : FULL.cards));
const notes = Number(option("notes", small ? 1_500 : FULL.notes));
const TIMES = small ? { starts: 2, commands: 5, grades: 10, undos: 10, imports: 1, idle: 5 } : { starts: 5, commands: 20, grades: 100, undos: 100, imports: 3, idle: 30 };

const cache = path.join(process.env.JADE_PERF_DIR ?? path.join(homedir(), ".cache/jade-perf"));
const binary = path.resolve(option("app", path.join(repo, "target/perf/release/jade-app")));
const dist = path.resolve(option("dist", path.join(repo, "app/dist")));
/** Not /tmp, which is memory here: the collection must come from the disk. */
process.env.TMPDIR = path.join(cache, "t");
mkdirSync(process.env.TMPDIR, { recursive: true });

const log = (line) => console.error(`${new Date().toTimeString().slice(0, 8)} ${line}`);
const appData = (s) => path.join(s.root, "data", APP_ID);
const python = (...args) => execFileSync("/usr/bin/python3", ["-I", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();

// ── the machine ─────────────────────────────────────────────────────────────

const HZ = Number(execFileSync("/usr/bin/getconf", ["CLK_TCK"], { encoding: "utf8" }));
const read = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
};
const load = () => Number(read("/proc/loadavg").split(" ")[0]);
const statOf = (pid) => read(`/proc/${pid}/stat`).split(") ").at(-1).split(" ");
/** CPU time used so far, in seconds: the whole machine's, and one process's. */
function busy() {
  const [user, nice, system, , , irq, softirq] = read("/proc/stat").split("\n")[0].trim().split(/\s+/).slice(1).map(Number);
  return (user + nice + system + irq + softirq) / HZ;
}
const cpuOf = (pid) => {
  const f = statOf(pid);
  return f.length > 15 ? (Number(f[11]) + Number(f[12])) / HZ : 0;
};
function onBattery() {
  const dir = "/sys/class/power_supply";
  const mains = existsSync(dir) ? readdirSync(dir).filter((d) => read(`${dir}/${d}/type`).trim() === "Mains") : [];
  return mains.length > 0 && mains.every((d) => read(`${dir}/${d}/online`).trim() === "0");
}
const throttled = () =>
  readdirSync("/sys/devices/system/cpu")
    .filter((d) => /^cpu\d+$/.test(d))
    .reduce((n, d) => n + Number(read(`/sys/devices/system/cpu/${d}/thermal_throttle/core_throttle_count`) || 0), 0);

const steps = {};
/** Runs one step and works out what other programs used meanwhile: everything that is not ours. */
async function step(name, s, work) {
  log(name);
  const own = () => process.cpuUsage().user / 1e6 + process.cpuUsage().system / 1e6;
  const before = new Map(s.processes().map((pid) => [pid, cpuOf(pid)]));
  const [t0, busy0, own0] = [performance.now(), busy(), own()];
  const ended = [];
  await work((pid) => ended.push([pid, cpuOf(pid)]));
  const seconds = (performance.now() - t0) / 1000;
  const after = new Map([...ended, ...s.processes().map((pid) => [pid, cpuOf(pid)])]);
  const ours = own() - own0 + [...after].reduce((sum, [pid, cpu]) => sum + cpu - (before.get(pid) ?? 0), 0);
  steps[name] = { seconds, foreign: Math.max(0, busy() - busy0 - ours) / seconds, load: load() };
}

// ── sessions ────────────────────────────────────────────────────────────────

/** A private desktop whose app finds `data` as its own folder. */
async function session(data) {
  const s = await Session.open(binary);
  if (data) cpSync(data, appData(s), { recursive: true });
  const app = new App(s);
  return { s, app };
}
async function quit({ s, app }) {
  await s.press("ctrl+q");
  await soon("the app to end", () => s.appPid() === null, 30_000);
  await app.wd.stop();
}
const profile = (dir) => path.join(dir, "profiles", "User 1");

/** How long a script in the page may run: the driver's own limit is 30 s. */
async function patience(app, ms) {
  const res = await fetch(`${app.wd.base}/session/${app.wd.sid}/timeouts`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ script: ms }),
  });
  if (!res.ok) throw new Error(`the driver refused a longer limit: ${await res.text()}`);
}

/** Calls a command from the page `runs` times and gives each time in ms. A first call is not counted. */
async function commandTimes(app, calls, runs) {
  const times = await app.wd.execAsync(
    `const [calls, runs, done] = arguments;
     const t = window.__TAURI_INTERNALS__;
     (async () => {
       const times = [];
       for (let i = 0; i <= runs; i++) {
         const start = performance.now();
         let last;
         for (const [cmd, args] of calls) last = await t.invoke(cmd, args.ids === "last" ? { ...args, ids: last.ids } : args);
         if (i > 0) times.push(performance.now() - start);
         await new Promise((r) => setTimeout(r, 30));
       }
       return times;
     })().then(done, (e) => done("failed: " + JSON.stringify(e)));`,
    [calls, runs],
  );
  if (!Array.isArray(times)) throw new Error(`${calls[0][0]} ${times}`);
  return times;
}

// ── the data ────────────────────────────────────────────────────────────────

/** The two collections and the empty one, made once a week or when the generator changes. */
async function fixture() {
  const dir = path.join(cache, `fixture-${cards}-${notes}`);
  const made = path.join(dir, "made.json");
  const generator = path.join(here, "fixture.py");
  const version = createHash("sha256").update(readFileSync(generator)).digest("hex").slice(0, 12);
  const old = existsSync(made) ? JSON.parse(readFileSync(made, "utf8")) : null;
  if (old?.version === version && Date.now() - old.at < 7 * 86_400_000) return { dir, ...old };
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const at = (name) => path.join(dir, name);

  log("making the data: an empty profile");
  let run = await session();
  try {
    await run.app.launch();
    await run.app.welcome("Start empty");
    await soon("the choice to be saved", () => run.app.rows("select key from config where key = 'onboardingDone'").length === 1);
    await quit(run);
    cpSync(appData(run.s), at("empty"), { recursive: true });
  } finally {
    await run.s.close();
  }
  // The page's caches are of this build: the app makes its own again.
  for (const name of readdirSync(at("empty"))) if (!["profiles", "profiles.json"].includes(name)) rmSync(at(path.join("empty", name)), { recursive: true });

  const fill = (kind, count) => {
    cpSync(at("empty"), at(kind), { recursive: true });
    const p = profile(at(kind));
    return JSON.parse(python(generator, kind, path.join(p, "collection.db"), path.join(p, "collection.media"), String(count)));
  };
  log(`making the data: ${cards} cards`);
  const counts = fill("big", cards);
  run = await session(at("big"));
  try {
    // The first start brings the collection's statistics up to date.
    await run.app.launch();
    await started(run.app);
    await sleep(5000);
    await quit(run);
    rmSync(at("big"), { recursive: true });
    cpSync(appData(run.s), at("big"), { recursive: true });
  } finally {
    await run.s.close();
  }
  log(`making the data: a package of ${notes} notes`);
  fill("import", notes);
  run = await session(at("import"));
  try {
    await run.app.launch();
    await started(run.app);
    const out = path.join(run.s.root, "home", "perf.apkg");
    const options = { scope: "wholeCollection", withScheduling: false, withDeckConfigs: false, withMedia: true, legacy: false };
    await patience(run.app, 300_000);
    await commandTimes(run.app, [["export_apkg", { outPath: out, options, jobId: 1 }]], 0);
    cpSync(out, at("perf.apkg"));
  } finally {
    await run.s.close();
  }
  rmSync(at("import"), { recursive: true });
  const info = { version, at: Date.now(), counts };
  writeFileSync(made, JSON.stringify(info));
  return { dir, ...info };
}

// ── what is measured ────────────────────────────────────────────────────────

const values = {};
const mark = (name) => `(performance.getEntriesByName(${JSON.stringify(name)})[0] || {}).startTime`;
const started = (app) => soon("the first screen", () => app.wd.exec(`return ${mark("jade:first-screen")}`), 60_000);

/** Milliseconds from the start of the app's process to the deck list, in the page's own mark. */
async function startTime(s, app) {
  const ready = await started(app);
  const origin = await app.wd.exec("return performance.timeOrigin");
  const booted = Date.now() - Number(read("/proc/uptime").split(" ")[0]) * 1000;
  const process_ = booted + (Number(statOf(s.appPid())[19]) * 1000) / HZ;
  return origin + ready - process_;
}

/** Drops files from the page cache, as after a boot. Programs still running keep their own. */
const forget = (files) =>
  python("-c", "import os, sys\nfor f in sys.argv[1:]:\n    fd = os.open(f, os.O_RDONLY); os.fsync(fd); os.posix_fadvise(fd, 0, 0, os.POSIX_FADV_DONTNEED); os.close(fd)", ...files);
const LIBRARIES = ["libwebkit2gtk-4.1.so.0", "libjavascriptcoregtk-4.1.so.0", "libgtk-3.so.0"].map((l) => `/usr/lib/${l}`);
const WEBKIT = "/usr/lib/webkit2gtk-4.1";

async function starts({ s, app }, ended) {
  const db = path.join(profile(appData(s)), "collection.db");
  const webkit = existsSync(WEBKIT) ? readdirSync(WEBKIT).filter((f) => f.startsWith("WebKit")).map((f) => path.join(WEBKIT, f)) : [];
  const cold = [binary, db, ...LIBRARIES.filter(existsSync), ...webkit];
  values.coldStart = [];
  values.warmStart = [];
  for (let i = 0; i < TIMES.starts; i++)
    for (const kind of ["coldStart", "warmStart"]) {
      if (kind === "coldStart") forget(cold);
      await app.launch();
      values[kind].push(await startTime(s, app));
      // Let the work after the first screen end, so it is not part of the next start.
      await sleep(2000);
      s.processes().forEach(ended);
      await quit({ s, app });
    }
}

const COLUMNS = ["sortField", "deck", "due", "tags"];
const page = (search, mode, column, reverse = false) => [
  ["browser_search_page", { search, mode, column, reverse, offset: 0, limit: 50 }],
  ["browser_rows", { ids: "last", mode, columns: COLUMNS }],
];
async function commands({ app }) {
  const large = app.rows("select id, name from decks").find((d) => d.name === "Large").id;
  const calls = {
    decksTree: [["decks_tree", {}]],
    browseCards: page("", "cards", "sortField"),
    browseDue: page("", "cards", "due"),
    browseNotes: page("", "notes", "due"),
    searchWord: page("lantern", "cards", "sortField"),
    searchDeck: page("deck:Large", "cards", "sortField"),
    searchDueNow: page("is:due", "cards", "due"),
    streak: [["stats_study_streak", {}]],
    insights: [["stats_insights_tree", { period: "week" }]],
    deckMap: [["stats_deck_map", { deckId: large }]],
  };
  for (const [name, list] of Object.entries(calls)) values[name] = await commandTimes(app, list, TIMES.commands);
}

/** The memory of the app and its web processes, each shared page counted once, in MiB. */
function memory(s) {
  const kib = s
    .processes()
    .filter((pid) => /^(jade-app|WebKit)/.test(read(`/proc/${pid}/comm`)))
    .map((pid) => Number(/^Pss:\s+(\d+)/m.exec(read(`/proc/${pid}/smaps_rollup`))?.[1] ?? 0));
  if (kib.length < 2) throw new Error("the app's processes were not found");
  return kib.reduce((a, b) => a + b, 0) / 1024;
}

async function idle({ s }) {
  const used = () => s.processes().filter((pid) => /^(jade-app|WebKit)/.test(read(`/proc/${pid}/comm`))).reduce((sum, pid) => sum + cpuOf(pid), 0);
  const before = used();
  await sleep(TIMES.idle * 1000);
  values.idleCpu = [((used() - before) / TIMES.idle) * 100];
}

/** Goes through the main screens and keeps the time between frames for 1.5 s from each click. */
async function screens({ app }) {
  values.frames = [];
  for (const name of ["Decks", "Browse", "Statistics", "Today", "Decks", "Today"]) {
    await app.wd.exec(`window.__frames = []; let last = performance.now(); const until = last + 1500;
      const tick = (now) => { window.__frames.push(now - last); last = now; if (now < until) requestAnimationFrame(tick); };
      requestAnimationFrame((now) => { last = now; requestAnimationFrame(tick); });`);
    await app.click(name, { kinds: "nav a, nav button, aside a, aside button, [role=treeitem], a, button" });
    await sleep(1800);
    values.frames.push(...(await app.wd.exec("return window.__frames")));
  }
}

// Runs in the page: small tools for the study steps. Each wait looks once a frame, just before it is
// drawn, so what it finds is on the screen with that frame.
const STUDY = `
  const $ = (css) => document.querySelector(css);
  const until = async (what, look) => {
    const end = performance.now() + 60000;
    for (;;) {
      const now = await new Promise(requestAnimationFrame);
      if (look()) return now;
      if (performance.now() > end) throw new Error("never saw " + what);
    }
  };
  const rest = (ms) => new Promise((r) => setTimeout(r, ms));
  const drawn = () => !!$("[data-slot-role=active] iframe[data-ready=true]");
  const question = () => { const b = $("[data-show-answer]"); return b && !b.disabled && drawn(); };
  const graded = () => { const b = $("[data-rating=good]"); return b && !b.closest("[inert]") && drawn(); };
  const counts = () => [...document.querySelectorAll("main header [data-kind]")].map((e) => e.innerText).join();
  const answers = () => performance.getEntriesByName("jade:study:answer-to-next").length;
  const show = async () => {
    await until("a question", question);
    await rest(300);
    const start = performance.now();
    $("[data-show-answer]").click();
    const shown = await until("the answer", graded) - start;
    await rest(300);
    return shown;
  };`;
const inPage = async (app, body, args = []) => {
  const out = await app.wd.execAsync(
    `const done = arguments[arguments.length - 1]; const args = [...arguments]; ${STUDY}
     (async () => { ${body} })().then((v) => done({ v }), (e) => done({ e: String(e) }));`,
    args,
  );
  if (out.e) throw new Error(out.e);
  return out.v;
};

async function study({ app }) {
  await app.click("Study All");
  values.showAnswer = [];
  values.nextCard = [];
  for (let i = 0; i < TIMES.grades; i++) {
    const [shown, next] = await inPage(
      app,
      `const shown = await show();
       const before = answers();
       const start = performance.now();
       $("[data-rating=good]").click();
       return [shown, await until("the next card", () => answers() > before && question()) - start];`,
    );
    values.showAnswer.push(shown);
    values.nextCard.push(next);
  }
}

/**
 * Grade, then Ctrl+Z at once with a real key: until the card and the counts are as before. The menu
 * takes the key before the page sees it, so the time starts here, when the key is sent; the page's
 * clock and this one are the same.
 */
async function undo({ s, app }) {
  const reviews = () => app.count("revlog");
  const before = reviews();
  values.undo = [];
  for (let i = 0; i < TIMES.undos; i++) {
    await inPage(app, `await show(); window.__counts = counts(); $("[data-rating=good]").click();`);
    const start = Date.now();
    await s.press("ctrl+z");
    const back = await inPage(
      app,
      `return performance.timeOrigin + (await until("the card back", () => counts() === window.__counts && $("[data-undo-chip]").inert && question()));`,
    );
    values.undo.push(back - start);
  }
  if (reviews() !== before) throw new Error(`the undo steps left ${reviews() - before} reviews`);
}

async function imports(dir) {
  values.importApkg = [];
  for (let i = 0; i < TIMES.imports; i++) {
    const run = await session(path.join(dir, "empty"));
    try {
      const file = path.join(run.s.root, "home", "perf.apkg");
      cpSync(path.join(dir, "perf.apkg"), file);
      await run.app.launch();
      await started(run.app);
      await patience(run.app, 300_000);
      const options = { mergeNotetypes: false, updateNotes: "ifNewer", updateNotetypes: "ifNewer", withScheduling: false, withDeckConfigs: false };
      await step(`import ${i + 1}`, run.s, async () => {
        const start = performance.now();
        await commandTimes(run.app, [["import_apkg", { path: file, options, jobId: 1 }]], 0);
        values.importApkg.push(performance.now() - start);
      });
      if (run.app.count("notes") !== notes) throw new Error(`the import made ${run.app.count("notes")} notes, not ${notes}`);
    } finally {
      await run.s.close();
    }
  }
}

function bundle() {
  const [startup, total] = python(path.join(repo, "tools/gates/bundle_budget.py"), dist).split(/\s+/).map(Number);
  const base = JSON.parse(readFileSync(path.join(repo, "docs/orchestration/metrics.json"), "utf8")).bundle;
  // The same two limits as gate G7 (tools/gates/g07-perf.sh).
  return {
    bundleStartup: judge({ ...ROWS.bundleStartup, limit: Math.floor((base.startup_bytes * 110) / 100) / 1000 }, [startup / 1000]),
    bundleTotal: judge({ ...ROWS.bundleTotal, limit: Math.floor((base.bytes * 132) / 100) / 1000 }, [total / 1000]),
  };
}

// ── the run ─────────────────────────────────────────────────────────────────

async function main() {
  if (!existsSync(binary)) throw new Error(`${binary} is not there: build it first: just perf-build`);
  const began = Date.now();
  const data = await fixture();
  if (flag("data-only")) return 0;
  // What making the data left in the load average is over after a while.
  for (let i = 0; !small && i < 30 && load() > 1; i++) await sleep(10_000);
  const atStart = { loadAtStart: load(), onBattery: onBattery(), throttled: throttled() };

  const problems = [];
  const run = await session(path.join(data.dir, "big"));
  const tried = (name, work) =>
    step(name, run.s, (ended) => work(run, ended)).catch((err) => {
      problems.push(`${name}: ${err.message.split("\n")[0]}`);
      log(`${name} failed: ${err.message}`);
    });
  try {
    await tried("start-up", starts);
    await run.app.launch();
    await started(run.app);
    await patience(run.app, 120_000);
    await sleep(small ? 1000 : 10_000);
    await tried("idle", idle);
    values.memoryStart = [memory(run.s)];
    await tried("commands", commands);
    await tried("screens", screens);
    await tried("grades", study);
    await tried("undo", undo);
    values.memoryEnd = [memory(run.s)];
    const said = await run.app.seen("errors");
    if (said.length > 0) problems.push(`errors in the page: ${said.slice(0, 3).join("; ")}`);
  } finally {
    await run.s.close();
  }
  await imports(data.dir).catch((err) => problems.push(`import: ${err.message.split("\n")[0]}`));

  const sizes = bundle();
  const rows = Object.entries(ROWS).map(([name, row]) => sizes[name] ?? judge(row, values[name]));
  const git = (...args) => execFileSync("/usr/bin/git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  const head = git("rev-parse", "HEAD");
  // `pass.sh build` leaves the commit next to the app it built; a debug or strange build has none.
  const builtFrom = read(path.join(path.dirname(binary), "built-from")).trim();
  const reasons = objections({ ...atStart, steps, full: cards >= FULL.cards && notes >= FULL.notes, builtFrom, head });
  const lines = [
    `# Speed budgets, ${new Date(began).toISOString().slice(0, 16)}Z`,
    "",
    reasons.length === 0 ? "**VALID**" : `**NOT VALID, don't use these numbers:**\n${reasons.map((r) => `- ${r}`).join("\n")}`,
    ...(problems.length > 0 ? ["", "**Steps that failed:**", ...problems.map((p) => `- ${p}`)] : []),
    "",
    table(rows),
    "",
    `Collection: ${JSON.stringify(data.counts)}; package: ${notes} notes. App from commit ${builtFrom.slice(0, 9) || "unknown"}, built ${execFileSync("/usr/bin/date", ["-r", binary, "+%F %H:%M"], { encoding: "utf8" }).trim()}.`,
    `Machine: ${/model name\s*: (.*)/.exec(read("/proc/cpuinfo"))?.[1]}, load ${atStart.loadAtStart} at the start, slowed down by heat ${throttled() - atStart.throttled} times. The run took ${Math.round((Date.now() - began) / 60_000)} min.`,
    "",
    "| Step | Seconds | Other programs, cores | Load after |",
    "|---|---|---|---|",
    ...Object.entries(steps).map(([name, s]) => `| ${name} | ${Math.round(s.seconds)} | ${s.foreign.toFixed(2)} | ${s.load} |`),
  ];
  const out = path.join(cache, "results", `${new Date(began).toISOString().replace(/[:.]/g, "-")}`);
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(`${out}.md`, `${lines.join("\n")}\n`);
  writeFileSync(`${out}.json`, JSON.stringify({ values, steps, atStart, reasons, problems }, null, 1));
  console.log(`${lines.join("\n")}\n\nSaved: ${out}.md`);
  return problems.length > 0 && reasons.length === 0 ? 1 : exitCode(rows, reasons);
}

process.exitCode = await main();
