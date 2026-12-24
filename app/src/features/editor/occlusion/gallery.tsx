/**
 * Gallery entries for the image-occlusion editor (P12.03b).
 * Registered in `dev-gallery/registry.ts` (ids in `section-ids.ts`).
 * States: empty, filled, error (load and image), worst case (80 masks, non-finite numbers).
 */
import { commands, type ImageOcclusionNote, type Occlusion } from "../../../ipc/bindings";
import type { GallerySection } from "../../dev-gallery/layout";
import type { ImageProblem } from "./host";
import { OcclusionEditor } from "./OcclusionEditor";
import { OcclusionNoteEditor, type OcclusionApi } from "./OcclusionNoteEditor";

/** A neutral grey placeholder picture so the gallery needs no media files. */
const IMAGE =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="lightgray"/><circle cx="200" cy="150" r="80" fill="gray"/></svg>',
  );

/** The same picture in dark tones (an X-ray): masks must show on it in both themes. */
const DARK_IMAGE =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"><rect width="400" height="300" fill="black"/><circle cx="200" cy="150" r="80" fill="dimgray"/></svg>',
  );

const filled: Occlusion[] = [
  { ordinal: 1, shapes: [{ rect: { left: 0.1, top: 0.1, width: 0.25, height: 0.2 } }] },
  { ordinal: 2, shapes: [{ ellipse: { left: 0.35, top: 0.35, rx: 0.15, ry: 0.15 } }] },
  {
    ordinal: 3,
    shapes: [
      {
        polygon: {
          points: [
            [0.7, 0.7],
            [0.9, 0.7],
            [0.8, 0.95],
          ],
        },
      },
      { text: { left: 0.1, top: 0.8, text: "Label", scale: 1, fs: 0.06 } },
    ],
  },
];

const many: Occlusion[] = [
  ...Array.from({ length: 80 }, (_, i) => ({
    ordinal: i + 1,
    shapes: [
      { rect: { left: (i % 10) / 10, top: Math.floor(i / 10) / 10, width: 0.04, height: 0.08 } },
    ],
  })),
  { ordinal: 81, shapes: [{ rect: { left: null, top: null, width: null, height: null } }] },
];

const note: ImageOcclusionNote = {
  image: "x.png",
  occlusions: filled,
  header: "Heart anatomy",
  backExtra: "",
  tags: [],
  occludeInactive: true,
};

const failing: OcclusionApi = {
  ...commands,
  notesGetImageOcclusion: () =>
    Promise.resolve({ status: "error", error: { kind: "Db", message: "gallery" } }),
};

const frame = (node: React.ReactNode) => (
  <div className="flex min-h-[36rem] w-full rounded-lg border border-separator bg-content p-4">
    {node}
  </div>
);

const editor = (
  initial: Occlusion[],
  imageSrc: string | null,
  imageError: ImageProblem | null = null,
) => (
  <OcclusionEditor
    imageSrc={imageSrc}
    imageError={imageError}
    initial={initial}
    occludeInactive
    onOccludeInactiveChange={() => undefined}
    onChange={() => undefined}
    onImage={() => undefined}
  />
);

export const OCCLUSION_SECTIONS: GallerySection[] = [
  {
    id: "occlusion-empty",
    title: "Image occlusion — empty",
    group: "Frame",
    covers: [],
    render: () => frame(editor([], null)),
  },
  {
    id: "occlusion-filled",
    title: "Image occlusion — filled",
    group: "Frame",
    covers: [],
    render: () => frame(editor(filled, IMAGE)),
  },
  {
    id: "occlusion-dark-picture",
    title: "Image occlusion — dark picture",
    group: "Frame",
    covers: [],
    render: () => frame(editor(filled, DARK_IMAGE)),
  },
  {
    id: "occlusion-image-error",
    title: "Image occlusion — bad image",
    group: "Frame",
    covers: [],
    render: () => frame(editor([], null, "notImage")),
  },
  {
    id: "occlusion-worst",
    title: "Image occlusion — worst case",
    group: "Frame",
    covers: [],
    render: () => frame(editor(many, IMAGE)),
  },
  {
    id: "occlusion-load-error",
    title: "Image occlusion — load error",
    group: "Frame",
    covers: [],
    render: () => frame(<OcclusionNoteEditor target={{ kind: "edit", noteId: 1 }} api={failing} />),
  },
  {
    id: "occlusion-note",
    title: "Image occlusion — note form",
    group: "Frame",
    covers: [],
    render: () =>
      frame(
        <OcclusionNoteEditor target={{ kind: "add", deckId: 1, note }} imageUrl={() => IMAGE} />,
      ),
  },
];
