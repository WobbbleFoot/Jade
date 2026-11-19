import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";

async function start() {
  if (import.meta.env.VITE_IPC === "mock") {
    const { installMockIpc } = await import("./ipc/mock/install");
    installMockIpc();
  }
  const rootElement = document.getElementById("root");
  if (!rootElement) {
    throw new Error("Root element #root is missing from index.html");
  }
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void start();
