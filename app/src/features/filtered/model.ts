/**
 * Pure helpers for the filtered-deck sheet and Custom Study (P12.02). Building the deck, the
 * limits and the card selection are all core's (`scheduler_filtered_*`, `scheduler_custom_study`);
 * this only shapes form state into the requests core defines and validates input ranges.
 */
import type {
  AppError,
  CramKind,
  CustomStudyRequest,
  FilteredDeck,
  FilteredSearchOrder,
  FilteredSearchTerm,
} from "../../ipc/bindings";

export const ORDERS: readonly FilteredSearchOrder[] = [
  "oldestReviewedFirst",
  "random",
  "intervalsAscending",
  "intervalsDescending",
  "lapses",
  "added",
  "due",
  "reverseAdded",
  "relativeOverdueness",
  "retrievabilityAscending",
  "retrievabilityDescending",
];

export const MAX_LIMIT = 99_999;
export const MAX_DELAY_MINUTES = 999;

export const emptyTerm = (): FilteredSearchTerm => ({ search: "", limit: 100, order: "random" });

/** Core built nothing and saved nothing because no card matched (`save_and_build_filtered_deck`). */
export const isEmptyBuild = ({ kind, details }: AppError): boolean =>
  kind === "InvalidInput" &&
  typeof details === "object" &&
  details !== null &&
  "field" in details &&
  details["field"] === "search";

/** Seconds to minutes for the stepper, and back. */
export const secsToMinutes = (secs: number): number => Math.round((secs / 60) * 100) / 100;
export const minutesToSecs = (min: number): number => Math.round(min * 60);

/** A one-term or two-term filter; the second term is dropped when switched off. */
export function withSecondFilter(config: FilteredDeck, on: boolean): FilteredDeck {
  const first = config.searchTerms[0] ?? emptyTerm();
  if (!on) return { ...config, searchTerms: [first] };
  return { ...config, searchTerms: [first, config.searchTerms[1] ?? emptyTerm()] };
}

export type FormError = "name" | "search" | "search2" | "limit" | "limit2";

/** Client-side input checks; core still validates everything on save. */
export function validate(name: string, config: FilteredDeck): FormError[] {
  const errors: FormError[] = [];
  if (name.trim() === "") errors.push("name");
  const [a, b] = config.searchTerms;
  if (!a || a.search.trim() === "") errors.push("search");
  if (!a || !(a.limit >= 1 && a.limit <= MAX_LIMIT)) errors.push("limit");
  if (b) {
    if (b.search.trim() === "") errors.push("search2");
    if (!(b.limit >= 1 && b.limit <= MAX_LIMIT)) errors.push("limit2");
  }
  return errors;
}

export const KEYWORDS = [
  "deck:",
  "tag:",
  "is:due",
  "is:new",
  "is:learn",
  "is:review",
  "is:suspended",
  "prop:ivl>",
  "prop:lapses>",
  "added:",
  "rated:",
  "introduced:",
  "flag:",
  "note:",
] as const;

/** Suggestions for the last token of a search: tags after `tag:`, else search keywords. */
export function suggest(text: string, tags: readonly string[], limit = 6): string[] {
  // Split, not `/\S*$/`: that is quadratic in a long word before a space (an imported deck's search).
  const token = text.split(/\s/).at(-1) ?? "";
  if (token === "" || token.startsWith('"')) return [];
  const lower = token.toLowerCase();
  const head = text.slice(0, text.length - token.length);
  if (lower.startsWith("tag:")) {
    const part = lower.slice(4);
    return tags
      .filter((t) => t.toLowerCase().includes(part) && t.toLowerCase() !== part)
      .slice(0, limit)
      .map((t) => `${head}tag:${/\s/.test(t) ? `"${t}"` : t}`);
  }
  return KEYWORDS.filter((k) => k.startsWith(lower) && k !== lower)
    .slice(0, limit)
    .map((k) => head + k);
}

export type StudyKind = "newLimit" | "reviewLimit" | "forgot" | "ahead" | "preview" | "cram";

export interface CustomForm {
  kind: StudyKind;
  /** The number for the chosen kind (cards for limits, days for the rest, card limit for cram). */
  amount: number;
  cramKind: CramKind;
  include: readonly string[];
  exclude: readonly string[];
}

/** Whether the chosen kind builds a filtered deck (so the user should land in it). */
export const buildsDeck = (kind: StudyKind): boolean =>
  kind === "forgot" || kind === "ahead" || kind === "preview" || kind === "cram";

export function requestOf(f: CustomForm): CustomStudyRequest {
  switch (f.kind) {
    case "newLimit":
      return { newLimitDelta: f.amount };
    case "reviewLimit":
      return { reviewLimitDelta: f.amount };
    case "forgot":
      return { forgotDays: f.amount };
    case "ahead":
      return { reviewAheadDays: f.amount };
    case "preview":
      return { previewDays: f.amount };
    case "cram":
      return {
        cram: {
          kind: f.cramKind,
          cardLimit: f.amount,
          tagsToInclude: [...f.include],
          tagsToExclude: [...f.exclude],
        },
      };
  }
}

export const amountRange = (kind: StudyKind): { min: number; max: number } =>
  kind === "newLimit" || kind === "reviewLimit"
    ? { min: -9999, max: 9999 }
    : kind === "cram"
      ? { min: 1, max: MAX_LIMIT }
      : { min: 1, max: 9999 };
