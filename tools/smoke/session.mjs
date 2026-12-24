// A private desktop for the real app (REAL-APP-WALK): its own home, data folders, D-Bus, display
// and sound, so a run can never open the owner's collection or show anything on the owner's screen.
//
// Three layers, each enough on its own:
//   1. the environment holds only names from a list, and every folder in it is under one root;
//   2. bubblewrap hides the real home, /run, /tmp and the sound devices from every process;
//   3. the running processes are read back through /proc and `ss`; a leak kills the session.

import { execFileSync, spawn } from "node:child_process";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { WebDriver, sleep } from "./webdriver.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

/** `jade_core::brand::APP_ID`: the name of the app's folders. */
export const APP_ID = "io.github.wobbblefoot.jade";
/** The id before that. The first start of the app copies its folders (`profile/migrate.rs`). */
export const PREVIOUS_APP_ID = "io.github.wobbblefoot.athena";
const DISPLAY_NAME = "jade-walk";
const MARK = "JADE_WALK_ROOT";
/** From the password file, not `$HOME`: a wrong `$HOME` must not decide what counts as the owner's. */
const OWNER_HOME = userInfo().homedir;

const foldersOf = (id) => [".local/share", ".config", ".cache", ".local/state"].map((d) => path.join(OWNER_HOME, d, id));
/** The folders the owner's own Jade uses, and the ones it used before. */
export const ownerFolders = () => [...foldersOf(APP_ID), ...foldersOf(PREVIOUS_APP_ID)];

const inside = (file, dir) => file === dir || file.startsWith(dir + path.sep);

/** `file` with every link in its existing part followed. */
function resolved(file) {
  const rest = [];
  let at = path.resolve(file);
  while (!existsSync(at)) {
    rest.unshift(path.basename(at));
    at = path.dirname(at);
  }
  return path.join(realpathSync(at), ...rest);
}

const FOLDERS = {
  HOME: "home",
  XDG_DATA_HOME: "data",
  XDG_CONFIG_HOME: "config",
  XDG_CACHE_HOME: "cache",
  XDG_STATE_HOME: "state",
  XDG_RUNTIME_DIR: "run",
  TMPDIR: "tmp",
};

/** The whole environment of every process the walk starts. */
export function walkEnv(root) {
  const real = resolved(root);
  const bad = [OWNER_HOME, ...ownerFolders()].some((d) => inside(d, real)) || ownerFolders().some((d) => inside(real, d));
  if (bad || real === path.sep) throw new Error(`${root} cannot be the walk's root: it holds or sits in the owner's folders`);
  return {
    ...Object.fromEntries(Object.entries(FOLDERS).map(([name, dir]) => [name, path.join(root, dir)])),
    PATH: `${path.join(root, "bin")}:/usr/bin`,
    LANG: "C.UTF-8",
    [MARK]: root,
    DBUS_SESSION_BUS_ADDRESS: `unix:path=${path.join(root, "run/bus")}`,
    // Nothing listens there: the system bus is out of reach on purpose.
    DBUS_SYSTEM_BUS_ADDRESS: `unix:path=${path.join(root, "run/no-system-bus")}`,
    WAYLAND_DISPLAY: DISPLAY_NAME,
    XDG_SESSION_TYPE: "wayland",
    GDK_BACKEND: "wayland",
    GSETTINGS_BACKEND: "memory",
    // Without these, a file dialog starts gvfs, whose helpers look for other computers on the network.
    GIO_USE_VFS: "local",
    GIO_USE_VOLUME_MONITOR: "unix",
    // Card sound plays into a sink that throws it away, at the speed of a real one.
    GST_PLUGIN_FEATURE_RANK: "fakeaudiosink:MAX,pulsesink:NONE,alsasink:NONE,pipewiresink:NONE",
    TAURI_WEBVIEW_AUTOMATION: "true",
    RUST_BACKTRACE: "1",
  };
}

const REQUIRED = [...Object.keys(FOLDERS), "DBUS_SESSION_BUS_ADDRESS", "DBUS_SYSTEM_BUS_ADDRESS", "WAYLAND_DISPLAY"];
/** Set by the driver, D-Bus or WebKit for the processes they start. */
const ADDED_LATER = /^(GTK_IM_MODULE$|IBUS_|WEBKIT_|WEBKIT2_|DBUS_STARTER_|GIO_LAUNCHED_|GST_|GDK_|GTK_OVERLAY_SCROLLING$|PWD$|OLDPWD$|SHLVL$|_$|INVOCATION_ID$)/;

/** What in `env` could reach the owner's session or data. Empty when it is isolated. */
export function envLeaks(env, root) {
  const real = resolved(root);
  const allowed = walkEnv(root);
  const leaks = REQUIRED.filter((name) => !env[name]).map((name) => `${name} is not set`);
  for (const [name, value] of Object.entries(env)) {
    if (name in FOLDERS) {
      if (!path.isAbsolute(value) || !inside(resolved(value), real)) leaks.push(`${name}=${value} is outside the root`);
    } else if (name.startsWith("DBUS_") && name.endsWith("_ADDRESS")) {
      const file = /^unix:path=([^,;]+)(,guid=[0-9a-f]+)?$/.exec(value)?.[1];
      if (!file || !inside(resolved(file), real)) leaks.push(`${name}=${value} is not the private bus`);
    } else if (name in allowed) {
      if (value !== allowed[name] && !name.startsWith("GST_")) leaks.push(`${name}=${value} is not the walk's`);
    } else if (!ADDED_LATER.test(name)) leaks.push(`${name} is not on the list`);
  }
  return leaks;
}

/**
 * What a running process holds that it must not: `name`, `env` and `files` as /proc shows them.
 * GTK reads its icons in a "glycin" process, which has a sandbox of its own with an emptied
 * environment and its own home: only what it does have is checked.
 */
export function processLeaks({ name = "", env, files }, root) {
  const real = resolved(root);
  const icons = name.startsWith("glycin-") && env.HOME === "/tmp-home";
  const forbidden = [OWNER_HOME, "/run", "/dev/snd", "/tmp/.X11-unix"];
  return [
    ...envLeaks(icons ? { ...walkEnv(root), ...env, HOME: walkEnv(root).HOME } : env, root),
    ...files.filter((f) => !inside(f, real) && forbidden.some((d) => inside(f, d))).map((f) => `open file ${f}`),
  ];
}

/**
 * Unix sockets between a process of ours and one that is not, from `ss -xpH`. `test` is the test's
 * own process, which holds the other end of their input and output.
 */
export function peerLeaks(ss, ours, { root = null, test = null } = {}) {
  const sockets = new Map();
  for (const line of ss.split("\n")) {
    const m = /^\S+\s+\S+\s+\d+\s+\d+\s+(\S+)\s+(\d+)\s+\S+\s+(\d+)\s*(.*)$/.exec(line);
    if (m) sockets.set(m[2], { name: m[1], peer: m[3], pids: [...m[4].matchAll(/pid=(\d+)/g)].map((p) => Number(p[1])) });
  }
  const leaks = [];
  for (const s of sockets.values()) {
    if (!s.pids.some((p) => ours.has(p)) || s.peer === "0") continue;
    const other = sockets.get(s.peer);
    if (!other || other.pids.some((p) => ours.has(p) || p === test)) continue;
    // A connection no process has accepted yet: ours when it is our own socket file.
    if (other.pids.length === 0 && root && inside(other.name, root)) continue;
    leaks.push(`pid ${s.pids.join()} is connected to ${other.name} (pid ${other.pids.join() || "unknown"})`);
  }
  return leaks;
}

/** bubblewrap's arguments: the real home, runtime, /tmp and sound folders are empty for the app. */
export function sandboxArgs(root, binary) {
  return [
    "--die-with-parent",
    ...["--dev-bind", "/", "/"],
    ...["/run", "/tmp", OWNER_HOME, "/dev/snd"].flatMap((d) => ["--tmpfs", d]),
    // The compositor finds the graphics card through udev's database.
    ...["--ro-bind-try", "/run/udev", "/run/udev"],
    ...["--ro-bind-try", binary, binary],
    ...["--bind", root, root],
    ...["--chdir", root],
  ];
}

/** Within ten minutes of the 4:00 day change (core reads the system clock). */
export function nearRollover(now = new Date()) {
  return Math.abs(now.getHours() * 60 + now.getMinutes() - 240) <= 10;
}

/**
 * Runs a check that is red because of a known bug (`bug` names its audit row) and returns the
 * failed assertion's message. Fails when the check turns green, so the mark cannot outlive the
 * bug, and passes on any other error, so a broken walk is never taken for the bug.
 */
export async function expectKnown(bug, check) {
  try {
    await check();
  } catch (err) {
    if (err instanceof assert.AssertionError) return err.message;
    throw err;
  }
  throw new Error(`${bug} looks fixed: this check is green now. Remove its knownBug mark.`);
}

/**
 * Name, size and time of every file in the owner's app folders. Never opens one. The folders of the
 * previous id are not even listed: nothing writes in them any more, so their own time is enough.
 */
function ownerSnapshot() {
  const seen = {};
  for (const dir of foldersOf(PREVIOUS_APP_ID)) {
    const s = lstatSync(dir, { throwIfNoEntry: false });
    if (s) seen[dir] = `${s.size} ${s.mtimeMs}`;
  }
  const walk = (dir) => {
    for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
      const file = path.join(dir, entry.name);
      const s = lstatSync(file, { throwIfNoEntry: false });
      if (s) seen[file] = `${s.size} ${s.mtimeMs}`;
      if (entry.isDirectory()) walk(file);
    }
  };
  foldersOf(APP_ID).forEach(walk);
  return seen;
}

const readProc = (pid, name) => {
  try {
    return readFileSync(`/proc/${pid}/${name}`, "utf8");
  } catch {
    return ""; // gone, or another user's
  }
};
const pids = () => readdirSync("/proc").filter((d) => /^\d+$/.test(d)).map(Number);
const environOf = (pid) =>
  Object.fromEntries(
    readProc(pid, "environ")
      .split("\0")
      .filter(Boolean)
      .map((kv) => [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)]),
  );
function filesOf(pid) {
  try {
    return readdirSync(`/proc/${pid}/fd`).flatMap((fd) => {
      try {
        return [readlinkSync(`/proc/${pid}/fd/${fd}`)];
      } catch {
        return []; // closed meanwhile
      }
    });
  } catch {
    return null; // not readable
  }
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Logs the call instead of starting a program outside the walk. */
const FAKE_OPENER = `#!/bin/sh
printf '%s %s\\n' "\${0##*/}" "$*" >> "$${MARK}/opened.log"
`;

export class Session {
  #children = [];
  #owner = ownerSnapshot();
  #ownerRan = false;
  #keys = null;
  #replies = [];

  /** Starts the private bus, display, keyboard and driver, but not the app. */
  static async open(binary, { inputMethod = false } = {}) {
    if (!existsSync(binary)) throw new Error(`${binary} is not built`);
    if (nearRollover()) throw new Error("too close to the 4:00 day change: start again in a few minutes");
    const s = new Session();
    s.binary = realpathSync(binary);
    s.inputMethod = inputMethod;
    s.root = realpathSync(mkdtempSync(path.join(tmpdir(), "jw-")));
    // A socket's path is limited to 107 bytes.
    if (s.root.length > 80) throw new Error(`${s.root} is too long for a socket path: set a shorter TMPDIR`);
    try {
      await s.#start();
    } catch (err) {
      const log = s.log();
      await s.close();
      throw new Error(`${err.message}\n${log}`, { cause: err });
    }
    return s;
  }

  async #start() {
    // Interrupted (Ctrl+C, a test runner's timeout): stop everything all the same.
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
      process.once(signal, () => {
        this.#kill("SIGKILL");
        rmSync(this.root, { recursive: true, force: true, maxRetries: 3 });
        process.exit(1);
      });
    this.env = walkEnv(this.root);
    for (const dir of [...Object.values(FOLDERS), "bin"]) mkdirSync(path.join(this.root, dir), { mode: 0o700 });
    for (const name of ["xdg-open", "gio", "gio-launch-desktop", "gnome-open", "kde-open"]) {
      writeFileSync(path.join(this.root, "bin", name), FAKE_OPENER);
      chmodSync(path.join(this.root, "bin", name), 0o755);
    }
    const leaks = envLeaks(this.env, this.root);
    if (leaks.length > 0) throw new Error(`not isolated, nothing was started:\n${leaks.join("\n")}`);

    const run = (name) => path.join(this.root, "run", name);
    // The first sound of a new user makes WebKit scan every GStreamer plugin, and the page stands
    // still meanwhile (2 s, far longer on a busy disk). A user has that once; a run, in every session.
    const scan = this.#spawn("plugins", "/usr/bin/gst-inspect-1.0", ["fakeaudiosink"]);
    await new Promise((resolve) => scan.once("close", resolve));
    if (scan.exitCode !== 0) throw new Error("the GStreamer plugins could not be listed");
    this.#children.splice(this.#children.indexOf(scan), 1);
    this.#spawn("bus", "/usr/bin/dbus-daemon", ["--session", "--nofork", "--nopidfile", `--address=unix:path=${run("bus")}`]);
    await this.#until("the private bus", () => existsSync(run("bus")));
    this.#spawn("display", "/usr/bin/mutter", [
      ...["--headless", "--no-x11", "--wayland", `--wayland-display=${DISPLAY_NAME}`],
      ...["--virtual-monitor", "1400x1000"],
    ]);
    await this.#until("the private display", () => existsSync(run(DISPLAY_NAME)));

    this.#keys = this.#spawn("keys", "/usr/bin/python3", ["-I", path.join(here, "keys.py")]);
    this.#replies = createInterface({ input: this.#keys.stdout })[Symbol.asyncIterator]();
    await this.#reply();

    if (this.inputMethod) await this.#startInputMethod();
    const port = await freePort();
    this.#spawn("driver", "/usr/bin/WebKitWebDriver", [`--port=${port}`]);
    this.wd = new WebDriver(`http://127.0.0.1:${port}`);
    await this.wd.waitReady();
  }

  /** ime.py's input method, for the app only: GTK asks the ibus-daemon of this session. */
  async #startInputMethod() {
    const address = `unix:path=${path.join(this.root, "run/ibus")}`;
    this.env = { ...this.env, GTK_IM_MODULE: "ibus", IBUS_ADDRESS: address };
    this.#spawn("ibus", "/usr/bin/ibus-daemon", ["--panel=disable", "--config=disable", `--address=${address}`]);
    await this.#until("ibus", () => existsSync(path.join(this.root, "run/ibus")));
    await this.startHelper("ime.py");
  }

  /** Starts a Python helper of this folder, gives it when it said "ready"; `lines` is what it says. */
  async startHelper(script, ...args) {
    const helper = this.#spawn(script, "/usr/bin/python3", ["-I", path.join(here, script), ...args]);
    helper.lines = [];
    createInterface({ input: helper.stdout }).on("line", (line) => helper.lines.push(line));
    await this.#until(`${script} to be ready`, () => helper.lines.includes("ready"));
    return helper;
  }

  /**
   * Starts the app's program the way the desktop does, without the driver: a second launch, or two at
   * once. It may end by itself. Gives the process (`exitCode`, `tail`).
   */
  startAgain(...args) {
    const child = this.#spawn("second", this.binary, args);
    child.mayEnd = true;
    return child;
  }
  /** Every running process of the app's program. */
  appPids() {
    return this.processes().filter((pid) => this.#isApp(pid));
  }

  /** Starts the app, then proves through /proc that it is isolated. Kills everything if not. */
  async launch(args = []) {
    await this.wd.start(this.binary, args);
    // A window gets its keyboard with the first key pressed, and misses that key.
    await this.press("shift");
    try {
      await this.#until("the app's own collection file", () => this.collection() !== null);
      this.evidence = this.assertIsolated();
    } catch (err) {
      const log = this.log();
      this.#kill("SIGKILL");
      throw new Error(`${err.message}\n${log}`, { cause: err });
    }
  }

  /**
   * Starts the app without the driver: for a start that shows no page, or ends by itself. `mounts`
   * are more arguments for bubblewrap. `ended` of the process it returns gives its exit code.
   */
  run(args = [], mounts = []) {
    const child = this.#spawn("start", this.binary, args, mounts);
    child.ended = new Promise((resolve) => {
      child.once("close", (code) => {
        this.#children.splice(this.#children.indexOf(child), 1);
        resolve(code);
      });
    });
    return child;
  }

  /** Every process of this session: started by us, or carrying our root in its environment. */
  processes() {
    const groups = new Set(this.#children.map((c) => c.pid));
    return pids().filter((pid) => {
      const session = Number(readProc(pid, "stat").split(") ").at(-1)?.split(" ")[3]);
      return groups.has(session) || environOf(pid)[MARK] === this.root;
    });
  }

  appPid() {
    return this.processes().find((pid) => this.#isApp(pid)) ?? null;
  }
  #isApp(pid) {
    return readProc(pid, "cmdline").split("\0")[0] === this.binary;
  }

  /** The collection file the app holds open, or null. */
  collection() {
    const pid = this.appPid();
    return (pid && filesOf(pid)?.find((f) => f.endsWith("/collection.db"))) || null;
  }

  /** Throws when a process of the session reaches outside it. Returns what was read. */
  assertIsolated() {
    const ours = this.processes();
    const app = this.appPid();
    const db = this.collection();
    const leaks = [];
    if (!app) leaks.push("the app is not running");
    if (!db || !inside(db, this.root)) leaks.push(`the open collection is ${db}`);
    const checked = [];
    for (const pid of ours) {
      const name = readProc(pid, "comm").trim();
      const files = filesOf(pid);
      const env = environOf(pid);
      if (files === null || Object.keys(env).length === 0) {
        // Gone since it was listed: nothing to read. Still there: unreadable, so unproven.
        const state = readProc(pid, "stat").split(") ").at(-1)?.[0];
        if (state && state !== "Z") leaks.push(`${name} (${pid}) cannot be read`);
        continue;
      }
      leaks.push(...processLeaks({ name, env, files }, this.root).map((l) => `${name} (${pid}): ${l}`));
      checked.push({ pid, name, files: files.length, home: env.HOME, display: env.DISPLAY ?? null, wayland: env.WAYLAND_DISPLAY, bus: env.DBUS_SESSION_BUS_ADDRESS });
    }
    const ss = execFileSync("/usr/bin/ss", ["-xpH"], { encoding: "utf8", maxBuffer: 1 << 26 });
    leaks.push(...peerLeaks(ss, new Set(ours), { root: this.root, test: process.pid }));
    if (leaks.length > 0) throw new Error(`NOT ISOLATED:\n${leaks.join("\n")}`);
    this.#ownerRan ||= pids().some((pid) => readProc(pid, "comm").trim() === "jade-app" && !ours.includes(pid));
    return { collection: db, processes: checked };
  }

  /** Presses real keys on the private display: `"ctrl+b"`, `"Return"`. */
  async press(...combos) {
    for (const combo of combos) await this.#send({ combo });
  }
  async type(text) {
    await this.#send({ text });
  }
  /** Moves the pointer by this much, and presses or releases its left button. */
  async move(dx, dy) {
    await this.#send({ move: [dx, dy] });
  }
  async button(down) {
    await this.#send({ button: down });
  }
  async #send(message) {
    this.#keys.stdin.write(`${JSON.stringify(message)}\n`);
    await this.#reply();
  }
  async #reply() {
    const { value } = await this.#replies.next();
    if (value !== "ok") throw new Error(`keys.py: ${value ?? "it ended"}`);
  }

  /** What the fake `xdg-open` was asked to open. */
  opened() {
    const file = path.join(this.root, "opened.log");
    return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : [];
  }

  /** What the processes printed; the app's output is in the "driver" part. */
  log(label = null) {
    return this.#children.filter((c) => !label || c.label === label).map((c) => `--- ${c.label}\n${c.tail.join("")}`).join("\n");
  }

  #spawn(label, cmd, args, mounts = []) {
    // `/usr/bin` paths and the sandbox: no lookup through the caller's PATH.
    const child = spawn("/usr/bin/bwrap", [...sandboxArgs(this.root, this.binary), ...this.#extra(label), ...mounts, cmd, ...args], {
      env: this.env,
      cwd: this.root,
      detached: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    child.label = label;
    child.tail = [];
    const keep = (d) => {
      child.tail.push(String(d));
      if (child.tail.length > 200) child.tail.shift();
    };
    child.stderr.on("data", keep);
    if (!label.endsWith(".py") && label !== "keys") child.stdout.on("data", keep);
    child.stdin.on("error", () => {}); // it ended first; the reply says so
    child.on("error", (err) => keep(err.message));
    this.#children.push(child);
    return child;
  }
  /** The helpers live in the home folder, which the sandbox hides. */
  #extra(label) {
    const file = path.join(here, label === "keys" ? "keys.py" : label);
    return file.endsWith(".py") ? ["--ro-bind", file, file] : [];
  }

  async #until(what, ready, ms = 30_000) {
    const end = Date.now() + ms;
    while (!ready()) {
      const dead = this.#children.find((c) => !c.mayEnd && (c.exitCode !== null || c.signalCode !== null));
      if (dead) throw new Error(`${dead.label} ended while waiting for ${what}`);
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await sleep(50);
    }
  }

  /** Only processes of this session: our own groups, and any that carry our root. */
  #kill(signal) {
    for (const c of this.#children)
      try {
        process.kill(-c.pid, signal);
      } catch {
        /* gone */
      }
    for (const pid of this.processes())
      try {
        process.kill(pid, signal);
      } catch {
        /* gone */
      }
  }

  /** Stops everything, removes the root and compares the owner's folders with the start. */
  async close() {
    await this.wd?.stop();
    this.#kill("SIGTERM");
    for (let i = 0; i < 40 && this.processes().length > 0; i++) await sleep(50);
    this.#kill("SIGKILL");
    for (let i = 0; i < 40 && this.processes().length > 0; i++) await sleep(50);
    const left = this.processes();
    rmSync(this.root, { recursive: true, force: true, maxRetries: 3 });
    if (left.length > 0) throw new Error(`still running: ${left.join()}`);
    const now = ownerSnapshot();
    const changed = [...new Set([...Object.keys(this.#owner), ...Object.keys(now)])].filter((f) => this.#owner[f] !== now[f]);
    this.ownerFiles = { checked: Object.keys(now).length, changed, ownerRan: this.#ownerRan };
    if (changed.length > 0 && !this.#ownerRan) throw new Error(`the owner's files changed during the run: ${changed.join()}`);
  }
}
