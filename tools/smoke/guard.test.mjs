// Self-tests of the walk's isolation guard and of `knownBug` (REAL-APP-WALK). They start no app, no
// display and no bus: `node --test tools/smoke/guard.test.mjs`.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import {
  APP_ID,
  PREVIOUS_APP_ID,
  envLeaks,
  expectKnown,
  nearRollover,
  ownerFolders,
  peerLeaks,
  processLeaks,
  sandboxArgs,
  walkEnv,
} from "./session.mjs";

const home = userInfo().homedir;
let root;
before(() => {
  root = mkdtempSync(path.join(tmpdir(), "jw-guard-"));
});
after(() => rmSync(root, { recursive: true, force: true }));

describe("environment guard", () => {
  it("accepts the environment the walk builds", () => {
    assert.deepEqual(envLeaks(walkEnv(root), root), []);
  });

  const leaks = {
    HOME: home,
    XDG_DATA_HOME: path.join(home, ".local/share"),
    XDG_CONFIG_HOME: path.join(home, ".config"),
    XDG_CACHE_HOME: path.join(home, ".cache"),
    XDG_STATE_HOME: path.join(home, ".local/state"),
    XDG_RUNTIME_DIR: `/run/user/${userInfo().uid}`,
    TMPDIR: "/tmp",
    DISPLAY: ":0",
    WAYLAND_DISPLAY: "wayland-1",
    DBUS_SESSION_BUS_ADDRESS: `unix:path=/run/user/${userInfo().uid}/bus`,
    DBUS_SYSTEM_BUS_ADDRESS: "unix:path=/run/dbus/system_bus_socket",
    XAUTHORITY: path.join(home, ".Xauthority"),
    PULSE_SERVER: "unix:/run/user/1000/pulse/native",
  };
  for (const [name, value] of Object.entries(leaks))
    it(`refuses a leaked ${name}`, () => {
      const found = envLeaks({ ...walkEnv(root), [name]: value }, root);
      assert.equal(found.length, 1, JSON.stringify(found));
      assert.match(found[0], new RegExp(`^${name}\\b`));
    });

  for (const name of ["HOME", "XDG_DATA_HOME", "XDG_RUNTIME_DIR", "WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS"])
    it(`refuses a missing ${name}: the app would fall back to the owner's`, () => {
      const env = walkEnv(root);
      delete env[name];
      assert.match(envLeaks(env, root).join(), new RegExp(name));
    });

  it("refuses a second bus address after a private one", () => {
    const env = walkEnv(root);
    env.DBUS_SESSION_BUS_ADDRESS += ";unix:path=/run/user/1000/bus";
    assert.equal(envLeaks(env, root).length, 1);
  });

  it("refuses a path inside the root that is a link out of it", () => {
    const link = path.join(root, "escape");
    symlinkSync(home, link);
    assert.match(envLeaks({ ...walkEnv(root), XDG_DATA_HOME: path.join(link, "x") }, root).join(), /XDG_DATA_HOME/);
  });

  it("refuses a sibling folder whose name starts with the root's", () => {
    assert.equal(envLeaks({ ...walkEnv(root), HOME: `${root}-other` }, root).length, 1);
  });

  it("refuses a root that holds or sits in the owner's app folders", () => {
    assert.throws(() => walkEnv(home), /root/);
    assert.throws(() => walkEnv("/"), /root/);
    for (const folder of ownerFolders()) assert.throws(() => walkEnv(path.join(folder, "x")), /root/, folder);
  });
});

describe("the owner's folders", () => {
  it("are the ones of the app's id and of the id before it", () => {
    const folders = ownerFolders();
    for (const id of [APP_ID, PREVIOUS_APP_ID]) assert.ok(folders.includes(path.join(home, ".local/share", id)), id);
    const conf = JSON.parse(readFileSync(new URL("../../app/src-tauri/tauri.conf.json", import.meta.url), "utf8"));
    assert.equal(conf.identifier, APP_ID);
  });
});

describe("running process guard", () => {
  const db = () => path.join(root, "data", APP_ID, "profiles/x/collection.db");

  it("accepts a process whose files are all its own", () => {
    assert.deepEqual(processLeaks({ env: walkEnv(root), files: [db(), "/usr/lib/libc.so.6", "socket:[1]"] }, root), []);
  });

  it("refuses an open file in the owner's app folders, in the home folder or in the runtime folder", () => {
    for (const file of [
      ...ownerFolders().map((folder) => path.join(folder, "profiles/x/collection.db")),
      path.join(home, ".bashrc"),
      `/run/user/${userInfo().uid}/wayland-1`,
      "/dev/snd/pcmC0D0p",
    ])
      assert.equal(processLeaks({ env: walkEnv(root), files: [file] }, root).length, 1, file);
  });

  it("refuses a process whose environment leaked", () => {
    assert.match(processLeaks({ env: { ...walkEnv(root), DISPLAY: ":0" }, files: [] }, root).join(), /DISPLAY/);
  });

  it("lets GTK's icon reader have its own empty home, and nothing of the owner's", () => {
    const icons = { name: "glycin-svg", env: { HOME: "/tmp-home", LANG: "C.UTF-8" }, files: [] };
    assert.deepEqual(processLeaks(icons, root), []);
    assert.equal(processLeaks({ ...icons, name: "jade-app" }, root).length > 0, true);
    assert.equal(processLeaks({ ...icons, env: { ...icons.env, DISPLAY: ":0" } }, root).length, 1);
    assert.equal(processLeaks({ ...icons, files: [path.join(home, "x")] }, root).length, 1);
  });

  it("refuses a socket whose other end is not ours", () => {
    const ss = [
      'u_str ESTAB 0 0 * 10 * 11 users:(("jade-app",pid=100,fd=5))',
      'u_str ESTAB 0 0 /r/run/bus 11 * 10 users:(("dbus-daemon",pid=101,fd=9))',
      'u_str ESTAB 0 0 * 20 * 21 users:(("jade-app",pid=100,fd=6))',
      'u_str ESTAB 0 0 /run/user/1000/bus 21 * 20 users:(("dbus-daemon",pid=7,fd=9))',
    ].join("\n");
    assert.deepEqual(peerLeaks(ss, new Set([100, 101, 7])), []);
    const found = peerLeaks(ss, new Set([100, 101]));
    assert.equal(found.length, 1);
    assert.match(found[0], /\/run\/user\/1000\/bus/);
  });
});

describe("the sandbox", () => {
  it("hides the home folder, the runtime folder, /tmp and the sound devices, then shows the root", () => {
    const args = sandboxArgs(root, "/x/jade-app");
    const hidden = args.flatMap((a, i) => (a === "--tmpfs" ? [args[i + 1]] : []));
    for (const dir of [home, "/run", "/tmp", "/dev/snd"]) assert.ok(hidden.includes(dir), dir);
    const shown = args.lastIndexOf("--bind");
    assert.deepEqual(args.slice(shown, shown + 3), ["--bind", root, root]);
    assert.ok(shown > args.lastIndexOf("--tmpfs"), "a later tmpfs would hide the root");
  });
});

describe("knownBug", () => {
  it("passes while the check is red and keeps its message", async () => {
    const message = await expectKnown("row 3", () => assert.equal(1, 2, "formula not drawn"));
    assert.match(message, /formula not drawn/);
  });
  it("fails when the check turns green", async () => {
    await assert.rejects(
      expectKnown("row 3", () => assert.equal(1, 1)),
      /row 3.*remove/is,
    );
  });
  it("does not take a broken harness for the known bug", async () => {
    await assert.rejects(
      expectKnown("row 3", () => {
        throw new Error("no such window");
      }),
      /no such window/,
    );
  });
});

describe("day rollover", () => {
  it("refuses to start within ten minutes of 4:00", () => {
    const at = (h, m) => new Date(2026, 0, 5, h, m);
    assert.equal(nearRollover(at(3, 49)), false);
    assert.equal(nearRollover(at(3, 51)), true);
    assert.equal(nearRollover(at(4, 0)), true);
    assert.equal(nearRollover(at(4, 11)), false);
    assert.equal(nearRollover(at(23, 59)), false);
  });
});

