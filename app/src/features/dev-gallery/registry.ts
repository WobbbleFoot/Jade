import { type GallerySection } from "./layout";
import { MOTION_SECTIONS } from "./MotionLab";
import { CHART_SECTIONS } from "./sections-charts";
import { CONTROL_SECTIONS } from "./sections-controls";
import { FEATURE_SECTIONS } from "./feature-sections";
import { FRAME_SECTIONS } from "./sections-frame";
import { INPUT_SECTIONS } from "./sections-inputs";
import { INSIGHTS_SECTIONS } from "./sections-insights";
import { INSIGHTS_DASHBOARD_SECTIONS } from "./sections-insights-dashboard";
import { INSIGHTS_DECK_SECTIONS } from "./sections-insights-deck";
import { INSIGHTS_CARD_SECTIONS } from "./sections-insights-card";
import { INSIGHTS_MAP_SECTIONS } from "./sections-insights-map";
import { OVERLAY_SECTIONS } from "./sections-overlays";
import { STRUCTURE_SECTIONS } from "./sections-structure";
import { TYPE_SECTIONS } from "./sections-type";
import { MAINTENANCE_SECTIONS } from "../maintenance/gallery";
import { OCCLUSION_SECTIONS } from "../editor/occlusion/gallery";

/** Every gallery entry, in display order. Playwright screenshots each one in every theme. */
export const GALLERY_SECTIONS: readonly GallerySection[] = [
  ...CONTROL_SECTIONS,
  ...INPUT_SECTIONS,
  ...OVERLAY_SECTIONS,
  ...STRUCTURE_SECTIONS,
  ...CHART_SECTIONS,
  ...INSIGHTS_SECTIONS,
  ...INSIGHTS_DASHBOARD_SECTIONS,
  ...INSIGHTS_DECK_SECTIONS,
  ...INSIGHTS_MAP_SECTIONS,
  ...INSIGHTS_CARD_SECTIONS,
  ...FRAME_SECTIONS,
  ...MOTION_SECTIONS,
  ...TYPE_SECTIONS,
  ...MAINTENANCE_SECTIONS,
  ...OCCLUSION_SECTIONS,
  ...FEATURE_SECTIONS,
];

export function findSection(id: string | null): GallerySection | undefined {
  return id === null ? undefined : GALLERY_SECTIONS.find((s) => s.id === id);
}
