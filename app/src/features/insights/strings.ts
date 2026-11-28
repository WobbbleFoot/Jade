/**
 * Every label the Insights Dashboard shows (P18.05a, plan §8.6 with the plain-language rule of
 * DESIGN_SYSTEM §1 rule 10). Text lives in `i18n/locales/en.json` under `insights.*`.
 */
import { t } from "../../i18n/ns/insights";

export const STRINGS = {
  title: t("insights.title"),
  back: t("insights.back"),
  loading: t("insights.loading"),
  empty: t("insights.empty"),
  errorTitle: t("insights.errorTitle"),
  errorBody: t("insights.errorBody"),
  retry: t("insights.retry"),
  treeLabel: t("insights.treeLabel"),
  deckPlaceholder: t("insights.deckPlaceholder"),
  none: t("insights.none"),
  period: {
    label: t("insights.period"),
    week: t("insights.period.week"),
    month: t("insights.period.month"),
  },
  col: {
    deck: t("insights.col.deck"),
    retention: t("insights.col.retention"),
    masteryFsrs: t("insights.col.masteryFsrs"),
    masteryMaturity: t("insights.col.masteryMaturity"),
    due: t("insights.col.due"),
    avg: t("insights.col.avg"),
    timeToday: t("insights.col.timeToday"),
    timeTotal: t("insights.col.timeTotal"),
    activeDays: t("insights.col.activeDays"),
  },
  retentionHelp: t("insights.retentionHelp"),
  retentionHelpLabel: t("insights.retentionHelpLabel"),
  aboveTarget: t("insights.aboveTarget"),
  belowTarget: t("insights.belowTarget"),
  pointsUnit: t("insights.pointsUnit"),
  expand: (deck: string) => t("insights.expand", { deck }),
  collapse: (deck: string) => t("insights.collapse", { deck }),
  openDeck: (deck: string) => t("insights.openDeck", { deck }),
  overdue: (n: number) => t("insights.overdue", { n }),
  nextSeven: (n: number) => t("insights.nextSeven", { n }),
  activeDays: (a: number, b: number) => t("insights.activeDays", { a, b }),
  seconds: (n: string) => t("insights.seconds", { n }),
  shortTime: () => t("insights.shortTime"),
  minutes: (n: number) => t("insights.minutes", { n }),
  hours: (h: number, m: number) => t("insights.hours", { h, m }),
};
