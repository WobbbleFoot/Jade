/** Labels for the deck-level extras (P12.08), resolved through the message catalogue. */
import { t } from "../../../i18n/ns/options";

export const EXTRAS = {
  description: {
    title: t("options.extras.description.title"),
    label: t("options.extras.description.label"),
    hint: t("options.extras.description.hint"),
    mode: t("options.extras.description.mode"),
    html: t("options.extras.description.html"),
    markdown: t("options.extras.description.markdown"),
    markdownNote: t("options.extras.description.markdownNote"),
    htmlNote: t("options.extras.description.htmlNote"),
    save: t("options.extras.description.save"),
    revert: t("options.extras.description.revert"),
    saved: t("options.extras.description.saved"),
    saveFailed: t("options.extras.description.saveFailed"),
    reloadFailed: t("options.extras.description.reloadFailed"),
    reload: t("options.extras.description.reload"),
    loading: t("options.extras.description.loading"),
    errorTitle: t("options.extras.description.errorTitle"),
    retry: t("options.extras.description.retry"),
    charCount: (n: number) => t("options.extras.description.charCount", { n }),
  },
  template: {
    label: t("options.extras.template.label"),
    note: t("options.extras.template.note"),
    none: t("options.extras.template.none"),
    missing: (id: number) => t("options.extras.template.missing", { id }),
  },
} as const;
