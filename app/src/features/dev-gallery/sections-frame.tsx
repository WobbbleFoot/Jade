import { AboutView } from "../../app-frame/AboutWindow";
import { AppFrame } from "../../app-frame/AppFrame";
import { ScreenError } from "../../app-frame/ScreenErrorBoundary";
import { ScreenSkeleton } from "../../app-frame/ScreenSkeleton";
import { APP_NAME } from "../../config/brand";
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
    id: "about",
    title: "About window",
    group: "Frame",
    covers: [],
    isolated: true,
    // Full window with long third-party notices (worst case: scrolls inside its own region).
    render: () => (
      <AboutView
        embedded
        info={{ version: "1.0.0" }}
        legal={{
          licenseSpdx: "AGPL-3.0-or-later",
          sourceOffer: `${APP_NAME} is free software under the GNU Affero General Public License v3.0 or later. The source code is available to everyone who uses it.`,
          sourceUrl: "https://github.com/WobbbleFoot/project-hercules",
          copyright: `Copyright © 2026 The ${APP_NAME} contributors`,
          compatibilityNote: "Imports and exports Anki .apkg and .colpkg files.",
          credits: [
            {
              name: "FSRS",
              detail: "Scheduling algorithm",
              license: "MIT",
              url: "https://github.com/open-spaced-repetition",
            },
            { name: "Inter", detail: "Typeface", license: "OFL-1.1", url: "https://rsms.me/inter" },
          ],
          thirdPartyNotices: Array.from(
            { length: 60 },
            (_, i) =>
              `## package-${String(i)} (MIT)\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software.`,
          ).join("\n\n"),
        }}
      />
    ),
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
  {
    id: "screen-skeleton",
    title: "Screen loading skeleton",
    group: "Frame",
    covers: ["ScreenSkeleton"],
    // What a screen shows while its code loads (after 150 ms): a title screen, then a tool screen.
    render: () => (
      <div className="grid w-full max-w-4xl gap-4">
        {(["title", "tool"] as const).map((kind) => (
          <div key={kind} className="flex h-96 flex-col rounded-lg border border-separator">
            <ScreenSkeleton kind={kind} />
          </div>
        ))}
      </div>
    ),
  },
  {
    id: "screen-error",
    title: "Screen error state",
    group: "Frame",
    covers: ["ScreenError"],
    // What a screen that failed to open shows in the content area (its code didn't load, or it
    // threw). Try Again loads for a second here, then fails again.
    render: () => (
      <div className="flex h-96 w-full max-w-4xl flex-col rounded-lg border border-separator">
        <ScreenError
          onRetry={() =>
            new Promise<boolean>((resolve) => {
              setTimeout(() => {
                resolve(false);
              }, 1000);
            })
          }
        />
      </div>
    ),
  },
];
