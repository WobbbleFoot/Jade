import { lazy, Suspense } from "react";
import { AppFrame } from "./app-frame/AppFrame";
import { currentWindowKind } from "./platform";

// Secondary windows load only in their own window.
const AboutWindow = lazy(() =>
  import("./app-frame/AboutWindow").then((m) => ({ default: m.AboutWindow })),
);
const WindowPlaceholder = lazy(() =>
  import("./app-frame/WindowPlaceholder").then((m) => ({ default: m.WindowPlaceholder })),
);

/** The main window gets the app frame; secondary windows get their own pages (placeholders). */
function App() {
  const kind = currentWindowKind();
  if (kind === "main") return <AppFrame />;
  return (
    <Suspense fallback={null}>
      {kind === "about" ? <AboutWindow /> : <WindowPlaceholder kind={kind} />}
    </Suspense>
  );
}

export default App;
