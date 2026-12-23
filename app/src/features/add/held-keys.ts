/**
 * Keys pressed while a note is being added belong to the next note (ASK-FOLLOWUP). The fields keep
 * focus and caret but take no input: what is typed is held, and `release` puts it into the field
 * that has focus then: the new note's, or the same one if the note couldn't be added.
 *
 * Text only: a paste loses its formatting, and what an input method composes, or an open HTML view
 * takes, still goes to the note being added.
 */
import type { Editor } from "@tiptap/core";

export interface HeldKeys {
  /** Ends the hold; what was typed goes into the focused field. */
  release: () => void;
  /** Ends the hold; what was typed is dropped (the window is going). */
  drop: () => void;
}

function insert(text: string): void {
  const el = document.activeElement;
  const editor = (el as (Element & { editor?: Editor }) | null)?.editor;
  if (editor) editor.view.dispatch(editor.state.tr.insertText(text));
  else if (el instanceof HTMLTextAreaElement) {
    el.setRangeText(text, el.selectionStart, el.selectionEnd, "end");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

export function holdKeys(root: HTMLElement): HeldKeys {
  let text = "";
  const mine = (e: Event) =>
    e.target instanceof Element &&
    root.contains(e.target) &&
    e.target.closest(".cm-editor") === null;
  const take = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (!mine(e) || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    // The field editor acts on these itself, before `beforeinput`.
    if (e.key === "Backspace") text = text.slice(0, -1);
    else if (e.key !== "Enter" && e.key !== "Delete") return;
    take(e);
  };
  // The field editor may insert the character itself here; the browser's own insertion follows.
  const onKeyPress = (e: KeyboardEvent) => {
    if (mine(e) && !e.ctrlKey && !e.metaKey) e.stopPropagation();
  };
  const onBeforeInput = (e: InputEvent) => {
    if (!mine(e) || e.isComposing || !e.cancelable) return;
    if (e.inputType === "insertText") text += e.data ?? "";
    take(e);
  };
  const onPaste = (e: ClipboardEvent) => {
    if (!mine(e)) return;
    text += e.clipboardData?.getData("text/plain") ?? "";
    take(e);
  };
  const doc = root.ownerDocument;
  doc.addEventListener("keydown", onKeyDown, true);
  doc.addEventListener("keypress", onKeyPress, true);
  doc.addEventListener("beforeinput", onBeforeInput, true);
  doc.addEventListener("paste", onPaste, true);
  const drop = () => {
    doc.removeEventListener("keydown", onKeyDown, true);
    doc.removeEventListener("keypress", onKeyPress, true);
    doc.removeEventListener("beforeinput", onBeforeInput, true);
    doc.removeEventListener("paste", onPaste, true);
  };
  return {
    release: () => {
      drop();
      if (text !== "") insert(text);
    },
    drop,
  };
}
