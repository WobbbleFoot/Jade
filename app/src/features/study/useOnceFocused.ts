import { useEffect, useRef, useState } from "react";

/** How often a waiting call looks for the focus (see `useOnceFocused`). */
const LOOK_MS = 250;

/**
 * `run`, held back while the window has no focus, then called once however often it was asked for.
 * A note typed in another window saves at every pause: the card here is drawn again when the user
 * comes back to it, not at each save behind their back (the reference reviewer waits the same way).
 */
export function useOnceFocused(run: () => void): () => void {
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const look = () => {
      if (!document.hasFocus()) return;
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
  }, [waiting]);
  return () => {
    if (document.hasFocus()) latest.current();
    else setWaiting(true);
  };
}
