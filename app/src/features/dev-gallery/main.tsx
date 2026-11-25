/**
 * Dev gallery entry (P10.07). Dev server only: open
 * http://localhost:1420/src/features/dev-gallery/index.html (see params.ts for the query).
 * Not part of the production build (vite builds index.html only).
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../design/global.css";
import { ThemeProvider, createMemoryAppearanceStorage } from "../../design/theme";
import { installMockIpc } from "../../ipc/mock/install";
import { installCommandBus } from "../../platform";
import { Gallery } from "./Gallery";
import { galleryAppearance, parseGalleryParams } from "./params";

const params = parseGalleryParams(window.location.search);
// The app frame entry needs the mock backend and the command bus, like the real main window.
installMockIpc();
installCommandBus(undefined, { platform: "linux", tauri: false });

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("Root element #root is missing");

createRoot(rootElement).render(
  <StrictMode>
    <ThemeProvider
      storage={createMemoryAppearanceStorage(galleryAppearance(params))}
      platform="linux"
    >
      <Gallery params={params} />
    </ThemeProvider>
  </StrictMode>,
);
