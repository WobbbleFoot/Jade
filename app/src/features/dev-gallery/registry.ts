import { type GallerySection } from "./layout";
import { MOTION_SECTIONS } from "./MotionLab";
import { CHART_SECTIONS } from "./sections-charts";
import { CONTROL_SECTIONS } from "./sections-controls";
import { FRAME_SECTIONS } from "./sections-frame";
import { INPUT_SECTIONS } from "./sections-inputs";
import { OVERLAY_SECTIONS } from "./sections-overlays";
import { STRUCTURE_SECTIONS } from "./sections-structure";
import { MAINTENANCE_SECTIONS } from "../maintenance/gallery";
import { STUDY_GALLERY_SECTIONS } from "../study/gallery";

/** Every gallery entry, in display order. Playwright screenshots each one in every theme. */
export const GALLERY_SECTIONS: readonly GallerySection[] = [
  ...CONTROL_SECTIONS,
  ...INPUT_SECTIONS,
  ...OVERLAY_SECTIONS,
  ...STRUCTURE_SECTIONS,
  ...CHART_SECTIONS,
  ...FRAME_SECTIONS,
  ...STUDY_GALLERY_SECTIONS,
  ...MOTION_SECTIONS,
  ...MAINTENANCE_SECTIONS,
];

export function findSection(id: string | null): GallerySection | undefined {
  return id === null ? undefined : GALLERY_SECTIONS.find((s) => s.id === id);
}
