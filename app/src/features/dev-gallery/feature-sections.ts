import { FEATURE_GALLERIES } from "./section-ids";
import type { GallerySection } from "./layout";

// Globs resolve to `{}` for a gallery that isn't in the tree yet: no build error, no entry.
const MODULES = import.meta.glob<Record<string, unknown>>(
  [
    "../home/gallery.tsx",
    "../deck/gallery.tsx",
    "../study/gallery.tsx",
    "../browser/gallery.tsx",
    "../add/gallery.tsx",
    "../editor/gallery.tsx",
    "../options/gallery.tsx",
    "../settings/gallery.tsx",
    "../stats/gallery.tsx",
    "../card-info/gallery.tsx",
    "../notetypes/gallery.tsx",
    "../import/gallery.tsx",
    "../filtered/gallery.tsx",
    "../onboarding/gallery.tsx",
    "../profiles/gallery.tsx",
  ],
  { eager: true },
);

/** The feature galleries found in the tree, in `FEATURE_GALLERIES` order. */
export const FEATURE_SECTIONS: readonly GallerySection[] = FEATURE_GALLERIES.flatMap(
  ({ dir, exportName }) => {
    const sections = MODULES[`../${dir}/gallery.tsx`]?.[exportName];
    return Array.isArray(sections) ? (sections as GallerySection[]) : [];
  },
);

/** Feature directories whose gallery is present. */
export const PRESENT_FEATURE_DIRS: readonly string[] = FEATURE_GALLERIES.filter(
  ({ dir }) => MODULES[`../${dir}/gallery.tsx`] !== undefined,
).map(({ dir }) => dir);
