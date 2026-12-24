/**
 * TYPE-FOCUS: WebKit lets a field in the card's frame take the focus only after the user has acted in
 * that frame, or inside a user's own act (Element::focus). Every card has a new frame, so its type-in
 * box had no focus until a click, and with it no input method: no composed text and no dead keys.
 *
 * A script the native side runs in this page counts as such an act (`ForceUserGesture` in WebKitGTK;
 * WKWebView's `evaluateJavaScript` as well), and a message posted meanwhile takes it into the frame.
 * `ask` has the native side fire `USER_GESTURE_EVENT` that way.
 */
export const USER_GESTURE_EVENT = "jade-user-gesture";

/** An answer that comes later than this is for nobody any more. */
const LIMIT_MS = 1000;

/** Runs `run` in the turn `ask` asked for, once; not at all if none comes. */
export function inUserGesture(ask: () => Promise<unknown>, run: () => void): void {
  const waiting = new AbortController();
  const timer = setTimeout(() => {
    waiting.abort();
  }, LIMIT_MS);
  const stop = () => {
    clearTimeout(timer);
    waiting.abort();
  };
  window.addEventListener(
    USER_GESTURE_EVENT,
    () => {
      stop();
      run();
    },
    { signal: waiting.signal },
  );
  // The box then works as before: typed keys go to it, but no input method.
  ask().catch(stop);
}

/** How often `onceBack` looks: focus that lands straight in a frame sends the page no `focus`. */
const LOOK_MS = 250;

/** Runs `run` once, when the window has the focus again; `stop` calls it off. */
export function onceBack(run: () => void): { stop: () => void } {
  const stop = () => {
    clearInterval(timer);
    window.removeEventListener("focus", look);
  };
  const look = () => {
    if (!document.hasFocus()) return;
    stop();
    run();
  };
  const timer = setInterval(look, LOOK_MS);
  window.addEventListener("focus", look);
  return { stop };
}
