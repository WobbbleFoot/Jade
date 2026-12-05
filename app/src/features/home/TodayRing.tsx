/**
 * Today's hero ring (DESIGN_SYSTEM §5.1): today's answers in the centre, filled against what is
 * still due. Shared with the Study end screen (§5.3), which shows the same ring.
 */
import { ProgressRing } from "../../design/primitives/Progress";
import { STRINGS } from "./strings";

/** `sweepFrom` (the old share, 0–1) sweeps the ring to its value; Today passes none. */
export function TodayRing({
  done,
  max,
  sweepFrom,
}: {
  done: number;
  max: number;
  sweepFrom?: number | undefined;
}) {
  return (
    <ProgressRing
      size="xl"
      sweepFrom={sweepFrom}
      label={STRINGS.progress.label}
      value={done}
      max={max}
      valueText={() => STRINGS.progress.value(done)}
    >
      <RingNumber value={STRINGS.count(done)} />
      <span className="text-fine text-label-2">{STRINGS.progress.studied(done)}</span>
    </ProgressRing>
  );
}

/**
 * The number inside the hero ring. Heavy days run to thousands of answers: past five characters
 * ("12,345") it steps down a type size so it stays inside the ring's 80 px (break-ui, today-worst).
 */
function RingNumber({ value }: { value: string }) {
  return (
    <span
      className={`${value.length > 5 ? "text-ui font-semibold" : "text-tile-title"} text-label tabular-nums`}
    >
      {value}
    </span>
  );
}
