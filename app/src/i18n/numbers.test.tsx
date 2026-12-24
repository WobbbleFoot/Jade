/**
 * Digits (A-I18N-DIGITS): Western digits are shown whatever the system's region is, nothing
 * changes for an English system, and no new call can forget the shared locale. The typed side is
 * tested here for the function and at each input (options, fsrs, bulk and inputs tests).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { render, screen } from "@testing-library/react";
import { setLocale } from ".";
import { ProgressBar, SessionBar } from "../design/primitives/Progress";
import { Slider } from "../design/primitives/Slider";
import { Stepper } from "../design/primitives/Stepper";
import {
  formatDate,
  formatDateTime,
  formatPercent,
  formatShortDate,
} from "../features/card-info/format";
import { countText, percent, secondsText } from "../features/insights/model";
import { formatBytes, formatDate as formatBackupDate } from "../features/settings/strings";
import { format } from "./format";
import { formatLocale, resetFormatLocale, westernDigits, wordLocale } from "./numbers";

const ANY_LOCAL_DIGIT = /[٠-٩۰-۹০-৯०-९၀-၉]/;
const NOON = Date.UTC(2026, 10, 18, 12) / 1000;

/** Makes `tag` the locale an `Intl` formatter falls back to, as on a system set to that region. */
function systemRegion(tag: string) {
  const { NumberFormat, DateTimeFormat } = Intl;
  vi.stubGlobal("Intl", {
    ...Object.fromEntries(
      Object.getOwnPropertyNames(Intl).map((k) => [k, Intl[k as keyof typeof Intl]]),
    ),
    NumberFormat: class extends NumberFormat {
      constructor(locale?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
        super(locale ?? tag, options);
      }
    },
    DateTimeFormat: class extends DateTimeFormat {
      constructor(locale?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
        super(locale ?? tag, options);
      }
    },
  });
  resetFormatLocale();
}

beforeEach(() => {
  setLocale("en");
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetFormatLocale();
});

describe.each(["ar-EG", "fa-IR", "bn-BD", "mr-IN", "ne-NP", "my-MM"])("on a %s system", (tag) => {
  beforeEach(() => {
    systemRegion(tag);
  });

  it("the system itself would show local digits (the stub works)", () => {
    expect(new Intl.NumberFormat().format(1234)).toMatch(ANY_LOCAL_DIGIT);
  });

  it("numbers and dates show Western digits", () => {
    for (const text of [
      percent(0.93),
      secondsText(6.2),
      countText(1284),
      formatPercent(0.93),
      formatDate(NOON),
      formatShortDate(NOON),
      formatDateTime(NOON),
      new Intl.NumberFormat(formatLocale()).format(1284),
    ]) {
      expect(text).not.toMatch(ANY_LOCAL_DIGIT);
      expect(text).toMatch(/\d/);
    }
  });

  it("the number controls show and announce Western digits", () => {
    render(
      <>
        <Stepper aria-label="Limit" defaultValue={25} decrementLabel="-" incrementLabel="+" />
        <Slider aria-label="Volume" defaultValue={42} />
        <ProgressBar label="Import" value={42} />
        <SessionBar label="Session" value={0.42} />
      </>,
    );
    expect(screen.getByRole("textbox", { name: "Limit" })).toHaveValue("25");
    expect(document.querySelector("[data-bubble]")).toHaveTextContent("42");
    for (const name of ["Import", "Session"])
      // Arabic puts invisible direction marks (Cf) around the percent sign.
      expect(
        screen
          .getByRole("progressbar", { name })
          .getAttribute("aria-valuetext")
          ?.replace(/\p{Cf}/gu, ""),
      ).toBe("42%");
  });
});

it("a translated app language with its own digits still shows Western ones", () => {
  setLocale("fa");
  expect(format("{n, number} {n, plural, other {#}}", { n: 1284 }, "fa")).not.toMatch(
    ANY_LOCAL_DIGIT,
  );
  expect(format("{d, date, medium}", { d: NOON * 1000 }, "fa")).not.toMatch(ANY_LOCAL_DIGIT);
  expect(formatBytes(1_500_000)).not.toMatch(ANY_LOCAL_DIGIT);
  expect(formatBackupDate(NOON)).not.toMatch(ANY_LOCAL_DIGIT);
  expect(wordLocale()).toBe("fa-u-nu-latn");
});

it("nothing changes for an English system", () => {
  systemRegion("en-US");
  expect(percent(0.934)).toBe("93%");
  expect(secondsText(6.25)).toBe("6.3 s");
  expect(countText(1284567)).toBe("1,284,567");
  expect(formatDate(NOON)).toBe("Nov 18, 2026");
  expect(formatDateTime(NOON)).toMatch(/^Nov 1[789], 2026, \d{1,2}:00\s[AP]M$/);
  expect(formatBytes(1_500_000)).toBe("1.5 MB");
  expect(format("{n, number}", { n: 1284 }, "en")).toBe("1,284");
  const ago = new Intl.RelativeTimeFormat(wordLocale(), { numeric: "auto" });
  expect([ago.format(-3, "day"), ago.format(-1, "month")]).toEqual(["3 days ago", "last month"]);

  systemRegion("en-GB");
  expect(formatDate(NOON)).toBe("18 Nov 2026");
});

it("reads the three digit sets as 0-9 and leaves other text alone", () => {
  expect(westernDigits("٠١٢٣٤٥٦٧٨٩")).toBe("0123456789");
  expect(westernDigits("۰۱۲۳۴۵۶۷۸۹")).toBe("0123456789");
  expect(westernDigits("০১২৩৪৫৬৭৮৯")).toBe("0123456789");
  expect(westernDigits("7 days, سبعة, সাত -٧!")).toBe("7 days, سبعة, সাত -7!");
});

// ---------------------------------------------------------------------------------------------
// No bare call

const SRC = join(import.meta.dirname, "..");
const SKIP =
  /(\.test\.tsx?|\.d\.ts|[\\/]dev-gallery[\\/]|gallery\.tsx$|[\\/]test[\\/]|[\\/]ipc[\\/]mock[\\/]|i18n[\\/]numbers\.ts)$|[\\/](dev-gallery|test|mock)[\\/]/;
/** Calls that may stay as they are, with why. */
const ALLOWED: Readonly<Record<string, string>> = {
  "features/deck/strings.ts": "a weekday name only, no digits",
  "features/study/StudyEnd.tsx": "the app language's own number, to find it in a sentence of t()",
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.tsx?$/.test(p) && !SKIP.test(p) ? [p] : [];
  });
}

const CALL =
  /\bIntl\.(?:NumberFormat|DateTimeFormat|RelativeTimeFormat|DurationFormat)\(|\.toLocale(?:Date|Time)?String\(/g;
const CONTROL_ROOT = /<\w*(?:NumberField|Slider|Progress|Meter)\.Root\b/g;

/** The calls (and Base UI number controls) in `raw` that would follow the system's digits. */
function bareCalls(raw: string): string[] {
  const source = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "");
  const hits: string[] = [];
  for (const m of source.matchAll(CALL)) {
    const start = m.index + m[0].length;
    let end = start;
    for (let depth = 1; depth > 0 && end < source.length; end++) {
      if (source[end] === "(") depth++;
      if (source[end] === ")") depth--;
    }
    const args = source.slice(start, end - 1).trim();
    if (
      !/^(?:formatLocale\(|wordLocale\(|"en")/.test(args) &&
      !args.includes('numberingSystem: "latn"')
    )
      hits.push(`${m[0]}${args})`);
  }
  const roots = source.match(CONTROL_ROOT) ?? [];
  if (roots.length > (source.match(/\blocale=\{formatLocale\(/g) ?? []).length)
    hits.push(`${roots[0]} without locale={formatLocale(…)}`);
  return hits;
}

it("the guard sees a bare call", () => {
  expect(bareCalls("n.toLocaleString()")).toHaveLength(1);
  expect(bareCalls("new Date(x).toLocaleDateString(undefined, { month: f(1) })")).toHaveLength(1);
  expect(bareCalls("new Intl.NumberFormat(locale).format(n)")).toHaveLength(1);
  expect(bareCalls("<BaseProgress.Root value={1}>")).toHaveLength(1);
  expect(bareCalls("n.toLocaleString(formatLocale())")).toEqual([]);
  expect(bareCalls('new Intl.NumberFormat(l, { numberingSystem: "latn" })')).toEqual([]);
});

it("every number and date in the app uses the shared locale", () => {
  const found = files(SRC).flatMap((p) => {
    const path = relative(SRC, p).replaceAll("\\", "/");
    return path in ALLOWED ? [] : bareCalls(readFileSync(p, "utf8")).map((c) => `${path}: ${c}`);
  });
  expect(found).toEqual([]);
});
