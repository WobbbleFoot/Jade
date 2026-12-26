/** Strings for the FSRS options (P11.12). Text lives in `i18n/locales/en/<feature>.json` (P15.05a). */
import { t } from "../../i18n/ns/fsrs";

const PROGRESS_KEYS: ReadonlySet<string> = new Set([
  "fsrsOptimizing",
  "fsrsEvaluating",
  "fsrsRecomputing",
  "fsrsGathering",
  "fsrsSimulating",
  "fsrsRescheduling",
]);

export const FSRS_STRINGS = {
  section: t("fsrs.section"),
  enable: {
    label: t("fsrs.enable.label"),
    note: t("fsrs.enable.note"),
    info: t("fsrs.enable.info"),
  },
  offNote: t("fsrs.offNote"),
  recomputing: t("fsrs.recomputing"),
  recomputeCancelled: t("fsrs.recomputeCancelled"),
  recomputeFailed: t("fsrs.recomputeFailed"),
  toggleFailed: t("fsrs.toggleFailed"),
  retention: {
    label: t("fsrs.retention.label"),
    note: t("fsrs.retention.note"),
    info: t("fsrs.retention.info"),
  },
  retentionValue: (r: number) => t("fsrs.retentionValue", { percent: Math.round(r * 100) }),
  deckRetention: {
    label: t("fsrs.deckRetention.label"),
    note: t("fsrs.deckRetention.note"),
    info: t("fsrs.deckRetention.info"),
  },
  deckRetentionValue: {
    label: t("fsrs.deckRetentionValue.label"),
    note: t("fsrs.deckRetentionValue.note"),
    info: t("fsrs.deckRetentionValue.info"),
  },
  workload: {
    title: t("fsrs.workload.title"),
    metricLabel: t("fsrs.workload.metricLabel"),
    metrics: {
      reviews: t("fsrs.workload.metrics.reviews"),
      minutes: t("fsrs.workload.metrics.minutes"),
      memorised: t("fsrs.workload.metrics.memorised"),
    },
    xLabel: t("fsrs.workload.xLabel"),
    failed: t("fsrs.workload.failed"),
    empty: t("fsrs.workload.empty"),
    readout: (r: string, reviews: string, minutes: string) =>
      t("fsrs.workload.readout", { r, reviews, minutes }),
    reviewsValue: (n: number) => t("fsrs.number", { n: Math.round(n) }),
    minutesValue: (n: number) => t("fsrs.number", { n: Math.round(n) }),
    note: t("fsrs.workload.note"),
  },
  params: {
    label: t("fsrs.params.label"),
    note: t("fsrs.params.note"),
    textLabel: t("fsrs.params.textLabel"),
    badNumber: t("fsrs.params.badNumber"),
    badCount: t("fsrs.params.badCount"),
    info: t("fsrs.params.info"),
  },
  ignoreBefore: {
    label: t("fsrs.ignoreBefore.label"),
    note: t("fsrs.ignoreBefore.note"),
    info: t("fsrs.ignoreBefore.info"),
    invalid: t("fsrs.ignoreBefore.invalid"),
    placeholder: t("fsrs.ignoreBefore.placeholder"),
  },
  search: {
    label: t("fsrs.search.label"),
    note: t("fsrs.search.note"),
    info: t("fsrs.search.info"),
    placeholder: t("fsrs.search.placeholder"),
  },
  optimize: t("fsrs.optimize"),
  evaluate: t("fsrs.evaluate"),
  saveFirst: t("fsrs.saveFirst"),
  cancel: t("fsrs.cancel"),
  cancelling: t("fsrs.cancelling"),
  cancelled: t("fsrs.cancelled"),
  failed: t("fsrs.failed"),
  progress: (label: string | null, current: number, total: number | null) => {
    const key = label?.replace(/^progress\./, "");
    const text =
      key !== undefined && PROGRESS_KEYS.has(key)
        ? t(`fsrs.progressKey.${key}` as Parameters<typeof t>[0])
        : t("fsrs.progressFallback");
    return total === null ? text : t("fsrs.progressOf", { text, current, total });
  },
  result: {
    title: t("fsrs.result.title"),
    notEnough: t("fsrs.result.notEnough"),
    metric: t("fsrs.result.metric"),
    current: t("fsrs.result.current"),
    optimised: t("fsrs.result.optimised"),
    logLoss: t("fsrs.result.logLoss"),
    rmse: t("fsrs.result.rmse"),
    lowerBetter: t("fsrs.result.lowerBetter"),
    items: (n: number) => t("fsrs.result.items", { n }),
    better: t("fsrs.result.better"),
    same: t("fsrs.result.same"),
    worse: t("fsrs.result.worse"),
    noComparison: t("fsrs.result.noComparison"),
    details: t("fsrs.result.details"),
    apply: t("fsrs.result.apply"),
    discard: t("fsrs.result.discard"),
    unavailable: t("fsrs.result.unavailable"),
  },
  evaluation: {
    title: t("fsrs.evaluation.title"),
    ready: t("fsrs.evaluation.ready"),
    dismiss: t("fsrs.evaluation.dismiss"),
  },
  reschedule: {
    label: t("fsrs.reschedule.label"),
    note: t("fsrs.reschedule.note"),
    info: t("fsrs.reschedule.info"),
  },
  rescheduleFailed: t("fsrs.rescheduleFailed"),
  num: (n: number | null, digits = 3) => (n === null ? "—" : n.toFixed(digits)),
};
