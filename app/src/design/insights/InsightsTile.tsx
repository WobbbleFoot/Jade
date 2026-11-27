/**
 * InsightsTile (P18.04, plan D6/D7): one card on the card map. A soft green/red/white square
 * with a glyph (check / cross / none), so colour is never the only cue. Plain elements: no
 * iframe, no card HTML.
 *
 *   <InsightsTile state="wrong" right={2} wrong={5} />                         // last-answer theme
 *   <InsightsTile theme="ratio" state="right" right={5} wrong={2} inactive="buried" />
 *
 * Inside a <TileGrid> it is the `gridcell` (roving tabindex is the grid's job). Standalone
 * (legend, gallery) pass `role="img"`. Inactive cards fade the fill (not the glyph), get the
 * hatch overlay and a "Suspended" / "Buried" tooltip.
 */
import { Check, X } from "lucide-react";
import type { CSSProperties, ComponentPropsWithRef } from "react";
import { cx } from "../primitives/cx";
import { Tooltip } from "../primitives/Tooltip";
import {
  INSIGHTS_MESSAGES,
  type InsightsMessages,
  type TileInactive,
  type TileState,
  tileName,
} from "./messages";
import { type MapTheme, ratioBackground, tileLook } from "./tile-logic";

export interface InsightsTileProps extends Omit<
  ComponentPropsWithRef<"div">,
  "children" | "className" | "role" | "aria-label"
> {
  /** Last result: right, wrong or not answered. */
  state: TileState;
  right: number;
  wrong: number;
  inactive?: TileInactive | null | undefined;
  /** Map colour theme. Default `lastAnswer`. */
  theme?: MapTheme | undefined;
  /** `gridcell` inside a TileGrid (default), `img` when used on its own. */
  role?: "gridcell" | "img" | undefined;
  /** Accessible name; default is built from the state and counts (plan §8.3). */
  name?: string | undefined;
  messages?: Partial<InsightsMessages> | undefined;
  className?: string | undefined;
}

export const TILE_BASE =
  "relative isolate box-border flex size-(--insights-tile-size) shrink-0 items-center justify-center rounded-xs";
/** Interactive tiles (grid cells) get hover feedback: a small scale, never under Reduce Motion. */
export const TILE_INTERACTIVE =
  "cursor-default transition-transform spring-snappy motion-safe:hover:scale-110";

const FILL_BASE = "absolute inset-0 -z-10 rounded-xs border";
export const TILE_FILL: Readonly<Record<TileState, string>> = {
  right: "border-transparent bg-insights-right-bg",
  wrong: "border-transparent bg-insights-wrong-bg",
  unseen: "bg-insights-unseen-bg border-insights-unseen-border",
};
export const TILE_GLYPH: Readonly<Record<"right" | "wrong", string>> = {
  right: "text-insights-right-fg",
  wrong: "text-insights-wrong-fg",
};
const FADED = "opacity-(--insights-inactive-opacity)";
const HATCH = "insights-hatch pointer-events-none absolute inset-0 rounded-xs";

const GLYPH_SIZE = 14;
const GLYPH_STROKE = 2.5;

export function InsightsTile({
  state,
  right,
  wrong,
  inactive = null,
  theme = "lastAnswer",
  role = "gridcell",
  name,
  messages,
  className,
  ...rest
}: InsightsTileProps) {
  const copy: InsightsMessages = { ...INSIGHTS_MESSAGES, ...messages };
  const look = tileLook(theme, state, right, wrong);
  const label = name ?? tileName(state, right, wrong, inactive, copy);
  const fillStyle: CSSProperties | undefined =
    look.mix === null ? undefined : { backgroundColor: ratioBackground(look.mix) };
  const Glyph = look.glyph === "check" ? Check : look.glyph === "cross" ? X : null;

  const tile = (
    <div
      {...rest}
      role={role}
      aria-label={label}
      data-state={state}
      data-family={look.family}
      data-glyph={look.glyph ?? "none"}
      data-inactive={inactive ?? undefined}
      className={cx(TILE_BASE, role === "gridcell" && TILE_INTERACTIVE, className)}
    >
      <span
        aria-hidden="true"
        data-part="fill"
        className={cx(FILL_BASE, TILE_FILL[look.family], inactive && FADED)}
        style={fillStyle}
      />
      {inactive ? <span aria-hidden="true" data-part="hatch" className={HATCH} /> : null}
      {Glyph && look.family !== "unseen" ? (
        <Glyph
          aria-hidden="true"
          size={GLYPH_SIZE}
          strokeWidth={GLYPH_STROKE}
          className={TILE_GLYPH[look.family]}
        />
      ) : null}
    </div>
  );

  if (!inactive) return tile;
  return (
    <Tooltip content={inactive === "suspended" ? copy.suspendedTip : copy.buriedTip} side="top">
      {tile}
    </Tooltip>
  );
}
