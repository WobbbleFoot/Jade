import { format } from "./format";
import { setLocale, t } from "./index";
import en from "./locales/en.json";

const f = (m: string, p = {}, l = "en") => format(m, p, l);

describe("format", () => {
  it("interpolates and formats numbers", () => {
    expect(f("Hi {name}", { name: "Ada" })).toBe("Hi Ada");
    expect(f("{n, number} cards", { n: 12345 })).toBe("12,345 cards");
    expect(f("{n, number} cards", { n: 12345 }, "de")).toBe("12.345 cards");
  });
  it("keeps a missing argument visible instead of throwing", () => {
    expect(f("Hi {name}")).toBe("Hi {name}");
  });
  it("plurals with # and =0", () => {
    const m = "{n, plural, =0{No decks} one{# deck} other{# decks}}";
    expect([0, 1, 1500].map((n) => f(m, { n }))).toEqual(["No decks", "1 deck", "1,500 decks"]);
  });
  it("uses the locale's plural rules", () => {
    const m = "{n, plural, one{# файл} few{# файла} other{# файлов}}";
    expect(f(m, { n: 3 }, "ru")).toBe("3 файла");
  });
  it("select with other and nested args", () => {
    const m = "{k, select, a{{n, plural, one{# apple} other{# apples}}} other{?}}";
    expect(f(m, { k: "a", n: 2 })).toBe("2 apples");
    expect(f(m, { k: "z" })).toBe("?");
  });
  it("dates via Intl, quoted braces, plain apostrophes", () => {
    expect(f("{d, date, medium}", { d: new Date(Date.UTC(2026, 0, 5, 12)) })).toContain("2026");
    expect(f("Use '{x}' here")).toBe("Use {x} here");
    expect(f("Don’t and don't")).toBe("Don’t and don't");
  });
});

describe("catalogue", () => {
  it("resolves English keys and falls back per key", () => {
    expect(t("frame.loading")).toBe("Loading…");
    setLocale("fr", { "frame.loading": "Chargement…" });
    expect(t("frame.loading")).toBe("Chargement…");
    expect(t("frame.toast.close")).toBe(en["frame.toast.close"]);
    setLocale("en");
  });
  it("is flat string-to-string JSON (Weblate-compatible) that parses", () => {
    for (const [k, v] of Object.entries(en)) {
      expect(typeof v, k).toBe("string");
      expect(() => f(v), k).not.toThrow();
    }
  });
});
