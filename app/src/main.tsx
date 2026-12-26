import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./design/global.css";
import { ThemeProvider } from "./design/theme";
import { AppSettingsProvider } from "./features/settings/AppSettings";
import { readDecksAhead } from "./ipc/first-read";
import { IpcQueryProvider } from "./ipc/queries";
import { RecoveryGate } from "./app-frame/RecoveryGate";
import { preloadScreen } from "./app-frame/screens";
import { markStartup } from "./app-frame/startup-marks";
import { afterPaint, preload } from "./design/primitives/lazy-popup";
import { menuPopup } from "./design/primitives/Menu";
import { announceUnavailable } from "./app-frame/unavailable";
import { commandBus, currentWindowKind, installCommandBus } from "./platform";

markStartup("boot");
const MAIN_WINDOW = currentWindowKind() === "main";
// The main window opens on Today: fetch its code now, alongside everything below (SIZE-2).
// `preloadScreen` never rejects: if this fetch fails, Today imports its code again when it first
// renders (and shows the error state, with Try Again, if that fails too).
if (MAIN_WINDOW) void preloadScreen("today");

/**
 * How long after first paint the other main screens' code is fetched, one after the other, so that
 * "Study All" and the first visit to each opens at once (PERF-START).
 */
const PRELOAD_DELAY_MS = 1500;
const PRELOADED = ["study", "decks", "browse", "stats"] as const;

async function start() {
  if (import.meta.env.VITE_IPC === "mock") {
    const { installMockIpc } = await import("./ipc/mock/install");
    installMockIpc();
  }
  if (MAIN_WINDOW) readDecksAhead();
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
        // Rows drawn before it has loaded are drawn twice.
        preload(menuPopup);
        void (async () => {
          // One at a time: each fetch ends in a task of its own, so input is handled in between.
          // Where the web view can say when it has nothing to do (WebKit can't yet), each waits for that.
          for (const screen of PRELOADED) {
            if (typeof requestIdleCallback === "function")
              await new Promise((idle) => requestIdleCallback(idle, { timeout: 1000 }));
            await preloadScreen(screen);
          }
        })();
      }, PRELOAD_DELAY_MS);
    });
  }
}

void start();
