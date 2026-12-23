import { flushSync } from "react-dom";

/**
 * Commits the text field being edited, for a keyboard Save on a page whose fields commit when
 * they lose focus (the reference's Save blurs the field first too: `commitEditing`, ts/routes/deck-options/lib.ts:460).
 * What it changed is rendered on return, and the field has focus again.
 */
export function commitField(): void {
  const field = document.activeElement;
  if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
  flushSync(() => {
    field.blur();
  });
  field.focus({ preventScroll: true });
}
