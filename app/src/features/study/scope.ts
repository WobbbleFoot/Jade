/**
 * Which part of the collection the next study session covers (A-P11.01). Today's "Study All" asks
 * for the whole collection; every other entry studies the current deck. The choice is handed to the
 * study screen once and reset, so the route stays a plain `studyNow` (the app frame owns routing).
 * React never builds the queue: the scope goes to the core command.
 */

/** Mirrors core `StudyScope` (CCR-29: `"currentDeck" | "collection"`). */
export type StudyScope = "currentDeck" | "collection";

let pending: StudyScope = "currentDeck";

/** Ask the next study session for `scope`. */
export function requestStudyScope(scope: StudyScope): void {
  pending = scope;
}

/** The scope the next session will use (no side effects: safe under StrictMode). */
export function peekStudyScope(): StudyScope {
  return pending;
}

/** Back to the default once a session has picked its scope up. */
export function resetStudyScope(): void {
  pending = "currentDeck";
}
