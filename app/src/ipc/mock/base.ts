/**
 * The base mock backend: a complete `MockCommandHandlers` (the type system enforces that every
 * command exists) over an in-memory store seeded from `fixtures.ts`. Master-owned (P00.08).
 *
 * Feature owners refine behaviour in `scenarios/<feature>.ts`, which are merged on top.
 * Mocks may simplify, but they must return the real contract shapes (`docs/contracts/ipc.md`).
 */
import type {
  AppError,
  CellValue,
  AppErrorKind,
  Card,
  Deck,
  DeckConfig,
  DeckTreeNode,
  DeckTreeNodeWithCounts,
  DiffToken,
  GraphsData,
  InsightsNode,
  MockCommandHandlers,
  NameProblem,
  Note,
  Notetype,
  NotetypeDraftCheck,
  Op,
  OpChanges,
  OpOutput,
  Preferences,
  QueuedCard,
  RenderedCard,
  Value,
  TypedAnswer,
} from "../bindings";
import { SPECIAL_FIELDS as TEMPLATE_KEYWORDS } from "../bindings";
import { APP_NAME } from "../../config/brand";
import {
  type Dataset,
  type DatasetName,
  NOW_SECS,
  TODAY,
  buildDataset,
  defaultDeckConfigInner,
  seededRandom,
  statesFor,
} from "./fixtures";
import { putEditsOnStored } from "./note-base";

export interface MockStore extends Dataset {
  currentDeckId: number;
  deckConfigs: DeckConfig[];
  config: Map<string, Value>;
  bools: Map<string, boolean>;
  nextId: number;
  undo: Op[];
  redo: Op[];
  /** Links the shell queued before the UI asked (tests push here; later ones: emit `deep_link`). */
  deepLinks: string[];
  /** What each stacked op changed, by its depth on the undo stack (1 = the oldest). */
  undoEntries: Map<number, UndoEntry>;
}

/** The store data an undo puts back (the ops run through `undoing`). */
type UndoData = Pick<MockStore, "decks" | "cards" | "notes" | "tags" | "config" | "currentDeckId">;

interface UndoEntry {
  changes: OpChanges;
  /** Core's entry number: new for every push, a redo's too, and never used again. */
  step: number;
  /** The data to swap in on undo, then on redo; absent when the op only records its name. */
  data?: UndoData;
}

let lastUndoStep = 0;

const undoData = ({ decks, cards, notes, tags, config, currentDeckId }: MockStore): UndoData => ({
  decks,
  cards,
  notes,
  tags,
  config,
  currentDeckId,
});

export function createStore(dataset: DatasetName): MockStore {
  return {
    ...buildDataset(dataset),
    currentDeckId: 1,
    deckConfigs: [
      { id: 1, name: "Default", mtime: NOW_SECS, usn: 0, inner: defaultDeckConfigInner() },
    ],
    config: new Map(),
    bools: new Map([["fsrs", true]]),
    nextId: 1_800_000_000_000,
    undo: [],
    redo: [],
    deepLinks: [],
    undoEntries: new Map(),
  };
}

/** An `OpChanges` with every flag off (a no-op, e.g. a clean Check Media). */
export const NO_CHANGES: OpChanges = {
  cards: false,
  notes: false,
  decks: false,
  tags: false,
  notetypes: false,
  config: false,
  deckConfig: false,
  studyQueues: false,
  browserTable: false,
  noteText: false,
  mtime: false,
};

/** Builds an `OpChanges` with the given flags set (plus `mtime`). */
export function changes(...keys: (keyof OpChanges)[]): OpChanges {
  const out: OpChanges = { ...NO_CHANGES, mtime: true };
  for (const key of keys) out[key] = true;
  return out;
}

/** Records an undoable op in the store and wraps its output. */
export function op<T>(
  store: MockStore,
  which: Op,
  output: T,
  ...keys: (keyof OpChanges)[]
): OpOutput<T> {
  const changed = changes(...keys);
  store.undo.push(which);
  store.redo = [];
  const step = ++lastUndoStep;
  store.undoEntries.set(store.undo.length, { changes: changed, step });
  return { output, changes: changed, op: which, undoStep: step };
}

/** An op that changed nothing: like core's `transact`, no undo entry and Redo stays. */
export function unchanged<T>(which: Op, output: T): OpOutput<T> {
  return { output, changes: { ...NO_CHANGES }, op: which, undoStep: null };
}

/** Runs an op whose Undo and Redo really put the data back, as core's row images do. */
export function undoing<T>(store: MockStore, run: () => OpOutput<T>): OpOutput<T> {
  const before = structuredClone(undoData(store));
  const depth = store.undo.length;
  const out = run();
  const entry = store.undoEntries.get(store.undo.length);
  if (store.undo.length > depth && entry) entry.data = before;
  return out;
}

/** Undoes or redoes the entry at `depth`; reports what it changed (core's `replay`). */
function replay(store: MockStore, depth: number, which: Op): OpOutput<null> {
  const entry = store.undoEntries.get(depth);
  if (entry?.data) {
    const now = undoData(store);
    Object.assign(store, entry.data);
    entry.data = now;
  }
  const changed = entry?.changes ?? NO_CHANGES;
  return {
    output: null,
    changes: {
      ...changed,
      studyQueues: changed.studyQueues || (changed.cards && which !== "setFlag"),
      mtime: true,
    },
    op: which,
    undoStep: null,
  };
}

/** Core's refusals of an undo or redo: a `Conflict` with its reason, and nothing changed. */
function refuse(message: string, reason: string): never {
  const error: AppError = { kind: "Conflict", message, details: { reason } };
  // eslint-disable-next-line @typescript-eslint/only-throw-error
  throw error;
}

/** Makes a command fail with an `AppError` (resolves to `{ status: "error", error }`). */
export function fail(kind: AppErrorKind, message: string, details?: Value): never {
  const error: AppError = { kind, message, ...(details !== undefined && { details }) };
  // tauri-specta treats non-Error rejections as typed command errors.
  // eslint-disable-next-line @typescript-eslint/only-throw-error
  throw error;
}

function deckLeaf(name: string): string {
  return name.split("::").at(-1) ?? name;
}

function requireDeck(store: MockStore, id: number): Deck {
  return store.decks.find((d) => d.id === id) ?? fail("NotFound", `deck ${String(id)} not found`);
}

/** Core's layout guard (NOTE-UPDATE- and NOTE-ADD-LAYOUT-GUARD): a stale field layout is refused. */
function requireLayout(store: MockStore, note: Note, fieldNames: string[]): void {
  const nt = store.notetypes.find((n) => n.id === note.notetypeId);
  if (nt && JSON.stringify(nt.fields.map((f) => f.name)) !== JSON.stringify(fieldNames))
    fail("Conflict", "the note type's fields changed after this note was opened");
}

function dueCards(store: MockStore, deckIds: number[]): Card[] {
  return store.cards.filter(
    (c) =>
      deckIds.includes(c.deckId) && (c.queue === "new" || (c.queue === "review" && c.due <= TODAY)),
  );
}

function childIds(store: MockStore, id: number): number[] {
  const deck = store.decks.find((d) => d.id === id);
  if (!deck) return [];
  return store.decks
    .filter((d) => d.name === deck.name || d.name.startsWith(`${deck.name}::`))
    .map((d) => d.id);
}

function treeWithCounts(store: MockStore): DeckTreeNodeWithCounts {
  const node = (deck: Deck, level: number): DeckTreeNodeWithCounts => {
    const subtree = childIds(store, deck.id);
    const cards = dueCards(store, subtree);
    const children = store.decks
      .filter(
        (d) =>
          d.name.startsWith(`${deck.name}::`) && !d.name.slice(deck.name.length + 2).includes("::"),
      )
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((d) => node(d, level + 1));
    const newCount = Math.min(cards.filter((c) => c.queue === "new").length, 20);
    const reviewCount = cards.filter((c) => c.queue === "review").length;
    return {
      deckId: deck.id,
      name: deckLeaf(deck.name),
      level,
      collapsed: deck.common.studyCollapsed,
      filtered: "filtered" in deck.kind,
      newCount,
      learnCount: 0,
      reviewCount,
      estimatedSecs: newCount + reviewCount > 0 ? newCount * 20 + reviewCount * 8 : null,
      // Every card of the deck and its subdecks, in any queue (the binding's meaning): not only
      // the due ones, or a deck with nothing due would look empty.
      totalCards: store.cards.filter((c) => subtree.includes(c.deckId)).length,
      children,
    };
  };
  const top = store.decks
    .filter((d) => !d.name.includes("::"))
    .sort((a, b) => a.name.localeCompare(b.name));
  const children = top.map((d) => node(d, 1));
  const sum = (k: "newCount" | "learnCount" | "reviewCount") =>
    children.reduce((n, c) => n + c[k], 0);
  return {
    deckId: 0,
    name: "",
    level: 0,
    collapsed: false,
    filtered: false,
    newCount: sum("newCount"),
    learnCount: sum("learnCount"),
    reviewCount: sum("reviewCount"),
    estimatedSecs: children.some((c) => c.estimatedSecs !== null)
      ? children.reduce((n, c) => n + (c.estimatedSecs ?? 0), 0)
      : null,
    totalCards: children.reduce((n, c) => n + c.totalCards, 0),
    children,
  };
}

function plainTree(node: DeckTreeNodeWithCounts): DeckTreeNode {
  return {
    deckId: node.deckId,
    name: node.name,
    level: node.level,
    collapsed: node.collapsed,
    filtered: node.filtered,
    children: node.children.map(plainTree),
  };
}

function renderNote(store: MockStore, note: Note, templateIdx: number): RenderedCard {
  const notetype = store.notetypes.find((n) => n.id === note.notetypeId);
  const front = note.fields[0] ?? "";
  const back = note.fields[1] ?? "";
  return {
    questionHtml: `<div class="front">${front}</div>`,
    answerHtml: `<div class="front">${front}</div><hr id="answer"><div class="back">${back}</div>`,
    css: notetype?.config.css ?? "",
    questionAvTags: [],
    answerAvTags: [],
    notetypeKind: notetype?.config.kind ?? "normal",
    ord: templateIdx,
    templateName: notetype?.templates[templateIdx]?.name ?? "Card 1",
    latexMissing: false,
  };
}

/** The answer-side type-in placeholder core writes (`template/card.rs`). */
const TYPE_PLACEHOLDER =
  /<code id="typeans" data-expected="([^"]*)"[^>]*? data-font="([^"]*)" data-size="(\d+)"><\/code>/g;

/**
 * Same HTML shape as core's `render_typed_answer`, but whole-text only: a wrong answer is one red
 * and one grey run (core diffs letter by letter, and handles `nc`/`ci` and field HTML).
 */
function typedAnswer(answerHtml: string, typed: string): TypedAnswer {
  const box = [...answerHtml.matchAll(TYPE_PLACEHOLDER)][0];
  if (!box) return { html: answerHtml, tokens: [] };
  const [, expectedHtml = "", font, size] = box;
  const decoder = document.createElement("textarea");
  decoder.innerHTML = expectedHtml;
  const expected = decoder.value;
  decoder.textContent = typed;
  const typedHtml = decoder.innerHTML;
  const tokens: DiffToken[] =
    typed === expected
      ? [{ good: expected }]
      : typed === ""
        ? [{ missed: expected }]
        : [{ bad: typed }, { missed: expected }];
  const inner =
    typed === expected
      ? `<span class=typeGood>${expectedHtml}</span>`
      : typed === ""
        ? expectedHtml
        : `<span class=typeBad>${typedHtml}</span><br><span id=typearrow>&darr;</span><br><span class=typeMissed>${expectedHtml}</span>`;
  const rule = "<hr id=answer>";
  const html = answerHtml.replaceAll(rule, "");
  const block = `${html === answerHtml ? "" : rule}\n<div style="font-family: '${font}'; font-size: ${size}px"><code id=typeans>${inner}</code></div>`;
  return { html: html.replace(TYPE_PLACEHOLDER, () => block), tokens };
}

/** `answerable`: only the head of the main queue (CCR-STUDY-ANSWERABLE); the base has no learning. */
function queued(card: Card, answerable: boolean): QueuedCard {
  const states = statesFor(card);
  const days = (s: typeof states.good) =>
    "normal" in s && "review" in s.normal ? s.normal.review.scheduledDays * 86_400 : 600;
  return {
    card,
    kind: card.queue === "new" ? "new" : "review",
    states,
    buttonIntervalsSecs: [
      60,
      card.queue === "new" ? 330 : days(states.hard),
      days(states.good),
      days(states.easy),
    ],
    answerable,
  };
}

/** An empty Insights node for a deck (the mock has no review history to roll up). */
function insightsNode(deck: Deck): InsightsNode {
  const parts = deck.name.split("::");
  return {
    deckId: deck.id,
    name: parts[parts.length - 1] ?? deck.name,
    fullName: deck.name,
    parentId: null,
    depth: parts.length - 1,
    cardCount: 0,
    retention: {
      current: null,
      previous: null,
      deltaPp: null,
      target: null,
      targetIsMixed: false,
      reviewsCurrent: 0,
      reviewsPrevious: 0,
    },
    mastery: null,
    dueToday: 0,
    overdue: 0,
    forecast7: 0,
    estMinutesToday: null,
    avgSecs: null,
    timeTodayMs: 0,
    timeTotalMs: 0,
    activeDays: 0,
    activeDaysPrevious: 0,
  };
}

function graphs(store: MockStore, days: number): GraphsData {
  const rand = seededRandom(7);
  const span = days === 0 ? 365 : days;
  const byDay = new Map<number, number>();
  for (const r of store.revlog) {
    const day = Math.floor(r.id / 1000 / 86_400) - Math.floor(NOW_SECS / 86_400);
    if (day > -span) byDay.set(day, (byDay.get(day) ?? 0) + 1);
  }
  const reviews = [...byDay.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([day, count]) => ({
      day,
      learn: Math.round(count * 0.15),
      relearn: Math.round(count * 0.05),
      young: Math.round(count * 0.5),
      mature: count - Math.round(count * 0.15) - Math.round(count * 0.05) - Math.round(count * 0.5),
      filtered: 0,
      learnMillis: count * 900,
      relearnMillis: count * 300,
      youngMillis: count * 3000,
      matureMillis: count * 2000,
      filteredMillis: 0,
    }));
  const bucket = (n: number, scale: number) =>
    Array.from({ length: n }, (_, i) => ({ start: i * scale, count: Math.floor(rand() * 40) }));
  const row = () => ({
    young: { passed: 80 + Math.floor(rand() * 20), failed: Math.floor(rand() * 15) },
    mature: { passed: 120 + Math.floor(rand() * 40), failed: Math.floor(rand() * 10) },
  });
  return {
    today: {
      answerCount: byDay.get(0) ?? 0,
      answerMillis: (byDay.get(0) ?? 0) * 6000,
      correctCount: Math.round((byDay.get(0) ?? 0) * 0.88),
      matureCorrect: 10,
      matureCount: 12,
      learnCount: 3,
      reviewCount: byDay.get(0) ?? 0,
      relearnCount: 1,
      earlyReviewCount: 0,
    },
    futureDue: Array.from({ length: 30 }, (_, day) => ({ day, count: Math.floor(rand() * 25) })),
    futureDueHasBacklog: false,
    reviews,
    cardCounts: {
      new: store.cards.filter((c) => c.ctype === "new").length,
      learn: 0,
      relearn: 0,
      young: store.cards.filter((c) => c.ctype === "review" && c.interval < 21).length,
      mature: store.cards.filter((c) => c.ctype === "review" && c.interval >= 21).length,
      suspended: store.cards.filter((c) => c.queue === "suspended").length,
      buried: 0,
    },
    intervals: bucket(20, 5),
    eases: [],
    difficulty: bucket(10, 10),
    stability: bucket(20, 10),
    retrievability: bucket(10, 10),
    hours: Array.from({ length: 24 }, (_, hour) => {
      const total = Math.floor(rand() * 60);
      return { hour, total, correct: Math.round(total * 0.87) };
    }),
    buttons: { learning: [12, 3, 40, 5], young: [20, 15, 210, 30], mature: [8, 10, 340, 25] },
    added: Array.from({ length: 30 }, (_, i) => ({ day: -i, count: Math.floor(rand() * 8) })),
    trueRetention: {
      today: row(),
      yesterday: row(),
      week: row(),
      month: row(),
      year: row(),
      allTime: row(),
    },
    fsrs: store.bools.get("fsrs") ?? true,
    rolloverHour: 4,
    todayDate: "2026-11-18", // NOW_SECS (fixtures.ts)
  };
}

/** `now` with the fields of `edited` that differ from `base` (the core's `apply_edits!`). */
function withEdits<T extends object>(edited: T, base: T, now: T): T {
  const next = { ...now };
  for (const key of Object.keys(edited) as (keyof T)[]) {
    if (JSON.stringify(edited[key]) !== JSON.stringify(base[key])) next[key] = edited[key];
  }
  return next;
}

const presetOf = (deck: Deck) => ("normal" in deck.kind ? deck.kind.normal.configId : 1);

const onPreset = (deck: Deck, configId: number): Deck =>
  "normal" in deck.kind ? { ...deck, kind: { normal: { ...deck.kind.normal, configId } } } : deck;

/** As in the core: only what the screen changed is written, never the day's counts. */
function storeDeck(store: MockStore, deck: Deck, base: Deck) {
  const now = requireDeck(store, deck.id);
  const kind =
    "normal" in deck.kind && "normal" in base.kind && "normal" in now.kind
      ? { normal: withEdits(deck.kind.normal, base.kind.normal, now.kind.normal) }
      : deck.kind;
  const name = deck.name === base.name ? now.name : deck.name;
  store.decks = store.decks.map((d) => (d.id === deck.id ? { ...now, name, kind } : d));
}

/** As in the core: only what the screen changed is written. */
function storePreset(store: MockStore, config: DeckConfig, base: DeckConfig) {
  store.deckConfigs = store.deckConfigs.map((c) =>
    c.id === config.id
      ? {
          ...c,
          name: config.name === base.name ? c.name : config.name,
          inner: withEdits(config.inner, base.inner, c.inner),
        }
      : c,
  );
}

/** Where the mock keeps what Settings saved (the real core stores each field in the collection). */
const SAVED_PREFERENCES = "mock:preferences";

function preferences(store: MockStore): Preferences {
  const saved = store.config.get(SAVED_PREFERENCES) as Partial<Preferences> | undefined;
  return {
    rollover: 4,
    learnAheadMins: 20,
    timeLimitMins: 0,
    addToCurrentDeck: true,
    newCardsIgnoreReviewLimit: false,
    applyAllParentLimits: false,
    loadBalancer: false,
    backups: { daily: 12, weekly: 10, monthly: 9, minimumIntervalMins: 30 },
    ...saved,
    fsrs: store.bools.get("fsrs") ?? true,
  };
}

/** Every command, implemented over `store`. */
/** Base Browser search: note text contains `search` (deck filters ignored), in store order. */
function browserMatches(store: MockStore, search: string, mode: "cards" | "notes"): number[] {
  const q = search
    .toLowerCase()
    .replace(/deck:\S+/g, "")
    .trim();
  const notes = store.notes.filter((n) => n.fields.join(" ").toLowerCase().includes(q));
  return mode === "notes"
    ? notes.map((n) => n.id)
    : store.cards.filter((c) => notes.some((n) => n.id === c.noteId)).map((c) => c.id);
}

/**
 * Test fixture: a small port of core's `check_notetype_draft` (SCHEMA-CHECK-CORE) so the note
 * types manager works on the mock. Core is the source of truth; scenarios may override this.
 */
const SPECIAL_FIELDS = new Set<string>(TEMPLATE_KEYWORDS);

function nameProblems(names: readonly string[], fields: boolean): (NameProblem | null)[] {
  const keys = names.map((n) => n.normalize("NFC").trim());
  return keys.map((key, i) => {
    if (!key) return "empty";
    if (fields && (/[:{}"]/.test(key) || /^[#/^]/.test(key))) return "characters";
    if (fields && SPECIAL_FIELDS.has(key)) return "reserved";
    const lower = key.toLowerCase();
    return keys.some((o, j) => j !== i && o.toLowerCase() === lower) ? "duplicate" : null;
  });
}

function checkDraft(original: Notetype, draft: Notetype): NotetypeDraftCheck {
  const moved = (xs: readonly { ord: number | null }[], len: number) =>
    xs.length !== len || xs.some((x, i) => x.ord !== i);
  const cloze = original.config.kind === "cloze";
  const fieldsMoved = moved(draft.fields, original.fields.length);
  // A different sort field after save's clamp is a schema change too (core check.rs
  // `sort_field_changed`, `saved_sort_idx`; SORTFIELD-CONFIRM-TEST).
  const savedSort = Math.min(draft.config.sortFieldIdx, Math.max(0, draft.fields.length - 1));
  return {
    schemaChange:
      fieldsMoved ||
      (!cloze && moved(draft.templates, original.templates.length)) ||
      savedSort !== original.config.sortFieldIdx,
    fields: nameProblems(
      draft.fields.map((f) => f.name),
      true,
    ),
    templates: nameProblems(
      draft.templates.map((t) => t.name),
      false,
    ),
    // The template lint is core-only (NOTETYPE-LINT-CORE): no copy here; tests pass issues
    // through overrides.
    templateIssues: draft.templates.map(() => ({ front: [], back: [] })),
  };
}

/** Test fixture: core's `default_map` (notetype/schema.rs), same names first, then in order. */
function defaultMap(from: readonly { name: string }[], to: readonly { name: string }[]) {
  const map = to.map((t) => from.findIndex((f) => f.name === t.name));
  const unused = from.map((_, i) => i).filter((i) => !map.includes(i));
  return map.map((i) => (i >= 0 ? i : (unused.shift() ?? null)));
}

export function baseHandlers(store: MockStore): MockCommandHandlers {
  const findNote = (id: number) => store.notes.find((n) => n.id === id) ?? null;
  const findCard = (id: number) =>
    store.cards.find((c) => c.id === id) ?? fail("NotFound", `card ${String(id)} not found`);
  const newId = () => ++store.nextId;
  // Issued job ids start at 2^20, as in the registry, so a literal id in a test stands out.
  let nextJobId = 1 << 20;

  return {
    appInfo: () => ({ name: APP_NAME, version: "1.0.0", coreVersion: "1.0.0", platform: "mock" }),
    // Deep links (platform, P09.06): taking the queue empties it, as in the shell.
    appTakeDeepLinks: () => store.deepLinks.splice(0),
    // The native Undo/Redo menu labels (platform): the browser has no menu bar.
    menuSetUndoLabels: () => null,
    // Plugins (platform, CCR-26): the browser mock has no plugin store or file dialog, so no
    // plugins are installed and package operations fail like a missing package would.
    pluginsList: () => [],
    pluginsInspect: () => fail("NotFound", "plugin packages are not available in the mock"),
    pluginsInstall: () => fail("NotFound", "plugin packages are not available in the mock"),
    pluginsApprove: ({ id }) => fail("NotFound", `plugin ${id} not found`),
    pluginsSetEnabled: ({ id }) => fail("NotFound", `plugin ${id} not found`),
    pluginsUninstall: ({ id }) => fail("NotFound", `plugin ${id} not found`),
    appLegal: () => ({
      licenseSpdx: "AGPL-3.0-or-later",
      sourceOffer: `${APP_NAME} is free software under the GNU Affero General Public License v3.0 or later.`,
      sourceUrl: "https://example.invalid/source",
      copyright: `Copyright © 2026 The ${APP_NAME} contributors`,
      compatibilityNote: "Imports and exports Anki .apkg and .colpkg files.",
      credits: [
        {
          name: "FSRS",
          detail: "Scheduling algorithm",
          license: "MIT",
          url: "https://github.com/open-spaced-repetition",
        },
      ],
      thirdPartyNotices: "# Third-party notices",
    }),

    // Profiles & jobs (platform)
    profilesList: () => [{ name: "User 1", lastOpened: NOW_SECS }],
    profilesCurrent: () => "User 1",
    profilesHealth: () => ({ openProblem: null, switchProblem: null, backupTrouble: null }),
    profilesOpen: () => null,
    profilesCreate: () => null,
    profilesRename: () => null,
    profilesRemove: () => null,
    jobsNewId: () => nextJobId++,
    jobsCancel: () => null,
    // Windows (platform, P09.05): the browser has one page, so opening a window is a no-op.
    windowsOpen: () => null,
    // No native window to hide: a close sync in the browser keeps its overlay (SYNC-CLOSE-BG-b).
    windowsCloseSyncBackground: () => false,
    windowsCancelQuit: () => null,
    windowsTarget: () => null,
    windowsUserGesture: () => null,

    // Undo
    collectionUndo: ({ refuseOp, onlyStep }) => {
      const top = store.undo.at(-1);
      if (top !== undefined && top === refuseOp) refuse("undo refused for this op", "refusedOp");
      const step = top === undefined ? undefined : store.undoEntries.get(store.undo.length)?.step;
      if (onlyStep !== null && onlyStep !== step) refuse("a newer change was made", "notLatest");
      const last = store.undo.pop() ?? fail("InvalidInput", "nothing to undo");
      store.redo.push(last);
      return replay(store, store.undo.length + 1, last);
    },
    collectionRedo: ({ refuseOp }) => {
      const top = store.redo.at(-1);
      if (top !== undefined && top === refuseOp) refuse("undo refused for this op", "refusedOp");
      const last = store.redo.pop() ?? fail("InvalidInput", "nothing to redo");
      store.undo.push(last);
      const entry = store.undoEntries.get(store.undo.length);
      if (entry) entry.step = ++lastUndoStep;
      return { ...replay(store, store.undo.length, last), undoStep: entry?.step ?? null };
    },
    collectionUndoStatus: () => ({
      undo: store.undo.at(-1) ?? null,
      redo: store.redo.at(-1) ?? null,
    }),

    // Decks & presets
    decksGet: ({ id }) => store.decks.find((d) => d.id === id) ?? null,
    decksGetAll: () => store.decks,
    decksTree: () => plainTree(treeWithCounts(store)),
    decksAdd: ({ name }) => {
      const trimmed = name.trim() || fail("InvalidInput", "deck name is empty");
      const id = newId();
      const template = requireDeck(store, 1);
      store.decks.push({ ...structuredClone(template), id, name: trimmed });
      return op(store, "addDeck", id, "decks", "studyQueues");
    },
    decksUpdate: ({ deck, base }) => {
      storeDeck(store, deck, base);
      return op(store, "updateDeck", null, "decks", "studyQueues");
    },
    decksRename: ({ id, newName }) => {
      const deck = requireDeck(store, id);
      const old = deck.name;
      for (const d of store.decks) {
        if (d.name === old || d.name.startsWith(`${old}::`))
          d.name = newName + d.name.slice(old.length);
      }
      return op(store, "renameDeck", null, "decks");
    },
    decksReparent: ({ ids }) => op(store, "reparentDecks", ids.length, "decks"),
    decksRemove: ({ ids }) => {
      const removed = ids.flatMap((id) => childIds(store, id)).filter((id) => id !== 1);
      store.decks = store.decks.filter((d) => !removed.includes(d.id));
      const before = store.cards.length;
      store.cards = store.cards.filter((c) => !removed.includes(c.deckId));
      return op(
        store,
        "removeDecks",
        before - store.cards.length,
        "decks",
        "cards",
        "studyQueues",
        "browserTable",
      );
    },
    decksSetCurrent: ({ id }) => {
      requireDeck(store, id);
      store.currentDeckId = id;
      return op(store, "setCurrentDeck", null, "config", "studyQueues");
    },
    decksSetCollapsed: ({ id, collapsed, browser }) => {
      const deck = requireDeck(store, id);
      if (browser) deck.common.browserCollapsed = collapsed;
      else deck.common.studyCollapsed = collapsed;
      return op(store, "updateDeck", null, "decks");
    },
    decksConfigAll: () =>
      store.deckConfigs.map((config) => ({
        config,
        useCount: store.decks.filter(
          (d) => "normal" in d.kind && d.kind.normal.configId === config.id,
        ).length,
      })),
    decksConfigForDeck: ({ deckId }) => {
      const deck = requireDeck(store, deckId);
      const id = "normal" in deck.kind ? deck.kind.normal.configId : 1;
      return store.deckConfigs.find((c) => c.id === id) ?? fail("NotFound", "preset not found");
    },
    decksConfigAdd: ({ name }) => {
      const id = newId();
      store.deckConfigs.push({
        id,
        name,
        mtime: NOW_SECS,
        usn: -1,
        inner: defaultDeckConfigInner(),
      });
      return op(store, "addDeckConfig", id, "deckConfig");
    },
    decksConfigUpdate: ({ config, base }) => {
      storePreset(store, config, base);
      return op(store, "updateDeckConfig", null, "deckConfig", "studyQueues");
    },
    decksSaveOptions: ({ save: { removed, presets, deck, base, subdecks } }) => {
      // Checked before anything is written: a save that fails leaves no trace.
      if (removed.includes(1)) fail("InvalidInput", "the Default preset cannot be removed");
      const has = (id: number) =>
        store.deckConfigs.some((c) => c.id === id) && !removed.includes(id);
      for (const p of presets)
        if (p.base && !has(p.config.id)) fail("NotFound", "preset not found");
      const [chosen, was] = [presetOf(deck), presetOf(base)];
      const isNew = presets.some((p) => p.base === null && p.config.id === chosen);
      if ((subdecks || chosen !== was) && !isNew && !has(chosen))
        fail("NotFound", "preset not found");
      // As in the core: an unchanged deck is left alone, also one that is gone.
      const deckToo = subdecks || JSON.stringify(deck) !== JSON.stringify(base);
      if (deckToo) requireDeck(store, deck.id);

      store.deckConfigs = store.deckConfigs.filter((c) => !removed.includes(c.id));
      store.decks = store.decks.map((d) => (removed.includes(presetOf(d)) ? onPreset(d, 1) : d));
      let edited = deck;
      for (const p of presets) {
        if (p.base) storePreset(store, p.config, p.base);
        else {
          const id = newId();
          store.deckConfigs.push({ ...p.config, id, mtime: NOW_SECS, usn: -1 });
          if (p.config.id === chosen) edited = onPreset(deck, id);
        }
      }
      if (deckToo) storeDeck(store, edited, base);
      if (subdecks) {
        // The preset on screen, also when the deck was linked to another one meanwhile.
        const { name } = requireDeck(store, deck.id);
        store.decks = store.decks.map((d) =>
          d.id === deck.id || d.name.startsWith(`${name}::`) ? onPreset(d, presetOf(edited)) : d,
        );
      }
      return op(store, "updateDeckConfig", null, "deckConfig", "decks", "studyQueues");
    },
    decksConfigRemove: ({ id }) => {
      if (id === 1) fail("InvalidInput", "the Default preset cannot be removed");
      store.deckConfigs = store.deckConfigs.filter((c) => c.id !== id);
      return op(store, "removeDeckConfig", null, "deckConfig", "decks", "studyQueues");
    },

    // Config
    configGetPreferences: () => preferences(store),
    configSetPreferences: ({ prefs: edited, base }) => {
      const now = preferences(store);
      const prefs = {
        ...withEdits(edited, base, now),
        backups: withEdits(edited.backups, base.backups, now.backups),
      };
      store.bools.set("fsrs", prefs.fsrs);
      // Every field is kept, as in the core: a saved setting reads back the same.
      store.config.set(SAVED_PREFERENCES, prefs);
      return op(store, "updateConfig", null, "config", "studyQueues");
    },
    configGetBool: ({ key }) => store.bools.get(key) ?? false,
    configSetBool: ({ key, value }) => {
      store.bools.set(key, value);
      return op(store, "updateConfig", null, "config");
    },
    configGetJson: ({ key }) => store.config.get(key) ?? null,
    configSetJson: ({ key, value, undoable }) => {
      if (JSON.stringify(store.config.get(key)) === JSON.stringify(value))
        return unchanged("updateConfig", null);
      if (!undoable) {
        store.config.set(key, value);
        // Core's entries hold only the rows their op wrote; these hold the whole config.
        for (const entry of store.undoEntries.values()) entry.data?.config.set(key, value);
        return { ...unchanged("updateConfig", null), changes: changes("config") };
      }
      return undoing(store, () => {
        store.config.set(key, value);
        return op(store, "updateConfig", null, "config");
      });
    },

    // Tags
    tagsAll: () => store.tags.map((name) => ({ name, usn: -1, collapsed: false })),
    tagsTree: () =>
      store.tags.map((name) => ({ name, fullName: name, collapsed: false, children: [] })),
    tagsRename: () => op(store, "renameTag", 0, "tags", "notes", "browserTable"),
    tagsReparent: () => op(store, "reparentTags", 0, "tags", "notes", "browserTable"),
    tagsRemove: ({ tags }) => {
      store.tags = store.tags.filter((t) => !tags.includes(t));
      return op(store, "removeTags", tags.length, "tags", "notes", "browserTable");
    },
    tagsClearUnused: () => op(store, "clearUnusedTags", 0, "tags"),
    tagsSetCollapsed: () => op(store, "setTagCollapsed", null, "tags"),

    // Media & maintenance
    mediaAddFile: ({ desiredName }) => desiredName,
    // A browser has no native file drops (DROP-MEDIA), so nothing is ever waiting.
    editorAddDroppedMedia: ({ indexes }) => indexes.map(() => ({ kind: "failed" })),
    // The carrier ledger knows nothing here; the editor scenario keeps one (SEC-UNSAFE-ATTR-b1).
    editorCarriersRemember: () => null,
    editorCarriersKnown: ({ carriers }) => carriers.map(() => false),
    // Nothing renamed, so like a clean core check: no changes, undo untouched
    // (MEDIA-CHECK-OPCHANGES; a rewriting check would report `skipUndo` and clear undo).
    mediaCheck: () => ({
      output: {
        missing: [],
        unused: ["old-diagram.png"],
        renamed: [],
        missingMediaNotes: [],
        trashCount: 0,
      },
      changes: { ...NO_CHANGES },
      op: "checkMedia",
      undoStep: null,
    }),
    mediaTrashUnused: ({ names }) => op(store, "checkMedia", names.length),
    mediaRestoreTrash: () => 0,
    mediaEmptyTrash: () => 0,
    mediaTagMissing: () => op(store, "checkMedia", 0, "notes", "tags"),
    maintenanceCheckDatabase: () =>
      op(
        store,
        "checkDatabase",
        { problems: [], integrityOk: true, rawCopyPath: null, noCopyCause: null },
        "cards",
        "notes",
      ),
    maintenanceEmptyCardsReport: () => [],
    maintenanceRemoveEmptyCards: ({ cardIds }) =>
      op(store, "emptyCards", cardIds.length, "cards", "browserTable"),

    // Notes & note types
    notesNew: ({ notetypeId }) => {
      const nt =
        store.notetypes.find((n) => n.id === notetypeId) ?? fail("NotFound", "note type not found");
      return {
        id: 0,
        guid: "",
        notetypeId,
        mtime: 0,
        usn: -1,
        tags: [],
        fields: nt.fields.map(() => ""),
        sortField: null,
        checksum: null,
      };
    },
    // The page can't tell the mock of another profile, so the mock keeps no draft.
    notesDraftLoad: () => ({ opening: 1, draft: null }),
    notesDraftSave: () => null,
    notesDraftClear: () => null,
    // Core's rule (ADD-DEFAULTS-CORE, notes/adding.rs) on the mock data.
    notesDefaultsForAdding: ({ homeDeckId }) => {
      const deck = (id: unknown) => store.decks.find((d) => d.id === id);
      const nt = (id: unknown) => store.notetypes.find((n) => n.id === id)?.id;
      const current = deck(store.currentDeckId);
      const deckForAdding =
        current && !("filtered" in current.kind) ? current.id : (deck(homeDeckId)?.id ?? 1);
      const notetypeForAdding = () =>
        nt(store.config.get("curModel")) ??
        [...store.notetypes].sort((a, b) => a.name.localeCompare(b.name))[0]?.id ??
        fail("InvalidInput", "collection has no notetypes");
      if (store.bools.get("addToCur") ?? true) {
        const notetypeId =
          nt(store.config.get(`_deck_${deckForAdding}_lastNotetype`)) ?? notetypeForAdding();
        return { deckId: deckForAdding, notetypeId };
      }
      const notetypeId = notetypeForAdding();
      const last = deck(store.config.get(`_nt_${notetypeId}_lastDeck`));
      const deckId = last && !("filtered" in last.kind) ? last.id : deckForAdding;
      return { deckId, notetypeId };
    },
    notesDefaultDeckForNotetype: ({ notetypeId }) => {
      const last = store.decks.find((d) => d.id === store.config.get(`_nt_${notetypeId}_lastDeck`));
      return last && !("filtered" in last.kind) ? last.id : null;
    },
    notesGet: ({ id }) => findNote(id),
    notesCardIds: ({ id }) => store.cards.filter((c) => c.noteId === id).map((c) => c.id),
    notesAdd: ({ note, deckId, fieldNames }) => {
      requireLayout(store, note, fieldNames);
      return undoing(store, () => {
        const id = newId();
        store.notes.push({ ...note, id, mtime: NOW_SECS });
        store.cards.push({
          ...(store.cards[0] ?? fail("Internal", "no template card")),
          id: newId(),
          noteId: id,
          deckId,
          ctype: "new",
          queue: "new",
          due: store.cards.length + 1,
          interval: 0,
          reps: 0,
          lapses: 0,
        });
        return op(store, "addNote", id, "notes", "cards", "studyQueues", "browserTable");
      });
    },
    notesUpdate: ({ note: sent, fieldNames, base }) => {
      requireLayout(store, sent, fieldNames);
      const old = findNote(sent.id);
      const note = old ? putEditsOnStored(old, sent, base) : sent;
      if (
        old &&
        JSON.stringify([old.fields, old.tags]) === JSON.stringify([note.fields, note.tags])
      )
        return unchanged("updateNote", null);
      return undoing(store, () => {
        store.notes = store.notes.map((n) => (n.id === note.id ? note : n));
        return op(store, "updateNote", null, "notes", "noteText", "browserTable");
      });
    },
    notesRemove: ({ ids }) => {
      store.notes = store.notes.filter((n) => !ids.includes(n.id));
      const before = store.cards.length;
      store.cards = store.cards.filter((c) => !ids.includes(c.noteId));
      return op(
        store,
        "removeNotes",
        before - store.cards.length,
        "notes",
        "cards",
        "studyQueues",
        "browserTable",
      );
    },
    notesFieldsCheck: ({ note }) => ((note.fields[0] ?? "").trim() === "" ? "empty" : "normal"),
    notesFindDuplicates: () => [],
    notesAddImageOcclusion: ({ deckId }) =>
      op(store, "imageOcclusion", newId() + deckId * 0, "notes", "cards"),
    notesGetImageOcclusion: () => ({
      image: "heart.png",
      occlusions: [],
      header: "",
      backExtra: "",
      tags: [],
      occludeInactive: true,
    }),
    notesUpdateImageOcclusion: () => op(store, "imageOcclusion", null, "notes", "noteText"),
    notesGenerateLatex: () => ({ generated: 0, toolchainAvailable: false, errors: [] }),
    notetypesGet: ({ id }) => store.notetypes.find((n) => n.id === id) ?? null,
    notetypesNames: () =>
      store.notetypes.map((n) => ({
        id: n.id,
        name: n.name,
        useCount: store.notes.filter((x) => x.notetypeId === n.id).length,
      })),
    notetypesStock: ({ kind }) => {
      const nt =
        store.notetypes[kind === "cloze" ? 2 : kind === "basicAndReversed" ? 1 : 0] ??
        fail("Internal", "no stock type");
      return { ...structuredClone(nt), id: 0 };
    },
    notetypesAdd: ({ notetype }) => {
      const id = newId();
      store.notetypes.push({ ...notetype, id });
      return op(store, "addNotetype", id, "notetypes");
    },
    notetypesUpdate: ({ notetype }) => {
      store.notetypes = store.notetypes.map((n) => (n.id === notetype.id ? notetype : n));
      return op(store, "updateNotetype", null, "notetypes", "noteText", "cards");
    },
    notetypesCardRemovals: () => 0,
    notetypesClone: ({ id, newName }) => {
      const nt =
        store.notetypes.find((n) => n.id === id) ?? fail("NotFound", "note type not found");
      const cloneId = newId();
      store.notetypes.push({ ...structuredClone(nt), id: cloneId, name: newName });
      return op(store, "addNotetype", cloneId, "notetypes");
    },
    notetypesRemove: ({ id }) => {
      store.notetypes = store.notetypes.filter((n) => n.id !== id);
      return op(store, "removeNotetype", null, "notetypes", "notes", "cards", "studyQueues");
    },
    notetypesChange: () => op(store, "changeNotetype", null, "notes", "cards", "notetypes"),
    notetypesChangeDefaults: ({ oldNotetypeId, newNotetypeId }) => {
      const type = (id: number) =>
        store.notetypes.find((n) => n.id === id) ?? fail("NotFound", "note type not found");
      const [from, to] = [type(oldNotetypeId), type(newNotetypeId)];
      const cloze = from.config.kind === "cloze" || to.config.kind === "cloze";
      return {
        currentSchema: 1_700_000_000_000,
        newFields: defaultMap(from.fields, to.fields),
        newTemplates: cloze ? null : defaultMap(from.templates, to.templates),
      };
    },
    notetypesCheckDraft: ({ original, draft }) => checkDraft(original, draft),

    // Rendering
    renderCard: ({ cardId }) => {
      const card = findCard(cardId);
      const note = findNote(card.noteId) ?? fail("NotFound", "note not found");
      return renderNote(store, note, card.templateIdx);
    },
    renderCardSound: () => fail("NotFound", "there is no such sound"),
    renderNotePreview: ({ note, templateIdx }) => renderNote(store, note, templateIdx),
    // CCR-20: live preview with a (possibly unsaved) note type; the mock renders like a note preview.
    notetypesRenderPreview: ({ note, templateIdx }) => renderNote(store, note, templateIdx),
    renderTypedAnswer: ({ answerHtml, typed }) => typedAnswer(answerHtml, typed),

    // Scheduler
    schedulerAnswerCard: ({ answer }) => {
      const card = findCard(answer.cardId);
      // The reference `pop_entry` (rslib queue/mod.rs:164-177; A-ANSWER-NOT-QUEUED): only the
      // head of the queue, the one card `studyQueuedCards` marks answerable, may be answered.
      // Any other card is refused and nothing changes.
      if (dueCards(store, childIds(store, store.currentDeckId))[0]?.id !== card.id)
        return fail("InvalidInput", "not at top of queue");
      card.reps += 1;
      card.queue = "review";
      card.ctype = "review";
      card.due = TODAY + 1;
      return op(store, "answerCard", { leeched: false }, "cards", "studyQueues");
    },
    schedulerStates: ({ cardId }) => statesFor(findCard(cardId)),
    schedulerBuryOrSuspend: ({ cardIds, mode }) => {
      for (const id of cardIds)
        findCard(id).queue =
          mode === "suspend" ? "suspended" : mode === "buryUser" ? "userBuried" : "schedBuried";
      return op(
        store,
        mode === "suspend" ? "suspend" : "bury",
        cardIds.length,
        "cards",
        "studyQueues",
        "browserTable",
      );
    },
    schedulerBuryNotes: ({ noteIds }) => op(store, "bury", noteIds.length, "cards", "studyQueues"),
    schedulerUnsuspend: ({ cardIds }) => {
      for (const id of cardIds) {
        const card = findCard(id);
        card.queue = card.ctype === "new" ? "new" : "review";
      }
      return op(store, "unsuspend", cardIds.length, "cards", "studyQueues", "browserTable");
    },
    // The mock has no buried cards to bring back.
    schedulerUnburyDeck: () => unchanged("unbury", 0),
    schedulerSetDueDate: ({ cardIds }) =>
      op(store, "setDueDate", cardIds.length, "cards", "studyQueues", "browserTable"),
    schedulerForget: ({ cardIds }) =>
      op(store, "forget", cardIds.length, "cards", "studyQueues", "browserTable"),
    schedulerReposition: ({ cardIds }) =>
      op(store, "repositionNew", cardIds.length, "cards", "studyQueues", "browserTable"),
    schedulerSetFlag: ({ cardIds, flag }) => {
      const value = [
        "none",
        "red",
        "orange",
        "green",
        "blue",
        "pink",
        "turquoise",
        "purple",
      ].indexOf(flag);
      for (const id of cardIds) findCard(id).flags = value;
      return op(store, "setFlag", cardIds.length, "cards", "browserTable");
    },
    schedulerFilteredGet: ({ deckId }) => ({
      id: deckId,
      name: deckId === 0 ? "Filtered Deck 1" : requireDeck(store, deckId).name,
      config: {
        reschedule: true,
        searchTerms: [{ search: "is:due", limit: 100, order: "random" }],
        previewAgainSecs: 60,
        previewHardSecs: 600,
        previewGoodSecs: 0,
      },
    }),
    schedulerFilteredSave: ({ deck }) => {
      return undoing(store, () => {
        const id = deck.id || newId();
        if (!deck.id)
          store.decks.push({
            ...structuredClone(requireDeck(store, 1)),
            id,
            name: deck.name,
            kind: { filtered: deck.config },
          });
        store.currentDeckId = id;
        return op(store, "buildFilteredDeck", id, "decks", "cards", "config", "studyQueues");
      });
    },
    schedulerFilteredRebuild: () => op(store, "buildFilteredDeck", 0, "cards", "studyQueues"),
    schedulerFilteredEmpty: ({ deckId }) =>
      store.cards.some((c) => c.deckId === deckId)
        ? op(store, "emptyFilteredDeck", null, "cards", "studyQueues")
        : unchanged("emptyFilteredDeck", null),
    schedulerCustomStudyDefaults: ({ deckId }) => {
      if ("filtered" in requireDeck(store, deckId).kind)
        fail("InvalidInput", "custom study needs a normal deck", { reason: "normalDeckRequired" });
      return {
        extendNew: 0,
        extendReview: 0,
        availableNew: 12,
        availableReview: 40,
        tags: store.tags,
      };
    },
    // Like core: a limit change leaves the current deck alone; the other choices move cards (here
    // the deck's due ones, whatever was asked) into the session deck and make it current.
    schedulerCustomStudy: ({ deckId, request }) => {
      if ("newLimitDelta" in request || "reviewLimitDelta" in request)
        return op(store, "updateDeck", null, "decks", "studyQueues");
      const name = "Custom Study Session";
      const home = requireDeck(store, deckId);
      const cards = dueCards(store, childIds(store, deckId));
      if (cards.length === 0) fail("InvalidInput", "no cards matched the search");
      return undoing(store, () => {
        let session = store.decks.find((d) => d.name === name);
        if (!session) {
          session = {
            ...structuredClone(home),
            id: newId(),
            name,
            kind: {
              filtered: {
                reschedule: true,
                searchTerms: [{ search: `deck:"${home.name}"`, limit: 99_999, order: "random" }],
                previewAgainSecs: 60,
                previewHardSecs: 600,
                previewGoodSecs: 0,
              },
            },
          };
          store.decks.push(session);
        }
        for (const card of cards) {
          card.originalDeckId = card.deckId;
          card.deckId = session.id;
        }
        store.currentDeckId = session.id;
        return op(store, "buildFilteredDeck", null, "decks", "cards", "config", "studyQueues");
      });
    },
    schedulerFsrsComputeParams: () => ({ params: [], fsrsItems: 0, notEnoughData: true }),
    schedulerFsrsEvaluate: () => ({ logLoss: 0.31, rmseBins: 0.042 }),
    schedulerFsrsRecompute: () => op(store, "updateMemoryStates", store.cards.length, "cards"),
    schedulerFsrsInputs: () =>
      store.decks.flatMap((d) => {
        if (!("normal" in d.kind)) return [];
        const { configId, desiredRetention } = d.kind.normal;
        const inner = store.deckConfigs.find((c) => c.id === configId)?.inner;
        return inner
          ? [
              {
                deckId: d.id,
                params: inner.fsrsParams6,
                desiredRetention: desiredRetention ?? inner.desiredRetention,
                easyDaysPercentages: inner.easyDaysPercentages,
              },
            ]
          : [];
      }),
    schedulerFsrsReschedule: () => op(store, "rescheduleCards", 0, "cards", "studyQueues"),
    schedulerFsrsSimulate: ({ request }) =>
      request.desiredRetentions.map((r) => {
        const retention = r ?? 0.9;
        return {
          desiredRetention: retention,
          reviewsPerDay: 40 / (1.05 - retention),
          minutesPerDay: 6 / (1.05 - retention),
          memorized: 900 * retention,
        };
      }),
    schedulerCustomScriptGet: () =>
      (store.config.get("cardStateCustomizer") as string | undefined) ?? "",
    schedulerToday: () => TODAY,
    schedulerCustomScriptSet: ({ script }) => {
      // Same cap and error kind as core (`scheduler/custom.rs` MAX_CUSTOM_SCRIPT_BYTES).
      if (new TextEncoder().encode(script).length > 100 * 1024) {
        fail("InvalidInput", "custom scheduling script is too large");
      }
      store.config.set("cardStateCustomizer", script);
      return op(store, "updateConfig", null, "config");
    },

    // Study
    studyQueuedCards: ({ fetchLimit }) => {
      const cards = dueCards(store, childIds(store, store.currentDeckId));
      const counts = {
        new: cards.filter((c) => c.queue === "new").length,
        learning: 0,
        review: cards.filter((c) => c.queue === "review").length,
      };
      return { cards: cards.slice(0, fetchLimit).map((c, i) => queued(c, i === 0)), counts };
    },
    studyCounts: () => {
      const cards = dueCards(store, childIds(store, store.currentDeckId));
      return {
        new: cards.filter((c) => c.queue === "new").length,
        learning: 0,
        review: cards.filter((c) => c.queue === "review").length,
      };
    },
    studyDeckTree: () => treeWithCounts(store),
    studyCongratsInfo: ({ deckId }) => ({
      learnRemaining: 0,
      secsUntilNextLearn: 0,
      reviewRemaining: false,
      newRemaining: false,
      haveSchedBuried: false,
      haveUserBuried: false,
      isFilteredDeck: "filtered" in requireDeck(store, deckId ?? store.currentDeckId).kind,
      nextDayAt: NOW_SECS + 6 * 3600,
      nextDayWhen: "tomorrow",
    }),

    // Search & browser (substring match on fields; the real engine is P06)
    searchNormalize: ({ text }) => text.trim(),
    searchBuild: ({ terms, joiner }) =>
      terms
        .map((t) =>
          "text" in t
            ? t.text
            : "deck" in t
              ? `deck:"${t.deck}"`
              : "tag" in t
                ? `tag:${t.tag}`
                : "",
        )
        .filter(Boolean)
        .join(joiner === "or" ? " OR " : " "),
    searchCards: ({ text }) => {
      const q = text.toLowerCase();
      return store.cards
        .filter((c) => (findNote(c.noteId)?.fields.join(" ").toLowerCase() ?? "").includes(q))
        .map((c) => c.id);
    },
    searchNotes: ({ text }) => {
      const q = text.toLowerCase();
      return store.notes
        .filter((n) => n.fields.join(" ").toLowerCase().includes(q))
        .map((n) => n.id);
    },
    browserColumns: () =>
      (
        [
          "sortField",
          "question",
          "answer",
          "deck",
          "due",
          "interval",
          "ease",
          "reps",
          "lapses",
          "tags",
          "notetype",
        ] as const
      ).map((column) => ({
        column,
        labelKey: `browser.column.${column}`,
        sortable: column !== "question" && column !== "answer",
        cardsMode: true,
        notesMode: column !== "due" && column !== "interval",
      })),
    browserSearch: ({ text, mode }) => browserMatches(store, text, mode),
    // Base default for CCR-25; the browser scenario overrides it (and adds the 50k worst case).
    browserSearchPage: ({ search, mode, offset, limit }) => {
      const all = browserMatches(store, search, mode);
      return { ids: all.slice(offset, offset + limit), total: all.length };
    },
    // Base default for CCR-BROWSER-INDEX-OF-1 (same filter and order as browserSearchPage).
    browserIndexOf: ({ search, mode, ids }) => {
      const all = browserMatches(store, search, mode);
      return {
        positions: ids.map((id) => {
          const at = all.indexOf(id);
          return at === -1 ? null : at;
        }),
        total: all.length,
      };
    },
    // REPOSITION-NOTES-ORDER: note by note in the given order, each note's cards by id.
    browserCardIdsOfNotes: ({ noteIds }) =>
      noteIds.flatMap((nid) =>
        store.cards
          .filter((c) => c.noteId === nid)
          .map((c) => c.id)
          .sort((a, b) => a - b),
      ),
    browserRows: ({ ids, mode, columns }) =>
      ids.map((id) => {
        const card =
          mode === "cards"
            ? store.cards.find((c) => c.id === id)
            : store.cards.find((c) => c.noteId === id);
        const note = findNote(card?.noteId ?? id);
        const deck = store.decks.find((d) => d.id === card?.deckId);
        const cell = (column: (typeof columns)[number]): CellValue => {
          switch (column) {
            case "sortField":
            case "question":
              return { kind: "text", value: note?.fields[0] ?? "" };
            case "answer":
              return { kind: "text", value: note?.fields[1] ?? "" };
            case "deck":
              return { kind: "text", value: deck?.name ?? "" };
            case "interval":
              return card && card.interval > 0
                ? { kind: "interval", value: { days: card.interval } }
                : { kind: "notStudied" };
            case "tags":
              return { kind: "text", value: note?.tags.join(" ") ?? "" };
            case "reps":
              return { kind: "number", value: card?.reps ?? 0 };
            default:
              return { kind: "empty" };
          }
        };
        return {
          id,
          cells: columns.map((c) => ({ value: cell(c), isRtl: false })),
          state:
            card?.queue === "suspended"
              ? "suspended"
              : card && card.flags > 0
                ? { flagged: "red" }
                : "default",
        };
      }),
    browserSetDeck: ({ cardIds, deckId }) => {
      for (const id of cardIds) findCard(id).deckId = deckId;
      return op(store, "setDeck", cardIds.length, "cards", "browserTable", "studyQueues");
    },
    browserAddTags: ({ noteIds }) =>
      op(store, "addTags", noteIds.length, "notes", "tags", "browserTable"),
    browserRemoveTags: ({ noteIds }) =>
      op(store, "removeTagsFromNotes", noteIds.length, "notes", "tags", "browserTable"),
    browserClearTags: ({ noteIds }) =>
      op(store, "clearTags", noteIds.length, "notes", "browserTable"),
    browserFindReplaceTag: ({ noteIds }) =>
      op(store, "replaceTags", noteIds.length, "notes", "tags", "browserTable"),
    browserToggleMark: ({ noteIds }) =>
      op(store, "toggleMark", noteIds.length, "notes", "browserTable"),
    browserFindAndReplace: ({ request: r }) => {
      const pattern = r.regex ? r.search : r.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const search = new RegExp(pattern, r.matchCase ? "g" : "gi");
      const edited = new Map<number, Note>();
      for (const note of store.notes) {
        if (!r.noteIds.includes(note.id)) continue;
        const names = store.notetypes.find((n) => n.id === note.notetypeId)?.fields;
        const fields = note.fields.map((f, i) =>
          r.fieldName === null || names?.[i]?.name === r.fieldName
            ? r.regex
              ? f.replace(search, r.replacement)
              : f.replace(search, () => r.replacement)
            : f,
        );
        if (fields.some((f, i) => f !== note.fields[i])) edited.set(note.id, { ...note, fields });
      }
      if (edited.size === 0) return unchanged("findAndReplace", 0);
      return undoing(store, () => {
        store.notes = store.notes.map((n) => edited.get(n.id) ?? n);
        return op(store, "findAndReplace", edited.size, "notes", "noteText", "browserTable");
      });
    },

    // Stats
    statsGraphs: ({ days }) => graphs(store, days),
    // CCR-STUDY-SUMMARY defaults (named scenarios arrive with part b). The summary shows
    // cards (6) apart from answers (7), so a tile that prints the wrong pair is caught.
    statsStudyStreak: () => ({ days: 12 }),
    studySessionMark: () => ({ sinceMs: 1_700_000_000_000 }),
    studySessionSummary: () => ({ timeSecs: 372, answered: 7, cards: 6, remembered: 6 }),
    statsInsightsTree: ({ period }) => ({
      period,
      fsrsEnabled: false,
      masteryMethod: "maturity",
      nodes: store.decks.filter((d) => !("filtered" in d.kind)).map(insightsNode),
    }),
    // Insights detail (P18.03): the base store has no review history, so every card is unanswered;
    // the `stats` scenario serves realistic and worst-case data.
    statsDeckMap: ({ deckId }) => {
      const cards = store.cards.filter((c) => c.deckId === deckId);
      return {
        deckId,
        cardIds: cards.map((c) => c.id),
        right: cards.map(() => 0),
        wrong: cards.map(() => 0),
        lastResult: cards.map(() => "none" as const),
        state: cards.map(() => "active" as const),
        dueDay: cards.map(() => 0),
      };
    },
    statsTroubleSpots: () => ({ leeches: [], hardestCards: [], hardestTags: [] }),
    statsCardInsights: ({ cardId }) => ({
      cardId: findCard(cardId).id,
      right: 0,
      wrong: 0,
      lastResult: "none",
      lastAnsweredMs: null,
      rightStreak: 0,
      lapses: 0,
      avgMs: null,
    }),
    statsInsightsDeck: ({ deckId, period }) => {
      const len = period === "week" ? 7 : 30;
      const series = { firstDay: 1 - len, values: Array.from({ length: len }, () => null) };
      return {
        node: insightsNode(requireDeck(store, deckId)),
        medianSecs: null,
        time7dMs: 0,
        time30dMs: 0,
        reviewsPerActiveDay: null,
        forecast30: 0,
        forecastNext7: [0, 0, 0, 0, 0, 0, 0],
        streakDays: null,
        longestStreakDays: null,
        retentionDaily: series,
        reviewsDaily: series,
        timeDailyMs: series,
        avgSecsDaily: series,
      };
    },
    statsCard: ({ cardId }) => {
      const card = findCard(cardId);
      const note = findNote(card.noteId);
      return {
        cardId,
        noteId: card.noteId,
        deck: requireDeck(store, card.deckId).name,
        notetype: "Basic",
        template: "Card 1",
        added: Math.floor(card.id / 1000),
        firstReview: card.reps > 0 ? NOW_SECS - 30 * 86_400 : null,
        latestReview: card.reps > 0 ? NOW_SECS - card.interval * 86_400 : null,
        dueDate: card.queue === "review" ? NOW_SECS + 86_400 : null,
        duePosition: card.queue === "new" ? card.due : null,
        intervalDays: card.interval,
        ease: card.easeFactor,
        reviews: card.reps,
        lapses: card.lapses,
        averageMillis: 6200,
        totalMillis: 6200 * card.reps,
        memoryState: card.reps > 0 ? { stability: card.interval * 1.1, difficulty: 5.2 } : null,
        retrievability: card.reps > 0 ? 0.91 : null,
        desiredRetention: 0.9,
        customData: note ? "" : "",
        revlog: store.revlog.filter((r) => r.cardId === cardId).reverse(),
      };
    },

    // Import / export / backups
    importInspectPackage: () => "latest",
    importApkg: () =>
      op(
        store,
        "import",
        {
          new: [],
          updated: [],
          duplicate: [],
          conflicting: [],
          firstFieldMatch: [],
          missingNotetype: [],
          missingDeck: [],
          emptyFirstField: [],
          foundNotes: 0,
          fixedValues: 0,
          droppedOther: 0,
          backupPath: "/backups/backup-2026-11-18.colpkg",
        },
        "notes",
        "cards",
        "decks",
        "notetypes",
        "studyQueues",
      ),
    importCsvMetadata: () => ({
      delimiter: "tab",
      isHtml: false,
      columnLabels: ["Front", "Back", "Tags"],
      preview: [
        ["el gato", "the cat", "lang::es"],
        ["la casa", "the house", "lang::es"],
      ],
      notetypeId: 1_700_000_000_001,
      notetypeColumn: null,
      deckId: 1,
      deckColumn: null,
      // Columns count from 1, as in core (csv-contract.test.tsx).
      tagsColumn: 3,
      guidColumn: null,
      fieldColumns: [1, 2],
      globalTags: [],
      dupeResolution: "update",
      matchScope: "notetype",
      deckName: null,
    }),
    importCsv: () =>
      op(
        store,
        "import",
        {
          new: [],
          updated: [],
          duplicate: [],
          conflicting: [],
          firstFieldMatch: [],
          missingNotetype: [],
          missingDeck: [],
          emptyFirstField: [],
          foundNotes: 2,
          fixedValues: 0,
          droppedOther: 0,
          backupPath: "/backups/backup-2026-11-18.colpkg",
        },
        "notes",
        "cards",
        "studyQueues",
      ),
    importColpkg: () => ({ mediaFiles: 0, rawCopyPath: null, fixedValues: 0, droppedOther: 0 }),
    exportApkg: () => store.notes.length,
    exportColpkg: () => [],
    exportNoteCsv: () => store.notes.length,
    exportBackupNow: () => "/backups/backup-2026-11-18.colpkg",
    exportListBackups: () => [
      { path: "/backups/backup-2026-11-18.colpkg", created: NOW_SECS - 3600, sizeBytes: 1_482_112 },
      {
        path: "/backups/backup-2026-11-17.colpkg",
        created: NOW_SECS - 90_000,
        sizeBytes: 1_479_880,
      },
    ],

    // Sync
    syncLogin: ({ password }) =>
      password === "wrong" ? fail("SyncAuth", "invalid credentials") : null,
    syncLogout: () => null,
    syncStatus: () => "idle",
    syncCollection: () => "success",
    syncFull: () => null,
    syncMedia: () => null,
    // CCR-27. Signed out by default: sync is optional and needs no account (A-P16.01).
    syncRegister: () => null,
    syncWhoami: () => null,
    syncFullSyncSummary: () => ({
      local: { notes: store.notes.length, cards: store.cards.length, revlog: 0 },
      server: { notes: 0, cards: 0, revlog: 0 },
      localLastSync: null,
      localModified: Date.now(),
      serverModified: 0,
    }),
  };
}
