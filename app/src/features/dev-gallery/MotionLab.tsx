import { useState, useSyncExternalStore } from "react";
import {
  type BlurState,
  type FrameSample,
  motionState,
  onMotionState,
  resetLadder,
} from "../../design/frame-probe";
import {
  SPRINGS,
  type SpringName,
  type SpringSpec,
  springEasing,
  springSettleMs,
  useReducedMotion,
} from "../../design/motion";
import { Button, FormRow, SegmentedControl, Slider } from "../../design/primitives";
import { type GallerySection } from "./layout";

const NAMES = Object.keys(SPRINGS) as SpringName[];

/**
 * Motion lab (P10.07): tune a spring and watch it. Copy the numbers into `SPRINGS` (motion.ts)
 * once they feel right. Honours Reduce Motion (the ball crossfades instead of travelling).
 */
const ms = (n: number | undefined) => (n === undefined ? "—" : `${String(Math.ceil(n))} ms`);

/** One change's numbers: worst, median, frames and the level after it (and blur, for screens). */
function ProbeReadout({
  sample,
  level,
  blur,
}: {
  sample: FrameSample | null;
  level: number;
  blur?: BlurState;
}) {
  const rows: [string, string][] = [
    ["Worst", ms(sample?.worst)],
    ["Median", ms(sample?.median)],
    ["Frames", sample ? String(sample.frames) : "—"],
    ["Level", String(level)],
    ...(blur === undefined ? [] : [["Blur", blur] as [string, string]]),
  ];
  return (
    // Five columns for both readouts, so the card's Worst, Median, Frames and Level sit under the
    // screen's (the card readout has no Blur item).
    <dl className="grid grid-cols-5 gap-3">
      {rows.map(([label, value]) => (
        <div key={label} className="flex flex-col">
          <dt className="text-fine text-label-2">{label}</dt>
          <dd className="text-ui tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The frame-time probe (§2.5, AW-MOTION-b b3, AW-MOTION-c): the last screen change's frame times
 * in this window, the device's ladder level (3 full, 2 no shared title, 1 fade only, 0 instant) and
 * the blur state (on, off, or a trial running, §2.4), then the last card change's and the card level (1 fade, 0 instant), with one reset for both.
 * Dev gallery only: its labels are literals, like the rest of the lab.
 */
function FrameProbePanel() {
  const { last, level, blur, lastCard, cardLevel } = useSyncExternalStore(
    onMotionState,
    motionState,
  );
  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Frame-time probe" className="flex flex-col gap-2">
        <span className="text-ui text-label-2">
          {last ? `${last.from} → ${last.to}` : "No screen change timed yet"}
        </span>
        <ProbeReadout sample={last} level={level} blur={blur} />
        <div>
          <Button variant="secondary" size="sm" onClick={resetLadder}>
            Reset ladder
          </Button>
        </div>
      </section>
      <section aria-label="Card-change probe" className="flex flex-col gap-2">
        <span className="text-ui text-label-2">
          {lastCard ? "Next card" : "No card change timed yet"}
        </span>
        <ProbeReadout sample={lastCard} level={cardLevel} />
      </section>
    </div>
  );
}

export function MotionLab() {
  const reduced = useReducedMotion();
  const [preset, setPreset] = useState<SpringName>("smooth");
  const [spec, setSpec] = useState<SpringSpec>(SPRINGS.smooth);
  const [moved, setMoved] = useState(false);
  const css = springEasing(spec);
  const set = (key: keyof SpringSpec) => (value: number) => {
    setSpec((s) => ({ ...s, [key]: value }));
  };

  return (
    <div className="flex w-full max-w-2xl flex-col gap-4">
      <SegmentedControl
        aria-label="Spring preset"
        value={preset}
        onValueChange={(name) => {
          setPreset(name);
          setSpec(SPRINGS[name]);
        }}
        options={NAMES.map((name) => ({ value: name, label: name }))}
      />
      <FormRow label="Stiffness">
        <Slider
          value={spec.stiffness}
          onValueChange={set("stiffness")}
          min={50}
          max={1000}
          step={10}
          bubble="always"
        />
      </FormRow>
      <FormRow label="Damping">
        <Slider
          value={spec.damping}
          onValueChange={set("damping")}
          min={5}
          max={80}
          bubble="always"
        />
      </FormRow>
      <FormRow label="Mass">
        <Slider
          value={spec.mass}
          onValueChange={set("mass")}
          min={0.5}
          max={3}
          step={0.1}
          bubble="always"
        />
      </FormRow>
      <div className="flex items-center gap-3">
        <Button
          variant="secondary"
          onClick={() => {
            setMoved((m) => !m);
          }}
        >
          Play
        </Button>
        <span className="text-ui text-label-2">
          Settles in {springSettleMs(spec)} ms{reduced ? " (Reduce Motion: crossfade)" : ""}
        </span>
      </div>
      <div className="h-12 w-80 rounded-full bg-fill-1 p-1">
        <div
          data-testid="motion-ball"
          className={
            reduced
              ? "size-10 rounded-full bg-accent transition-opacity crossfade"
              : "size-10 rounded-full bg-accent transition-transform"
          }
          style={
            reduced
              ? { opacity: moved ? 0.5 : 1 }
              : {
                  transform: moved ? "translateX(690%)" : "none",
                  transitionDuration: `${String(css.durationMs)}ms`,
                  transitionTimingFunction: css.easing,
                }
          }
        />
      </div>
      <code className="font-mono text-fine break-all text-label-2">
        {`{ stiffness: ${String(spec.stiffness)}, damping: ${String(spec.damping)}, mass: ${String(spec.mass)} }`}
        <br />
        {`transition-timing-function: ${css.easing}; duration: ${String(css.durationMs)}ms`}
      </code>
      <FrameProbePanel />
    </div>
  );
}

export const MOTION_SECTIONS: GallerySection[] = [
  {
    id: "motion-lab",
    title: "Motion lab",
    group: "Motion",
    covers: [],
    render: () => <MotionLab />,
  },
];
