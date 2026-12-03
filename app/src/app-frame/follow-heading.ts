/**
 * Focus after a screen change (DESIGN_SYSTEM §4: focus lands where the user expects after every
 * navigation). The new screen's heading may not be there yet when the change ends: its code is
 * still loading (the loading fallback's heading stands in, then goes) or its data is (the deck
 * page has its h1 once the deck is read). Focus then reaches the heading when it appears.
 */

/** The longest focus waits for the new screen's heading (ms). */
export const HEADING_WAIT_MS = 3000;

/** The screen's heading: its first h1 not in a hidden or inert part (a kept-mounted tab panel). */
function pageHeading(page: HTMLElement): HTMLElement | undefined {
  return Array.from(page.querySelectorAll<HTMLElement>("h1")).find(
    (h1) => !h1.closest("[hidden], [inert]"),
  );
}

const nowhere = () => document.activeElement === null || document.activeElement === document.body;

/**
 * Moves focus that has nowhere to be (on <body>) to the screen's heading without scrolling (a
 * heading focused by the program draws no ring, `global.css`), now or when it appears, and again
 * if it is replaced while focus falls to <body>. Focus that is anywhere else when it starts (the
 * sidebar, a field the user clicked) is left there. Stops on any key or pointer press, once focus
 * is anywhere but <body> or that heading, after `HEADING_WAIT_MS`, or when the returned function
 * is called (a newer navigation).
 */
export function followHeading(page: HTMLElement, wait = HEADING_WAIT_MS): () => void {
  let focused: HTMLElement | undefined;
  const place = () => {
    const heading = pageHeading(page);
    if (!heading) return;
    focused = heading;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  };
  const check = () => {
    if (nowhere()) place();
    else if (document.activeElement !== focused) stop();
  };
  const onFocus = (event: FocusEvent) => {
    if (event.target !== focused) stop();
  };
  const observer = new MutationObserver(check);
  const timer = setTimeout(() => {
    stop();
  }, wait);
  function stop() {
    observer.disconnect();
    clearTimeout(timer);
    window.removeEventListener("keydown", stop, true);
    window.removeEventListener("pointerdown", stop, true);
    document.removeEventListener("focusin", onFocus, true);
  }
  window.addEventListener("keydown", stop, true);
  window.addEventListener("pointerdown", stop, true);
  document.addEventListener("focusin", onFocus, true);
  observer.observe(page, { childList: true, subtree: true });
  check();
  return stop;
}
