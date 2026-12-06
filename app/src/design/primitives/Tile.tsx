/**
 * Tile (DESIGN_SYSTEM §3): the only container for content. A flat surface in the tile colour on
 * the page: no border and no shadow at rest. A tile holds content, never another tile; inside it,
 * grouping comes from spacing and inset hairlines.
 *
 *   <Tile>…</Tile>                                   // 24 px padding
 *   <Tile padding="lg" as="section" aria-label={t("today.summary")}>…</Tile>   // a hero tile
 *   <Tile padding="none">{rows}</Tile>               // a list that pads its own rows
 *
 * Components that are tiles but need their own element (a form group, a KPI card) use the `TILE`
 * class and set `data-tile` themselves. `data-tile` is how the gallery walker finds tiles (no
 * tile inside a tile, no shadow at rest).
 */
import type { ComponentPropsWithRef, ElementType } from "react";
import { cx } from "./cx";

export type TilePadding = "none" | "md" | "lg";

/**
 * The surface. Under increased contrast a tile gains a hairline (§2.3, §7): flatness never costs
 * a boundary someone needs.
 */
export const TILE_SURFACE =
  "bg-content contrast-more:ring-1 contrast-more:ring-inset contrast-more:ring-separator";

/** A tile: the surface at the tile radius (`--r-xl`). */
export const TILE = `rounded-xl ${TILE_SURFACE}`;

/**
 * A tile on a sheet or dialog (§3 Tile): the sheet's surface (`--bg-elevated`) is the tile colour in
 * light, so a tile there takes the quiet fill (`--fill-3`) to stay visible in light and dark. Same
 * radius, same contrast hairline, still `data-tile`.
 */
export const TILE_ON_SHEET =
  "rounded-xl bg-fill-3 contrast-more:ring-1 contrast-more:ring-inset contrast-more:ring-separator";

export const TILE_PADDING: Readonly<Record<TilePadding, string>> = {
  none: "",
  md: "p-6",
  lg: "p-8",
};

export type TileProps<E extends ElementType = "div"> = Omit<
  ComponentPropsWithRef<E>,
  "as" | "className"
> & {
  /** The element to render: `section`, `article`, `li`… Default `div`. */
  as?: E | undefined;
  /** `md` 24 px (default), `lg` 32 px for a hero tile, `none` for content that pads itself. */
  padding?: TilePadding | undefined;
  className?: string | undefined;
};

export function Tile<E extends ElementType = "div">({
  as,
  padding = "md",
  className,
  ...rest
}: TileProps<E>) {
  const Element: ElementType = as ?? "div";
  return <Element {...rest} data-tile="" className={cx(TILE, TILE_PADDING[padding], className)} />;
}
