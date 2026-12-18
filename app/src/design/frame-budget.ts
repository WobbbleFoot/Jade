/**
 * The frame budget and the ladder's key (DESIGN_SYSTEM §2.5 "Frame-time probe and the degrade
 * ladder"), with no DOM: `frame-probe.ts` re-exports these, and Node-side code (the e2e specs)
 * imports them from here, since the probe touches `document` when it loads.
 */

/** The budget on the reference machine (§2.5): a change misses past either number. */
export const FRAME_WORST_MS = 34;
export const FRAME_MEDIAN_MS = 17;
/** The ladder looks at the last `LADDER_WINDOW` changes and steps down at `LADDER_MISSES` misses. */
export const LADDER_WINDOW = 5;
export const LADDER_MISSES = 3;
/** The device's ladder state (`{ level, opaque, card }`), one key. */
export const LADDER_KEY = "jade.motion-ladder.v1";
