import { format } from "./format";

/** Every English message of every feature file. */
const files = import.meta.glob<Record<string, string>>("./locales/en/*.json", {
  eager: true,
  import: "default",
});
const en: Record<string, string> = Object.fromEntries(
  Object.values(files).flatMap((messages) => Object.entries(messages)),
);
import {
  availableLocales,
  BIDI_PSEUDO_LOCALE,
  directionOf,
  LOCALE_STORAGE_KEY,
  PSEUDO_LOCALE,
  rememberLocale,
  resolveLocale,
} from "./locales";
import { bidiMessage, pseudoMessage } from "./pseudo";

const f = (m: string, p = {}) => format(m, p, PSEUDO_LOCALE);

describe("pseudo-locale", () => {
  it("accents letters, lengthens by about a third and brackets the text", () => {
    const out = pseudoMessage("Add the new cards");
    expect(out).toMatch(/^\[.*\]$/);
    expect(out).toBe("[ÅÅdd théé ñééw çáárdš]");
    const ratio = out.length / "Add the new cards".length;
    expect(ratio).toBeGreaterThan(1.2);
    expect(ratio).toBeLessThan(1.6);
  });

  it("keeps plain arguments, number and date arguments untouched", () => {
    expect(pseudoMessage("Hi {name}, {n, number} left")).toBe("[Híí {name}, {n, number} lééft]");
    expect(pseudoMessage("On {d, date, medium}")).toBe("[ÓÓñ {d, date, medium}]");
  });

  it("keeps plural syntax and # and still formats", () => {
    const m = "{n, plural, =0{No decks} one{# deck} other{# decks}}";
    const p = pseudoMessage(m);
    expect(p).toContain("{n, plural, =0{");
    expect(p).toContain(" one{# ");
    expect([0, 1, 2].map((n) => f(p, { n }))).toEqual(["[Ñóó dééçkš]", "[1 dééçk]", "[2 dééçkš]"]);
  });

  it("keeps select selectors and recurses into nested plural arguments", () => {
    const m = "{k, select, a{{n, plural, one{# apple} other{# apples}}} other{Nothing for {who}}}";
    const p = pseudoMessage(m);
    expect(f(p, { k: "a", n: 1 })).toBe("[1 ááppléé]");
    expect(f(p, { k: "a", n: 3 })).toMatch(/^\[3 .*\]$/);
    expect(f(p, { k: "z", who: "Ada" })).toBe("[Ñóóthííñg fóór Ada]");
  });

  it("leaves quoted braces alone", () => {
    expect(pseudoMessage("Use '{x}' here")).toBe("[ÚÚšéé '{x}' hééréé]");
  });

  it("is generated from every English message and every one still parses", () => {
    for (const [key, message] of Object.entries(en)) {
      const value = pseudoMessage(message);
      expect(value, key).toMatch(/^\[.*\]$/s);
      expect(() => f(value), key).not.toThrow();
    }
  });
});

describe("locale selection", () => {
  it("offers en-XA only in a dev build", () => {
    expect(availableLocales(true)).toContain(PSEUDO_LOCALE);
    expect(availableLocales(false)).not.toContain(PSEUDO_LOCALE);
    expect(availableLocales(false)).toContain("en");
  });

  it("resolves en-XA in dev and falls back to English in a release build", () => {
    expect(resolveLocale(PSEUDO_LOCALE, true).code).toBe(PSEUDO_LOCALE);
    expect(resolveLocale(PSEUDO_LOCALE, false)).toEqual({
      code: "en",
      messages: {},
      pseudo: false,
    });
    expect(resolveLocale("xx", true)).toEqual({ code: "en", messages: {}, pseudo: false });
    expect(resolveLocale(null, true).code).toBe("en");
  });

  it("uses a bundled translation when one exists", () => {
    const fr = { "frame.loading": "Chargement…" };
    expect(resolveLocale("fr", false, { fr })).toEqual({ code: "fr", messages: fr, pseudo: false });
  });

  it("remembers the choice on the device", () => {
    rememberLocale("en-XA");
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe("en-XA");
    localStorage.removeItem(LOCALE_STORAGE_KEY);
  });
});

describe("start-up locale", () => {
  afterEach(() => {
    localStorage.removeItem(LOCALE_STORAGE_KEY);
    document.documentElement.lang = "";
    vi.resetModules();
  });

  it("applies the remembered locale on first import, so nothing renders in English first", async () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, PSEUDO_LOCALE);
    vi.resetModules();
    const fresh = await import("./index");
    const { t } = await import("./ns/frame");
    expect(fresh.currentLocale()).toBe(PSEUDO_LOCALE);
    expect(t("frame.loading")).toBe(pseudoMessage(en["frame.loading"] ?? ""));
    expect(document.documentElement.lang).toBe(PSEUDO_LOCALE);
  });

  it("starts in English with nothing remembered or something unknown", async () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, "xx");
    vi.resetModules();
    const fresh = await import("./index");
    const { t } = await import("./ns/frame");
    expect(fresh.currentLocale()).toBe("en");
    expect(t("frame.loading")).toBe(en["frame.loading"]);
  });
});

describe("right-to-left pseudo-locale ar-XB", () => {
  afterEach(() => {
    localStorage.removeItem(LOCALE_STORAGE_KEY);
    document.documentElement.lang = "";
    document.documentElement.removeAttribute("dir");
    vi.resetModules();
  });

  it("is offered and resolved only in a dev build", () => {
    expect(availableLocales(true)).toContain(BIDI_PSEUDO_LOCALE);
    expect(availableLocales(false)).not.toContain(BIDI_PSEUDO_LOCALE);
    expect(resolveLocale(BIDI_PSEUDO_LOCALE, true).pseudo).toBe(true);
    expect(resolveLocale(BIDI_PSEUDO_LOCALE, false)).toEqual({
      code: "en",
      messages: {},
      pseudo: false,
    });
  });

  it("wraps the message in an embedding and keeps ICU intact", () => {
    expect(bidiMessage("Due {n, number}")).toBe("\u202B[Due {n, number}]\u202C");
    for (const [key, message] of Object.entries(en)) {
      expect(() => format(bidiMessage(message), {}, "en"), key).not.toThrow();
    }
  });

  it("derives direction from the locale code, one list", () => {
    for (const code of ["ar", "ar-XB", "he", "he-IL", "fa", "ur", "ar-EG"]) {
      expect(directionOf(code), code).toBe("rtl");
    }
    for (const code of ["en", "en-XA", "de", "pt-BR", "ja", "hi"]) {
      expect(directionOf(code), code).toBe("ltr");
    }
  });

  it("sets dir and lang on the document on first import, and looks up transformed text", async () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, BIDI_PSEUDO_LOCALE);
    vi.resetModules();
    const fresh = await import("./index");
    const { t } = await import("./ns/frame");
    expect(fresh.currentLocale()).toBe(BIDI_PSEUDO_LOCALE);
    expect(document.documentElement.dir).toBe("rtl");
    expect(document.documentElement.lang).toBe(BIDI_PSEUDO_LOCALE);
    expect(t("frame.loading")).toBe(bidiMessage(en["frame.loading"] ?? ""));
  });

  it("keeps left-to-right for English and for en-XA", async () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, PSEUDO_LOCALE);
    vi.resetModules();
    await import("./index");
    expect(document.documentElement.dir).toBe("ltr");
  });

  it("is absent when the build is not a dev build", async () => {
    vi.stubEnv("DEV", false);
    vi.stubEnv("MODE", "production");
    vi.resetModules();
    localStorage.setItem(LOCALE_STORAGE_KEY, BIDI_PSEUDO_LOCALE);
    const fresh = await import("./index");
    const { t } = await import("./ns/frame");
    expect(fresh.currentLocale()).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
    expect(t("frame.loading")).toBe(en["frame.loading"]);
    vi.unstubAllEnvs();
  });
});
