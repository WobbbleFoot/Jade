import { format } from "./format";
import { setLocale, translate } from "./index";
import { t } from "./ns/frame";

/** Every English message of every feature file, key to message. */
const files = import.meta.glob<Record<string, string>>("./locales/en/*.json", {
  eager: true,
  import: "default",
});
const en: Record<string, string> = Object.fromEntries(
  Object.values(files).flatMap((messages) => Object.entries(messages)),
);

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
  it("shows a key that no registered file has, as the key itself", () => {
    expect(translate("nowhere.at.all")).toBe("nowhere.at.all");
    expect(translate("nowhere.at.all", { n: 1 })).toBe("nowhere.at.all");
  });
  it("has one file per namespace, every key in its file's namespace, no key twice", () => {
    const seen = new Set<string>();
    for (const [path, messages] of Object.entries(files)) {
      const ns = /([^/]+)\.json$/.exec(path)?.[1];
      for (const key of Object.keys(messages)) {
        expect(key.startsWith(`${String(ns)}.`), `${key} in ${path}`).toBe(true);
        expect(seen.has(key), `${key} twice`).toBe(false);
        seen.add(key);
      }
    }
    expect(seen.size).toBeGreaterThan(2000);
  });
});
