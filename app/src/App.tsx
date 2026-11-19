import { useEffect, useState } from "react";
import { APP_NAME } from "./config/brand";
import { commands, type AppInfo } from "./ipc/bindings";

type State =
  { status: "loading" } | { status: "ok"; info: AppInfo } | { status: "error"; message: string };

function App() {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    commands.appInfo().then(
      (info) => {
        if (!cancelled) setState({ status: "ok", info });
      },
      (error: unknown) => {
        if (!cancelled) setState({ status: "error", message: String(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <main>
      <h1>{APP_NAME}</h1>
      {state.status === "loading" && <p aria-busy="true">Loading…</p>}
      {state.status === "error" && (
        <p role="alert">Could not reach the app core: {state.message}</p>
      )}
      {state.status === "ok" && (
        <dl>
          <dt>Version</dt>
          <dd>{state.info.version}</dd>
          <dt>Core</dt>
          <dd>{state.info.coreVersion}</dd>
          <dt>Platform</dt>
          <dd>{state.info.platform}</dd>
        </dl>
      )}
    </main>
  );
}

export default App;
