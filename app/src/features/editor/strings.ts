/**
 * Every label the field editor shows (P11.06b). English only until i18n lands (P15.05); keep
 * the keys stable. Toolbar button labels are their accessible names (icon-only buttons).
 */

import { currentLocale } from "../../i18n";
import { t } from "../../i18n/ns/editor";
import { MAX_MEDIA_FILE_BYTES } from "../../ipc/bindings";
import { MAX_TAG_CHARS } from "./tags";

const LIMIT_MB = MAX_MEDIA_FILE_BYTES / 1024 ** 2;

export const STRINGS = {
  fields: t("editor.fields"),
  field: {
    addMedia: (name: string) => t("editor.field.addMedia", { name }),
    pin: (name: string) => t("editor.field.pin", { name }),
    collapse: (name: string) => t("editor.field.collapse", { name }),
    expand: (name: string) => t("editor.field.expand", { name }),
    html: (name: string) => t("editor.field.html", { name }),
    htmlEditor: (name: string) => t("editor.field.htmlEditor", { name }),
    htmlLoading: t("editor.field.htmlLoading"),
    collapsed: t("editor.field.collapsed"),
    toolbar: (name: string) => t("editor.field.toolbar", { name }),
    dropHint: t("editor.field.dropHint"),
    mediaFailed: t("editor.field.mediaFailed"),
    mediaLate: t("editor.field.mediaLate"),
    mediaTooLarge: t("editor.field.mediaTooLarge", { limit: LIMIT_MB }),
    /** Dropped files over the limit, by name. */
    dropTooLarge: (names: string[]) =>
      t("editor.field.dropTooLarge", {
        names: new Intl.ListFormat(currentLocale(), { type: "conjunction" }).format(names),
        n: names.length,
        limit: LIMIT_MB,
      }),
  },
  format: {
    toolbar: (name: string) => t("editor.format.toolbar", { name }),
    bold: t("editor.format.bold"),
    italic: t("editor.format.italic"),
    underline: t("editor.format.underline"),
    superscript: t("editor.format.superscript"),
    subscript: t("editor.format.subscript"),
    color: t("editor.format.color"),
    highlight: t("editor.format.highlight"),
    clear: t("editor.format.clear"),
    bulletList: t("editor.format.bulletList"),
    orderedList: t("editor.format.orderedList"),
    link: t("editor.format.link"),
    cloze: t("editor.format.cloze"),
    clozeSame: t("editor.format.clozeSame"),
    mathInline: t("editor.format.mathInline"),
    mathBlock: t("editor.format.mathBlock"),
    none: t("editor.format.none"),
    colors: {
      red: t("editor.format.colors.red"),
      orange: t("editor.format.colors.orange"),
      green: t("editor.format.colors.green"),
      blue: t("editor.format.colors.blue"),
      purple: t("editor.format.colors.purple"),
      gray: t("editor.format.colors.gray"),
    },
    highlights: {
      yellow: t("editor.format.highlights.yellow"),
      lightgreen: t("editor.format.highlights.lightgreen"),
      lightblue: t("editor.format.highlights.lightblue"),
      pink: t("editor.format.highlights.pink"),
    },
  },
  link: {
    title: t("editor.link.title"),
    url: t("editor.link.url"),
    /** Initial text in the address field. */
    urlPrefill: t("editor.link.urlPrefill"),
    invalid: t("editor.link.invalid"),
    confirm: t("editor.link.confirm"),
    remove: t("editor.link.remove"),
    cancel: t("editor.link.cancel"),
  },
  math: {
    title: t("editor.math.title"),
    latex: t("editor.math.latex"),
    preview: t("editor.math.preview"),
    confirm: t("editor.math.confirm"),
    cancel: t("editor.math.cancel"),
  },
  tags: {
    label: t("editor.tags.label"),
    placeholder: t("editor.tags.placeholder"),
    remove: (tag: string) => t("editor.tags.remove", { tag }),
    clear: t("editor.tags.clear"),
    suggestions: t("editor.tags.suggestions"),
    tooLong: t("editor.tags.tooLong", {
      limit: MAX_TAG_CHARS.toLocaleString(currentLocale(), { numberingSystem: "latn" }),
    }),
  },
} as const;
