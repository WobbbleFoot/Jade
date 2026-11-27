/**
 * Dev gallery entry (P10.07). Dev server only: open
 * http://localhost:1420/src/features/dev-gallery/index.html (see params.ts for the query).
 * Not part of the production build (vite builds index.html only).
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { commandPalette } from "../../app-frame/palette-chunk";
import "../../design/global.css";
import { dialogPopup } from "../../design/primitives/Dialog";
import { menuPopup } from "../../design/primitives/Menu";
import { tooltipPopup } from "../../design/primitives/Tooltip";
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

// The gallery shows components as they are once a window has settled: popup code is in before the
// first render, as it is in the app by the time anyone can open a menu or a dialog (SIZE-2). An
// entry that mounts a dialog already open would otherwise depend on how fast its chunk arrives.
// The not-yet-loaded state is covered by lazy-popup.test.tsx and lazy-gates.test.tsx.
await Promise.all([
  tooltipPopup.load(),
  menuPopup.load(),
  dialogPopup.load(),
  commandPalette.load(),
]);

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
