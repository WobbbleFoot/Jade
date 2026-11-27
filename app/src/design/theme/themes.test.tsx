import { act, render } from "@testing-library/react";
import { createMemoryAppearanceStorage } from "./storage";
import { staticSystem } from "../testing";
import { ThemeProvider, useAppearance, USER_THEME_STYLE_ID } from "./ThemeProvider";
import {
  createLocalThemeStorage,
  createMemoryThemeStorage,
  parseTheme,
  serializeTheme,
  themeContrastWarnings,
  themeCss,
  type ThemeDefinition,
} from "./themes";
import { resolveAppearance } from "./resolve";
import { DEFAULT_APPEARANCE, sanitizeAppearance } from "./preferences";

const FILE = {
  format: "athena-theme",
  version: 1,
  id: "solar",
  name: " Solar ",
  light: { "--bg-window": "#fdf6e3", "--label": "#073642" },
  dark: { "--bg-window": "rgb(0 43 54)" },
  cardCss: ".card { font-family: serif; }",
};

describe("parseTheme", () => {
  it("accepts a valid file, canonicalises colours and trims the name", () => {
    const r = parseTheme(JSON.stringify(FILE));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.theme).toEqual({
      id: "solar",
      name: "Solar",
      light: { "--bg-window": "rgba(253, 246, 227, 1)", "--label": "rgba(7, 54, 66, 1)" },
      dark: { "--bg-window": "rgba(0, 43, 54, 1)" },
      cardCss: ".card { font-family: serif; }",
    });
  });

  it.each([
    ["not json", "{", "invalid-json"],
    ["wrong format", { ...FILE, format: "x" }, "wrong-format"],
    ["future version", { ...FILE, version: 2 }, "unsupported-version"],
    ["bad id", { ...FILE, id: "Bad Id" }, "invalid-id"],
    ["built-in id", { ...FILE, id: "paper" }, "reserved-id"],
    ["empty name", { ...FILE, name: "  " }, "invalid-name"],
    ["unknown token", { ...FILE, light: { "--accent": "#fff" } }, "unknown-token"],
    [
      "css injection",
      { ...FILE, light: { "--label": "red; } body { display:none" } },
      "invalid-color",
    ],
    ["style breakout", { ...FILE, cardCss: "</style><script>" }, "invalid-card-css"],
  ])("rejects %s", (_name, input, code) => {
    const r = parseTheme(input);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe(code);
  });

  it("round-trips through serializeTheme", () => {
    const r = parseTheme(FILE);
    if (!r.ok) throw new Error("parse");
    expect(parseTheme(serializeTheme(r.theme))).toEqual(r);
  });
});

describe("themeCss", () => {
  it("emits one block per scheme with .theme-* specificity", () => {
    const r = parseTheme(FILE);
    if (!r.ok) throw new Error("parse");
    const css = themeCss(r.theme);
    expect(css).toContain('.theme-light:where([data-theme="solar"]) {');
    expect(css).toContain("--bg-window: rgba(253, 246, 227, 1);");
    expect(css).toContain('.theme-dark:where([data-theme="solar"]) {');
  });
});

describe("themeContrastWarnings", () => {
  it("flags labels below 4.5:1 on surfaces the theme sets", () => {
    const theme: ThemeDefinition = {
      id: "low",
      name: "Low",
      light: { "--bg-content": "#ffffff", "--label": "#aaaaaa" },
      dark: {},
    };
    expect(themeContrastWarnings(theme)).toEqual([
      { scheme: "light", foreground: "--label", background: "--bg-content", ratio: 2.32 },
    ]);
  });
});

describe("theme preference", () => {
  it("defaults to default and survives sanitising", () => {
    expect(DEFAULT_APPEARANCE.theme).toBe("default");
    expect(sanitizeAppearance({ theme: "paper" }).theme).toBe("paper");
    expect(sanitizeAppearance({ theme: "<x>" }).theme).toBe("default");
  });

  it("resolves unknown user themes to default", () => {
    const sys = staticSystem().get();
    const pref = { ...DEFAULT_APPEARANCE, theme: "solar" };
    expect(resolveAppearance(pref, sys, "linux").theme).toBe("default");
    expect(resolveAppearance(pref, sys, "linux", ["solar"]).theme).toBe("solar");
  });
});

describe("local theme storage", () => {
  it("revalidates stored themes and drops corrupt entries", () => {
    const backing = new Map<string, string>();
    const storage = {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => backing.set(k, v),
    } as unknown as Storage;
    const store = createLocalThemeStorage("k", storage);
    const r = parseTheme(FILE);
    if (!r.ok) throw new Error("parse");
    store.save([r.theme]);
    expect(store.load()).toEqual([r.theme]);
    backing.set("k", JSON.stringify([{ id: "x", name: "X", light: { "--nope": "#000" } }]));
    expect(store.load()).toEqual([]);
  });
});

describe("ThemeProvider themes", () => {
  function setup(theme = "default") {
    let api!: ReturnType<typeof useAppearance>;
    function Probe() {
      api = useAppearance();
      return null;
    }
    render(
      <ThemeProvider
        storage={createMemoryAppearanceStorage({ theme })}
        themeStorage={createMemoryThemeStorage()}
        source={staticSystem()}
        platform="linux"
      >
        <Probe />
      </ThemeProvider>,
    );
    return () => api;
  }

  afterEach(() => {
    document.getElementById(USER_THEME_STYLE_ID)?.remove();
  });

  it("applies a built-in theme as data-theme", () => {
    setup("graphite");
    expect(document.documentElement.dataset["theme"]).toBe("graphite");
  });

  it("imports, activates, exports and removes a user theme", () => {
    const api = setup();
    act(() => {
      expect(api().importTheme(FILE).ok).toBe(true);
    });
    expect(api().userThemes.map((t) => t.id)).toEqual(["solar"]);
    act(() => {
      api().setPreferences({ theme: "solar" });
    });
    expect(document.documentElement.dataset["theme"]).toBe("solar");
    expect(document.getElementById(USER_THEME_STYLE_ID)?.textContent).toContain("--bg-window");
    expect(api().cardCss).toBe(FILE.cardCss);
    expect(JSON.parse(api().exportTheme("solar") ?? "null")).toMatchObject({ id: "solar" });
    expect(api().exportTheme("nope")).toBeNull();
    act(() => {
      api().removeTheme("solar");
    });
    expect(api().preferences.theme).toBe("default");
    expect(document.documentElement.dataset["theme"]).toBe("default");
    expect(document.getElementById(USER_THEME_STYLE_ID)).toBeNull();
  });

  it("returns the error for a bad file and installs nothing", () => {
    const api = setup();
    act(() => {
      const r = api().importTheme("{");
      expect(r.ok).toBe(false);
    });
    expect(api().userThemes).toEqual([]);
  });
});
