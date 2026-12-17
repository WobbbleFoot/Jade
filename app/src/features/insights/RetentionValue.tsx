/**
 * The retention figure with its sample size (plan M1): from fewer than 20 reviews it is dimmed
 * and a tooltip says "Based on N reviews." The dim is secondary-label colour (AA contrast), and
 * the count is also the figure's accessible description, so colour is never the only cue.
 */
import { useId } from "react";
import { Tooltip } from "../../design/primitives/Tooltip";
import type { InsightsNode } from "../../ipc/bindings";
import { isLowSample, percent } from "./model";
import { STRINGS } from "./strings";

export function RetentionValue({ retention }: { retention: InsightsNode["retention"] }) {
  const descriptionId = useId();
  if (!isLowSample(retention)) return <span>{percent(retention.current)}</span>;
  const note = STRINGS.lowSample(retention.reviewsCurrent);
  return (
    <>
      <Tooltip content={note} side="top">
        <span
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the tooltip's trigger
          tabIndex={0}
          data-low-sample="true"
          aria-describedby={descriptionId}
          className="rounded-xs text-label-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          {percent(retention.current)}
        </span>
      </Tooltip>
      <span id={descriptionId} className="sr-only">
        {note}
      </span>
    </>
  );
}
