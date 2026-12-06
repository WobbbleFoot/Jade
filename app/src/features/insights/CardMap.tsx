/**
 * Card Map (P18.05b2, plan §8.3): legend, filter chips, sort and theme controls, then the tile
 * grid, or the same cards as a table. It arranges what core returned (`card-map.ts`) and
 * computes no statistic. Cards are plain elements: no iframe and no card HTML (ADR-0006).
 *
 *   <CardMap deckId={7} mapTheme="lastAnswer" onOpenCard={(id, orderedIds) => …} />
 *
 * Filters, sort and view are session state. The theme control sits on top of the `mapTheme`
 * prop (P18.07 feeds it from settings): until the user picks one, the prop wins.
 */
import { type ReactNode, useId, useMemo, useState } from "react";
import { EmptyState } from "../../design/primitives/EmptyState";
import { SegmentedControl } from "../../design/primitives/SegmentedControl";
import { Skeleton } from "../../design/primitives/Skeleton";
import { Table, type TableColumn } from "../../design/primitives/Table";
import { Tile } from "../../design/primitives/Tile";
import { Toggle } from "../../design/primitives/Toggle";
import { InsightsTile } from "../../design/insights/InsightsTile";
import type { TileInactive, TileState } from "../../design/insights/messages";
import type { MapTheme } from "../../design/insights/tile-logic";
import { TileGrid } from "../../design/insights/TileGrid";
import type { CardId, DeckMap } from "../../ipc/bindings";
import {
  arrangeCards,
  inactiveOf,
  type MapFilters,
  type MapSort,
  mapLength,
  NO_FILTERS,
  orderedCardIds,
  tileAt,
} from "./card-map";
import { LoadError } from "./LoadError";
import { STRINGS } from "./strings";
import { useDeckMapLoad } from "./useInsightsTree";

export interface CardMapProps {
  deckId: number;
  /** Colour theme from Settings (P18.07). Default "lastAnswer". */
  mapTheme?: MapTheme | undefined;
  /** A tile or table row was opened, with the cards in the current filtered and sorted order. */
  onOpenCard?: ((cardId: CardId, orderedIds: readonly CardId[]) => void) | undefined;
  headingLevel?: 2 | 3 | 4 | undefined;
}

const M = STRINGS.map;
const NOOP = () => undefined;

const FILTERS = [
  ["wrongOnly", M.filter.wrongOnly],
  ["neverAnswered", M.filter.neverAnswered],
  ["hideInactive", M.filter.hideInactive],
] as const satisfies readonly (readonly [keyof MapFilters, string])[];

const SORTS = [
  { value: "added", label: M.sort.added },
  { value: "due", label: M.sort.due },
  { value: "mostWrong", label: M.sort.mostWrong },
] as const satisfies readonly { value: MapSort; label: string }[];

const THEMES = [
  { value: "lastAnswer", label: M.theme.lastAnswer },
  { value: "ratio", label: M.theme.ratio },
] as const satisfies readonly { value: MapTheme; label: string }[];

const CHIP =
  "press inline-flex min-h-7 cursor-default items-center rounded-full bg-fill-3 px-3 text-ui text-label select-none contrast-more:ring-1 contrast-more:ring-inset contrast-more:ring-control-border aria-pressed:bg-accent aria-pressed:text-accent-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

interface LegendEntry {
  label: string;
  state: TileState;
  right: number;
  wrong: number;
  inactive?: TileInactive;
}

function LegendItem({ entry, theme }: { entry: LegendEntry; theme: MapTheme }) {
  return (
    <li className="flex items-center gap-1.5 text-ui text-label-2">
      {/* The label beside it is the name; the swatch is decoration. */}
      <span aria-hidden="true" className="flex">
        <InsightsTile
          role="img"
          state={entry.state}
          right={entry.right}
          wrong={entry.wrong}
          inactive={entry.inactive}
          theme={theme}
          messages={M.tile}
        />
      </span>
      {entry.label}
    </li>
  );
}

function Legend({ theme }: { theme: MapTheme }) {
  const ratio = theme === "ratio";
  const entries: LegendEntry[] = [
    {
      label: ratio ? M.legendItem.mostlyRight : M.tile.stateRight,
      state: "right",
      right: 1,
      wrong: 0,
    },
    {
      label: ratio ? M.legendItem.mostlyWrong : M.tile.stateWrong,
      state: "wrong",
      right: 0,
      wrong: 1,
    },
    { label: M.tile.stateUnseen, state: "unseen", right: 0, wrong: 0 },
    { label: M.legendItem.inactive, state: "right", right: 1, wrong: 0, inactive: "suspended" },
  ];
  return (
    <ul aria-label={M.legend} className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {entries.map((entry) => (
        <LegendItem key={entry.label} entry={entry} theme={theme} />
      ))}
    </ul>
  );
}

interface TableRow {
  /** Position in the map's columns. */
  at: number;
}

const STATE_TEXT: Readonly<Record<TileState, string>> = {
  right: M.tile.stateRight,
  wrong: M.tile.stateWrong,
  unseen: M.tile.stateUnseen,
};

function tableColumns(map: DeckMap): TableColumn<TableRow>[] {
  return [
    {
      id: "id",
      header: M.col.id,
      width: 180,
      cell: ({ at }) => <span className="tabular-nums">{map.cardIds[at]}</span>,
    },
    {
      id: "state",
      header: M.col.state,
      width: 280,
      cell: ({ at }) => {
        const inactive = inactiveOf(map, at);
        const text = STATE_TEXT[tileAt(map, at).state];
        return inactive === null ? text : `${text}, ${M.tile[inactive]}`;
      },
    },
    {
      id: "right",
      header: M.col.right,
      width: 100,
      align: "end",
      cell: ({ at }) => <span className="tabular-nums">{map.right[at]}</span>,
    },
    {
      id: "wrong",
      header: M.col.wrong,
      width: 100,
      align: "end",
      cell: ({ at }) => <span className="tabular-nums">{map.wrong[at]}</span>,
    },
  ];
}

export function CardMap({
  deckId,
  mapTheme = "lastAnswer",
  onOpenCard = NOOP,
  headingLevel = 3,
}: CardMapProps) {
  const { load, reload } = useDeckMapLoad(deckId);
  const [filters, setFilters] = useState<MapFilters>(NO_FILTERS);
  const [sort, setSort] = useState<MapSort>("added");
  const [picked, setPicked] = useState<MapTheme | null>(null);
  const [asTable, setAsTable] = useState(false);
  const theme = picked ?? mapTheme;
  const Heading = `h${String(headingLevel)}` as "h2" | "h3" | "h4";

  const sortId = useId();
  const themeId = useId();

  const map = load.state === "ok" ? load.data : null;
  const hasCards = map !== null && mapLength(map) > 0;
  const order = useMemo(() => (map ? arrangeCards(map, filters, sort) : []), [map, filters, sort]);
  const columns = useMemo(() => (map ? tableColumns(map) : []), [map]);

  let body: ReactNode = null;
  if (load.state === "loading") {
    body = (
      <div role="status" aria-busy="true" aria-label={M.loading}>
        <Skeleton className="h-96 w-full rounded-lg" />
      </div>
    );
  } else if (load.state === "error") {
    body = <LoadError error={load.error} onRetry={reload} headingLevel={4} />;
  } else if (map && mapLength(map) === 0) {
    body = <EmptyState size="inline" headingLevel={4} title={STRINGS.deck.empty} />;
  } else if (map && order.length === 0) {
    body = <EmptyState size="inline" headingLevel={4} title={M.none} />;
  } else if (map) {
    const open = (index: number) => {
      const at = order[index];
      if (at !== undefined) onOpenCard(map.cardIds[at] ?? 0, orderedCardIds(map, order));
    };
    // A new filter or sort starts the view at the top (its own scroll position and tab stop).
    const viewKey = `${sort}|${FILTERS.map(([key]) => (filters[key] ? "1" : "0")).join("")}`;
    body = asTable ? (
      <Table<TableRow>
        key={viewKey}
        label={M.tableLabel}
        columns={columns}
        rowCount={order.length}
        getRow={(i) => {
          const at = order[i];
          return at === undefined ? undefined : { at };
        }}
        getRowKey={(i) => map.cardIds[order[i] ?? 0] ?? i}
        onActivate={open}
        className="h-96"
      />
    ) : (
      <TileGrid
        key={viewKey}
        label={M.title}
        count={order.length}
        getTile={(i) => {
          const at = order[i];
          return at === undefined ? undefined : tileAt(map, at);
        }}
        theme={theme}
        onOpen={open}
        messages={M.tile}
        // The scroller pads 8 px for the focus ring; pull it out so the cells line up with the title.
        className="-mx-2 max-h-96"
      />
    );
  }

  return (
    <Tile as="section" className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <Heading className="text-tile-title text-label">{M.title}</Heading>
        {map !== null && order.length > 0 && (
          <p role="status" className="text-ui text-label-2 tabular-nums">
            {M.count(order.length, mapLength(map))}
          </p>
        )}
      </div>
      {hasCards && (
        <>
          <Legend theme={theme} />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div role="group" aria-label={M.filters} className="flex flex-wrap gap-2">
              {FILTERS.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filters[key]}
                  className={CHIP}
                  onClick={() => {
                    setFilters((f) => ({ ...f, [key]: !f[key] }));
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="flex items-center gap-2">
              <span id={sortId} className="text-ui text-label-2">
                {M.sort.label}
              </span>
              <SegmentedControl
                size="sm"
                aria-labelledby={sortId}
                options={SORTS}
                value={sort}
                onValueChange={setSort}
              />
            </span>
            <span className="flex items-center gap-2">
              <span id={themeId} className="text-ui text-label-2">
                {M.theme.label}
              </span>
              <SegmentedControl
                size="sm"
                aria-labelledby={themeId}
                options={THEMES}
                value={theme}
                onValueChange={setPicked}
              />
            </span>
            <Toggle
              size="sm"
              labelPosition="end"
              label={M.table}
              checked={asTable}
              onCheckedChange={setAsTable}
            />
          </div>
        </>
      )}
      {body}
    </Tile>
  );
}
