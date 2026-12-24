// The app as a person uses it (REAL-APP-WALK): find things by the name on them, click them, read
// the card inside its frame, and look at the collection file. Built on session.mjs.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { idOf, ref, sleep } from "./webdriver.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const RUN = new Date().toISOString().replace(/[:.]/g, "-");
/** Where a failed check leaves its evidence. */
export const artifacts = path.join(repo, ".claude/tmp/real-app-walk", RUN);

/**
 * Polls until `look` returns something truthy and gives it back. When it never does, that is a
 * failed assertion (`expectKnown` counts it as the bug); an error thrown by `look` at the end is
 * passed on as it is, since then the walk itself is broken.
 */
export async function soon(what, look, ms = 15_000) {
  const end = Date.now() + ms;
  let last;
  let error;
  for (;;) {
    try {
      last = await look();
      error = null;
      if (last) return last;
    } catch (err) {
      error = err;
    }
    if (Date.now() > end) {
      if (error) throw error;
      assert.fail(`never saw ${what} (last: ${JSON.stringify(last)})`);
    }
    await sleep(100);
  }
}

// Runs in the page: the visible element with this role-ish kind and accessible name.
const FIND = `
  const [name, kinds, within, nth] = arguments;
  const text = (e) => {
    if (e.nodeType === 3) return e.data;
    if (e.nodeType !== 1 || e.getAttribute("aria-hidden") === "true") return "";
    return [...e.childNodes].map(text).join("");
  };
  const nameOf = (e) => {
    const by = e.getAttribute("aria-labelledby");
    if (by) return by.split(" ").map((id) => document.getElementById(id)).map((l) => l ? l.textContent : "").join(" ");
    return e.getAttribute("aria-label") || (e.labels && e.labels[0] ? text(e.labels[0]) : "") || text(e);
  };
  const clean = (s) => s.replace(/\\s+/g, " ").trim();
  const scopes = within ? [...document.querySelectorAll(within)] : [document];
  const found = scopes.flatMap((s) => [...s.querySelectorAll(kinds)]).filter((e) => {
    const box = e.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && !e.closest("[inert]") && getComputedStyle(e).visibility !== "hidden"
      && clean(nameOf(e)) === name;
  });
  return found[nth] || null;`;
const KINDS =
  "button, a, input, [role=button], [role=menuitem], [role=option], [role=combobox], [role=treeitem], [role=tab], [role=radio], [role=switch], [role=textbox]";

// Runs once per page: keeps what went wrong in it.
const WATCH = `
  if (window.__walk) return;
  const w = (window.__walk = { errors: [], keys: [], menu: [], audio: [], frozen: [] });
  // Every time the page stood still for more than a second: when, and for how long.
  let last = Date.now();
  setInterval(() => {
    const now = Date.now();
    if (now - last > 1000) w.frozen.push(new Date(last).toISOString() + " +" + (now - last) + " ms");
    last = now;
  }, 100);
  addEventListener("error", (e) => w.errors.push("error: " + e.message));
  addEventListener("unhandledrejection", (e) => w.errors.push("rejection: " + String(e.reason && e.reason.message || e.reason)));
  const csp = (b) => w.errors.push("csp: " + b.effectiveDirective + " refused " + (b.blockedURL || b.blockedURI));
  document.addEventListener("securitypolicyviolation", csp);
  addEventListener("keydown", (e) => w.keys.push((e.ctrlKey ? "ctrl+" : "") + (e.altKey ? "alt+" : "") + (e.shiftKey ? "shift+" : "") + e.key), true);
  addEventListener("message", (e) => {
    const type = e.data && e.data.type;
    if (typeof type === "string" && type.startsWith("audio:")) w.audio.push(type);
  });
  const t = window.__TAURI_INTERNALS__;
  t.invoke("plugin:event|listen", {
    event: "menu_action",
    target: { kind: "WebviewWindow", label: t.metadata.currentWebview.label },
    handler: t.transformCallback((e) => w.menu.push(e.payload.action)),
  }).catch((e) => w.errors.push("walk: " + e));`;

export class App {
  constructor(session) {
    this.s = session;
    this.wd = session.wd;
  }

  /** Starts the app, with files to open if any, and waits for its first screen. */
  async launch(files = []) {
    await this.s.launch(files);
    await soon("the app's window", () => this.wd.exec("return document.querySelector('main, [role=dialog]') !== null"), 30_000);
    await this.watch();
  }
  watch() {
    return this.wd.exec(WATCH);
  }
  /** What the page recorded since the last call: `errors`, `keys`, `menu` (actions), `audio`. */
  seen(kind) {
    return this.wd.exec("return window.__walk[arguments[0]].splice(0)", [kind]);
  }

  /** The visible text of the page, or of the first `css`. */
  text(css = "body") {
    return this.wd.exec("const e = document.querySelector(arguments[0]); return e ? e.innerText : ''", [css]);
  }
  async sees(text, ms) {
    await soon(`"${text}"`, async () => (await this.text()).includes(text), ms);
  }
  async find(name, { kinds = KINDS, within = null, nth = 0 } = {}) {
    return idOf(await this.wd.exec(FIND, [name, kinds, within, nth]));
  }
  /** Waits until the control called `name` can be used and clicks it with a real pointer event. */
  async click(name, options) {
    await soon(`a control named "${name}"`, async () => {
      const id = await this.find(name, options);
      if (!id || !(await this.#still(id))) return false;
      if (await this.wd.exec("return arguments[0].matches(':disabled, [aria-disabled=true]')", [ref(id)])) return false;
      await this.wd.click(id);
      return true;
    });
  }
  /** Whether an element stays where it is: a click on a moving one lands beside it. */
  async #still(id) {
    const place = () => this.wd.exec("const b = arguments[0].getBoundingClientRect(); return [b.x, b.y, b.width].join()", [ref(id)]);
    const before = await place();
    await sleep(80);
    return (await place()) === before;
  }
  async clickCss(css) {
    await soon(css, async () => {
      const [id] = await this.wd.find(css);
      if (!id || !(await this.#still(id))) return false;
      await this.wd.click(id);
      return true;
    });
  }
  /** Opens the picker called `label` and takes `option`. */
  async choose(label, option, options) {
    await this.click(label, { kinds: "[role=combobox]", ...options });
    await this.click(option, { kinds: "[role=option]" });
  }

  /** Leaves the first-start guide with one of its three choices. */
  async welcome(choice) {
    await this.click("Skip");
    await this.click(choice);
  }

  /** Runs `act` and gives the window it opened. */
  async newWindow(act) {
    const before = new Set(await this.wd.windows());
    await act();
    const handle = await soon("a new window", async () => (await this.wd.windows()).find((h) => !before.has(h)));
    await this.wd.switchTo(handle);
    await soon("the window's page", () => this.wd.exec("return !!window.__TAURI_INTERNALS__ && document.readyState === 'complete'"));
    await this.watch();
    return handle;
  }

  /** Closes the window in use from outside, as its title bar would, and goes to the window `next`. */
  async closeWindow(next) {
    const closing = await this.wd.windows();
    await soon("the window to have the keyboard", () => this.wd.exec("return document.hasFocus()"));
    await this.s.press("alt+F4");
    await soon("the window to close", async () => (await this.wd.windows()).length < closing.length);
    await this.wd.switchTo(next);
  }

  /** Types a path into the open GTK file dialog with real keys. */
  async pickFile(file) {
    const focused = () => this.wd.exec("return document.hasFocus()");
    await soon("the file dialog", async () => !(await focused()));
    // The dialog has the keyboard a moment before it reads it, and says nothing when it does: type
    // the path again until the dialog takes it. Ctrl+L goes to its path field.
    for (let attempt = 0; attempt < 5; attempt++) {
      await this.s.press("ctrl+l", "ctrl+a");
      await this.s.type(file);
      await this.s.press("Return");
      if (await soon("the file dialog to close", focused, 2500).catch(() => false)) return;
    }
    assert.fail("the file dialog did not take the path");
  }

  /** The active card's frame, once it is drawn: runs `script` inside it. */
  async inCard(script, args = []) {
    const [frame] = await this.wd.find("[data-slot-role=active] iframe[data-ready=true]");
    if (!frame) return null;
    await this.wd.switchFrame(ref(frame));
    try {
      return await this.wd.exec(script, args);
    } finally {
      await this.wd.switchFrame(null);
    }
  }
  cardText() {
    return this.inCard("return document.getElementById('qa').innerText");
  }
  /** Waits for the card whose text has `text`. */
  async card(text) {
    return soon(`the card "${text}"`, async () => {
      const shown = await this.cardText();
      return shown?.includes(text) && shown;
    });
  }
  async showAnswer() {
    await this.clickCss("[data-show-answer]:not([disabled])");
    await soon("the grades", () => this.wd.exec("return !document.querySelector('[data-rating=good]').closest('[inert]')"));
  }
  grade(rating) {
    return this.clickCss(`[data-rating=${rating}]`);
  }

  /** Reads the collection file, without the app: `sql` gives rows. */
  rows(sql, ...args) {
    const db = new DatabaseSync(this.db ?? (this.db = this.s.collection()), { readOnly: true });
    try {
      return db.prepare(sql).all(...args).map((row) => ({ ...row }));
    } finally {
      db.close();
    }
  }
  count(table) {
    return this.rows(`select count(*) as n from ${table}`)[0].n;
  }

  /**
   * SQLite's own check of the collection, after the app ended. Python runs it, because the check
   * needs the collection's text order (`unicase`) and node:sqlite cannot add one.
   */
  integrity() {
    const script = `import sqlite3, sys
db = sqlite3.connect("file:" + sys.argv[1] + "?mode=ro", uri=True)
db.create_collation("unicase", lambda a, b: (a.casefold() > b.casefold()) - (a.casefold() < b.casefold()))
print("\\n".join(r[0] for r in db.execute("pragma integrity_check")))`;
    return execFileSync("/usr/bin/python3", ["-I", "-c", script, this.db], { encoding: "utf8" }).trim();
  }

  /** Saves what a failed check needs: freezes of the page, picture, text, page errors, app output, collection. */
  async save(scenario, name, err) {
    const dir = path.join(artifacts, scenario, name.replace(/[^\w.-]+/g, "-").slice(0, 60));
    mkdirSync(dir, { recursive: true });
    const put = (file, data, encoding) => writeFileSync(path.join(dir, file), data ?? "", encoding);
    put("error.txt", String(err?.stack ?? err));
    put("app.log", this.s.log());
    await this.wd.screenshot().then((d) => put("screen.png", d, "base64")).catch(() => {});
    await this.text().then((t) => put("text.txt", t)).catch(() => {});
    await this.wd.exec("return JSON.stringify(window.__walk, null, 1)").then((t) => put("page.json", t)).catch(() => {});
    // The walk's own collection only: it is under the session's root.
    const db = this.db;
    if (db?.startsWith(this.s.root)) for (const end of ["", "-wal"]) if (existsSync(db + end)) cpSync(db + end, path.join(dir, `collection.db${end}`));
    return dir;
  }
}
