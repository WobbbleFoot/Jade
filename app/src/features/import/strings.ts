/**
 * Every label the import and export sheets show (P11.16). English only until i18n lands
 * (P15.05), which replaces this module with message lookups; keep the keys stable. Core reports
 * progress phases as i18n keys (`progress.*`); `progressLabel()` resolves them here.
 */
import { t } from "../../i18n/ns/import";
import type { CsvDelimiter, CsvDupeResolution, UpdateCondition } from "../../ipc/bindings";
import type { CsvRole, ExportFormat, ImportKind } from "./logic";

const PROGRESS: Readonly<Record<string, string>> = {
  "progress.importingNotes": t("import.PROGRESS.progress.importingNotes"),
  "progress.importingCards": t("import.PROGRESS.progress.importingCards"),
  "progress.importingMedia": t("import.PROGRESS.progress.importingMedia"),
  "progress.exportingNotes": t("import.PROGRESS.progress.exportingNotes"),
  "progress.exportingMedia": t("import.PROGRESS.progress.exportingMedia"),
  "progress.gatheringMedia": t("import.PROGRESS.progress.gatheringMedia"),
  "progress.writingFile": t("import.PROGRESS.progress.writingFile"),
  "progress.backup": t("import.PROGRESS.progress.backup"),
};

/** Resolves a core progress key; unknown keys fall back to a generic sentence, never the key. */
export function progressLabel(key: string | null, fallback: string): string {
  return (key !== null ? PROGRESS[key] : undefined) ?? fallback;
}

export const STRINGS = {
  common: {
    cancel: t("import.common.cancel"),
    close: t("import.common.close"),
    done: t("import.common.done"),
    retry: t("import.common.retry"),
    back: t("import.common.back"),
    errorTitle: t("import.common.errorTitle"),
    cancelledTitle: t("import.common.cancelledTitle"),
    progressOf: (current: number, total: number) =>
      t("import.common.progressOf", { current, total }),
  },
  import: {
    title: t("import.import.title"),
    pickTitle: t("import.import.pickTitle"),
    pickBody: t("import.import.pickBody"),
    choose: t("import.import.choose"),
    chooseOther: t("import.import.chooseOther"),
    unsupported: (name: string) => t("import.import.unsupported", { name }),
    kind: {
      apkg: t("import.import.kind.apkg"),
      colpkg: t("import.import.kind.colpkg"),
      csv: t("import.import.kind.csv"),
    } satisfies Record<ImportKind, string>,
    detected: (kind: string, name: string) => t("import.import.detected", { kind, name }),
    legacyPackage: t("import.import.legacyPackage"),
    backupNotice: t("import.import.backupNotice"),
    replaceWarningTitle: t("import.import.replaceWarningTitle"),
    replaceWarning: t("import.import.replaceWarning"),
    start: t("import.import.start"),
    replace: t("import.import.replace"),
    running: t("import.import.running"),
    errorBody: t("import.import.errorBody"),
    cancelledBody: t("import.import.cancelledBody"),
    resultTitle: t("import.import.resultTitle"),
    resultFound: (n: number) => t("import.import.resultFound", { n }),
    fixedValues: (n: number) => t("import.import.fixedValues", { n }),
    droppedExtra: (n: number) => t("import.import.droppedExtra", { n }),
    idOutOfRange: (what: string) => t("import.import.idOutOfRange", { what }),
    kindMergeConflict: t("import.import.kindMergeConflict"),
    idObjects: {
      note: t("import.import.idObjects.note"),
      card: t("import.import.idObjects.card"),
      deck: t("import.import.idObjects.deck"),
      notetype: t("import.import.idObjects.notetype"),
      deckConfig: t("import.import.idObjects.deckConfig"),
      revlog: t("import.import.idObjects.revlog"),
      media: t("import.import.idObjects.media"),
    } as Readonly<Record<string, string>>,
    idObjectUnknown: t("import.import.idObjectUnknown"),
    replacedTitle: t("import.import.replacedTitle"),
    replacedBody: (cards: number) => t("import.import.replacedBody", { cards }),
    groups: {
      added: t("import.import.groups.added"),
      updated: t("import.import.groups.updated"),
      duplicates: t("import.import.groups.duplicates"),
      skipped: t("import.import.groups.skipped"),
    },
    groupHint: {
      added: t("import.import.groupHint.added"),
      updated: t("import.import.groupHint.updated"),
      duplicates: t("import.import.groupHint.duplicates"),
      skipped: t("import.import.groupHint.skipped"),
    },
    browse: t("import.import.browse"),
    lastBackup: (when: string) => t("import.import.lastBackup", { when }),
    reveal: t("import.import.reveal"),
    noPreview: t("import.import.noPreview"),
  },
  apkg: {
    section: t("import.apkg.section"),
    mergeNotetypes: t("import.apkg.mergeNotetypes"),
    mergeNotetypesHint: t("import.apkg.mergeNotetypesHint"),
    updateNotes: t("import.apkg.updateNotes"),
    updateNotetypes: t("import.apkg.updateNotetypes"),
    withScheduling: t("import.apkg.withScheduling"),
    withSchedulingHint: t("import.apkg.withSchedulingHint"),
    withDeckConfigs: t("import.apkg.withDeckConfigs"),
    condition: {
      ifNewer: t("import.apkg.condition.ifNewer"),
      always: t("import.apkg.condition.always"),
      never: t("import.apkg.condition.never"),
    } satisfies Record<UpdateCondition, string>,
  },
  csv: {
    section: t("import.csv.section"),
    delimiter: t("import.csv.delimiter"),
    delimiters: {
      tab: t("import.csv.delimiters.tab"),
      comma: t("import.csv.delimiters.comma"),
      semicolon: t("import.csv.delimiters.semicolon"),
      pipe: t("import.csv.delimiters.pipe"),
      colon: t("import.csv.delimiters.colon"),
      space: t("import.csv.delimiters.space"),
    } satisfies Record<CsvDelimiter, string>,
    isHtml: t("import.csv.isHtml"),
    notetype: t("import.csv.notetype"),
    deck: t("import.csv.deck"),
    dupes: t("import.csv.dupes"),
    dupeResolution: {
      update: t("import.csv.dupeResolution.update"),
      preserve: t("import.csv.dupeResolution.preserve"),
      duplicate: t("import.csv.dupeResolution.duplicate"),
    } satisfies Record<CsvDupeResolution, string>,
    globalTags: t("import.csv.globalTags"),
    globalTagsHint: t("import.csv.globalTagsHint"),
    mapping: t("import.csv.mapping"),
    mappingHint: t("import.csv.mappingHint"),
    target: t("import.csv.target"),
    source: t("import.csv.source"),
    nothing: t("import.csv.nothing"),
    column: (i: number, label: string) =>
      label
        ? t("import.csv.columnLabelled", { n: i + 1, label })
        : t("import.csv.column", { n: i + 1 }),
    roles: {
      tagsColumn: t("import.csv.roles.tagsColumn"),
      deckColumn: t("import.csv.roles.deckColumn"),
      notetypeColumn: t("import.csv.roles.notetypeColumn"),
      guidColumn: t("import.csv.roles.guidColumn"),
    } satisfies Record<CsvRole, string>,
    preview: t("import.csv.preview"),
    previewEmpty: t("import.csv.previewEmpty"),
    firstFieldRequired: t("import.csv.firstFieldRequired"),
    loading: t("import.csv.loading"),
  },
  export: {
    title: t("import.export.title"),
    loading: t("import.export.loading"),
    scope: t("import.export.scope"),
    scopeCollection: t("import.export.scopeCollection"),
    scopeDeck: (name: string) => t("import.export.scopeDeck", { name }),
    scopeNotes: (n: number) => t("import.export.scopeNotes", { n }),
    format: t("import.export.format"),
    formats: {
      apkg: t("import.export.formats.apkg"),
      colpkg: t("import.export.formats.colpkg"),
      csv: t("import.export.formats.csv"),
    } satisfies Record<ExportFormat, string>,
    formatHint: {
      apkg: t("import.export.formatHint.apkg"),
      colpkg: t("import.export.formatHint.colpkg"),
      csv: t("import.export.formatHint.csv"),
    } satisfies Record<ExportFormat, string>,
    withScheduling: t("import.export.withScheduling"),
    withDeckConfigs: t("import.export.withDeckConfigs"),
    withMedia: t("import.export.withMedia"),
    legacy: t("import.export.legacy"),
    legacyHint: t("import.export.legacyHint"),
    withHtml: t("import.export.withHtml"),
    withTags: t("import.export.withTags"),
    withDeck: t("import.export.withDeck"),
    withNotetype: t("import.export.withNotetype"),
    withGuid: t("import.export.withGuid"),
    start: t("import.export.start"),
    running: t("import.export.running"),
    saveTitle: t("import.export.saveTitle"),
    errorBody: t("import.export.errorBody"),
    cancelledBody: t("import.export.cancelledBody"),
    doneTitle: t("import.export.doneTitle"),
    doneLeftOutTitle: t("import.export.doneLeftOutTitle"),
    leftOut: (n: number) => t("import.export.leftOut", { n }),
    leftOutList: t("import.export.leftOutList"),
    doneNotes: (n: number) => t("import.export.doneNotes", { n }),
    doneCollection: t("import.export.doneCollection"),
    reveal: t("import.export.reveal"),
    defaultName: t("import.export.defaultName"),
  },
};
