/** Labels for in-context note editing (P11.08), resolved through the message catalogue. */
import { t } from "../../i18n/ns/editor";

export const EDIT_STRINGS = {
  title: t("editor.edit.title"),
  save: t("editor.edit.save"),
  cancel: t("editor.edit.cancel"),
  loading: t("editor.edit.loading"),
  loadFailed: t("editor.edit.loadFailed"),
  retry: t("editor.edit.retry"),
  saveFailed: t("editor.edit.saveFailed"),
  conflictTitle: t("editor.edit.conflictTitle"),
  conflictBody: t("editor.edit.conflictBody"),
  reload: t("editor.edit.reload"),
  saved: t("editor.edit.saved"),
  undo: t("editor.edit.undo"),
  undone: t("editor.edit.undone"),
  undoFailed: t("editor.edit.undoFailed"),
  discardTitle: t("editor.edit.discardTitle"),
  discardBody: t("editor.edit.discardBody"),
  discard: t("editor.edit.discard"),
  keepEditing: t("editor.edit.keepEditing"),
  savingIndicator: t("editor.edit.savingIndicator"),
  unsavedIndicator: t("editor.edit.unsavedIndicator"),
} as const;
