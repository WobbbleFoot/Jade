import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./design/global.css";
import { ThemeProvider } from "./design/theme";
import { AppSettingsProvider } from "./features/settings/AppSettings";
import { IpcQueryProvider } from "./ipc/queries";
import { RecoveryGate } from "./app-frame/RecoveryGate";
import { preloadScreen } from "./app-frame/screens";
import { markStartup } from "./app-frame/startup-marks";
import { afterPaint } from "./design/primitives/lazy-popup";
import { announceUnavailable } from "./app-frame/unavailable";
import { commandBus, currentWindowKind, installCommandBus } from "./platform";

markStartup("boot");
const MAIN_WINDOW = currentWindowKind() === "main";
// The main window opens on Today: fetch its code now, alongside everything below (SIZE-2).
// `preloadScreen` never rejects: if this fetch fails, Today imports its code again when it first
// renders (and shows the error state, with Try Again, if that fails too).
if (MAIN_WINDOW) void preloadScreen("today");

/** How long after first paint the Study screen's code is fetched, so "Study All" opens at once. */
const STUDY_PRELOAD_DELAY_MS = 1500;

async function start() {
  if (import.meta.env.VITE_IPC === "mock") {
    const { installMockIpc } = await import("./ipc/mock/install");
    installMockIpc();
  }
  installCommandBus(commandBus, { onUnavailable: announceUnavailable });
  const rootElement = document.getElementById("root");
  if (!rootElement) {
    throw new Error("Root element #root is missing from index.html");
  }
  const app = (
    <IpcQueryProvider>
      <AppSettingsProvider>
        <ThemeProvider>
          <App />
        </ThemeProvider>
      </AppSettingsProvider>
    </IpcQueryProvider>
  );
  createRoot(rootElement).render(
    <StrictMode>{MAIN_WINDOW ? <RecoveryGate>{app}</RecoveryGate> : app}</StrictMode>,
  );
  if (MAIN_WINDOW) {
    afterPaint(() => {
      setTimeout(() => {
        void preloadScreen("study");
      }, STUDY_PRELOAD_DELAY_MS);
    });
  }
}

void start();
