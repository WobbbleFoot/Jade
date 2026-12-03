/**
 * Whether content is scrolled beneath the main window's toolbar (DESIGN_SYSTEM §2.5, Scroll: the
 * toolbar gains its hairline and material once content scrolls beneath it).
 *
 * Screens scroll themselves; `<main>` holds them. One capture-phase `scroll` listener on `<main>`
 * sees every scroller inside it (scroll events don't bubble, but they are captured); only the
 * screen's own scroller (`[data-screen-scroller]`) counts, so an inner one (a text area, a strip)
 * can't hide the hairline: true while its `scrollTop` is past 0. A new route starts at false; a
 * screen that restores its position (Back) scrolls, which sets it again. A tab switch (Settings,
 * Notetypes) puts a new scroller in with no scroll event: a different one in `<main>` is read anew.
 */
import { type RefObject, useEffect, useState } from "react";

const SCROLLER = "[data-screen-scroller]";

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
    const onScroll = (event: Event) => {
      const target = event.target;
      if (target instanceof Element && target.matches(SCROLLER)) setScrolled(target.scrollTop > 0);
    };
    let scroller = element.querySelector(SCROLLER);
    const swaps = new MutationObserver(() => {
      const next = element.querySelector(SCROLLER);
      if (next === scroller) return;
      scroller = next;
      setScrolled(next !== null && next.scrollTop > 0);
    });
    swaps.observe(element, { childList: true, subtree: true });
    element.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      swaps.disconnect();
      element.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [ref]);

  return scrolled;
}
