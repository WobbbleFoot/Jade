// One scenario of the real-app walk: a private session, checks in order, and a table at the end.

import assert from "node:assert/strict";
import { cpSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { App } from "./page.mjs";
import { LooksFixed, Session, expectKnown } from "./session.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const binary = path.resolve(process.env.WALK_BIN ?? path.join(here, "../../target/smoke-dist/debug/jade-app"));
const results = [];

/**
 * `body(check, app)` registers the checks. Each scenario has its own profile, and its checks run in
 * order in one app. `check(name, fn, { knownBug })`: with `knownBug` (an audit row) a red check is
 * reported as KNOWN, and a green one fails until the mark is taken off. With `step`, the later
 * checks need this one: when it fails, they fail at once. `sometimes` is for a known bug that does
 * not show in every run: a green run is then reported as "unseen" and passes, so someone has to
 * take the mark off when the bug is fixed. `opening` names files of this folder the app is started
 * with, as a double click in the file manager does.
 */
export function scenario(title, body, { opening = [] } = {}) {
  describe(title, { timeout: 240_000 }, () => {
    const app = new App({ wd: null });
    before(async () => {
      const s = await Session.open(binary);
      app.s = s;
      app.wd = s.wd;
      try {
        await app.launch(opening.map((name) => give(app, name)));
      } catch (err) {
        await app.save(title, "start", err).catch(() => {});
        await s.close();
        throw err;
      }
      const { collection, processes } = s.evidence;
      console.log(`isolated: ${collection}\n${processes.map((p) => `  ${p.pid} ${p.name}: HOME=${p.home} DISPLAY=${p.display} WAYLAND_DISPLAY=${p.wayland} files=${p.files}`).join("\n")}`);
    });
    after(async () => {
      if (!app.s?.root) return;
      // Again at the end: the app has opened files, sounds and windows since the start.
      try {
        if (app.s.appPid()) app.s.assertIsolated();
      } finally {
        await app.s.close();
      }
      const { checked, changed, ownerRan } = app.s.ownerFiles;
      console.log(`owner's folders: ${checked} files compared, ${changed.length} changed${ownerRan ? " (the owner's own app was running)" : ""}`);
    });

    let broken = null;
    const check = (name, fn, { knownBug, step, sometimes } = {}) =>
      it(knownBug ? `${name} [known: ${knownBug}]` : name, { timeout: 90_000 }, async () => {
        const row = { scenario: title, check: name, result: "FAILED", note: "" };
        results.push(row);
        try {
          if (broken) throw new Error(`not run: "${broken}" failed`);
          if (knownBug) {
            row.note = `${knownBug}: ${await expectKnown(knownBug, fn)}`;
            await app.save(title, name, row.note);
          } else await fn();
          row.result = knownBug ? "KNOWN" : "green";
        } catch (err) {
          if (sometimes && err instanceof LooksFixed) {
            row.result = "unseen";
            row.note = `${knownBug}: it did not show in this run`;
            return;
          }
          row.note = err.message;
          if (broken) throw err;
          if (step) broken = name;
          row.note += `\nevidence: ${await app.save(title, name, err).catch((e) => String(e))}`;
          throw err;
        }
      });
    body(check, app);
  });
}

/** A file the app may open: copied into the session, since the sandbox hides the repo. */
export function give(app, name, text) {
  const to = path.join(app.s.root, "home", name);
  if (text === undefined) cpSync(path.join(here, name), to);
  else writeFileSync(to, text);
  return to;
}

after(() => {
  const line = (r) => `${r.result.padEnd(6)} ${r.scenario} › ${r.check}${r.note ? `\n         ${r.note.split("\n").join("\n         ")}` : ""}`;
  console.log(`\n${results.map(line).join("\n")}\n`);
  assert.ok(results.length > 0, "no check ran");
});
