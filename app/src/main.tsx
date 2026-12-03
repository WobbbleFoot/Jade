import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./design/global.css";
import { ThemeProvider } from "./design/theme";
import { AppSettingsProvider } from "./features/settings/AppSettings";
import { IpcQueryProvider } from "./ipc/queries";
import { preloadScreen } from "./app-frame/screens";
import { markStartup } from "./app-frame/startup-marks";
import { afterPaint } from "./design/primitives/lazy-popup";
import { currentWindowKind, installCommandBus } from "./platform";

markStartup("boot");
const MAIN_WINDOW = currentWindowKind() === "main";
// The main window opens on Today: fetch its code now, alongside everything below (SIZE-2).
// `preloadScreen` never rejects: a failed fetch is retried when the screen renders.
if (MAIN_WINDOW) void preloadScreen("today");

/** How long after first paint the Study screen's code is fetched, so "Study All" opens at once. */
const STUDY_PRELOAD_DELAY_MS = 1500;

async function start() {
  if (import.meta.env.VITE_IPC === "mock") {
    const { installMockIpc } = await import("./ipc/mock/install");
    installMockIpc();
  }
  installCommandBus();
  const rootElement = document.getElementById("root");
  if (!rootElement) {
    throw new Error("Root element #root is missing from index.html");
  }
  createRoot(rootElement).render(
    <StrictMode>
      <IpcQueryProvider>
        <AppSettingsProvider>
          <ThemeProvider>
            <App />
          </ThemeProvider>
        </AppSettingsProvider>
      </IpcQueryProvider>
    </StrictMode>,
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
