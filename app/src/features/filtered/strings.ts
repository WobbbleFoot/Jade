/** Labels for filtered decks and Custom Study (P12.02); i18n arrives with P15.05. */
import { t } from "../../i18n";
import type { CramKind, FilteredSearchOrder } from "../../ipc/bindings";
import type { StudyKind } from "./model";

const plural = (n: number, one: string, other: string) => (n === 1 ? one : other);

export const ORDER_LABELS: Record<FilteredSearchOrder, string> = {
  oldestReviewedFirst: t("filtered.ORDER_LABELS.oldestReviewedFirst"),
  random: t("filtered.ORDER_LABELS.random"),
  intervalsAscending: t("filtered.ORDER_LABELS.intervalsAscending"),
  intervalsDescending: t("filtered.ORDER_LABELS.intervalsDescending"),
  lapses: t("filtered.ORDER_LABELS.lapses"),
  added: t("filtered.ORDER_LABELS.added"),
  due: t("filtered.ORDER_LABELS.due"),
  reverseAdded: t("filtered.ORDER_LABELS.reverseAdded"),
  relativeOverdueness: t("filtered.ORDER_LABELS.relativeOverdueness"),
  retrievabilityAscending: t("filtered.ORDER_LABELS.retrievabilityAscending"),
  retrievabilityDescending: t("filtered.ORDER_LABELS.retrievabilityDescending"),
};

export const STRINGS = {
  common: { retry: t("filtered.common.retry"), loading: t("filtered.common.loading") },
  cancel: t("filtered.cancel"),
  sheet: {
    createTitle: t("filtered.sheet.createTitle"),
    editTitle: t("filtered.sheet.editTitle"),
    description: t("filtered.sheet.description"),
    name: t("filtered.sheet.name"),
    search: t("filtered.sheet.search"),
    searchHint: t("filtered.sheet.searchHint"),
    suggestions: t("filtered.sheet.suggestions"),
    limit: t("filtered.sheet.limit"),
    cards: t("filtered.sheet.cards"),
    order: t("filtered.sheet.order"),
    second: t("filtered.sheet.second"),
    secondTitle: t("filtered.sheet.secondTitle"),
    reschedule: t("filtered.sheet.reschedule"),
    rescheduleHint: t("filtered.sheet.rescheduleHint"),
    previewDelays: t("filtered.sheet.previewDelays"),
    again: t("filtered.sheet.again"),
    hard: t("filtered.sheet.hard"),
    good: t("filtered.sheet.good"),
    minutes: t("filtered.sheet.minutes"),
    decrement: t("filtered.sheet.decrement"),
    increment: t("filtered.sheet.increment"),
    save: t("filtered.sheet.save"),
    saveEdit: t("filtered.sheet.saveEdit"),
    saving: t("filtered.sheet.saving"),
    saved: t("filtered.sheet.saved"),
    saveFailed: t("filtered.sheet.saveFailed"),
    loadFailed: t("filtered.sheet.loadFailed"),
    matches: (n: number) => t("filtered.sheet.matches", { n }),
    counting: t("filtered.sheet.counting"),
    badSearch: t("filtered.sheet.badSearch"),
    noMatchLimit: (limit: number, n: number) =>
      n > limit ? `Only the first ${limit.toLocaleString("en-US")} will be used.` : "",
    errors: {
      name: t("filtered.sheet.errors.name"),
      search: t("filtered.sheet.errors.search"),
      search2: t("filtered.sheet.errors.search2"),
      limit: t("filtered.sheet.errors.limit"),
      limit2: t("filtered.sheet.errors.limit2"),
    },
  },
  actions: {
    edit: t("filtered.actions.edit"),
    rebuild: t("filtered.actions.rebuild"),
    empty: t("filtered.actions.empty"),
    rebuilt: (n: number) => t("filtered.actions.rebuilt", { n }),
    emptied: t("filtered.actions.emptied"),
    undo: t("filtered.actions.undo"),
    failed: t("filtered.actions.failed"),
  },
  custom: {
    title: t("filtered.custom.title"),
    description: t("filtered.custom.description"),
    loadFailed: t("filtered.custom.loadFailed"),
    kinds: {
      newLimit: t("filtered.custom.kinds.newLimit"),
      reviewLimit: t("filtered.custom.kinds.reviewLimit"),
      forgot: t("filtered.custom.kinds.forgot"),
      ahead: t("filtered.custom.kinds.ahead"),
      preview: t("filtered.custom.kinds.preview"),
      cram: t("filtered.custom.kinds.cram"),
    } satisfies Record<StudyKind, string>,
    available: (kind: StudyKind, n: number) =>
      kind === "newLimit"
        ? `${n.toLocaleString("en-US")} new cards available`
        : kind === "reviewLimit"
          ? `${n.toLocaleString("en-US")} reviews available`
          : "",
    amount: {
      newLimit: t("filtered.custom.amount.newLimit"),
      reviewLimit: t("filtered.custom.amount.reviewLimit"),
      forgot: t("filtered.custom.amount.forgot"),
      ahead: t("filtered.custom.amount.ahead"),
      preview: t("filtered.custom.amount.preview"),
      cram: t("filtered.custom.amount.cram"),
    } satisfies Record<StudyKind, string>,
    unit: (kind: StudyKind, n: number) =>
      kind === "newLimit" || kind === "cram"
        ? plural(n, "card", "cards")
        : kind === "reviewLimit"
          ? plural(n, "review", "reviews")
          : plural(n, "day", "days"),
    cramKinds: {
      new: t("filtered.custom.cramKinds.new"),
      due: t("filtered.custom.cramKinds.due"),
      review: t("filtered.custom.cramKinds.review"),
      all: t("filtered.custom.cramKinds.all"),
    } satisfies Record<CramKind, string>,
    cramKind: t("filtered.custom.cramKind"),
    studyType: t("filtered.custom.studyType"),
    include: t("filtered.custom.include"),
    exclude: t("filtered.custom.exclude"),
    tagFilter: t("filtered.custom.tagFilter"),
    noTags: t("filtered.custom.noTags"),
    noTagMatch: t("filtered.custom.noTagMatch"),
    decrement: t("filtered.custom.decrement"),
    increment: t("filtered.custom.increment"),
    apply: t("filtered.custom.apply"),
    applying: t("filtered.custom.applying"),
    done: t("filtered.custom.done"),
    failed: t("filtered.custom.failed"),
    emptyResult: t("filtered.custom.emptyResult"),
  },
};
