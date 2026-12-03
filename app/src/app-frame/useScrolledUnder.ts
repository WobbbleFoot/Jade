/**
 * Whether content is scrolled beneath the main window's toolbar (DESIGN_SYSTEM §2.5, Scroll: the
 * toolbar gains its hairline and material once content scrolls beneath it).
 *
 * Screens scroll themselves; `<main>` holds them. One capture-phase `scroll` listener on `<main>`
 * sees every scroller inside it (scroll events don't bubble, but they are captured); only the
 * screen's own scroller (`SCREEN_SCROLLER`) counts, so an inner one (a text area, a strip) can't
 * hide the hairline: true while its `scrollTop` is past 0. A new route starts at false: the frame
 * keys each screen by its route, so its scroller is a new one, at the top; a screen that restores
 * its position (Back) scrolls, which sets it again. A tab switch (Settings, Notetypes) puts a new scroller in with no scroll event, and it
 * comes from input in the page: one frame after a click or a key in `<main>` the scroller is read
 * anew. Nothing watches the DOM itself, so a screen that churns its rows (Browse) costs nothing.
 */
import { type RefObject, useEffect, useState } from "react";
import { SCREEN_SCROLLER } from "./scroll-memory";

/** Input in the page after which a tab switch may have put a new scroller in. */
const TAB_INPUT = ["click", "keyup"] as const;

export function useScrolledUnder(ref: RefObject<HTMLElement | null>, routeKey: string): boolean {
  const [scrolled, setScrolled] = useState(false);
  const [route, setRoute] = useState(routeKey);
  if (route !== routeKey) {
    setRoute(routeKey);
    setScrolled(false);
  }

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const read = () => {
      const scroller = element.querySelector(SCREEN_SCROLLER);
      setScrolled(scroller !== null && scroller.scrollTop > 0);
    };
    const onScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Element && target.matches(SCREEN_SCROLLER))
        setScrolled(target.scrollTop > 0);
    };
    let frame = 0;
    const onInput = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(read);
    };
    element.addEventListener("scroll", onScroll, { capture: true, passive: true });
    for (const type of TAB_INPUT)
      element.addEventListener(type, onInput, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener("scroll", onScroll, { capture: true });
      for (const type of TAB_INPUT) element.removeEventListener(type, onInput, { capture: true });
    };
  }, [ref]);

  return scrolled;
}
