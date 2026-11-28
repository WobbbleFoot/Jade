/**
 * Where focus goes back to when a modal closes (WCAG 2.4.3). Base UI remembers the focused element
 * when a popup opens, but a lazy trigger is rebuilt when its popup code arrives (lazy-popup.ts), so
 * the remembered node can be gone by the time the modal closes and focus would fall to <body>.
 * `rememberFocus` follows the trigger's marker to the rebuilt node.
 *
 * Render `memory` as the first child of the popup (it records the focused element during its first
 * render, before focus moves in), pass `finalFocus` to the popup, and call `find()` for the opener.
 */
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { rememberFocus } from "./lazy-popup";

type Finder = () => HTMLElement | null;

function OpenerMemory({ remember }: { remember: (find: Finder) => void }) {
  // Once per open (the popup's content is mounted per open): read during the first render, before
  // focus moves into the popup.
  const [find] = useState(rememberFocus);
  useLayoutEffect(() => {
    // Kept after unmount: Base UI asks for the final focus target as the popup goes away.
    remember(find);
  }, [find, remember]);
  return null;
}

export function useOpenerMemory() {
  const ref = useRef<Finder | null>(null);
  const remember = useCallback((next: Finder) => {
    ref.current = next;
  }, []);
  const find = useCallback(() => ref.current?.() ?? null, []);
  const finalFocus = useCallback(() => {
    const opener = find();
    // <body> or nothing: let Base UI do its default (the trigger, when there is one).
    return opener !== null && opener !== document.body ? opener : true;
  }, [find]);
  return { memory: <OpenerMemory remember={remember} />, find, finalFocus };
}
