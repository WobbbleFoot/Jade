import { useEffect, useRef, useState } from "react";

/** How often a waiting call looks whether it may run (see `useOnceReady`). */
const LOOK_MS = 250;

const focused = () => document.hasFocus();

/**
 * `run`, held back while the window has no focus, then called once however often it was asked for.
 * A note typed in another window saves at every pause: the card here is drawn again when the user
 * comes back to it, not at each save behind their back (the reference reviewer waits the same way).
 */
export function useOnceFocused(run: () => void): () => void {
  return useOnceReady(run, focused);
}

/** `run`, held back until `ready` (a stable function) says yes, then called once. */
export function useOnceReady(run: () => void, ready: () => boolean): () => void {
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const look = () => {
      if (!ready()) return;
      setWaiting(false);
      latest.current();
    };
    window.addEventListener("focus", look);
    // Focus that lands straight in the card's frame sends this window no `focus` event.
    const timer = setInterval(look, LOOK_MS);
    return () => {
      window.removeEventListener("focus", look);
      clearInterval(timer);
    };
  }, [waiting, ready]);
  return () => {
    if (ready()) latest.current();
    else setWaiting(true);
  };
}
