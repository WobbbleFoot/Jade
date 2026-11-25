import { AppFrame } from "./app-frame/AppFrame";
import { WindowPlaceholder } from "./app-frame/WindowPlaceholder";
import { currentWindowKind } from "./platform";

/** The main window gets the app frame; secondary windows get their own pages (placeholders). */
function App() {
  const kind = currentWindowKind();
  return kind === "main" ? <AppFrame /> : <WindowPlaceholder kind={kind} />;
}

export default App;
