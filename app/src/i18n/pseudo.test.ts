import { format } from "./format";
import en from "./locales/en.json";
import {
  availableLocales,
  LOCALE_STORAGE_KEY,
  PSEUDO_LOCALE,
  rememberLocale,
  resolveLocale,
} from "./locales";
import { pseudoCatalogue, pseudoMessage } from "./pseudo";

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
    const all = pseudoCatalogue(en);
    expect(Object.keys(all)).toEqual(Object.keys(en));
    for (const [key, value] of Object.entries(all)) {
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
    expect(resolveLocale(PSEUDO_LOCALE, false)).toEqual({ code: "en", messages: {} });
    expect(resolveLocale("xx", true)).toEqual({ code: "en", messages: {} });
    expect(resolveLocale(null, true).code).toBe("en");
  });

  it("uses a bundled translation when one exists", () => {
    const fr = { "frame.loading": "Chargement…" };
    expect(resolveLocale("fr", false, { fr })).toEqual({ code: "fr", messages: fr });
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
    expect(fresh.currentLocale()).toBe(PSEUDO_LOCALE);
    expect(fresh.t("frame.loading")).toBe(pseudoMessage(en["frame.loading"]));
    expect(document.documentElement.lang).toBe(PSEUDO_LOCALE);
  });

  it("starts in English with nothing remembered or something unknown", async () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, "xx");
    vi.resetModules();
    const fresh = await import("./index");
    expect(fresh.currentLocale()).toBe("en");
    expect(fresh.t("frame.loading")).toBe(en["frame.loading"]);
  });
});
