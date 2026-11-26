import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./design/global.css";
import { ThemeProvider } from "./design/theme";
import { IpcQueryProvider } from "./ipc/queries";
import { installCommandBus } from "./platform";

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
        <ThemeProvider>
          <App />
        </ThemeProvider>
      </IpcQueryProvider>
    </StrictMode>,
  );
}

void start();
