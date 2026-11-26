import { AboutWindow } from "./app-frame/AboutWindow";
import { AppFrame } from "./app-frame/AppFrame";
import { WindowPlaceholder } from "./app-frame/WindowPlaceholder";
import { currentWindowKind } from "./platform";

/** The main window gets the app frame; secondary windows get their own pages (placeholders). */
function App() {
  const kind = currentWindowKind();
  if (kind === "main") return <AppFrame />;
  if (kind === "about") return <AboutWindow />;
  return <WindowPlaceholder kind={kind} />;
}

export default App;
