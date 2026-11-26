/**
 * Mock overrides for the `browser` feature. Owner: ui-authoring.
 * Typical commands: browser*, search*, tags*, schedulerSetDueDate, schedulerForget, schedulerReposition. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 */
import type { SearchTerm } from "../../bindings";
import type { Scenario } from "./types";

const FLAG_NUMBER = {
  none: 0,
  red: 1,
  orange: 2,
  green: 3,
  blue: 4,
  pink: 5,
  turquoise: 6,
  purple: 7,
} as const;

const quoted = (s: string) => (/[\s"():]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);

/** Every SearchTerm kind as search text (the base mock only knows text/deck/tag). */
function termText(t: SearchTerm): string {
  if ("text" in t) return t.text;
  if ("deck" in t) return `deck:${quoted(t.deck)}`;
  if ("tag" in t) return `tag:${quoted(t.tag)}`;
  if ("notetype" in t) return `note:${quoted(t.notetype)}`;
  if ("flag" in t) return `flag:${String(FLAG_NUMBER[t.flag])}`;
  if ("state" in t) return `is:${t.state}`;
  if ("addedInDays" in t) return `added:${String(t.addedInDays)}`;
  if ("ratedInDays" in t) return `rated:${String(t.ratedInDays)}`;
  return `-(${termText(t.not)})`;
}

export const browserScenario: Scenario = () => ({
  searchBuild: ({ terms, joiner }) => {
    const parts = terms.map(termText).filter((s) => s.trim() !== "");
    const wrap = (s: string) => (parts.length > 1 && /\s/.test(s) ? `(${s})` : s);
    return parts.map(wrap).join(joiner === "or" ? " OR " : " ");
  },
});
