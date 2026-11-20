import { AppFrame } from "../../app-frame/AppFrame";
import { type GallerySection } from "./layout";
import { galleryHref, parseGalleryParams } from "./params";

export const FRAME_SECTIONS: GallerySection[] = [
  {
    id: "frame",
    title: "App frame",
    group: "Frame",
    covers: ["AppFrame", "CommandPalette"],
    isolated: true,
    // Full window: sidebar, toolbar, content, ⌘K palette (Ctrl+K), toasts. No persistence.
    render: () => <AppFrame platform="linux" tauri={false} storage={null} />,
  },
  {
    id: "frame-preview",
    title: "App frame (preview)",
    group: "Frame",
    covers: [],
    render: () => (
      <iframe
        title="App frame preview"
        src={galleryHref({
          ...parseGalleryParams(window.location.search),
          section: "frame",
          compare: false,
        })}
        className="h-96 w-full max-w-4xl rounded-lg border border-separator"
      />
    ),
  },
];
