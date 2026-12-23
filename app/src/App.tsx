import { type ComponentType, lazy, type LazyExoticComponent, Suspense } from "react";
import { AppFrame } from "./app-frame/AppFrame";
import { SecondaryWindow } from "./app-frame/SecondaryWindow";
import type { WindowKind } from "./ipc/bindings";
import { currentWindowKind } from "./platform";

// Secondary windows load only in their own window: one dynamic import per kind, so the main
// window's startup bundle does not grow.
const AboutWindow = lazy(() =>
  import("./app-frame/AboutWindow").then((m) => ({ default: m.AboutWindow })),
);
const WindowPlaceholder = lazy(() =>
  import("./app-frame/WindowPlaceholder").then((m) => ({ default: m.WindowPlaceholder })),
);

/** Windows (other than About) whose screen is mounted as-is; `main` and `stats` are not here. */
type ScreenKind = Exclude<WindowKind, "main" | "about" | "stats">;

const SCREENS: Readonly<Record<ScreenKind, LazyExoticComponent<ComponentType>>> = {
  add: lazy(() => import("./features/add/AddWindow").then((m) => ({ default: m.AddWindow }))),
  browse: lazy(() =>
    import("./features/browser/BrowseWindow").then((m) => ({ default: m.BrowseWindow })),
  ),
  noteTypes: lazy(() =>
    import("./features/notetypes/NotetypesManager").then((m) => ({ default: m.NotetypesManager })),
  ),
  settings: lazy(() =>
    import("./features/settings/SettingsWindow").then((m) => ({ default: m.SettingsWindow })),
  ),
  // Card Info is opened on a card by the screen that has one; a window is opened by kind only
  // (`windows_open`), so it shows its "no card" state until a card can be passed (WIRE-WINDOWS).
  cardInfo: lazy(() =>
    import("./features/card-info/CardInfo").then((m) => ({
      default: () => <m.CardInfo cardId={null} />,
    })),
  ),
  // The current deck is the parameter (see DeckOptionsWindow).
  deckOptions: lazy(() =>
    import("./features/options/DeckOptionsWindow").then((m) => ({ default: m.DeckOptionsWindow })),
  ),
};

function isScreenKind(kind: WindowKind): kind is ScreenKind {
  return kind in SCREENS;
}

/** The main window gets the app frame; each secondary window gets its own screen. */
function App() {
  const kind = currentWindowKind();
  if (kind === "main") return <AppFrame />;
  if (kind === "about") {
    return (
      <Suspense fallback={null}>
        <AboutWindow />
      </Suspense>
    );
  }
  if (isScreenKind(kind)) {
    const Screen = SCREENS[kind];
    // The shell sits inside Suspense on purpose: the window's heading and landmark appear with
    // its screen, so a page-level check that waits for the heading never sees a half-loaded window.
    return (
      <Suspense fallback={null}>
        <SecondaryWindow kind={kind}>
          <Screen />
        </SecondaryWindow>
      </Suspense>
    );
  }
  // Statistics is a main-window screen only (A-Q24); nothing opens this window.
  return (
    <Suspense fallback={null}>
      <WindowPlaceholder kind={kind} />
    </Suspense>
  );
}

export default App;
