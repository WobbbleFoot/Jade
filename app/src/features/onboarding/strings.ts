/** Onboarding labels (P11.17). English until i18n lands (P15.05); keep keys stable. */
import { t } from "../../i18n";
export const STRINGS = {
  title: t("onboarding.title"),
  progress: (n: number, total: number) => t("onboarding.progress", { n, total }),
  slides: [
    {
      title: "Remember more, review less",
      body: "Spaced repetition shows you a card just before you would forget it. Easy cards come back rarely, hard ones more often.",
    },
    {
      title: "Answer honestly",
      body: "Read the front, recall the answer, reveal it, then say how it went: Again, Hard, Good or Easy. Press Space to reveal and 1 to 4 to answer.",
    },
    {
      title: "What the numbers mean",
      body: "On the Today screen, blue is new cards, orange is cards you are learning, and green is reviews that are due. Study a little every day and the numbers shrink.",
    },
  ],
  next: t("onboarding.next"),
  back: t("onboarding.back"),
  skip: t("onboarding.skip"),
  choose: {
    title: t("onboarding.choose.title"),
    body: t("onboarding.choose.body"),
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
