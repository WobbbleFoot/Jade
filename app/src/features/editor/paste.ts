/**
 * Settings › Editing › "When pasting" (and its note: hold Shift to do the opposite).
 *
 * The rich-text engine already pastes with basic formatting, and as plain text with Shift. So
 * "Keep basic formatting" leaves a paste to it, and "Paste as plain text" swaps the two.
 */
import type { PasteBehavior } from "../settings/model";

/** `engine`: leave the paste to the editor. `plain` / `rich`: the field pastes it that way. */
export type PasteMode = "engine" | "plain" | "rich";

export function pasteMode(behavior: PasteBehavior, shift: boolean): PasteMode {
  if (behavior === "keepFormatting") return "engine";
  return shift ? "rich" : "plain";
}
