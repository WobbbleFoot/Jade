/**
 * Mock overrides for the `browser` feature. Owner: ui-authoring.
 * Typical commands: browser*, search*, tags*, schedulerSetDueDate, schedulerForget, schedulerReposition. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 */
import type { SearchTerm } from "../../bindings";
import { fail, type MockStore } from "../base";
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

/** `cid:1,2` / `nid:3,4` → the listed ids (the bulk actions convert selections this way). */
function idList(text: string, prefix: "cid" | "nid"): number[] | null {
  const m = new RegExp(`^\\s*${prefix}:([\\d,]+)\\s*$`).exec(text);
  return m?.[1] ? m[1].split(",").map(Number) : null;
}

const STATES = /^(new|learn|review|due|suspended|buried|buried-manually|buried-sibling)$/;

/** Refuses the plainest searches core can't parse, with its error kind (`SearchError`). */
function checkSearch(text: string): void {
  const plain = text.replace(/\\./g, "");
  const bare = plain.replace(/"[^"]*"/g, "");
  const count = (c: string) => bare.split(c).length - 1;
  const state = /(?:^|[\s(-])is:([^\s)]*)/.exec(bare)?.[1];
  if (
    bare.includes('"') ||
    count("(") !== count(")") ||
    /^\s*(and|or)(\s|$)|(^|\s)(and|or)\s*$/i.test(bare) ||
    (state !== undefined && !STATES.test(state))
  )
    fail("SearchError", "invalid search");
}

/** `cid:1 -is:suspended` or `cid:1 is:suspended` (Toggle Suspend): that card's or note's cards. */
function bySuspended(store: MockStore, text: string): number[] | null {
  const m = /^(cid|nid):(\d+) (-?)is:suspended$/.exec(text);
  if (!m) return null;
  const id = Number(m[2]);
  return store.cards
    .filter(
      (c) =>
        (m[1] === "cid" ? c.id : c.noteId) === id && (c.queue === "suspended") === (m[3] === ""),
    )
    .map((c) => c.id);
}

/** Search text that makes `browserSearchPage` pretend the collection has 50 000 matches. */
export const WORST_CASE_SEARCH = "__50k__";
const WORST_CASE_TOTAL = 50_000;

/** Every match of `search`, in the order the page and index-of mocks share. */
function allMatches(store: MockStore, search: string, mode: "cards" | "notes"): number[] {
  checkSearch(search);
  // `cid:` / `nid:` lists (the Browser's bulk actions and Find Duplicates search by id).
  const cids = idList(search, "cid");
  const nids = idList(search, "nid");
  if (cids) {
    const cards = store.cards.filter((c) => cids.includes(c.id));
    return mode === "notes" ? [...new Set(cards.map((c) => c.noteId))] : cards.map((c) => c.id);
  }
  if (nids) {
    return mode === "notes"
      ? store.notes.filter((n) => nids.includes(n.id)).map((n) => n.id)
      : store.cards.filter((c) => nids.includes(c.noteId)).map((c) => c.id);
  }
  // `"dupe:<note type>,<first field>"` (Add's Show Duplicates), escaped as core reads it.
  const dupe = /^"dupe:(\d+),(.*)"$/s.exec(search);
  if (dupe) {
    const first = (dupe[2] ?? "").replaceAll('\\"', '"').replaceAll("\\\\", "\\");
    const ids = store.notes
      .filter((n) => String(n.notetypeId) === dupe[1] && n.fields[0] === first)
      .map((n) => n.id);
    return mode === "notes"
      ? ids
      : store.cards.filter((c) => ids.includes(c.noteId)).map((c) => c.id);
  }
  const q = search
    .toLowerCase()
    .replace(/deck:\S+/g, "")
    .trim();
  const notes = store.notes.filter((n) => n.fields.join(" ").toLowerCase().includes(q));
  return mode === "notes"
    ? notes.map((n) => n.id)
    : store.cards.filter((c) => notes.some((n) => n.id === c.noteId)).map((c) => c.id);
}

/** The worst case's synthetic ids are `WORST_CASE_FIRST_ID + position`. */
const WORST_CASE_FIRST_ID = 1_000_000;

/**
 * `browser_search_page` (CCR-25, P15.01b): one page of ids plus the total; and
 * `browser_index_of` (CCR-BROWSER-INDEX-OF-1): the positions of a few ids in that same list.
 */
const browserPaging = (store: MockStore) => ({
  browserSearchPage: (args: {
    search: string;
    mode: "cards" | "notes";
    offset: number;
    limit: number;
  }) => {
    if (args.search === WORST_CASE_SEARCH) {
      const ids = Array.from(
        { length: Math.max(0, Math.min(args.limit, WORST_CASE_TOTAL - args.offset)) },
        (_, i) => WORST_CASE_FIRST_ID + args.offset + i,
      );
      return { ids, total: WORST_CASE_TOTAL };
    }
    const all = allMatches(store, args.search, args.mode);
    return { ids: all.slice(args.offset, args.offset + args.limit), total: all.length };
  },
  browserIndexOf: (args: { search: string; mode: "cards" | "notes"; ids: number[] }) => {
    if (args.search === WORST_CASE_SEARCH) {
      const positions = args.ids.map((id) => {
        const at = id - WORST_CASE_FIRST_ID;
        return at >= 0 && at < WORST_CASE_TOTAL ? at : null;
      });
      return { positions, total: WORST_CASE_TOTAL };
    }
    const all = allMatches(store, args.search, args.mode);
    const positions = args.ids.map((id) => {
      const at = all.indexOf(id);
      return at === -1 ? null : at;
    });
    return { positions, total: all.length };
  },
});

export const browserScenario: Scenario = (store) => ({
  ...browserPaging(store),
  searchCards: ({ text }) => {
    checkSearch(text);
    const live = bySuspended(store, text);
    if (live) return live;
    const cids = idList(text, "cid");
    if (cids) return store.cards.filter((c) => cids.includes(c.id)).map((c) => c.id);
    const nids = idList(text, "nid");
    if (nids) return store.cards.filter((c) => nids.includes(c.noteId)).map((c) => c.id);
    const q = text.toLowerCase();
    return store.cards
      .filter((c) =>
        (
          store.notes
            .find((n) => n.id === c.noteId)
            ?.fields.join(" ")
            .toLowerCase() ?? ""
        ).includes(q),
      )
      .map((c) => c.id);
  },
  searchNotes: ({ text }) => {
    checkSearch(text);
    const cids = idList(text, "cid");
    if (cids) {
      const nids = new Set(store.cards.filter((c) => cids.includes(c.id)).map((c) => c.noteId));
      return [...nids];
    }
    const nids = idList(text, "nid");
    if (nids) return store.notes.filter((n) => nids.includes(n.id)).map((n) => n.id);
    const q = text.toLowerCase();
    return store.notes.filter((n) => n.fields.join(" ").toLowerCase().includes(q)).map((n) => n.id);
  },
  searchBuild: ({ terms, joiner }) => {
    const parts = terms.map(termText).filter((s) => s.trim() !== "");
    const wrap = (s: string) => (parts.length > 1 && /\s/.test(s) ? `(${s})` : s);
    return parts.map(wrap).join(joiner === "or" ? " OR " : " ");
  },
});
