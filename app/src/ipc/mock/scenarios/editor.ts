/**
 * Mock overrides for the `editor` feature. Owner: ui-authoring.
 * Typical commands: notes*, renderNotePreview, mediaAddFile. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 */
import type { Scenario } from "./types";

export const editorScenario: Scenario = () => ({});
