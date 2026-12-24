/**
 * Settings › Editing › "When pasting" (and its note: hold Shift to do the opposite).
 *
 * The rich-text engine already pastes with basic formatting, and as plain text with Shift. So
 * "Keep basic formatting" leaves a paste to it, and "Paste as plain text" swaps the two.
 */
import type { PasteBehavior } from "../settings/model";
import { parseFragment, reopensTooMuch } from "./engine/html";

/** `engine`: leave the paste to the editor. `plain` / `rich`: the field pastes it that way. */
export type PasteMode = "engine" | "plain" | "rich";

export function pasteMode(behavior: PasteBehavior, shift: boolean): PasteMode {
  if (behavior === "keepFormatting") return "engine";
  return shift ? "rich" : "plain";
}

/**
 * Whether pasted HTML holds text. Spreadsheets and Office put a picture of the copied text beside
 * it, and the text is what was copied. A picture copied from a web page is HTML with only an
 * `<img>`: there the picture file is what was copied.
 */
export function pastesText(html: string): boolean {
  // It pastes as plain text (`cleanPasted`).
  if (reopensTooMuch(html)) return true;
  const source = parseFragment(html);
  for (const el of source.querySelectorAll("style, script, title, xml")) el.remove();
  return source.textContent.trim() !== "";
}
