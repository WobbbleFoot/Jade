/**
 * Every label the field editor shows (P11.06b). English only until i18n lands (P15.05); keep
 * the keys stable. Toolbar button labels are their accessible names (icon-only buttons).
 */

export const STRINGS = {
  fields: "Fields",
  field: {
    pin: (name: string) => `Keep ${name} after adding`,
    collapse: (name: string) => `Collapse ${name}`,
    expand: (name: string) => `Expand ${name}`,
    html: (name: string) => `Edit HTML of ${name}`,
    htmlEditor: (name: string) => `${name} HTML`,
    htmlLoading: "Loading HTML editor…",
    collapsed: "Collapsed",
    dropHint: "Drop images or audio here",
    mediaFailed: "That file couldn’t be added. Images and audio files are supported.",
  },
  format: {
    toolbar: (name: string) => `Formatting for ${name}`,
    bold: "Bold",
    italic: "Italic",
    underline: "Underline",
    superscript: "Superscript",
    subscript: "Subscript",
    color: "Text Colour",
    highlight: "Highlight",
    clear: "Clear Formatting",
    bulletList: "Bulleted List",
    orderedList: "Numbered List",
    link: "Link",
    cloze: "Cloze Deletion",
    clozeSame: "Cloze Deletion (Same Number)",
    mathInline: "MathJax Inline",
    mathBlock: "MathJax Block",
    none: "None",
    colors: {
      red: "Red",
      orange: "Orange",
      green: "Green",
      blue: "Blue",
      purple: "Purple",
      gray: "Grey",
    },
    highlights: {
      yellow: "Yellow",
      lightgreen: "Green",
      lightblue: "Blue",
      pink: "Pink",
    },
  },
  link: {
    title: "Add Link",
    url: "Address",
    /** Initial text in the address field. */
    urlPrefill: "https://",
    invalid: "Enter a web address such as https://example.com.",
    confirm: "Add Link",
    remove: "Remove Link",
    cancel: "Cancel",
  },
  math: {
    title: "MathJax",
    latex: "LaTeX",
    preview: "Preview",
    confirm: "Insert",
    cancel: "Cancel",
  },
  tags: {
    label: "Tags",
    placeholder: "Add tags",
    remove: (tag: string) => `Remove tag ${tag}`,
    clear: "Clear tag input",
    suggestions: "Tag suggestions",
  },
} as const;
