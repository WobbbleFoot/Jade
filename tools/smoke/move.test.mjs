// The first start with the new app id (BRAND-JADE-b2), in the real app: an install of the previous
// version, made here with real profiles, is moved once and stays as it was. See README.md.
//
// `WALK_BIN=<jade-app> node --test --test-concurrency=1 tools/smoke/move.test.mjs`

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { soon } from "./page.mjs";
import { scenario } from "./scenario.mjs";
import { APP_ID, PREVIOUS_APP_ID } from "./session.mjs";
import { sleep } from "./webdriver.mjs";

const THEME = { key: "jade.appearance.v2", mode: "dark" };

const folder = (app, base, id = APP_ID) => path.join(app.s.root, base, id);
const old = (app, base = "data") => folder(app, base, PREVIOUS_APP_ID);
const now = (app, base = "data") => folder(app, base);
const names = (app) => readdirSync(path.join(app.s.root, "data")).filter((n) => n.startsWith("io.github.")).sort();
/** `names` after a move: the last one says that the new folder was in use. */
const MOVED = [PREVIOUS_APP_ID, APP_ID, `${APP_ID}.moved`].sort();

/** Everything in a folder: bytes, mode, time, or where a link leads. */
function tree(root, { times = true } = {}) {
  const out = {};
  const walk = (dir) => {
    for (const entry of readdirSync(dir).sort()) {
      const file = path.join(dir, entry);
      const s = lstatSync(file);
      const what = s.isSymbolicLink() ? `-> ${readlinkSync(file)}` : s.isDirectory() ? "folder" : createHash("sha256").update(readFileSync(file)).digest("hex");
      out[path.relative(root, file)] = `${what} ${s.mode.toString(8)}${times ? ` ${s.mtimeMs}` : ""}`;
      if (s.isDirectory()) walk(file);
    }
  };
  walk(root);
  return out;
}

/** What the move wrote in the new folder, or null. */
function readMarker(app) {
  const file = path.join(now(app), ".migrated-from.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

const invoke = (app, command, args = {}) =>
  app.wd.execAsync(
    `const [command, args, done] = arguments;
     window.__TAURI_INTERNALS__.invoke(command, args).then((ok) => done({ ok }), (err) => done({ err }));`,
    [command, args],
  );

/** Quits as a person does, and waits until the app is gone. */
async function quit(app) {
  await app.s.press("ctrl+q");
  await soon("the app to end", () => app.s.appPid() === null, 20_000);
  await app.wd.stop();
}

const printed = (child) => child.tail.join("");

/** Closes the dialog that has the keyboard, when `closed` says so. The first key only gives it the keyboard. */
const dismiss = (app, key, closed) =>
  soon("the dialog to close", async () => {
    await app.s.press("shift", key);
    await sleep(300);
    return closed();
  });

/** A start that must fail: its dialog waits for the user, then the app ends, and nothing moved. */
async function refused(app, reason, mounts = []) {
  const before = [names(app), tree(old(app))];
  const child = app.s.startWith(mounts, app.s.binary);
  await soon("the reason", () => printed(child).includes("could not move the data"));
  assert.ok(printed(child).includes(reason), printed(child));
  await sleep(1500);
  assert.equal(child.exitCode, null, `it did not wait for the user:\n${printed(child)}`);
  assert.deepEqual([names(app), tree(old(app))], before);
  await dismiss(app, "Return", () => child.exitCode !== null);
  assert.equal(child.exitCode, 1);
  assert.deepEqual([names(app), tree(old(app))], before);
}

scenario("move the data of the previous version", (check, app) => {
  let before;
  let marker;

  check("an install of the previous version", async () => {
    await app.welcome("Start empty");
    await app.sees("walk.apkg");
    await app.click("Import");
    await app.sees("Browse Imported", 30_000);
    await app.click("Done");
    const one = path.basename(path.dirname(app.s.collection()));
    // A second profile, with cards of its own.
    for (const [command, args] of [["profiles_create", { name: "Bob" }], ["profiles_open", { name: "Bob" }], ["profiles_open", { name: one }]]) {
      const { err } = await invoke(app, command, args);
      assert.equal(err, undefined, `${command}: ${JSON.stringify(err)}`);
    }
    await app.wd.exec("localStorage.setItem(arguments[0], JSON.stringify({ theme: arguments[1] })); localStorage.setItem('jade.walk', 'kept')", [THEME.key, THEME.mode]);
    await sleep(1500); // WebKit writes its store a moment later
    await quit(app);
    app.db = null;

    for (const base of ["data", "config"]) if (existsSync(now(app, base))) renameSync(now(app, base), old(app, base));
    // Folders as an older version made them, and the pictures on another disk.
    chmodSync(old(app), 0o755);
    const media = path.join(old(app), "profiles", one, "collection.media");
    const disk = path.join(app.s.root, "home/disk");
    mkdirSync(disk);
    cpSync(media, path.join(disk, "media"), { recursive: true, preserveTimestamps: true });
    rmSync(media, { recursive: true });
    symlinkSync(path.join(disk, "media"), media);
    cpSync(path.join(old(app), "profiles", one, "collection.db"), path.join(old(app), "profiles/Bob/collection.db"));
    app.one = one;
    before = ["data", "config"].map((base) => tree(old(app, base)));
    assert.ok(Object.keys(before[0]).some((f) => f.includes("/backups/")), "a backup");
    assert.deepEqual(names(app), [PREVIOUS_APP_ID]);
  }, { step: true });

  check("a start while the previous version is open says so, and changes nothing", async () => {
    const lock = path.join(old(app), "profiles/Bob/collection.lock");
    const holder = spawn("/usr/bin/flock", ["-x", lock, "/usr/bin/sleep", "60"], { detached: true });
    try {
      await sleep(300);
      await refused(app, "inUse");
    } finally {
      process.kill(-holder.pid, "SIGKILL");
    }
  }, { step: true });

  check("a start while the disk of the profiles is away says so, and takes nothing for a finished move", async () => {
    const profiles = path.join(old(app), "profiles");
    const disk = path.join(app.s.root, "home/profiles-disk");
    renameSync(profiles, disk);
    mkdirSync(profiles);
    await refused(app, "noCards");
    rmSync(profiles, { recursive: true });
    renameSync(disk, profiles);
  }, { step: true });

  check("a read-only disk", async () => {
    const data = path.join(app.s.root, "data");
    await refused(app, "noAccess", ["--ro-bind", data, data]);
  }, { step: true });

  check("a full disk", async () => {
    // A small disk with the old folder on it. It is another mount, so the session sees nothing of
    // it: what happens there is printed.
    const data = path.join(app.s.root, "data");
    const from = path.join(app.s.root, "home/old-data");
    cpSync(old(app), from, { recursive: true, verbatimSymlinks: true });
    const script = `cp -a "$1" "$2" && "$3"; echo "code $? holds: $(ls "$(dirname "$2")")"`;
    const child = app.s.startWith(["--size", String(8 << 20), "--tmpfs", data], "/bin/sh", "-c", script, "sh", from, old(app), app.s.binary);
    await soon("the reason", () => printed(child).includes("could not move the data"));
    assert.match(printed(child), /noSpace/);
    await dismiss(app, "Return", () => child.exitCode !== null);
    assert.match(printed(child), new RegExp(`code 1 holds: ${PREVIOUS_APP_ID}\\n`));
    rmSync(from, { recursive: true });
  }, { step: true });

  check("the first start moves everything", async () => {
    await app.launch();
    assert.equal(app.s.collection(), path.join(now(app), "profiles", app.one, "collection.db"));
    assert.equal(app.count("notes"), 5);
    assert.deepEqual((await invoke(app, "profiles_list")).ok.map((p) => p.name).sort(), ["Bob", app.one].sort());
    assert.equal(await app.wd.exec("return localStorage.getItem('jade.walk')"), "kept");
    assert.equal(await app.wd.exec("return JSON.parse(localStorage.getItem(arguments[0])).theme", [THEME.key]), THEME.mode);
    const found = readMarker(app);
    assert.equal(found.fromId, PREVIOUS_APP_ID);
    assert.deepEqual(found.warnings, []);
    assert.equal(lstatSync(now(app)).mode & 0o777, 0o700);
    assert.deepEqual(names(app), MOVED);
  }, { step: true });

  check("the user hears that the old folder is still there", async () => {
    // The dialog has the keyboard, not the page.
    await soon("the dialog", async () => !(await app.wd.exec("return document.hasFocus()")));
    assert.equal(readMarker(app).told, false);
    await dismiss(app, "Escape", () => readMarker(app).told);
    marker = readMarker(app);
  }, { step: true });

  check("the pictures on the other disk are there", async () => {
    await app.click("Study All");
    await app.card("Picture front");
    await soon("the picture", () => app.inCard("const i = document.querySelector('#qa img'); return i && i.naturalWidth === 48"));
  });

  check("the old folders are as they were, byte for byte", () => {
    assert.deepEqual(["data", "config"].map((base) => tree(old(app, base))), before);
  });

  check("the second start moves nothing", async () => {
    await quit(app);
    const copies = () => app.s.log("driver").split("copied ").length - 1;
    const first = copies();
    app.db = null;
    await app.launch();
    assert.equal(app.count("notes"), 5);
    assert.equal(first, 2, "the profiles and the window sizes");
    assert.equal(copies(), first, "copied again");
    assert.deepEqual(readMarker(app), marker);
    // Said once: this time the page has the keyboard.
    await soon("the page to have the keyboard", () => app.wd.exec("return document.hasFocus()"));
    assert.deepEqual(["data", "config"].map((base) => tree(old(app, base))), before);
  }, { step: true });

  check("two starts at once: one app, one move", async () => {
    await quit(app);
    for (const base of ["data", "config"]) rmSync(now(app, base), { recursive: true });
    const starts = [app.s.startAgain(), app.s.startAgain()];
    const codes = () => starts.map((child) => child.exitCode);
    // The second one hands over to the first and ends.
    await soon("one of them to end", () => codes().some((code) => code !== null), 30_000);
    await soon("the collection to be open", () => app.s.collection());
    await sleep(1000);
    assert.deepEqual(codes().filter((code) => code !== null), [0], starts.map(printed).join("\n---\n"));
    const copied = starts.map((c) => printed(c).match(/copied \d+ files .* to .*\/data\//g)?.length ?? 0);
    assert.deepEqual(copied.sort(), [0, 1]);
    assert.deepEqual(names(app), MOVED);
    assert.deepEqual(["data", "config"].map((base) => tree(old(app, base))), before);
  });
}, { opening: ["walk.apkg"] });

scenario("profiles in both folders", (check, app) => {
  check("the user hears of the older ones once, and both stay", async () => {
    await app.welcome("Start empty");
    await quit(app);
    app.db = null;
    cpSync(now(app), old(app), { recursive: true });
    writeFileSync(path.join(old(app), "profiles.json"), "{}");
    const before = tree(old(app));
    await app.launch();
    // Its dialog takes the keyboard from the page.
    await soon("the dialog", async () => !(await app.wd.exec("return document.hasFocus()")));
    assert.equal(readMarker(app), null);
    await dismiss(app, "Return", () => readMarker(app));
    assert.deepEqual(readMarker(app), { version: 1, leftAlone: old(app), told: true });
    assert.deepEqual(tree(old(app)), before);
  });
});

scenario("the moved data is on a disk that is away", (check, app) => {
  check("the app says so, and the old copy does not take its place", async () => {
    await app.welcome("Start empty");
    await quit(app);
    app.db = null;
    renameSync(now(app), old(app));
    await app.launch();
    await soon("the dialog", async () => !(await app.wd.exec("return document.hasFocus()")));
    await dismiss(app, "Escape", () => readMarker(app).told);
    await quit(app);

    const profiles = path.join(now(app), "profiles");
    const disk = path.join(app.s.root, "home/disk");
    renameSync(profiles, disk);
    symlinkSync("/not/connected/profiles", profiles);
    await refused(app, "notConnected");
    rmSync(profiles);
  }, { step: true });

  check("without the profiles, the app asks what to do and copies nothing", async () => {
    const before = [names(app), tree(old(app))];
    await app.s.wd.start(app.s.binary);
    await soon("the missing profile", async () => (await invoke(app, "profiles_health")).ok?.openProblem != null);
    await app.sees("User 1");
    assert.deepEqual(readdirSync(path.join(now(app), "profiles")), []);
    assert.deepEqual([names(app), tree(old(app))], before);
    await app.wd.stop();
  });
});

scenario("an old profile with only its backups", (check, app) => {
  check("it is moved, and the app offers the backups", async () => {
    await app.welcome("Start empty");
    await app.sees("walk.apkg");
    await app.click("Import"); // makes a backup first
    await app.sees("Browse Imported", 30_000);
    await quit(app);
    renameSync(now(app), old(app));
    rmSync(path.join(old(app), "profiles/User 1/collection.db"));
    const before = tree(old(app));
    await app.s.wd.start(app.s.binary);
    await app.sees("Restore Backup…", 30_000);
    assert.deepEqual(tree(old(app)), before);
    const backups = (of) => readdirSync(path.join(of(app), "profiles/User 1/backups"));
    assert.deepEqual(backups(now), backups(old));
    await dismiss(app, "Return", () => readMarker(app).told);
    await app.wd.stop();
  });
}, { opening: ["walk.apkg"] });

scenario("the notice of a long move", (check, app) => {
  check("it ends with the app that shows it", async () => {
    const child = app.s.startAgain("--moving-data-notice");
    await sleep(2000);
    assert.equal(child.exitCode, null, printed(child));
    child.stdin.end();
    await soon("the notice to end", () => child.exitCode !== null);
    assert.equal(child.exitCode, 0);
  });
});
