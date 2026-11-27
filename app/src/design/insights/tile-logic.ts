/**
 * Pure rules for the card map (P18.04): the ratio-theme colour (plan D6, the one calculation
 * React performs, colour rendering only) and the tile grid's geometry and keyboard movement.
 * No React, no DOM, so every rule is unit-tested.
 */
import type { TileState } from "./messages";

export type MapTheme = "lastAnswer" | "ratio";

/** Plain R / (R + W) with no smoothing; null when the card has no counted answer. */
export function rightRatio(right: number, wrong: number): number | null {
  const total = right + wrong;
  return total > 0 ? right / total : null;
}

export type TileGlyph = "check" | "cross" | null;

/** What a tile shows. `lastAnswer` follows the last result; `ratio` follows R / (R + W). */
export interface TileLook {
  /** Which fill/glyph token family: right, wrong or the unseen (white) tile. */
  family: TileState;
  glyph: TileGlyph;
  /** Share (0 to 1) of the right colour in the OKLab mix; only for `ratio` tiles with answers. */
  mix: number | null;
}

export function tileLook(
  theme: MapTheme,
  state: TileState,
  right: number,
  wrong: number,
): TileLook {
  if (theme === "ratio") {
    const ratio = rightRatio(right, wrong);
    if (ratio === null) return { family: "unseen", glyph: null, mix: null };
    const good = ratio >= 0.5;
    return { family: good ? "right" : "wrong", glyph: good ? "check" : "cross", mix: ratio };
  }
  if (state === "right") return { family: "right", glyph: "check", mix: null };
  if (state === "wrong") return { family: "wrong", glyph: "cross", mix: null };
  return { family: "unseen", glyph: null, mix: null };
}

/** CSS `color-mix` for a ratio tile: wrong colour at 0, right colour at 1, in OKLab. */
export function ratioBackground(mix: number): string {
  const pct = Math.round(Math.min(1, Math.max(0, mix)) * 1000) / 10;
  return `color-mix(in oklab, var(--insights-right-bg) ${String(pct)}%, var(--insights-wrong-bg))`;
}

// ───────────────────────────────── Grid geometry ─────────────────────────────────

/** Tiles per row for a container `width`, tiles `tile` wide with `gap` between (all in px). */
export function columnsFor(width: number, tile: number, gap: number): number {
  if (!(tile > 0) || !(width > 0)) return 1;
  return Math.max(1, Math.floor((width + gap) / (tile + gap)));
}

export function rowCountFor(count: number, columns: number): number {
  return count <= 0 ? 0 : Math.ceil(count / Math.max(1, columns));
}

/** The tile indexes (end exclusive) of one grid row. */
export function rowCells(row: number, columns: number, count: number) {
  const start = Math.max(0, row) * columns;
  return { start: Math.min(start, count), end: Math.min(start + columns, count) };
}

export type GridKey =
  "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown" | "Home" | "End" | "PageUp" | "PageDown";

export const GRID_KEYS: readonly string[] = [
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
  "Home",
  "End",
  "PageUp",
  "PageDown",
];

export function isGridKey(key: string): key is GridKey {
  return GRID_KEYS.includes(key);
}

export interface GridShape {
  count: number;
  columns: number;
  /** Rows that fit the viewport (a "page"). */
  pageRows: number;
}

/**
 * Roving-tabindex movement (plan §8.3): arrows move one tile (up/down one row), Home/End jump to
 * the first/last tile, PageUp/PageDown move one visible page of rows. Moves clamp to the grid;
 * moving down from a column the last (short) row lacks lands on the last tile.
 */
export function moveIndex(key: GridKey, index: number, shape: GridShape): number {
  const { count, columns } = shape;
  if (count <= 0) return 0;
  const last = count - 1;
  const here = Math.min(Math.max(index, 0), last);
  const rows = rowCountFor(count, columns);
  const row = Math.floor(here / columns);
  const down = (by: number): number => {
    if (row >= rows - 1) return here;
    return Math.min(here + by * columns, last);
  };
  const up = (by: number): number => {
    if (row === 0) return here;
    return Math.max(here - by * columns, here % columns);
  };
  const page = Math.max(1, shape.pageRows);
  switch (key) {
    case "ArrowLeft":
      return Math.max(0, here - 1);
    case "ArrowRight":
      return Math.min(last, here + 1);
    case "ArrowUp":
      return up(1);
    case "ArrowDown":
      return down(1);
    case "Home":
      return 0;
    case "End":
      return last;
    case "PageUp":
      return up(page);
    case "PageDown":
      return down(page);
  }
}
