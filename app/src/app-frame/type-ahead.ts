/**
 * Type-ahead for the command palette (PREACT-FOCUS).
 *
 * The palette appears a moment after its shortcut: its code may still be loading, and its input
 * gets focus in a passive effect (React runs those before the next key, Preact after the next
 * frame). A fast typist chains the shortcut and the first letters inside that gap. The shortcut
 * handler calls `armTypeAhead()` in the same event, so keys that arrive before the input has focus
 * are recorded instead of going to the page (where Space on a focused button would click it). The
 * palette `drainTypeAhead()`s them into its query and `disarmTypeAhead()`s once its input has focus.
 */
export interface TypeAhead {
  /** Printable characters typed so far (Backspace removes the last). */
  text: string;
  /** Escape was pressed: the palette should close again. */
  escape: boolean;
}

/**
 * Backstop for "the palette's code is still loading". An armed buffer that nothing claims within
 * this time stops recording; the keys typed meanwhile are dropped, not given back. 5 s is about
 * 1.9x the slowest palette mount seen (2.67 s). If the palette never mounts, printable keys,
 * Backspace and a bare Escape typed in the window are swallowed (chords, Tab, arrows and Enter
 * pass through).
 */
const GIVE_UP_MS = 5000;

let buffer: TypeAhead = { text: "", escape: false };
let armed = false;
let giveUp: ReturnType<typeof setTimeout> | undefined;

function onKeyDown(event: KeyboardEvent): void {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === "Escape") buffer.escape = true;
  else if (event.key === "Backspace") buffer.text = buffer.text.slice(0, -1);
  else if (event.key.length === 1) buffer.text += event.key;
  else return;
  event.preventDefault();
  event.stopPropagation();
}

/** Starts recording keys. Call from the shortcut's own event handler, before anything renders. */
export function armTypeAhead(): void {
  // A second call while armed (the shortcut handled twice) must not wipe what was typed since.
  if (!armed) {
    buffer = { text: "", escape: false };
    armed = true;
    document.addEventListener("keydown", onKeyDown, true);
  }
  clearTimeout(giveUp);
  giveUp = setTimeout(disarmTypeAhead, GIVE_UP_MS);
}

/** What was recorded since the last drain (and clears it). */
export function drainTypeAhead(): TypeAhead {
  const taken = buffer;
  buffer = { text: "", escape: false };
  return taken;
}

export function disarmTypeAhead(): void {
  clearTimeout(giveUp);
  if (!armed) return;
  armed = false;
  buffer = { text: "", escape: false };
  document.removeEventListener("keydown", onKeyDown, true);
}
