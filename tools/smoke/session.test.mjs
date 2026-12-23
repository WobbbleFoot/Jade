// The private desktop without the app (REAL-APP-WALK): run before the app is ever started.
// `node --test tools/smoke/session.test.mjs`

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { userInfo } from "node:os";
import path from "node:path";
import { it } from "node:test";
import { Session, ownerFolders, sandboxArgs, walkEnv } from "./session.mjs";

it("starts a bus, a display, a keyboard and a driver of its own, and leaves nothing", { timeout: 60_000 }, async () => {
  const s = await Session.open("/usr/bin/true");
  const { root } = s;
  try {
    const names = s.processes().length;
    assert.ok(names >= 4, `${names} processes`);
    // No app: that is the only complaint, so everything that does run is isolated.
    assert.throws(
      () => s.assertIsolated(),
      (err) => {
        assert.deepEqual(err.message.split("\n").slice(1), ["the app is not running", "the open collection is null"]);
        return true;
      },
    );
    await s.press("ctrl+b");
  } finally {
    await s.close();
  }
  assert.ok(!existsSync(root));
  assert.deepEqual(s.processes(), []);
});

it("shows a sandboxed process none of the owner's files, displays, buses or sound devices", async () => {
  const s = await Session.open("/usr/bin/true");
  try {
    const { uid, homedir } = userInfo();
    const paths = [...ownerFolders(), path.join(homedir, ".bashrc"), `/run/user/${uid}`, "/run/dbus/system_bus_socket", "/tmp/.X11-unix", "/dev/snd/controlC0"];
    const out = execFileSync(
      "/usr/bin/bwrap",
      [...sandboxArgs(s.root, s.binary), "/bin/sh", "-c", 'for f in "$@"; do [ -e "$f" ] && echo "visible: $f"; done; ls -A "$HOME"; echo end', "sh", ...paths],
      { env: walkEnv(s.root), encoding: "utf8" },
    );
    assert.equal(out, "end\n");
  } finally {
    await s.close();
  }
});
