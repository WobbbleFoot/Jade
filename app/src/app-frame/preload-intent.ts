/**
 * Preload on intent (DESIGN_SYSTEM §2.5 "Hold, then swap": a screen's code is preloaded on hover
 * and focus of whatever leads to it). Anything in the main window that leads to a screen carries
 * `data-screen-intent="<screen id>"`; one delegated `pointerover` + `focusin` listener on the frame
 * root asks for that screen's code the first time the pointer or focus reaches it; a preload that
 * fails (its promise rejects) is asked for again on the next intent.
 */
import { SCREENS, type ScreenId } from "./navigation";

const isScreen = (value: string): value is ScreenId =>
  (SCREENS as readonly string[]).includes(value);

/** Installs the listener on `root`; returns its removal. `preload` is `preloadScreen` in the app. */
export function installPreloadIntent(
  root: HTMLElement,
  preload: (screen: ScreenId) => unknown,
): () => void {
  const asked = new Set<ScreenId>();
  const onIntent = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const screen = target.closest<HTMLElement>("[data-screen-intent]")?.dataset["screenIntent"];
    if (screen === undefined || !isScreen(screen) || asked.has(screen)) return;
    asked.add(screen);
    Promise.resolve(preload(screen)).catch(() => {
      asked.delete(screen);
    });
  };
  root.addEventListener("pointerover", onIntent, { passive: true });
  root.addEventListener("focusin", onIntent);
  return () => {
    root.removeEventListener("pointerover", onIntent);
    root.removeEventListener("focusin", onIntent);
  };
}
