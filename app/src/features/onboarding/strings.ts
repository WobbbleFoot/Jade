/** Onboarding labels (P11.17). English until i18n lands (P15.05); keep keys stable. */
import { t } from "../../i18n/ns/onboarding";
import { featureEnabled } from "../../platform/features";
export const STRINGS = {
  title: t("onboarding.title"),
  progress: (n: number, total: number) => t("onboarding.progress", { n, total }),
  slides: [
    { title: t("onboarding.slides.remember.title"), body: t("onboarding.slides.remember.body") },
    { title: t("onboarding.slides.answer.title"), body: t("onboarding.slides.answer.body") },
    { title: t("onboarding.slides.numbers.title"), body: t("onboarding.slides.numbers.body") },
  ],
  next: t("onboarding.next"),
  back: t("onboarding.back"),
  skip: t("onboarding.skip"),
  choose: {
    title: t("onboarding.choose.title"),
    /** Offers sync later only in a build that ships it (A-V1-HIDE-SCOPE); read when shown. */
    get body() {
      return featureEnabled("sync")
        ? t("onboarding.choose.body")
        : t("onboarding.choose.bodyLocal");
    },
    import: t("onboarding.choose.import"),
    importHint: t("onboarding.choose.importHint"),
    sample: t("onboarding.choose.sample"),
    sampleHint: t("onboarding.choose.sampleHint"),
    empty: t("onboarding.choose.empty"),
    emptyHint: t("onboarding.choose.emptyHint"),
  },
  creating: t("onboarding.creating"),
  error: {
    title: t("onboarding.error.title"),
    retry: t("onboarding.error.retry"),
  },
  toast: {
    sampleReady: t("onboarding.toast.sampleReady"),
  },
} as const;
