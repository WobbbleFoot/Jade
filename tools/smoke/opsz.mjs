// R31: does the real webview draw Inter at the optical size its type size calls for? Measures in
// the real app (debug athena-app + Vite on :1420 + WebKitWebDriver, throwaway profile), like the
// smoke test (README.md). apple-designer's protocol, LOG 2026-11-29T22:31Z.
//
//   node tools/smoke/opsz.mjs                    print the widths
//   node tools/smoke/opsz.mjs --expect-applied   exit 1 unless every real heading is drawn at its
//                                                optical size (for AW-PRIM's R31 fix)
//
// Two measurements:
//   probe     "14 cards today." in "Inter Variable" 600, letter-spacing -0.022em, at each size:
//             (auto) font-optical-sizing auto, no variation settings; (opsz N) the size clamped
//             to Inter's 14..32 range; (opsz 14) the text optical size. auto = opsz N means the
//             engine applies optical sizing itself; auto = opsz 14 means it does not.
//   headings  every visible h1/h2 on the first screen, as drawn, then with the heading and each
//             element inside it set to its own size's optical size (!important inline, other axes
//             kept, restored afterwards). Equal = drawn as intended.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebDriver, sleep } from "./webdriver.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const targetDir = process.env.CARGO_TARGET_DIR ?? cargoTargetDir();
const binary = path.resolve(repo, process.env.SMOKE_BIN ?? path.join(targetDir, "debug", "athena-app"));

/** Cargo's target dir: an agent worktree's .cargo/config.toml may move it (TOOLING-2). */
function cargoTargetDir() {
  try {
    const meta = execFileSync("cargo", ["metadata", "--no-deps", "--offline", "--format-version", "1"], {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return JSON.parse(meta).target_directory;
  } catch {
    return path.join(repo, "target");
  }
}
const DRIVER_PORT = Number(process.env.SMOKE_DRIVER_PORT ?? 4455);
const expectApplied = process.argv.includes("--expect-applied");
const SIZES = [22, 26, 44, 72]; // the app's large type today (LOG 2026-11-30) and the protocol size
const TOLERANCE_PX = 0.5;

const children = [];
const start = (cmd, args, env) => {
  const c = spawn(cmd, args, { env, stdio: "ignore", cwd: repo, detached: true });
  children.push(c);
};
const root = mkdtempSync(path.join(tmpdir(), "athena-opsz-"));
const env = {
  ...process.env,
  XDG_DATA_HOME: path.join(root, "data"),
  XDG_CONFIG_HOME: path.join(root, "config"),
  XDG_CACHE_HOME: path.join(root, "cache"),
  TAURI_WEBVIEW_AUTOMATION: "true",
};

const MEASURE = `const [sizes, done] = arguments;
(async () => {
  await document.fonts.ready;
  const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const clamp = (px) => Math.min(32, Math.max(14, px));
  const span = (px, variation) => {
    const s = document.createElement("span");
    s.textContent = "14 cards today.";
    Object.assign(s.style, { fontFamily: '"Inter Variable"', fontSize: px + "px", fontWeight: "600",
      letterSpacing: "-0.022em", whiteSpace: "nowrap", position: "absolute", left: "0", top: "0",
      fontOpticalSizing: "auto", fontVariationSettings: variation });
    document.body.appendChild(s);
    return s;
  };
  const probe = [];
  for (const px of sizes) {
    await document.fonts.load('600 ' + px + 'px "Inter Variable"');
    const els = [span(px, "normal"), span(px, '"opsz" ' + clamp(px)), span(px, '"opsz" 14')];
    await frame();
    const [auto, opsz, text] = els.map((e) => e.getBoundingClientRect().width);
    els.forEach((e) => e.remove());
    probe.push({ px, opszValue: clamp(px), auto, opsz, opsz14: text });
  }
  const width = (el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().width; };
  // The intended optical size goes on the heading AND every element inside it, each at its own
  // size, as an !important inline style (it beats any stylesheet rule, including a universal
  // selector), keeping any other axes. Otherwise a fix applied to descendants would be measured
  // against itself and pass by construction (apple-designer, 2026-11-30).
  const withOpsz = (v, n) => [...(v === "normal" ? [] : v.split(",").map((s) => s.trim()).filter((s) => !/^["']opsz["']/.test(s))), '"opsz" ' + n].join(", ");
  const headings = [];
  for (const el of document.querySelectorAll("h1, h2")) {
    if (!el.getClientRects().length) continue;
    const cs = getComputedStyle(el);
    const px = parseFloat(cs.fontSize);
    const drawn = width(el);
    const targets = [el, ...el.querySelectorAll("*")];
    const saved = targets.map((t) => [t, t.style.getPropertyValue("font-variation-settings"), t.style.getPropertyPriority("font-variation-settings")]);
    const wanted = targets.map((t) => { const s = getComputedStyle(t); return withOpsz(s.fontVariationSettings, clamp(parseFloat(s.fontSize))); });
    targets.forEach((t, i) => t.style.setProperty("font-variation-settings", wanted[i], "important"));
    await frame();
    const intended = width(el);
    for (const [t, value, priority] of saved) {
      if (value) t.style.setProperty("font-variation-settings", value, priority);
      else t.style.removeProperty("font-variation-settings");
    }
    headings.push({ tag: el.tagName.toLowerCase(), text: el.textContent.trim().slice(0, 40), px,
      family: cs.fontFamily, variation: cs.fontVariationSettings, drawn, intended });
  }
  done({ check: document.fonts.check('600 72px "Inter Variable"'), probe, headings });
})().catch((e) => done({ err: String(e) }));`;

let wd;
let failed = false;
try {
  if (!existsSync(binary)) throw new Error(`${binary} not built (cargo build -p athena-app)`);
  start("pnpm", ["-C", "app", "exec", "vite", "--port", "1420", "--strictPort"], process.env);
  for (let end = Date.now() + 60_000; ; ) {
    try {
      if ((await fetch("http://[::1]:1420/", { signal: AbortSignal.timeout(2000) })).ok) break;
    } catch {
      /* not up yet */
    }
    if (Date.now() > end) throw new Error("vite did not come up on :1420 (is `just dev` running?)");
    await sleep(300);
  }
  start("WebKitWebDriver", [`--port=${DRIVER_PORT}`], env);
  wd = new WebDriver(`http://127.0.0.1:${DRIVER_PORT}`);
  await wd.waitReady();
  await wd.start(binary);
  await wd.waitFor("the app frame", async () => !!(await wd.exec("return !!document.querySelector('main h1')")), 60_000);
  const r = await wd.execAsync(MEASURE, [SIZES]);
  if (r.err) throw new Error(r.err);
  const f = (n) => n.toFixed(3).padStart(9);
  console.log(`fonts.check 600 72px "Inter Variable": ${r.check}`);
  console.log("probe   size  opsz      auto   opsz N  opsz 14  engine applies optical size?");
  for (const p of r.probe) {
    const applied = Math.abs(p.auto - p.opsz) <= TOLERANCE_PX;
    const same = Math.abs(p.opsz - p.opsz14) <= TOLERANCE_PX;
    console.log(`       ${String(p.px).padStart(5)} ${String(p.opszValue).padStart(5)} ${f(p.auto)} ${f(p.opsz)} ${f(p.opsz14)}  ${same ? "n/a (same size)" : applied ? "yes" : "NO"}  ${same ? "" : `(+${(((p.auto - p.opsz) / p.opsz) * 100).toFixed(2)} %)`}`);
  }
  console.log("heading size     drawn  intended  ok   text");
  for (const h of r.headings) {
    const ok = Math.abs(h.drawn - h.intended) <= TOLERANCE_PX;
    if (!ok && h.px > 14) failed = true;
    console.log(`  ${h.tag.padEnd(5)} ${String(h.px).padStart(4)} ${f(h.drawn)} ${f(h.intended)}  ${ok ? "yes" : "NO "}  ${JSON.stringify(h.text)} [${h.variation}]`);
  }
  if (!r.headings.length) {
    console.log("no visible h1/h2 found");
    failed = true;
  }
} finally {
  await wd?.stop().catch(() => {});
  for (const c of children) {
    try {
      process.kill(-c.pid, "SIGTERM");
    } catch {
      /* gone */
    }
  }
  await sleep(500);
  for (const c of children) {
    try {
      process.kill(-c.pid, "SIGKILL");
    } catch {
      /* gone */
    }
  }
  rmSync(root, { recursive: true, force: true });
}
if (expectApplied && failed) {
  console.error("R31: a heading is not drawn at its optical size");
  process.exit(1);
}
