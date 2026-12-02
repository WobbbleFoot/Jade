// Real-webview smoke test (REAL-WEBVIEW-SMOKE): drives the real jade-app binary in WebKitGTK
// through WebKitWebDriver. Run with `just smoke` (see tools/smoke/README.md).
//
//   SMOKE_MODE=dev   (default) debug binary + Vite dev server on :1420, like `just dev`  (R23)
//   SMOKE_MODE=dist  binary built with tauri/custom-protocol + `pnpm -C app build` dist  (packaged)
//
// Everything runs against a throwaway XDG tree; the owner's profile is never touched.

import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { WebDriver, sleep } from "./webdriver.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const mode = process.env.SMOKE_MODE ?? "dev";
const targetDir = process.env.CARGO_TARGET_DIR ?? cargoTargetDir();
const binary = path.resolve(repo, process.env.SMOKE_BIN ?? path.join(targetDir, "debug", "jade-app"));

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
const fixture = path.join(repo, "crates/testkit/fixtures/parity/packages/latest-noscheduling.apkg");
const DRIVER_PORT = Number(process.env.SMOKE_DRIVER_PORT ?? 4455);
const PLACEHOLDER = "This window is coming soon.";

/** @type {import("node:child_process").ChildProcess[]} */
const children = [];
let root;
let wd;

function startProcess(cmd, args, env, label) {
  const child = spawn(cmd, args, { env, stdio: ["ignore", "pipe", "pipe"], cwd: repo, detached: true });
  const tail = [];
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (d) => {
      tail.push(`[${label}] ${d}`);
      if (tail.length > 200) tail.shift();
    });
  }
  child.tail = tail;
  children.push(child);
  return child;
}

/** Stops a child we started and everything it spawned (they share its process group). */
function killGroup(child, signal) {
  try {
    process.kill(-child.pid, signal);
  } catch {
    /* already gone */
  }
}

async function waitHttp(url, ms) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(2000) })).ok) return;
    } catch {
      /* not up yet */
    }
    if (Date.now() > end) throw new Error(`${url} did not come up`);
    await sleep(300);
  }
}

/** Invokes a Tauri command from the page, as the app's own code does. */
async function invoke(cmd, args) {
  const r = await wd.execAsync(
    `const [cmd, args, done] = arguments;
     window.__TAURI_INTERNALS__.invoke(cmd, args).then(
       (v) => done({ ok: true, v }), (e) => done({ ok: false, e: String(e && e.message || JSON.stringify(e)) }));`,
    [cmd, args],
  );
  assert.ok(r.ok, `${cmd} failed: ${r.e}`);
  return r.v;
}

/** Clicks the first element whose visible text is exactly `label` (role-agnostic). */
async function clickByText(label, scopeCss = "body") {
  const ok = await wd.exec(
    `const [label, scope] = arguments;
     const els = [...document.querySelector(scope).querySelectorAll("button, a, [role=treeitem], [role=button], [role=menuitem]")];
     const el = els.find((e) => (e.textContent || "").trim() === label || e.getAttribute("aria-label") === label);
     if (!el) return false; el.click(); return true;`,
    [label, scopeCss],
  );
  assert.ok(ok, `no clickable element labelled "${label}"; page text: ${JSON.stringify((await bodyText()).slice(0, 400))}`);
}

const bodyText = () => wd.exec("return document.body ? document.body.innerText : ''");

before(async () => {
  assert.ok(existsSync(binary), `${binary} not built (run \`just smoke\`)`);
  root = mkdtempSync(path.join(tmpdir(), "jade-smoke-"));
  const env = {
    ...process.env,
    XDG_DATA_HOME: path.join(root, "data"),
    XDG_CONFIG_HOME: path.join(root, "config"),
    XDG_CACHE_HOME: path.join(root, "cache"),
    TAURI_WEBVIEW_AUTOMATION: "true",
  };
  const log = (m) => process.env.SMOKE_DEBUG && console.error(`[smoke] ${m}`);
  log("start");
  if (mode === "dev") {
    startProcess("pnpm", ["-C", "app", "exec", "vite", "--port", "1420", "--strictPort"], process.env, "vite");
    await waitHttp("http://[::1]:1420/", 60_000);
  }
  log("vite up");
  startProcess("WebKitWebDriver", [`--port=${DRIVER_PORT}`], env, "driver");
  wd = new WebDriver(`http://127.0.0.1:${DRIVER_PORT}`);
  await wd.waitReady();
  log("driver up");
  await wd.start(binary);
  log("session up");
  // The first window is the main window.
  await wd.waitFor("the app frame", async () => (await bodyText()).includes("Today"), 60_000);
});

after(async () => {
  await wd?.stop();
  for (const child of children) killGroup(child, "SIGTERM");
  await sleep(500);
  for (const child of children) if (child.exitCode === null) killGroup(child, "SIGKILL");
  if (root) rmSync(root, { recursive: true, force: true });
});

describe(`real webview (${mode})`, () => {
  it("(a) draws a card inside the sandboxed card frame", async () => {
    await invoke("import_apkg", {
      path: fixture,
      options: {
        mergeNotetypes: true,
        updateNotes: "never",
        updateNotetypes: "never",
        withScheduling: false,
        withDeckConfigs: false,
      },
      jobId: 1,
    });
    // A raw invoke bypasses the UI's cache invalidation, so reload to show the imported deck.
    await wd.exec("location.reload()");
    await wd.waitFor("Study All on Today", async () => (await clickByText("Study All")) ?? true, 30_000);
    // The Reviewer keeps spare frames: look inside every frame that reports drawn (data-ready)
    // for the card's text. The frame is another origin; the driver can still enter it.
    const text = await wd.waitFor("a drawn card frame with the card's text", async () => {
      const frames = await wd.find("iframe[data-ready=true]");
      const all = await wd.find("iframe");
      for (const id of frames) {
        const index = all.indexOf(id);
        await wd.switchFrame(index);
        try {
          const t = await wd.exec("return (document.getElementById('qa') || {}).textContent || ''");
          if (t.trim()) return t.trim();
        } finally {
          await wd.switchFrame(null);
        }
      }
      return null;
    }, 30_000);
    assert.match(text, /\w/);
    if (mode === "dist") {
      // Packaged build: the frame is served by the `jade-card` protocol (`http://jade-card.frame.localhost` on
      // WebView2), not by a dev server.
      const srcs = await Promise.all((await wd.find("iframe[data-ready]")).map((id) => wd.attr(id, "src")));
      assert.ok(
        srcs.some((s) => /^(jade-card:\/\/localhost\/|http:\/\/jade-card\.frame\.localhost\/)/.test(s ?? "")),
        `no frame served by jade-card: ${JSON.stringify(srcs)}`,
      );
    }
    // Card HTML never enters the app's own document (ADR-0006).
    assert.ok(!(await bodyText()).includes(text), "card text leaked into the app DOM");
  });

  it("(c) R27: the Add window is the real Add screen, not the placeholder", async () => {
    const before = new Set(await wd.windows());
    await invoke("windows_open", { window: "add" });
    const handle = await wd.waitFor("the Add window", async () => {
      const now = await wd.windows();
      return now.find((h) => !before.has(h));
    });
    await wd.switchTo(handle);
    // Wait for a positive sign of the Add screen (WIRE-WINDOWS's landmark), not a fixed time.
    await wd.waitFor("the Add screen or the placeholder", async () => {
      const t = await bodyText();
      const real = await wd.exec("return !!document.querySelector('main[data-window=\"add\"]')");
      return real || t.includes(PLACEHOLDER);
    });
    const text = await bodyText();
    assert.ok(
      await wd.exec("return !!document.querySelector('main[data-window=\"add\"]')"),
      "Add window has no main[data-window=add] landmark",
    );
    assert.ok(!text.includes(PLACEHOLDER), `Add window shows the placeholder: ${JSON.stringify(text.slice(0, 120))}`);
    assert.ok(text.trim().length > 0, "Add window is blank");
  });
});
