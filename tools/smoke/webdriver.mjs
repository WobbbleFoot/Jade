// Minimal W3C WebDriver client for WebKitWebDriver (no dependencies; Node fetch).
// tauri-driver is only a thin proxy that sets `webkitgtk:browserOptions`; we set it ourselves.

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The key of an element reference (W3C WebDriver §12). */
const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";
/** An element id as a script argument or a frame. */
export const ref = (id) => ({ [ELEMENT]: id });
/** The element id in a script's answer, or null. */
export const idOf = (value) => value?.[ELEMENT] ?? null;

export class WebDriver {
  constructor(base) {
    this.base = base;
    this.sid = null;
  }

  async #call(method, path, body) {
    const res = await fetch(`${this.base}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(`${method} ${path}: ${json.value?.error}: ${json.value?.message}`);
    return json.value;
  }

  /** Waits until the driver process answers /status. */
  async waitReady(timeoutMs = 15_000) {
    const end = Date.now() + timeoutMs;
    for (;;) {
      try {
        await this.#call("GET", "/status");
        return;
      } catch (err) {
        if (Date.now() > end) throw err;
        await sleep(200);
      }
    }
  }

  async start(binary, args = []) {
    const value = await this.#call("POST", "/session", {
      capabilities: { alwaysMatch: { "webkitgtk:browserOptions": { binary, args } } },
    });
    this.sid = value.sessionId;
  }

  async stop() {
    if (!this.sid) return;
    const sid = this.sid;
    this.sid = null;
    await this.#call("DELETE", `/session/${sid}`).catch(() => {});
  }

  #s(path) {
    return `/session/${this.sid}${path}`;
  }

  windows() {
    return this.#call("GET", this.#s("/window/handles"));
  }
  switchTo(handle) {
    return this.#call("POST", this.#s("/window"), { handle });
  }
  /** Switches into an iframe (its index, or `ref(id)`) or back to the top document (null). */
  switchFrame(id) {
    return this.#call("POST", this.#s("/frame"), { id });
  }
  /** Element ids matching a CSS selector in the current browsing context. */
  async find(css) {
    const els = await this.#call("POST", this.#s("/elements"), { using: "css selector", value: css });
    return els.map((e) => Object.values(e)[0]);
  }
  click(id) {
    return this.#call("POST", this.#s(`/element/${id}/click`), {});
  }
  text(id) {
    return this.#call("GET", this.#s(`/element/${id}/text`));
  }
  attr(id, name) {
    return this.#call("GET", this.#s(`/element/${id}/attribute/${name}`));
  }
  /** Types into an element (WebDriver's own keys, not the display's: see session.mjs `press`). */
  sendKeys(id, text) {
    return this.#call("POST", this.#s(`/element/${id}/value`), { text });
  }
  /** Presses keys together through the driver: modifiers first, e.g. `keys("\uE009", "b")`. */
  keys(...pressed) {
    const down = pressed.map((value) => ({ type: "keyDown", value }));
    const up = pressed.toReversed().map((value) => ({ type: "keyUp", value }));
    return this.#call("POST", this.#s("/actions"), {
      actions: [{ type: "key", id: "keyboard", actions: [...down, ...up] }],
    });
  }
  exec(script, args = []) {
    return this.#call("POST", this.#s("/execute/sync"), { script, args });
  }
  execAsync(script, args = []) {
    return this.#call("POST", this.#s("/execute/async"), { script, args });
  }
  screenshot() {
    return this.#call("GET", this.#s("/screenshot"));
  }

  /** Polls `fn` until it returns a truthy value. */
  async waitFor(what, fn, timeoutMs = 20_000) {
    const end = Date.now() + timeoutMs;
    let last;
    for (;;) {
      try {
        last = await fn();
        if (last) return last;
      } catch (err) {
        last = err;
      }
      if (Date.now() > end) throw new Error(`timed out waiting for ${what} (last: ${last})`);
      await sleep(250);
    }
  }
}
