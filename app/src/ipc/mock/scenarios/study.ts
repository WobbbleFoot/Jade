/**
 * Mock overrides for the `study` feature. Owner: ui-study.
 * Typical commands: studyQueuedCards, studyCounts, schedulerAnswerCard, schedulerStates, renderCard, renderTypedAnswer, scheduler bury, suspend, flag. Base behaviour lives in `../base.ts` (master);
 * override here to add richer data, error cases or latency for this feature's screens.
 *
 * Reviewer loop (P11.04): Again puts the card into intraday learning (it comes back after the
 * other due cards, kind "learning", with learning-step intervals); other ratings remove it from
 * today's queue. Counts follow the queue, so the reviewer's counts and underline are realistic.
 */
import type { Card, DiffToken, Note, QueuedCard, QueueCounts, RenderedCard } from "../../bindings";
import { baseHandlers, fail, type MockStore, op } from "../base";
import { NOW_SECS, statesFor, TODAY } from "../fixtures";
import type { Scenario } from "./types";

const DAY = 86_400;

function deckIds(store: MockStore): number[] {
  const deck = store.decks.find((d) => d.id === store.currentDeckId);
  if (!deck) return [];
  return store.decks
    .filter((d) => d.name === deck.name || d.name.startsWith(`${deck.name}::`))
    .map((d) => d.id);
}

function secsOf(state: QueuedCard["states"]["good"]): number {
  if (!state.normal) return 0;
  const n = state.normal;
  if (n.review) return n.review.scheduledDays * DAY;
  if (n.learning) return n.learning.scheduledSecs;
  if (n.relearning) return n.relearning.learning.scheduledSecs;
  return 0;
}

/**
 * `answerable` follows the core (CCR-STUDY-ANSWERABLE): learning cards and the head of the main
 * queue may be answered, main-queue cards further down may not.
 */
function toQueued(card: Card, learning: boolean, answerable: boolean): QueuedCard {
  const states = statesFor(card);
  return {
    card,
    kind: learning ? "learning" : card.queue === "new" ? "new" : "review",
    states,
    buttonIntervalsSecs: [
      secsOf(states.again),
      secsOf(states.hard),
      secsOf(states.good),
      secsOf(states.easy),
    ],
    answerable,
  };
}

const IO_DECK = 1007;
const IO_NOTETYPE = 1_700_000_000_099;
const IO_NOTE = 1_790_000_900_000;
/** Occlusion field: c1 = rect (left), c2 = ellipse (right), both hide-all-guess-one (`oi=1`). */
const IO_OCCLUSION =
  "{{c1::image-occlusion:rect:left=.1:top=.25:width=.3:height=.2:oi=1}}" +
  "{{c2::image-occlusion:ellipse:left=.58:top=.35:rx=.12:ry=.15:oi=1}}";
/** A 400x300 picture with a red and a blue area under the two shapes (pixel-checkable). */
const IO_IMAGE = `<img src="data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#e8f0ff"/><rect x="40" y="75" width="120" height="60" fill="#d00000"/><ellipse cx="280" cy="150" rx="48" ry="45" fill="#0000d0"/></svg>',
)}">`;
const IO_CSS = `#image-occlusion-container { position: relative; display: inline-block; max-width: 100%; }
#image-occlusion-container img { display: block; }
#image-occlusion-canvas { position: absolute; inset: 0; width: 100%; height: 100%; }`;

/** The core's rendering of the stock Image Occlusion template for card `ord` (cloze ordinal - 1). */
function renderIo(ord: number, answer: boolean): string {
  const shapes = [...IO_OCCLUSION.matchAll(/\{\{c(\d+)::image-occlusion:(\w+):([^}]*)\}\}/g)]
    .map(([, n = "", shape = "", props = ""]) => {
      const data = props.split(":").map((kv) => {
        const [k = "", v = ""] = kv.split("=");
        return k === "oi" ? `data-occludeInactive="${v}"` : `data-${k}="${v}"`;
      });
      const cls = Number(n) !== ord + 1 ? "cloze-inactive" : answer ? "cloze-highlight" : "cloze";
      return `<div class="${cls}" data-ordinal="${n}" data-shape="${shape}" ${data.join(" ")} ></div>`;
    })
    .join("");
  const question = `<div style="display: none">${shapes}</div>
<div id="err"></div>
<div id="image-occlusion-container">
    ${IO_IMAGE}
    <canvas id="image-occlusion-canvas"></canvas>
</div>
<script>
try {
    anki.imageOcclusion.setup();
} catch (exc) {
    document.getElementById("err").innerHTML = \`Error loading image occlusion.<br><br>\${exc}\`;
}
</script>`;
  return answer ? `${question}\n<div><button id="toggle">Toggle Masks</button></div>` : question;
}

function ioCard(ord: number, css: string): RenderedCard {
  return {
    questionHtml: renderIo(ord, false),
    answerHtml: renderIo(ord, true),
    css,
    questionAvTags: [],
    answerAvTags: [],
    notetypeKind: "cloze",
    ord,
    templateName: "Image Occlusion",
    latexMissing: false,
  };
}

/** `?io=1`: adds an Image Occlusion deck (one note, two cards) and makes it current. */
function addIoDeck(store: MockStore): void {
  const cloze = store.notetypes.find((n) => n.config.kind === "cloze");
  const deck = store.decks.find((d) => d.id === 1004);
  const newCard = store.cards.find((c) => c.queue === "new");
  if (!cloze || !deck || !newCard) return;
  store.notetypes.push({
    ...structuredClone(cloze),
    id: IO_NOTETYPE,
    name: "Image Occlusion",
    config: { ...cloze.config, css: `${cloze.config.css}\n${IO_CSS}` },
  });
  store.decks.push({ ...structuredClone(deck), id: IO_DECK, name: "Anatomy" });
  const note: Note = {
    id: IO_NOTE,
    guid: "ioFrameCheck",
    notetypeId: IO_NOTETYPE,
    mtime: NOW_SECS,
    usn: -1,
    tags: [],
    fields: [IO_OCCLUSION, "heart.png", "Heart", "", ""],
    sortField: "Heart",
    checksum: null,
  };
  store.notes.push(note);
  for (const ord of [0, 1])
    store.cards.push({
      ...structuredClone(newCard),
      id: IO_NOTE + 1 + ord,
      noteId: IO_NOTE,
      deckId: IO_DECK,
      templateIdx: ord,
      due: 1000 + ord,
    });
  store.currentDeckId = IO_DECK;
}

/** Six more N5 words for `?studyQueue=long` (the fixture's Japanese deck has six cards). */
const LONG_QUEUE: [string, string][] = [
  ["火 (ひ)", "fire"],
  ["木 (き)", "tree"],
  ["月 (つき)", "moon"],
  ["花 (はな)", "flower"],
  ["雨 (あめ)", "rain"],
  ["空 (そら)", "sky"],
];

/**
 * `?studyQueue=long` (STUDY-MOCK-QUEUE-11): adds six new Basic cards to Japanese::Vocab N5,
 * due after its own new cards, so a session can answer ten cards or more. The deck's first six
 * cards keep their ids and order.
 */
function addLongQueue(store: MockStore): void {
  const basic = store.notetypes.find((n) => n.name === "Basic");
  const template = store.cards.find((c) => c.deckId === 1002 && c.queue === "new");
  if (!basic || !template) return;
  const lastDue = Math.max(
    ...store.cards.filter((c) => c.deckId === 1002 && c.queue === "new").map((c) => c.due),
  );
  LONG_QUEUE.forEach(([front, back], k) => {
    const noteId = 1_790_000_500_000 + k * 1000;
    store.notes.push({
      id: noteId,
      guid: `longQueue${String(k)}`,
      notetypeId: basic.id,
      mtime: NOW_SECS,
      usn: -1,
      tags: ["lang::ja", "jlpt::n5"],
      fields: [front, back],
      sortField: front,
      checksum: null,
    });
    store.cards.push({
      ...structuredClone(template),
      id: noteId + 1,
      noteId,
      mtime: NOW_SECS,
      due: lastDue + 1 + k,
      flags: 0,
    });
  });
}

const TYPE_DECK = 1008;
const TYPE_NOTE = 1_790_000_950_000;
const TYPE_INPUT =
  '<center><input type="text" id="typeans" autocomplete="off" autocapitalize="off" spellcheck="false" style="font-family: \'Arial\'; font-size: 20px;"></center>';
/**
 * `?typeAnswer=1`: front, expected answer and the back template's shape. `stock` is the built-in
 * "Basic (type in the answer)"; `imported` is the usual shared-deck back, `{{FrontSide}}`, a rule
 * and `{{type:nc:Back}}`. The last card is ordinary.
 */
const TYPE_CARDS: [front: string, back: string, shape: "stock" | "imported" | "plain"][] = [
  ["And what do we do now?", "¿Y ahora qué vamos a hacer?", "stock"],
  ["coffee", "café", "imported"],
  ["dog", "perro", "stock"],
  ["house", "casa", "plain"],
];

function renderTypeCard([front, back, shape]: (typeof TYPE_CARDS)[number]) {
  if (shape === "plain")
    return { questionHtml: front, answerHtml: `${front}<hr id=answer>${back}` };
  const nc = shape === "imported" ? " data-nc" : "";
  const place = `<code id="typeans" data-expected="${back}"${nc} data-font="Arial" data-size="20"></code>`;
  return {
    questionHtml: `${front}\n\n${TYPE_INPUT}`,
    answerHtml: `${front}\n\n<hr id=answer>\n\n${place}`,
  };
}

/**
 * Comparisons as the core gives them, letter by letter, which the base mock can't (it compares
 * whole texts): the HTML is from `crates/core/src/template/typed_answer_tests.rs`
 * (`dashes_only_for_pure_insertions`, `nc_ignores_marks_and_shows_them_as_expected`), and the
 * tokens are the same runs in the core's order. Keyed by the typed text.
 */
const CORE_ANSWERS: Readonly<Record<string, { inner: string; tokens: DiffToken[] }>> = {
  "y ahora qe vamosa hacer": {
    inner:
      "<span class=typeBad>y</span><span class=typeGood> ahora q</span>" +
      "<span class=typeBad>e</span><span class=typeGood> vamos</span>" +
      "<span class=typeMissed>-</span><span class=typeGood>a hacer</span>" +
      "<span class=typeMissed>-</span><br><span id=typearrow>&darr;</span><br>" +
      "<span class=typeMissed>¿Y</span><span class=typeGood> ahora q</span>" +
      "<span class=typeMissed>ué</span><span class=typeGood> vamos</span>" +
      "<span class=typeMissed> </span><span class=typeGood>a hacer</span>" +
      "<span class=typeMissed>?</span>",
    tokens: [
      { bad: "y" },
      { missed: "¿Y" },
      { good: " ahora q" },
      { bad: "e" },
      { missed: "ué" },
      { good: " vamos" },
      { missed: " " },
      { good: "a hacer" },
      { missed: "?" },
    ],
  },
  cafe: { inner: "<span class=typeGood>café</span>", tokens: [{ good: "café" }] },
};

/** `?math=1` (MATHJAX): a formula on the back only, one on both sides, and an ordinary card. */
const MATH_CARDS = [
  ["Area of a circle", "\\(A = \\pi r^2\\)"],
  ["\\(ax^2 + bx + c = 0\\)", "\\[x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}\\]"],
  ["house", "casa"],
] as const;

/** Adds a deck of new Basic cards, the fields as given, and makes it current. */
function addDeck(
  store: MockStore,
  deckId: number,
  name: string,
  firstNote: number,
  cards: readonly (readonly [front: string, back: string, ...rest: unknown[]])[],
): void {
  const basic = store.notetypes.find((n) => n.name === "Basic");
  const deck = store.decks.find((d) => d.id === 1004);
  const newCard = store.cards.find((c) => c.queue === "new");
  if (!basic || !deck || !newCard) return;
  store.decks.push({ ...structuredClone(deck), id: deckId, name });
  cards.forEach(([front, back], k) => {
    const noteId = firstNote + k * 10;
    store.notes.push({
      id: noteId,
      guid: `${name}${String(k)}`,
      notetypeId: basic.id,
      mtime: NOW_SECS,
      usn: -1,
      tags: [],
      fields: [front, back],
      sortField: front,
      checksum: null,
    });
    store.cards.push({
      ...structuredClone(newCard),
      id: noteId + 1,
      noteId,
      deckId,
      templateIdx: 0,
      due: 1000 + k,
      flags: 0,
    });
  });
  store.currentDeckId = deckId;
}

export const studyScenario: Scenario = (store) => {
  const search = "location" in globalThis ? globalThis.location.search : "";
  const io = search.includes("io=1");
  if (io) addIoDeck(store);
  if (new URLSearchParams(search).get("studyQueue") === "long") addLongQueue(store);
  const typing = search.includes("typeAnswer=1");
  if (typing) addDeck(store, TYPE_DECK, "Typing", TYPE_NOTE, TYPE_CARDS);
  const math = search.includes("math=1");
  if (math) addDeck(store, 1009, "Maths", 1_790_000_970_000, MATH_CARDS);
  const base = baseHandlers(store);
  /** Cards answered Again this session, with the second they are due again, sorted by due. */
  let learning: { id: number; due: number }[] = [];
  /** The reference's learning cutoff (`current_learning_cutoff`): the last answer's time (s). */
  let cutoff = 0;

  /**
   * The reference `CardQueues::iter()` (queue/mod.rs:146-151): learning due by the cutoff, then
   * the main queue, then learning due later (the mock shows every later one, not only the
   * learn-ahead window).
   */
  const queue = (): QueuedCard[] => {
    const ids = deckIds(store);
    const inLearning = new Set(learning.map((l) => l.id));
    const due = store.cards.filter(
      (c) =>
        ids.includes(c.deckId) &&
        !inLearning.has(c.id) &&
        (c.queue === "new" || (c.queue === "review" && c.due <= TODAY)),
    );
    // One queue set for the current deck (the reference `get_queues`, queue/mod.rs:244-251): a
    // learning card of another deck waits for its own deck to be current again.
    const cards = (entries: typeof learning) =>
      entries
        .map(({ id }) => store.cards.find((c) => c.id === id))
        .filter((c): c is Card => c !== undefined && ids.includes(c.deckId));
    const main = [
      ...due.filter((c) => c.queue === "review"),
      ...due.filter((c) => c.queue === "new"),
    ];
    return [
      ...cards(learning.filter((l) => l.due <= cutoff)).map((c) => toQueued(c, true, true)),
      ...main.map((c, i) => toQueued(c, false, i === 0)),
      ...cards(learning.filter((l) => l.due > cutoff)).map((c) => toQueued(c, true, true)),
    ];
  };

  const counts = (cards: QueuedCard[]): QueueCounts => ({
    new: cards.filter((c) => c.kind === "new").length,
    learning: cards.filter((c) => c.kind === "learning").length,
    review: cards.filter((c) => c.kind === "review").length,
  });

  return {
    ...(io && {
      renderCard: (args: Parameters<typeof base.renderCard>[0]) => {
        const card = store.cards.find((c) => c.id === args.cardId);
        if (card?.noteId !== IO_NOTE) return base.renderCard(args);
        const nt = store.notetypes.find((n) => n.id === IO_NOTETYPE);
        return ioCard(card.templateIdx, nt?.config.css ?? "");
      },
    }),
    ...(typing && {
      renderCard: (args: Parameters<typeof base.renderCard>[0]) => {
        const card = store.cards.find((c) => c.id === args.cardId);
        const note = store.notes.find((n) => n.id === card?.noteId);
        const typed = TYPE_CARDS.find(([front]) => front === note?.fields[0]);
        const plain = base.renderCard(args) as RenderedCard;
        return typed && card?.deckId === TYPE_DECK ? { ...plain, ...renderTypeCard(typed) } : plain;
      },
      renderTypedAnswer: async (args: Parameters<typeof base.renderTypedAnswer>[0]) => {
        const out = await base.renderTypedAnswer(args);
        const core = CORE_ANSWERS[args.typed];
        if (!core) return out;
        const code = `<code id=typeans>${core.inner}</code>`;
        return {
          html: out.html.replace(/<code id=typeans>.*?<\/code>/, () => code),
          tokens: core.tokens,
        };
      },
    }),
    ...(math && {
      // The base mock knows no `mid:`, which the template editor's "Real note" searches for.
      browserSearch: (args: Parameters<typeof base.browserSearch>[0]) =>
        args.text.startsWith("mid:")
          ? store.notes.filter((n) => n.guid.startsWith("Maths")).map((n) => n.id)
          : base.browserSearch(args),
    }),
    studyQueuedCards: ({ fetchLimit }) => {
      const cards = queue();
      return { cards: cards.slice(0, fetchLimit), counts: counts(cards) };
    },
    studyCounts: () => counts(queue()),
    schedulerAnswerCard: ({ answer }) => {
      const card = store.cards.find((c) => c.id === answer.cardId);
      if (!card) return fail("NotFound", "card not found");
      // The reference `pop_entry` (rslib queue/mod.rs:164-177; A-ANSWER-NOT-QUEUED): a card that
      // is neither in learning nor at the head of the main queue is refused; nothing changes.
      if (!queue().some((q) => q.card.id === card.id && q.answerable))
        return fail("InvalidInput", "not at top of queue");
      learning = learning.filter((l) => l.id !== card.id);
      card.reps += 1;
      const answeredAt = Math.floor(answer.answeredAt / 1000);
      if (answer.rating === "again") {
        card.lapses += card.ctype === "review" ? 1 : 0;
        learning.push({ id: card.id, due: answeredAt + secsOf(answer.newState) });
        learning.sort((a, b) => a.due - b.due);
      } else {
        card.queue = "review";
        card.ctype = "review";
        card.due = TODAY + Math.max(1, Math.round(secsOf(answer.newState) / DAY));
      }
      // The reference moves the cutoff after the requeue (learning.rs:51-67).
      cutoff = answeredAt;
      return op(store, "answerCard", { leeched: false }, "cards", "studyQueues", "browserTable");
    },
  };
};
