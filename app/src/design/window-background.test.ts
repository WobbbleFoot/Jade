// @vitest-environment node
/**
 * WINDOW-BACKGROUND: the colour a window shows before React's first paint.
 *
 * `public/appearance-boot.js` is a classic, parser-blocking script that index.html runs before the
 * module entry. It reads the stored appearance and sets <html>'s background to
 * `var(--bg-window, <hex>)`: before the stylesheet loads the hex shows, after it the token wins.
 * Its hex table must equal tokens.css `--bg-window` for every built-in theme × scheme (× the one
 * contrast override), and the native window colour in the Tauri configs must equal the default
 * dark `--bg-window` (owner's choice: black, 2026-12-05).
 *
 * The trap these pins guard: Tauri's release codegen adds a nonce to every `<style>` in the HTML
 * and a hash for every inline `<script>`, and a nonce or hash in `style-src` turns
 * `'unsafe-inline'` off, which would block ThemeProvider's runtime `<style id="jade-user-theme">`.
 * So index.html carries no `<style>` and no inline script.
 */
/// <reference types="node" />
import { readFileSync } from "node:fs";
import { parseColor, type Rgba } from "./color";
import { BUILT_IN_THEME_IDS } from "./theme/themes";
import { APPEARANCE_STORAGE_KEY, LEGACY_APPEARANCE_STORAGE_KEY } from "./theme/storage";
import { computeCustomProperties, evaluateColor, parseRules, substitute } from "./token-cascade";

/** The motion ladder's key (design/frame-probe.ts LADDER_KEY; that module needs a DOM). */
const LADDER_KEY = "jade.motion-ladder.v1";
const LINUX_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const bootSource = read("../../public/appearance-boot.js");
const indexHtml = read("../../index.html");
const rules = parseRules(read("./tokens.css"));

type Scheme = "light" | "dark";

/** tokens.css `--bg-window` for a theme, scheme and contrast state. */
function tokenBackground(theme: string, scheme: Scheme, more: boolean): Rgba {
  const classes = [`theme-${scheme}`, ...(more ? ["contrast-more"] : [])];
  const props = computeCustomProperties(rules, { classes, attrs: { "data-theme": theme } });
  const value = props.get("--bg-window");
  if (value === undefined) throw new Error(`no --bg-window for ${theme} ${scheme}`);
  return evaluateColor(substitute(value, props));
}

interface BootInput {
  /** Raw value under `jade.appearance.v2` (null: absent). */
  stored?: string | null;
  /** Raw value under the legacy `athena.appearance.v1` (null: absent). */
  legacy?: string | null;
  systemDark?: boolean;
  systemMore?: boolean;
  /** `window.localStorage` throws (blocked storage). */
  storageThrows?: boolean;
  /** `window.matchMedia` is missing. */
  noMatchMedia?: boolean;
  /** Raw value under the motion ladder's key (`{ level, opaque }`; null: absent). */
  ladder?: string | null;
  /** `navigator.userAgent` (default: a Linux webview's). */
  userAgent?: string;
}

interface BootResult {
  backgroundColor: string;
  colorScheme: string;
  /** Classes and data attributes the script left on <html> (what tokens.css selects on). */
  classes: string[];
  attrs: Record<string, string>;
}

/** Runs the boot script against a fake window/document and returns what it set on <html>. */
function boot(input: BootInput = {}): BootResult {
  const items = new Map<string, string>();
  if (input.stored != null) items.set(APPEARANCE_STORAGE_KEY, input.stored);
  if (input.legacy != null) items.set(LEGACY_APPEARANCE_STORAGE_KEY, input.legacy);
  if (input.ladder != null) items.set(LADDER_KEY, input.ladder);
  const fakeWindow = {
    navigator: { userAgent: input.userAgent ?? LINUX_UA },
    get localStorage() {
      if (input.storageThrows === true) throw new Error("SecurityError");
      return { getItem: (key: string) => items.get(key) ?? null };
    },
    matchMedia:
      input.noMatchMedia === true
        ? undefined
        : (query: string) => ({
            matches: query.includes("prefers-color-scheme: dark")
              ? input.systemDark === true
              : query.includes("prefers-contrast: more")
                ? input.systemMore === true
                : false,
          }),
  };
  const style = { backgroundColor: "", colorScheme: "" };
  const classes = new Set<string>();
  const classList = {
    add: (...names: string[]) => {
      for (const n of names) classes.add(n);
    },
    remove: (...names: string[]) => {
      for (const n of names) classes.delete(n);
    },
    toggle: (name: string, force?: boolean) => {
      const on = force ?? !classes.has(name);
      if (on) classes.add(name);
      else classes.delete(name);
      return on;
    },
    contains: (name: string) => classes.has(name),
  };
  const dataset: Record<string, string> = {};
  const fakeDocument = { documentElement: { style, classList, dataset } };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the test runs the shipped file
  const run = new Function("window", "document", bootSource) as (w: unknown, d: unknown) => void;
  run(fakeWindow, fakeDocument);
  const attrs = Object.fromEntries(
    Object.entries(dataset).map(([k, v]) => [
      `data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`,
      v,
    ]),
  );
  return { ...style, classes: [...classes], attrs };
}

/**
 * The colour <html> shows once tokens.css has loaded but before ThemeProvider runs: the inline
 * value evaluated against the tokens the script's classes and attributes select.
 */
function withStylesheet(result: BootResult): Rgba {
  const props = computeCustomProperties(rules, { classes: result.classes, attrs: result.attrs });
  return evaluateColor(substitute(result.backgroundColor, props));
}

/** The hex fallback inside `var(--bg-window, <hex>)`. */
function fallback(value: string): Rgba {
  const m = /^var\(--bg-window, (#[0-9a-f]{6})\)$/.exec(value);
  if (m?.[1] === undefined) throw new Error(`not var(--bg-window, #hex): "${value}"`);
  return parseColor(m[1]);
}

const prefs = (p: Record<string, unknown>) => JSON.stringify(p);

describe("appearance-boot.js: fallback colour per built-in theme", () => {
  const cases = BUILT_IN_THEME_IDS.flatMap((theme) =>
    (["light", "dark"] as const).flatMap((scheme) =>
      [false, true].map((more) => ({ theme, scheme, more })),
    ),
  );
  it.each(cases)("$theme · $scheme · contrast $more", ({ theme, scheme, more }) => {
    const { backgroundColor } = boot({
      stored: prefs({ theme, colorScheme: scheme, increaseContrast: more ? "on" : "off" }),
    });
    expect(fallback(backgroundColor)).toEqual(tokenBackground(theme, scheme, more));
  });
});

describe("appearance-boot.js: once tokens.css loads, before ThemeProvider runs", () => {
  const cases = BUILT_IN_THEME_IDS.flatMap((theme) =>
    (["light", "dark"] as const).flatMap((scheme) =>
      [false, true].map((more) => ({ theme, scheme, more })),
    ),
  );
  it.each(cases)("$theme · $scheme · contrast $more", ({ theme, scheme, more }) => {
    const result = boot({
      stored: prefs({ theme, colorScheme: scheme, increaseContrast: more ? "on" : "off" }),
    });
    expect(withStylesheet(result)).toEqual(tokenBackground(theme, scheme, more));
  });

  it("a dark OS with nothing stored gets the dark token, not the :root light one", () => {
    expect(withStylesheet(boot({ systemDark: true }))).toEqual(
      tokenBackground("default", "dark", false),
    );
    expect(withStylesheet(boot({ systemDark: false }))).toEqual(
      tokenBackground("default", "light", false),
    );
  });

  it("OS increased contrast and an unknown theme resolve like ThemeProvider", () => {
    const deepJade = prefs({ theme: "deep-jade", colorScheme: "light" });
    expect(withStylesheet(boot({ stored: deepJade, systemMore: true }))).toEqual(
      tokenBackground("deep-jade", "light", true),
    );
    const user = boot({ stored: prefs({ theme: "my-theme", colorScheme: "dark" }) });
    expect(user.attrs["data-theme"]).toBe("default");
    expect(withStylesheet(user)).toEqual(tokenBackground("default", "dark", false));
  });

  it("sets exactly one scheme class, as applyAppearance does", () => {
    const dark = boot({ systemDark: true });
    expect(dark.classes).toContain("theme-dark");
    expect(dark.classes).not.toContain("theme-light");
    expect(dark.classes).not.toContain("contrast-more");
    const light = boot({ stored: prefs({ colorScheme: "light", increaseContrast: "on" }) });
    expect(light.classes).toEqual(expect.arrayContaining(["theme-light", "contrast-more"]));
    expect(light.classes).not.toContain("theme-dark");
  });
});

describe("appearance-boot.js: resolving the stored preferences", () => {
  const DEFAULT_LIGHT = tokenBackground("default", "light", false);
  const DEFAULT_DARK = tokenBackground("default", "dark", false);

  it("sets a var() so the token wins once the stylesheet loads", () => {
    expect(boot().backgroundColor).toMatch(/^var\(--bg-window, #[0-9a-f]{6}\)$/);
  });

  it("follows the OS scheme for System (and when nothing is stored)", () => {
    expect(fallback(boot({ systemDark: true }).backgroundColor)).toEqual(DEFAULT_DARK);
    expect(fallback(boot({ systemDark: false }).backgroundColor)).toEqual(DEFAULT_LIGHT);
    const system = prefs({ colorScheme: "system" });
    expect(fallback(boot({ stored: system, systemDark: true }).backgroundColor)).toEqual(
      DEFAULT_DARK,
    );
  });

  it("an explicit scheme beats the OS", () => {
    const light = prefs({ colorScheme: "light" });
    const dark = prefs({ colorScheme: "dark" });
    expect(fallback(boot({ stored: light, systemDark: true }).backgroundColor)).toEqual(
      DEFAULT_LIGHT,
    );
    expect(fallback(boot({ stored: dark, systemDark: false }).backgroundColor)).toEqual(
      DEFAULT_DARK,
    );
  });

  it("increased contrast follows the OS unless forced", () => {
    const deepJade = prefs({ theme: "deep-jade", colorScheme: "light" });
    expect(fallback(boot({ stored: deepJade, systemMore: true }).backgroundColor)).toEqual(
      tokenBackground("deep-jade", "light", true),
    );
    const forcedOff = prefs({ theme: "deep-jade", colorScheme: "light", increaseContrast: "off" });
    expect(fallback(boot({ stored: forcedOff, systemMore: true }).backgroundColor)).toEqual(
      tokenBackground("deep-jade", "light", false),
    );
  });

  it("an unknown or imported user theme falls back to the default theme", () => {
    for (const theme of ["my-theme", "constructor", "__proto__", 42, null]) {
      const stored = prefs({ theme, colorScheme: "dark" });
      expect(fallback(boot({ stored }).backgroundColor), String(theme)).toEqual(DEFAULT_DARK);
    }
  });

  it("corrupt, non-object or blocked storage falls back to System", () => {
    for (const stored of ["{not json", "null", "42", '"dark"', "[]"]) {
      expect(fallback(boot({ stored, systemDark: true }).backgroundColor), stored).toEqual(
        DEFAULT_DARK,
      );
    }
    expect(fallback(boot({ storageThrows: true, systemDark: true }).backgroundColor)).toEqual(
      DEFAULT_DARK,
    );
    expect(fallback(boot({ storageThrows: true }).backgroundColor)).toEqual(DEFAULT_LIGHT);
  });

  it("works without matchMedia (light)", () => {
    expect(fallback(boot({ noMatchMedia: true }).backgroundColor)).toEqual(DEFAULT_LIGHT);
  });

  it("reads the legacy key only when the current one is absent", () => {
    const legacy = prefs({ theme: "paper", colorScheme: "dark" });
    expect(fallback(boot({ legacy }).backgroundColor)).toEqual(
      tokenBackground("paper", "dark", false),
    );
    const current = prefs({ theme: "graphite", colorScheme: "light" });
    expect(fallback(boot({ stored: current, legacy }).backgroundColor)).toEqual(
      tokenBackground("graphite", "light", false),
    );
  });

  it("leaves color-scheme to the meta tag and ThemeProvider", () => {
    expect(boot({ stored: prefs({ colorScheme: "dark" }) }).colorScheme).toBe("");
  });
});

describe("index.html: first paint without inline code", () => {
  const head = indexHtml.slice(0, indexHtml.indexOf("</head>"));

  it("declares both colour schemes", () => {
    expect(head).toMatch(/<meta name="color-scheme" content="light dark"\s*\/?>/);
  });

  it("runs the boot script, parser-blocking, before the module entry", () => {
    const tag = /<script src="\/appearance-boot\.js"><\/script>/.exec(indexHtml);
    expect(tag).not.toBeNull();
    const entry = indexHtml.indexOf('<script type="module"');
    expect(entry).toBeGreaterThan(tag?.index ?? Infinity);
    expect(head).toContain('src="/appearance-boot.js"');
  });

  it("has no <style> and no inline <script> (release CSP nonces would disable 'unsafe-inline')", () => {
    expect(indexHtml).not.toMatch(/<style[\s>]/i);
    for (const m of indexHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      expect(m[1], m[0]).toMatch(/\ssrc="/);
      expect(m[2]?.trim(), m[0]).toBe("");
    }
  });
});

describe("Tauri configs: native window colour", () => {
  const conf = (file: string) =>
    JSON.parse(read(`../../src-tauri/${file}`)) as {
      app: { windows: Record<string, unknown>[] };
    };
  const black = tokenBackground("default", "dark", false);

  it("main is the default dark --bg-window on Linux and macOS", () => {
    for (const file of ["tauri.conf.json", "tauri.macos.conf.json"]) {
      const color = conf(file).app.windows[0]?.["backgroundColor"];
      expect(typeof color, file).toBe("string");
      expect(parseColor(color as string), file).toEqual(black);
    }
  });

  it("Windows keeps its transparent Mica window with no background colour", () => {
    const main = conf("tauri.windows.conf.json").app.windows[0];
    expect(main?.["transparent"]).toBe(true);
    expect(main?.["backgroundColor"]).toBeUndefined();
  });
});

describe("appearance-boot.js: the Linux blur switch from the first paint (§2.4, §2.5)", () => {
  const opaque = (input: BootInput) => boot(input).classes.includes("materials-opaque");

  it("makes materials opaque on a Linux device whose ladder turned blur off", () => {
    expect(opaque({ ladder: '{"level":1,"opaque":true}' })).toBe(true);
  });

  it("leaves blur on when the ladder kept it, or holds nothing", () => {
    expect(opaque({ ladder: '{"level":1,"opaque":false}' })).toBe(false);
    expect(opaque({})).toBe(false);
  });

  it("only on Linux", () => {
    for (const userAgent of [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/605.1.15",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/131.0",
    ]) {
      expect(opaque({ ladder: '{"level":0,"opaque":true}', userAgent }), userAgent).toBe(false);
    }
  });

  it("tolerates garbage and blocked storage", () => {
    for (const ladder of ["{", "null", "[]", '"opaque"', '{"opaque":"yes"}', '{"opaque":1}']) {
      expect(opaque({ ladder }), ladder).toBe(false);
    }
    expect(opaque({ ladder: '{"opaque":true}', storageThrows: true })).toBe(false);
  });
});
