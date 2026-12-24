/** Public surface of the headless field-editor engine (P11.06a). */
export {
  createFieldEditor,
  getFieldHtml,
  setFieldHtml,
  insertFieldHtml,
  pasteHtml,
  pastePlainText,
  insertMediaFile,
  FieldHistory,
  type FieldEditorOptions,
} from "./editor";
export { caretToEnd, focusEnd, leaveBlock } from "./beside";
export { CarrierCheck, defaultCarrierLedger, type CarrierLedger } from "./carrier-check";
export { highestCloze, nextClozeNumber, FieldCloze } from "./cloze";
export { FieldFormatting, isCssColor } from "./formatting";
export {
  addMediaFile,
  mediaKind,
  mediaReferenceHtml,
  type MediaApi,
  type AddMediaResult,
} from "./media";
export { cleanPastedHtml, plainTextToHtml } from "./paste";
export { parseFieldHtml, parseFieldBlocks } from "./parse";
export { serializeFieldDoc } from "./serialize";
export { fieldSchemaExtensions } from "./schema";
