import {
  DeltaBadge,
  InsightsTile,
  KpiCard,
  type MapTheme,
  Sparkline,
  TileGrid,
  type TileData,
} from "../../design/insights";
import { Column, type GallerySection, Variant } from "./layout";

/** Deterministic pseudo-random values (screenshots must be stable). */
const noise = (i: number, salt: number) => ((i * 9301 + salt * 49297) % 233280) / 233280;

const RETENTION = [88, 90, 89, 91, 92, 91, 93, 92].map((v, i) => v + noise(i, 2));
const REVIEWS = Array.from({ length: 14 }, (_, i) => Math.round(20 + noise(i, 5) * 60));
const SECONDS = [9.2, 8.8, 9.5, 8.1, 7.9, 8.4, 7.6];

/** A deck's worth of cards: right, wrong, unanswered, some suspended or buried. */
function card(i: number): TileData {
  const kind = Math.floor(noise(i, 11) * 10);
  const state = kind < 5 ? "right" : kind < 8 ? "wrong" : "unseen";
  const right = state === "unseen" ? 0 : 1 + Math.floor(noise(i, 3) * 8);
  const wrong = state === "unseen" ? 0 : Math.floor(noise(i, 7) * 5);
  const inactive = i % 17 === 0 ? "suspended" : i % 23 === 0 ? "buried" : null;
  return { state, right, wrong, inactive };
}

const THEMES: readonly { theme: MapTheme; label: string }[] = [
  { theme: "lastAnswer", label: "map theme: last answer" },
  { theme: "ratio", label: "map theme: ratio" },
];

const RATIO_STEPS = Array.from({ length: 11 }, (_, i) => ({ right: i, wrong: 10 - i }));

export const INSIGHTS_SECTIONS: GallerySection[] = [
  {
    id: "insights-kpi",
    title: "KpiCard, Sparkline and DeltaBadge",
    group: "Insights",
    covers: ["KpiCard", "Sparkline", "DeltaBadge"],
    onPage: true,
    render: () => (
      <>
        <Variant label="KPI tiles: value, status, delta, sparkline, footer">
          <Column wide>
            <div className="grid grid-cols-2 gap-4">
              <KpiCard
                label="True retention"
                value="92.4%"
                status="Above target"
                delta={<DeltaBadge delta={1.2} unit="pts" />}
                sparkline={
                  <Sparkline
                    label="True retention, last 8 days: 88% to 92%"
                    values={RETENTION}
                    timeAxis
                  />
                }
                footer="Target 90%"
                help="Share of reviews where you didn't press Again. Answers inside a short learning step aren't counted. Also called true retention."
              />
              <KpiCard
                label="Avg per card"
                value="7.6"
                unit="s"
                status="Median 6.1 s"
                delta={<DeltaBadge delta={-0.8} unit="s" better="down" />}
                sparkline={
                  <Sparkline
                    label="Average time, last 7 days"
                    values={SECONDS}
                    timeAxis
                    color="chart-2"
                  />
                }
              />
              <KpiCard
                label="Consistency"
                value="5"
                unit="of 7 days"
                status="38 reviews per active day"
                sparkline={
                  <Sparkline
                    label="Reviews per day, last 14 days"
                    values={REVIEWS}
                    timeAxis
                    baseline="zero"
                    color="chart-3"
                  />
                }
              />
              <KpiCard
                label="Workload"
                value="46"
                status="12 overdue"
                delta={<DeltaBadge delta={null} />}
                footer="Next 7 days: 188"
              />
            </div>
          </Column>
        </Variant>
        <Variant label="loading; below target; heading level 2">
          <Column>
            <KpiCard label="Time engaged" value="3 h" loading />
          </Column>
          <Column>
            <KpiCard
              label="True retention"
              value="81.0%"
              status="Below target"
              delta={<DeltaBadge delta={-2.6} unit="pts" />}
              headingLevel={2}
            />
          </Column>
        </Variant>
        <Variant label="worst case: a value never wraps (tiles 15, 18 and 20 rem wide)">
          {(["w-60", "w-72", "w-80"] as const).map((width) => (
            <div key={width} className={`flex flex-col gap-3 ${width}`}>
              <KpiCard
                label="Time today"
                value="6"
                unit="min"
                status="Median 6.1 s"
                sparkline={<Sparkline label="Minutes, last 14 days" values={REVIEWS} timeAxis />}
              />
              <KpiCard
                label="Consistency"
                value="4"
                unit="of 7 days"
                status="38 reviews per active day"
                sparkline={
                  <Sparkline label="Reviews per day" values={REVIEWS} timeAxis baseline="zero" />
                }
              />
              <KpiCard
                label="Mastery"
                value="No data"
                sparkline={<Sparkline label="Mastery, last 8 days" values={RETENTION} timeAxis />}
              />
              <KpiCard
                label="Due"
                value="9,876,543"
                unit="Due today"
                status="1,234,567 overdue"
                delta={<DeltaBadge delta={-1234.5} unit="cards" />}
                sparkline={
                  <Sparkline label="Due per day" values={REVIEWS} timeAxis baseline="zero" />
                }
              />
            </div>
          ))}
        </Variant>
        <Variant label="DeltaBadge: better, worse, unchanged, lower-is-better, none">
          <DeltaBadge delta={2.14} unit="pts" />
          <DeltaBadge delta={-3.2} unit="pts" />
          <DeltaBadge delta={0.01} unit="pts" />
          <DeltaBadge delta={-1.5} unit="s" better="down" />
          <DeltaBadge delta={null} />
        </Variant>
        <Variant label="Sparkline: trend, zero baseline, flat, single point, empty">
          <Sparkline label="Trend" values={RETENTION} timeAxis />
          <Sparkline label="Counts" values={REVIEWS} timeAxis baseline="zero" color="chart-3" />
          <Sparkline label="Flat" values={[5, 5, 5, 5]} />
          <Sparkline label="Single day" values={[7]} />
          <Sparkline label="No data" values={[]} />
        </Variant>
      </>
    ),
  },
  {
    id: "insights-tiles",
    title: "InsightsTile",
    group: "Insights",
    covers: ["InsightsTile"],
    render: () => (
      <>
        {THEMES.map(({ theme, label }) => (
          <Variant key={theme} label={`${label}: right, wrong, not answered`}>
            <InsightsTile role="img" theme={theme} state="right" right={6} wrong={1} />
            <InsightsTile role="img" theme={theme} state="wrong" right={1} wrong={4} />
            <InsightsTile role="img" theme={theme} state="unseen" right={0} wrong={0} />
          </Variant>
        ))}
        <Variant label="suspended and buried (hatch, faded fill, same glyph)">
          <InsightsTile role="img" state="right" right={6} wrong={1} inactive="suspended" />
          <InsightsTile role="img" state="wrong" right={1} wrong={4} inactive="buried" />
          <InsightsTile role="img" state="unseen" right={0} wrong={0} inactive="suspended" />
        </Variant>
        <Variant label="ratio theme: 0/10 to 10/10 right (check at 50% or more)">
          {RATIO_STEPS.map(({ right, wrong }) => (
            <InsightsTile
              key={right}
              role="img"
              theme="ratio"
              state={right >= wrong ? "right" : "wrong"}
              right={right}
              wrong={wrong}
            />
          ))}
        </Variant>
      </>
    ),
  },
  {
    id: "insights-grid",
    title: "TileGrid",
    group: "Insights",
    covers: ["TileGrid"],
    render: () => (
      <>
        {THEMES.map(({ theme, label }) => (
          <Variant key={theme} label={`${label}, 240 cards (arrows, Home/End, PageUp/PageDown)`}>
            <div className="w-full max-w-2xl">
              <TileGrid
                label={`Card map, ${label}`}
                count={240}
                getTile={card}
                theme={theme}
                className="h-56 bg-grouped-row"
              />
            </div>
          </Variant>
        ))}
        <Variant label="worst case: 50,000 cards (rows are virtualised); empty">
          <div className="w-full max-w-2xl">
            <TileGrid
              label="Card map, 50,000 cards"
              count={50_000}
              getTile={card}
              className="h-40 bg-grouped-row"
            />
          </div>
          <div className="w-full max-w-2xl">
            <TileGrid
              label="Card map, empty"
              count={0}
              getTile={card}
              className="h-12 bg-grouped-row"
            />
          </div>
        </Variant>
      </>
    ),
  },
];
