import { useState } from "react";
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
        <span className="text-callout text-label-2">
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
      <code className="font-mono text-footnote break-all text-label-2">
        {`{ stiffness: ${String(spec.stiffness)}, damping: ${String(spec.damping)}, mass: ${String(spec.mass)} }`}
        <br />
        {`transition-timing-function: ${css.easing}; duration: ${String(css.durationMs)}ms`}
      </code>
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
