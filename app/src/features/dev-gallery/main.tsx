/**
 * Dev gallery entry (P10.07). Dev server only: open
 * http://localhost:1420/src/features/dev-gallery/index.html (see params.ts for the query).
 * Not part of the production build (vite builds index.html only).
 */
import { StrictMode } from "react";
import { flushSync } from "react-dom";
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
import { type GalleryParams, galleryAppearance, galleryHref, parseGalleryParams } from "./params";

const params = parseGalleryParams(window.location.search);
// The app frame entry needs the mock backend and the command bus, like the real main window.
installMockIpc();
let disposeBus = installCommandBus(undefined, { platform: "linux", tauri: false });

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

const root = createRoot(rootElement);
let generation = 0;

/** `<html>` as the page booted it (before any provider ran): `restoreHtml` puts it back. */
const bootHtml = {
  attributes: Array.from(document.documentElement.attributes, (a) => [a.name, a.value] as const),
};

function mount(next: Partial<GalleryParams>) {
  const merged: GalleryParams = { ...parseGalleryParams(""), ...next };
  generation += 1;
  flushSync(() => {
    root.render(
      <StrictMode>
        <ThemeProvider
          key={generation}
          storage={createMemoryAppearanceStorage(galleryAppearance(merged))}
          platform="linux"
        >
          <Gallery params={merged} />
        </ThemeProvider>
      </StrictMode>,
    );
  });
}

/** Short selector of a node, for the leftover report. */
function describe(node: Element): string {
  const id = node.id ? `#${node.id}` : "";
  const cls =
    typeof node.className === "string" && node.className
      ? `.${node.className.trim().split(/\s+/)[0] ?? ""}`
      : "";
  const data = node.getAttributeNames().find((n) => n.startsWith("data-"));
  return `${node.tagName.toLowerCase()}${id}${cls}${data ? `[${data}]` : ""}`;
}

/**
 * Test hook for the Playwright walker (GALLERY-AXE-FAST): the gallery has no route, so a spec used
 * to reload the page for every section. Dev server only (`import.meta.env.DEV`); the production
 * build never contains it.
 */
export interface GalleryHook {
  /** Unmounts the gallery and returns a selector for every node left outside `#root` (portals
   * that did not clean up). It deletes nothing: a leftover is a component leaking on unmount. */
  unmount: () => string[];
  /** Mounts the gallery with these params (the keys of `parseGalleryParams`) in a fresh provider. */
  mount: (params: Partial<GalleryParams>) => void;
  /** Puts `<html>` back to its boot attributes (dir, lang, class, data-*, style). */
  restoreHtml: () => void;
  /** Re-installs the mock backend and command bus, as a fresh page would have them. */
  reinstall: () => void;
}

declare global {
  interface Window {
    __gallery?: GalleryHook;
  }
}

if (import.meta.env.DEV) {
  window.__gallery = {
    unmount() {
      flushSync(() => {
        root.render(null);
      });
      return Array.from(document.body.children)
        .filter((n) => n !== rootElement && !["SCRIPT", "STYLE", "LINK"].includes(n.tagName))
        .map(describe);
    },
    mount(next) {
      // Keep the URL in step: `frame-preview` reads `location.search`.
      window.history.replaceState(null, "", galleryHref({ ...parseGalleryParams(""), ...next }));
      mount(next);
    },
    restoreHtml() {
      const html = document.documentElement;
      for (const name of html.getAttributeNames()) html.removeAttribute(name);
      for (const [name, value] of bootHtml.attributes) html.setAttribute(name, value);
    },
    reinstall() {
      installMockIpc();
      disposeBus();
      disposeBus = installCommandBus(undefined, { platform: "linux", tauri: false });
    },
  };
}

mount(params);
