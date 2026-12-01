import { type ReactNode, useId } from "react";

/**
 * One gallery entry. `covers` lists the exported component names it demonstrates; the coverage
 * test checks that every component exported from design/primitives and design/charts is covered.
 * `isolated` entries (open overlays) only render alone (`?section=<id>`): an open modal would
 * otherwise cover the whole gallery.
 */
export interface GallerySection {
  id: string;
  title: string;
  group:
    "Controls" | "Inputs" | "Overlays" | "Structure" | "Charts" | "Insights" | "Frame" | "Motion";
  covers: readonly string[];
  isolated?: boolean;
  /**
   * Draw the section on the page, not in a tile of its own: for content that is itself a tile
   * (Tile, form groups, KPI cards), which must never sit in another tile (DESIGN_SYSTEM §3).
   */
  onPage?: true;
  render: () => ReactNode;
}

/** A labelled row of variants inside a section. */
export function Variant({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="text-fine text-label-2">
        {label}
      </h3>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

/** A fixed-width column for components that stretch (fields, sliders, charts). */
export function Column({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return <div className={wide ? "w-full max-w-2xl" : "w-72"}>{children}</div>;
}

/** A framed box with a fixed height for components that fill their parent (tables, splits). */
export function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-72 w-full max-w-2xl overflow-hidden rounded-lg border border-separator bg-content">
      {children}
    </div>
  );
}
