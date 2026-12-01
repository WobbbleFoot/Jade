import {
  BarChart,
  type ChartDatum,
  DonutChart,
  HeatmapCalendar,
  Histogram,
  Legend,
  LineChart,
  REVIEW_COLORS,
  REVIEW_KINDS,
  RetentionTable,
  type SeriesDef,
} from "../../design/charts";
import { useState } from "react";
import { Column, type GallerySection, Variant } from "./layout";

/** Deterministic pseudo-random values (screenshots must be stable). */
const noise = (i: number, salt: number) => ((i * 9301 + salt * 49297) % 233280) / 233280;

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const REVIEW_SERIES: SeriesDef[] = REVIEW_KINDS.map((k) => ({
  key: k,
  label: k.charAt(0).toUpperCase() + k.slice(1),
  color: REVIEW_COLORS[k],
}));

const REVIEWS: ChartDatum[] = Array.from({ length: 30 }, (_, i) => ({
  key: String(i),
  label: `${DAYS[i % 7] ?? ""} ${String(i + 1)}`,
  values: REVIEW_KINDS.map((_, k) => Math.round(noise(i, k) * (k === 3 ? 80 : 25))),
}));

const INTERVALS: ChartDatum[] = Array.from({ length: 20 }, (_, i) => ({
  key: String(i),
  label: `${String(i * 5)}d`,
  values: [Math.round(200 * Math.exp(-i / 5) + noise(i, 7) * 10)],
}));

/** Spiky hourly data: a smoothing curve would overshoot below 0 here; monotone must not. */
const HOURS: ChartDatum[] = Array.from({ length: 24 }, (_, h) => ({
  key: String(h),
  label: `${String(h)}:00`,
  values: [h % 6 === 0 ? 40 : 0, h % 6 === 0 ? 8 : 0],
}));

const HOUR_SERIES: SeriesDef[] = [
  { key: "correct", label: "Correct", color: "chart-good" },
  { key: "incorrect", label: "Incorrect", color: "chart-again" },
];

const TODAY = new Date(2026, 10, 19);

const HEAT_DAYS = Array.from({ length: 365 }, (_, i) => ({
  day: -i,
  count: i % 11 === 0 ? 0 : Math.round(noise(i, 3) * 120),
}));

/** onActivate (CCR-10): click a bar, or Enter/Space at the keyboard cursor. */
function ActivatableBars() {
  const [picked, setPicked] = useState<string | null>(null);
  const data = REVIEWS.slice(0, 7);
  return (
    <Column wide>
      <BarChart
        title="Click a day"
        data={data}
        series={REVIEW_SERIES}
        xLabel="Day"
        timeAxis
        onActivate={(i) => {
          setPicked(data[i]?.label ?? null);
        }}
      />
      <p className="text-footnote text-label-2" aria-live="polite">
        {picked === null ? "Nothing activated yet." : `Activated: ${picked}`}
      </p>
    </Column>
  );
}

const cell = (passed: number, failed: number) => ({ passed, failed });

export const CHART_SECTIONS: GallerySection[] = [
  {
    id: "bar-chart",
    title: "BarChart and Histogram",
    group: "Charts",
    covers: ["BarChart", "Histogram", "ChartFrame", "Legend"],
    render: () => (
      <>
        <Variant label="stacked reviews, 30 days">
          <Column wide>
            <BarChart title="Reviews" data={REVIEWS} series={REVIEW_SERIES} xLabel="Day" timeAxis />
          </Column>
        </Variant>
        <Variant label="histogram; empty chart">
          <Column wide>
            <Histogram title="Card intervals" data={INTERVALS} xLabel="Interval" />
          </Column>
          <Column wide>
            <BarChart title="Added cards" data={[]} />
          </Column>
        </Variant>
        <Variant label="onActivate: click or Enter/Space">
          <ActivatableBars />
        </Variant>
        <Variant label="legend alone">
          <Legend
            items={REVIEW_SERIES.map((s) => ({ key: s.key, label: s.label, color: s.color }))}
          />
        </Variant>
      </>
    ),
  },
  {
    id: "line-chart",
    title: "LineChart",
    group: "Charts",
    covers: ["LineChart"],
    render: () => (
      <>
        <Variant label="reviews by hour (monotone: no overshoot), area">
          <Column wide>
            <LineChart title="Reviews by hour" data={HOURS} series={HOUR_SERIES} xLabel="Hour" />
          </Column>
          <Column wide>
            <LineChart title="Retention area" data={HOURS} series={HOUR_SERIES} area />
          </Column>
        </Variant>
        <Variant label="table shown">
          <Column wide>
            <LineChart title="With table" data={HOURS.slice(0, 6)} series={HOUR_SERIES} showTable />
          </Column>
        </Variant>
      </>
    ),
  },
  {
    id: "donut-chart",
    title: "DonutChart",
    group: "Charts",
    covers: ["DonutChart"],
    render: () => (
      <Variant label="card counts; all zero">
        <DonutChart
          title="Card counts"
          centreLabel="Cards"
          slices={[
            { key: "new", label: "New", value: 320, color: "chart-new" },
            { key: "learn", label: "Learning", value: 41, color: "chart-learn" },
            {
              key: "young",
              label: "Recently learned",
              value: 880,
              color: "chart-young",
              hint: "Under 21 days between reviews",
            },
            {
              key: "mature",
              label: "Well known",
              value: 2410,
              color: "chart-mature",
              hint: "Over 21 days between reviews",
            },
            { key: "suspended", label: "Suspended", value: 12, color: "chart-suspended" },
          ]}
        />
        <DonutChart title="Empty deck" slices={[]} />
      </Variant>
    ),
  },
  {
    id: "heatmap",
    title: "HeatmapCalendar",
    group: "Charts",
    covers: ["HeatmapCalendar"],
    render: () => (
      <Variant label="one year; four weeks">
        <Column wide>
          <HeatmapCalendar title="Review calendar" days={HEAT_DAYS} today={TODAY} unit="Reviews" />
        </Column>
        <HeatmapCalendar title="Last month" days={HEAT_DAYS.slice(0, 28)} today={TODAY} weeks={4} />
      </Variant>
    ),
  },
  {
    id: "retention-table",
    title: "RetentionTable",
    group: "Charts",
    covers: ["RetentionTable"],
    render: () => (
      <Column wide>
        <RetentionTable
          title="How often you remember"
          table={{
            today: { young: cell(30, 4), mature: cell(80, 3) },
            yesterday: { young: cell(25, 6), mature: cell(70, 5) },
            week: { young: cell(200, 31), mature: cell(530, 20) },
            month: { young: cell(900, 120), mature: cell(2100, 90) },
            year: { young: cell(0, 0), mature: cell(0, 0) },
            allTime: { young: cell(12000, 1500), mature: cell(40000, 1800) },
          }}
          labels={{
            periods: {
              today: "Today",
              yesterday: "Yesterday",
              week: "Last week",
              month: "Last month",
              year: "Last year",
              allTime: "All time",
            },
            young: "Recently learned",
            mature: "Well known",
            total: "Total",
            passed: "Pass",
            failed: "Fail",
            retention: "Retention",
            period: "Period",
          }}
        />
      </Column>
    ),
  },
];
